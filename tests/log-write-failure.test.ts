import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeEngine, usage } from './fakes/engine.ts';
import { PLUGIN_VERSION } from '../plugins/handoff-compaction/src/wake.ts';
import { LEVEL_STALL_MS } from '../plugins/handoff-compaction/src/plugin-log.ts';
import { until } from './fakes/until.ts';

// A decision log that cannot be written fails every append the same way. The user is told once per distinct
// failure, not on every row, while every hook keeps deciding as if the log were fine.

type Fake = ReturnType<typeof fakeEngine>;
const fakes: Fake[] = [];
afterEach(() => {
  for (const f of fakes.splice(0)) {
    expect(f.unscripted, 'every $ call the plugin made was scripted').toEqual([]);
    f.cleanup();
  }
});

/** An engine whose decision-log append fails with `writeError()` until `healed.on`, then succeeds; a level-log append succeeds unrun (each decision row is a level row too, and 2,000 real appends outrun the bound); every other run is real. */
function engine(writeError: () => string) {
  const healed = { on: false };
  const ok = { exitCode: 0, stdout: '', stderr: '' };
  const f = fakeEngine({
    env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000', PLUGIN_LOG_DIR: '/logs' },
    run: (argv) => (argv[3] === 'plugin-log' ? ok : argv[3] !== 'decision-log' ? undefined : healed.on ? ok : { exitCode: 1, stdout: '', stderr: `${writeError()}\n` }),
  });
  fakes.push(f);
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  return {
    healed,
    texts: f.texts,
    start: async () => { await f.dispatch('session.start', { reason: 'startup' }, async () => ({})); await settle(); },
    // A manual /compact: one decision row, passed to Claude Code.
    ask: async () => {
      await f.dispatch('session.compact', { trigger: 'manual', messages: [{ role: 'user', text: 'go', toolUses: [], handle: 'm0' }] }, async () => ({ messages: [] }));
      await settle();
    },
    end: (reason = 'other') => f.dispatch('session.end', { reason }, async () => ({})),
  };
}

const PATH = '/logs/handoff-compaction/decisions/session-1.jsonl';
const failures = (texts: string[]) => texts.filter((line) => line.includes('writing the decision log'));
const lost = (texts: string[]) => texts.filter((line) => line.includes('not written to'));

describe('a decision log that cannot be written, through the adapter', () => {
  it('tells the user once for the same failure across many rows', async () => {
    const cc = engine(() => 'EACCES: permission denied');
    await cc.start();
    for (let i = 0; i < 4; i++) await cc.ask();
    expect(failures(cc.texts())).toEqual([`writing the decision log for ${PATH} failed: EACCES: permission denied; its 1 row is kept and written with the next`]);
  });

  it('keeps an aborted dispatch\'s write off the screen: its row is kept for the next write', async () => {
    const cc = engine(() => 'handoff-compaction: $.process.run(/bin/sh) aborted');
    await cc.start();
    for (let i = 0; i < 2; i++) await cc.ask();
    expect(failures(cc.texts())).toEqual([]);
  });

  it.each(['.lock', '.lock.done', '.lock.released'])('takes a timed-out append whose %s reads its token done as written: nothing on screen, no row written twice', async (lock) => {
    const ok = { exitCode: 0, stdout: '', stderr: '' };
    const files: Record<string, { content: string }> = {};
    const batches: string[][] = [];
    let runs = 0;
    const f = fakeEngine({
      env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000', PLUGIN_LOG_DIR: '/logs' },
      files,
      run: (argv, init) => {
        if (argv[3] === 'plugin-log') return ok;
        if (argv[3] !== 'decision-log') return undefined;
        batches.push((init?.stdin ?? '').split('\n').filter(Boolean));
        if (runs++ > 0) return ok;
        // The append landed, the release exec stalled: the lock reads the batch's token done when the timeout kills the run.
        files[`${argv[4]}${lock}`] = { content: `4242 ${argv[6]} ${argv[7]} done\n` }; // `.lock.done`: another writer broke that lock and kept it aside
        return { exitCode: 1, stdout: '', stderr: 'handoff-compaction: $.process.run(/bin/sh) aborted: still running after 15000ms\n' };
      },
    });
    fakes.push(f);
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    for (let i = 0; i < 2; i++) await f.dispatch('session.compact', { trigger: 'manual', messages: [{ role: 'user', text: 'go', toolUses: [], handle: 'm0' }] }, async () => ({ messages: [] }));
    await f.dispatch('session.end', { reason: 'other' }, async () => ({}));
    expect(runs).toBeGreaterThanOrEqual(2);
    // The killed batch is never sent again (its rows are the session's first, each distinct).
    expect(batches[0]!.length).toBeGreaterThan(0);
    expect(batches.slice(1).flat().filter((row) => batches[0]!.includes(row))).toEqual([]);
    expect(failures(f.texts())).toEqual([]);
    expect(lost(f.texts())).toEqual([]);
  });

  it.each([
    ['an aborted run is one info row each, nothing shown: a later start cleans up', '$.process.run(/bin/sh) aborted', 0, ['hook-aborted', 'hook-aborted']],
    ['a timed-out run warns', '$.process.run(/bin/sh) aborted: still running after 15000ms', 2, ['decision-retention-failed', 'state-retention-failed']],
    ['any other failure warns', 'spawn denied', 2, ['decision-retention-failed', 'state-retention-failed']],
  ])('the cleanup of old logs and session folders: %s', async (_name, cause, warns, events) => {
    const ok = { exitCode: 0, stdout: '', stderr: '' };
    const written: string[] = [];
    const f = fakeEngine({
      env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000', PLUGIN_LOG_DIR: '/logs', HOME: '/home/u' },
      run: (argv, init) => {
        if (argv[3] === 'decision-retention' || argv[3] === 'state-retention') return Promise.reject(new Error(`handoff-compaction: ${cause}`));
        if (argv[3] === 'decision-log') written.push(...(init?.stdin ?? '').split('\n').filter(Boolean));
        return argv[3] === 'plugin-log' || argv[3] === 'decision-log' ? ok : undefined;
      },
    });
    fakes.push(f);
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    await f.dispatch('session.compact', { trigger: 'manual', messages: [{ role: 'user', text: 'go', toolUses: [], handle: 'm0' }] }, async () => ({ messages: [] }));
    await f.dispatch('session.end', { reason: 'other' }, async () => ({}));
    const rows = written.map((line) => JSON.parse(line) as { event: string; where?: string }).filter((row) => row.where === 'retainLogs');
    expect(rows.map((row) => row.event)).toEqual(events);
    expect(written.filter((line) => line.includes('"event":"said"') && line.includes('cleaning up ')).length).toBe(warns);
    expect(f.texts()).toEqual([]);
  });

  it('tells the user once when the same failure carries a varying number', async () => {
    let size = 4_194_304;
    const cc = engine(() => `EFBIG: ${size++} bytes, over the 4 MiB limit`);
    await cc.start();
    for (let i = 0; i < 4; i++) await cc.ask();
    expect(failures(cc.texts())).toEqual([`writing the decision log for ${PATH} failed: EFBIG: 4194304 bytes, over the 4 MiB limit; its 1 row is kept and written with the next`]);
  });

  it('tells the user again when the failure is a different one, and promises no next write at session end', async () => {
    let n = 0;
    let ending = false;
    const cc = engine(() => (ending ? 'EIO: i/o error' : n++ < 2 ? 'EACCES: permission denied' : 'ENOSPC: no space left'));
    await cc.start();
    for (let i = 0; i < 6; i++) await cc.ask();
    // The session-end flush fails anew: no write follows it.
    ending = true;
    await cc.end();
    expect(failures(cc.texts())).toEqual([
      `writing the decision log for ${PATH} failed: EACCES: permission denied; its 1 row is kept and written with the next`,
      `writing the decision log for ${PATH} failed: ENOSPC: no space left; its 3 rows are kept and written with the next`,
      `writing the decision log for ${PATH} failed: EIO: i/o error`,
    ]);
  });

  it('tells the first drop past the 2,000-row hold, and counts every row lost at session end', async () => {
    const cc = engine(() => 'EACCES: permission denied');
    await cc.start();
    for (let i = 0; i < 2_003; i++) await cc.ask();
    await cc.end();
    const shown = failures(cc.texts());
    expect(shown).toHaveLength(2);
    expect(shown[1]).toMatch(/^writing the decision log for \/logs\/handoff-compaction\/decisions\/session-1\.jsonl failed: EACCES: permission denied; its \d+ rows are kept and written with the next, and the 1 oldest held row was dropped past the 2000-row hold$/);
    const gone = lost(cc.texts());
    expect(gone).toHaveLength(1);
    const [, total, dropped] = /^(\d+) decision rows were not written to \/logs\/handoff-compaction\/decisions\/session-1\.jsonl \((\d+) of them dropped past the 2000-row hold\): EACCES: permission denied$/.exec(gone[0]!) ?? [];
    expect(Number(dropped)).toBeGreaterThanOrEqual(3);
    expect(Number(total)).toBe(2_000 + Number(dropped));
  });

  it('starts a cleared session with no loss carried over from the one before it', async () => {
    const cc = engine(() => 'EACCES: permission denied');
    await cc.start();
    for (let i = 0; i < 2_003; i++) await cc.ask();
    await cc.end('clear');
    cc.healed.on = true;
    await cc.ask();
    await cc.end();
    expect(lost(cc.texts())).toHaveLength(1);
  });
});

describe('a plugin log that cannot be written, through the adapter', () => {
  it('drops past the 2,000-row hold and writes the exact dropped count to errors.jsonl once a write succeeds', async () => {
    const failing = { on: false };
    const ok = { exitCode: 0, stdout: '', stderr: '' };
    const f = fakeEngine({
      env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000' },
      run: (argv) => (argv[3] === 'decision-log' ? ok : argv[3] === 'plugin-log' && failing.on ? { exitCode: 1, stdout: '', stderr: 'lock held by another writer\n' } : undefined),
    });
    fakes.push(f);
    const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
    const ask = async () => {
      await f.dispatch('session.compact', { trigger: 'manual', messages: [{ role: 'user', text: 'go', toolUses: [], handle: 'm0' }] }, async () => ({ messages: [] }));
      await settle();
    };
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    await settle();
    // Each manual ask offers five level rows (four debug, one info): 401 failing asks offer 2,005 rows, and the healed
    // ask's first row joins the full queue before its write succeeds, so six rows fall past the 2,000-row hold.
    failing.on = true;
    for (let i = 0; i < 401; i++) await ask();
    failing.on = false;
    await ask();
    await f.dispatch('session.end', { reason: 'other' }, async () => ({}));
    const path = join(f.home, '.local/state/handoff-compaction/logs/errors.jsonl');
    const errors = (existsSync(path) ? readFileSync(path, 'utf8') : '').split('\n').filter(Boolean).map((line) => JSON.parse(line));
    expect(errors.filter((row) => row.event === 'plugin-log-rows-dropped').map((row) => row.detail)).toEqual([{ rows: 6 }]);
  });
});

describe('a plugin log whose write never returns, through the adapter', () => {
  it('says once, on screen and in the decision log, rows that have waited a minute with no write finished', async () => {
    const hung = { on: false };
    const f = fakeEngine({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000' }, run: (argv) => (argv[3] === 'plugin-log' && hung.on ? new Promise<never>(() => {}) : undefined) });
    fakes.push(f);
    const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
    const ask = async () => {
      await f.dispatch('session.compact', { trigger: 'manual', messages: [{ role: 'user', text: 'go', toolUses: [], handle: 'm0' }] }, async () => ({ messages: [] }));
      await settle();
    };
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    await settle();
    const dir = join(f.home, '.local/state/handoff-compaction/logs');
    const stalled = () => f.texts().filter((text) => text.startsWith(`plugin log ${dir} has written nothing`));
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const t0 = Date.UTC(2026, 11, 3, 21, 36, 56);
      vi.setSystemTime(t0);
      hung.on = true;
      await ask(); // its first level row's append never returns: every later row waits behind it
      vi.setSystemTime(t0 + LEVEL_STALL_MS - 1);
      await ask();
      expect(stalled()).toEqual([]);
      vi.setSystemTime(t0 + LEVEL_STALL_MS);
      await ask();
      await ask();
    } finally {
      vi.useRealTimers();
    }
    expect(stalled()).toEqual([`plugin log ${dir} has written nothing for 60 s; 10 rows wait in memory, lost if the hooks worker ends`]);
    const decisions = join(dir, 'decisions');
    const read = () => (existsSync(decisions) ? readdirSync(decisions).filter((n) => n.endsWith('.jsonl')).flatMap((n) => readFileSync(join(decisions, n), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))) : []);
    await until(() => read().some((r) => r.event === 'plugin-log-stalled'));
    const written = read();
    expect(written.map((r) => Object.keys(r).slice(0, 2).join() + ` ${r.version}`)).toEqual(written.map(() => `ts,version ${PLUGIN_VERSION}`));
    expect(written.filter((r) => r.event === 'plugin-log-stalled').map(({ ts: _ts, version: _v, ...r }) => r), `rows of ${decisions}`).toEqual([{ event: 'plugin-log-stalled', dir, rows: 10, waitedMs: LEVEL_STALL_MS, boundMs: LEVEL_STALL_MS }]);
  });
});

describe('a log writer that never returns holds rows, never work', () => {
  it.each(['plugin-log', 'decision-log'])('%s: one write is out however many hooks run, no hook waits on it, and the rows wait under the 2,000-row hold', async (log) => {
    const stuck: { release?: () => void } = {}, written: string[] = [], ok = { exitCode: 0, stdout: '', stderr: '' };
    let hung = false, out = 0;
    const f = fakeEngine({
      env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000' },
      run: (argv, init) => {
        if (argv[3] !== 'plugin-log' && argv[3] !== 'decision-log') return undefined;
        const rows = argv[3] === 'plugin-log' ? argv.slice(10).filter((_, i) => i % 2 === 1) : (init?.stdin ?? '').split('\n').filter(Boolean);
        if (argv[3] !== log) return ok;
        out++;
        const done = () => (out--, written.push(...rows), ok);
        return hung ? (new Promise((resolve) => { stuck.release = () => resolve(done()); }) as unknown as Promise<never>) : done();
      },
    });
    fakes.push(f);
    const ask = () => f.dispatch('session.compact', { trigger: 'manual', messages: [{ role: 'user', text: 'go', toolUses: [], handle: 'm0' }] }, async () => ({ messages: [] }));
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    await until(() => out === 0);
    hung = true;
    const most: number[] = [];
    for (let i = 0; i < 2_100; i++) { await ask(); most.push(out); } // each returns though the write never does
    expect(Math.max(...most)).toBe(1);
    hung = false;
    written.length = 0;
    stuck.release!();
    await f.dispatch('session.end', { reason: 'other' }, async () => ({}));
    const events = written.map((line) => JSON.parse(line));
    if (log === 'plugin-log') expect(events.filter((r) => r.event === 'plugin-log-rows-dropped').length).toBe(1);
    else expect(lost(f.texts())).toHaveLength(1);
    expect(events.length).toBeLessThanOrEqual(2_000 + 2 * 64);
    expect(events.length).toBeGreaterThanOrEqual(2_000);
  });
});

describe('only errors reach the screen', () => {
  const A1 = 'a1b2c3d4e5';
  const ok = { exitCode: 0, stdout: '', stderr: '' };
  async function engine() {
    const failing = { on: false };
    const f = fakeEngine({
      window: 1_000_000,
      env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000' },
      run: (argv) => (argv[3] === 'decision-log' ? ok : argv[3] === 'plugin-log' && failing.on ? { exitCode: 1, stdout: '', stderr: 'lock held by another writer\n' } : undefined),
    });
    fakes.push(f);
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
    const step = async (tokens: number, agentId?: string) => {
      await f.dispatch('turn.step', { turnId: 't1', index: 0, model: 'claude-sonnet-4-5', messageCount: 4, ...(agentId ? { agentId } : {}) }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(tokens) }));
      await settle();
    };
    // An info row: a Read of the session's own transcript is a look back by hand.
    const lookByHand = async () => { await f.dispatch('tool.call', { tool: 'Read', tool_use_id: 'tu-r', file_path: '/t/session-1.jsonl' }, async () => ({ result: 'x' })); await settle(); };
    return { f, failing, step, lookByHand, settle };
  }
  const streak = (texts: string[]) => texts.filter((line) => /^plugin log .* failed 3 times in a row: lock held by another writer/.test(line));

  it('keeps info rows off the screen while the plugin log fails, and says the failing log once per streak, at its third failure', async () => {
    const { f, failing, lookByHand } = await engine();
    failing.on = true;
    await lookByHand(); await lookByHand(); await lookByHand(); await lookByHand();
    expect(streak(f.texts())).toHaveLength(1);
    failing.on = false;
    await lookByHand();
    failing.on = true;
    await lookByHand(); await lookByHand(); await lookByHand();
    expect(streak(f.texts())).toHaveLength(2);
    expect(f.texts().filter((line) => line.includes('look back by hand'))).toEqual([]);
  });

  it('keeps warnings and the mechanical landed line off the screen, and shows an error', async () => {
    const { f, step } = await engine();
    await f.dispatch('agent.spawn', { tool_use_id: 'tu-spawn', prompt: 'Brief', description: 'one', subagentType: 'general-purpose', provider: { kind: 'local' } }, async () => ({ model: 'sonnet', agentId: A1 }));
    await step(120_000, A1);
    await step(30_000, A1); // a fall no compaction of ours explains: an unseen-compaction warning
    await step(650_000); // main past its 600k ceiling, no frontier: a mechanical wake, whose landed line is info
    await f.dispatch('session.compact', { trigger: 'auto', messages: [{ role: 'user', text: 'go', toolUses: [], handle: 'm0' }] }, async () => ({ messages: [] }));
    await step(40_000);
    await step(40_000); await step(100_000); // the floor after the wake, then main's finish point: the call below compacts
    await f.dispatch('tool.call', { tool: 'mcp__handoff-compaction__handoff_compaction', tool_use_id: 'tu-h', objective: 'o', next: 'n', done: { add: ['d'] } }, async () => ({ result: 'not ours' }));
    await f.dispatch('session.compact', { trigger: 'manual', messages: [{ role: 'user', text: 'go', toolUses: [], handle: 'm1' }] }, async () => ({ messages: [] }));
    const texts = f.texts();
    expect(texts.filter((line) => /no compaction this plugin handled|mechanical wake installed/.test(line))).toEqual([]);
    expect(texts.filter((line) => line.includes('stored frontier was dropped'))).toHaveLength(1);
  });
});
