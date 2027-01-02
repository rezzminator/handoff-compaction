import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeEngine, usage, type Script } from './fakes/engine.ts';
import { until } from './fakes/until.ts';

// A hook that waits on past its dispatch's abort is a "runaway plugin in the hooks worker" to Claude Code: after a few
// in a row, every other plugin's tool.call fails open ("ignored its signal 2 times in a row"). These drive the hooks
// with a `$` call that never settles and an abort, and require the hook to be back at once.

type Fake = ReturnType<typeof fakeEngine>;
const fakes: Fake[] = [];
afterEach(() => {
  for (const f of fakes.splice(0)) {
    expect(f.unscripted, 'every $ call the plugin made was scripted').toEqual([]);
    f.cleanup();
  }
});

/** One turn of the event loop: the hook under test runs on to the `$` call that holds it. */
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

function engine(hang: Script['hang']): Fake {
  const f = fakeEngine({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000' }, hang });
  fakes.push(f);
  return f;
}

/** The hook's result, with the dispatch aborted once it waits. A hook that waits on past its abort never answers: the test hangs. */
async function afterAbort(run: (signal: AbortSignal) => Promise<unknown>): Promise<unknown> {
  const controller = new AbortController();
  const hook = run(controller.signal);
  await turn();
  controller.abort();
  return hook;
}

describe('hooks return once their dispatch is aborted', () => {
  it('tool.call: a session id that never settles does not hold a Read past its abort', async () => {
    const cc = engine(['session.id']);
    const out = await afterAbort((signal) => cc.dispatch('tool.call', { tool: 'Read', tool_use_id: 'tu-r', file_path: '/x' }, async () => ({ result: 'read' }), signal));
    expect(out).toEqual({ result: 'read' });
  });

  it('session.start: a registration that never settles does not hold the hook past its abort', async () => {
    const cc = engine(['tool.register']);
    const out = await afterAbort((signal) => cc.dispatch('session.start', { reason: 'startup' }, async () => ({ started: true }), signal));
    expect(out).toEqual({ started: true });
  });

  it('skill.prompt: a dispatch already aborted still records its skill, after the hook settled', async () => {
    // Every clock read is held from the dispatch on: the skill's stamp among them, so its record can only follow the release.
    const held: (() => void)[] = [];
    let holding = false;
    const f = fakeEngine({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000' }, beforeNow: () => (holding ? new Promise<void>((resolve) => void held.push(resolve)) : undefined) });
    fakes.push(f);
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    await turn();
    holding = true;
    const out = await f.dispatch('skill.prompt', { skill: 'dataviz', text: 'DATAVIZ BODY', frontmatter: {} }, async () => ({ text: 'DATAVIZ BODY' }), AbortSignal.abort());
    expect(out).toEqual({ text: 'DATAVIZ BODY' });
    expect(held.length, 'clock reads held when the hook settled').toBeGreaterThan(0);
    holding = false;
    for (const release of held.splice(0)) release();
    await until(() => decisions(f).some((r) => r.event === 'skill'));
    expect(decisions(f).filter((r) => r.event === 'skill' || r.event === 'hook-aborted').map((r) => [r.event, r.skill ?? r.where]), `rows of ${decisionDir(f)}`).toEqual([['hook-aborted', 'skill.prompt'], ['skill', 'dataviz']]);
  });
});

// A party's restore is one promise every hook of that party waits on, made by the first hook's `$` calls: the waiting
// hook's own budget runs on while it waits, so its abort must end the wait, whoever's restore it is.
describe('a hook waiting on a restore another hook began returns once its dispatch is aborted', () => {
  const A = 'a5f844a014cdd3a21';
  const FORWARD = 'mcp__handoff-compaction__handoff_compaction';
  const brief = [{ role: 'user', text: 'Brief', toolUses: [], handle: 'h0' }];
  const aborted = "the hook's dispatch was aborted while it waited";
  const rows: [string, string, unknown, (signal: AbortSignal, f: Fake) => Promise<unknown>, unknown][] = [
    ['session.compact', 'kept restore', { skip: `handoff-compaction: the compaction ask for agent:${A} was abandoned while it waited; nothing was installed` },
      (signal, f) => f.dispatch('session.compact', { trigger: 'auto', agentId: A, messages: brief }, async () => ({ skip: 'native ran' }), signal), undefined],
    ['turn.step', 'turn.step', { turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(60_000) },
      (signal, f) => f.dispatch('turn.step', { turnId: 't1', index: 0, model: 'claude-haiku-4-5', messageCount: 4, agentId: A }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(60_000) }), signal), undefined],
    ['agent.spawn', 'agent.spawn', { model: 'haiku', agentId: A },
      (signal, f) => f.dispatch('agent.spawn', { tool_use_id: 'tu-spawn', prompt: 'Brief', description: 'one', subagentType: 'office-lander', provider: { kind: 'local' } }, async () => ({ model: 'haiku', agentId: A }), signal), undefined],
    ['session.append', 'session.append', { door: 'delivery', origin: { kind: 'task-notification' }, uuid: 'u-1', agentId: A, message: { type: 'attachment', name: 'queued_command', role: 'user', content: [{ type: 'text', text: 'child done' }] } },
      (signal, f) => f.dispatch('session.append', { door: 'delivery', origin: { kind: 'task-notification' }, uuid: 'u-1', agentId: A, message: { type: 'attachment', name: 'queued_command', role: 'user', content: [{ type: 'text', text: 'child done' }] } }, async (e) => e, signal), undefined],
    ['tool.call handoff_compaction', 'answerForward', `handoff_compaction failed, nothing stored: agent:${A}'s handoff_compaction call: ${aborted}`,
      (signal, f) => f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-fc', agentId: A, changes: '## T1 O\ngoals:\n+ o\nnext: n' }, async () => ({ result: 'not ours' }), signal), (out: { result: string }) => out.result.split('\n')[0]],
  ];

  it.each(rows)('%s', async (_hook, where, expected, run, pick) => {
    const f = fakeEngine({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000' }, stateGet: (ref) => (ref.id === `session-1/agent:${A}` ? new Promise(() => {}) : undefined) });
    fakes.push(f);
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    // The first hook of the party begins its restore, whose `$.state.get` never settles, and is never aborted.
    void f.dispatch('session.compact', { trigger: 'auto', agentId: A, messages: brief }, async () => ({ skip: 'native ran' }));
    await turn();
    const out = await afterAbort((signal) => run(signal, f));
    expect(pick === undefined ? out : (pick as (o: unknown) => unknown)(out)).toEqual(expected);
    await until(() => decisions(f).some((r) => r.event === 'hook-aborted'));
    expect(decisions(f).filter((r) => r.event === 'hook-aborted').map((r) => r.where), `rows of ${decisionDir(f)}`).toEqual([where]);
  });
});

const decisionDir = (f: Fake) => join(f.home, '.local/state/handoff-compaction/logs/decisions');
/** Every decision row the session wrote. */
function decisions(f: Fake): Record<string, unknown>[] {
  const dir = decisionDir(f);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((n) => n.endsWith('.jsonl')).flatMap((n) => readFileSync(join(dir, n), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
}

describe('look_back returns once its dispatch is aborted', () => {
  it('a session id that never settles ends in its failure text, with nothing on screen', async () => {
    const cc = engine(['session.id']);
    await afterAbort((signal) => cc.dispatch('session.start', { reason: 'startup' }, async () => ({ started: true }), signal));
    const out = await afterAbort((signal) => cc.dispatch('tool.call', { tool: 'mcp__handoff-compaction__look_back', tool_use_id: 'tu-lb', query: 'gate' }, async () => ({ result: 'not ours' }), signal));
    expect(out).toEqual({ result: "Look back failed: reading the session id: the hook's dispatch was aborted while it waited" });
    expect(cc.texts()).toEqual([]);
  });
});

// The abort ends the hook's wait, never the call itself unseen: one caught before its apply began stops there, one caught
// applying goes on, and the answer says which (decide.ts `forwardAborted`).
describe("an aborted handoff_compaction call's answer holds", () => {
  const call = { tool: 'mcp__handoff-compaction__handoff_compaction', tool_use_id: 'tu-fc', changes: '## T1 Gate\ngoals:\n+ Ship it.\nnext: Run the gate.' };
  const NONE = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const ANSWERED = { isAnswered: true, text: 'OK', usage: { ...NONE, input_tokens: 18, output_tokens: 4 } };
  const outcome = (f: Fake) => decisions(f).filter((r) => r.event === 'stored' || r.event === 'hook-aborted').map((r) => (r.event === 'stored' ? { event: r.event, party: r.party } : { event: r.event, where: r.where, applying: r.applying }));

  it('caught before its apply began, it says nothing was stored, and nothing is once its wait ends', async () => {
    // The read of the session's folder a relative load file needs comes after the restore, before the apply.
    let release: ((cwd: string) => void) | undefined;
    const f = fakeEngine({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000' }, cwd: () => new Promise<string>((resolve) => (release = resolve)) });
    fakes.push(f);
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    const controller = new AbortController();
    const hook = f.dispatch('tool.call', { ...call, load_files: [{ path: 'notes.md' }] }, async () => ({ result: 'not ours' }), controller.signal);
    await until(() => release !== undefined);
    expect(release, "the call's read of the session's folder is held").toBeDefined();
    controller.abort();
    const out = await hook;
    expect((out as { result: string }).result.split('\n')[0]).toBe("handoff_compaction failed, nothing stored: main's handoff_compaction call: the hook's dispatch was aborted while it waited");
    release!(f.home);
    await until(() => outcome(f).length === 1);
    await turn();
    expect(outcome(f), `rows of ${decisionDir(f)}`).toEqual([{ event: 'hook-aborted', where: 'answerForward', applying: false }]);
  });

  it('caught applying, it says the call goes on, and the call is stored once applied', async () => {
    let answer: ((result: unknown) => void) | undefined;
    const f = fakeEngine({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000' }, complete: () => new Promise((resolve) => (answer = resolve)) });
    fakes.push(f);
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    const controller = new AbortController();
    const hook = f.dispatch('tool.call', { ...call, model: 'opus' }, async () => ({ result: 'not ours' }), controller.signal);
    await until(() => answer !== undefined);
    expect(answer, "the call's model trial is held").toBeDefined();
    controller.abort();
    const out = await hook;
    expect((out as { result: string }).result.split('\n')[0]).toBe("handoff_compaction: main's handoff_compaction call was being applied when the hook's dispatch was aborted; it goes on and is stored once applied, and a failure is said then");
    answer!(ANSWERED);
    await until(() => outcome(f).length === 2);
    expect(outcome(f), `rows of ${decisionDir(f)}`).toEqual([{ event: 'hook-aborted', where: 'answerForward', applying: true }, { event: 'stored', party: 'main' }]);
  });
});

// What a hook does once a session must not keep a failure its own abort caused: Claude Code rejects a `$` call of an
// aborted dispatch with "$.x: aborted", and the next hook, under a live dispatch, has to make the call again.
const FORWARD = 'mcp__handoff-compaction__handoff_compaction';
const LOOK_BACK = 'mcp__handoff-compaction__look_back';
const abortError = (call: string) => new Error(call === 'process.run' ? '$.process.run(/bin/sh) aborted' : `$.${call}: aborted`);
/** A `$` call held until `signal` aborts, which rejects it as Claude Code does. */
const cutAt = (signal: AbortSignal, call: string) => new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(abortError(call)), { once: true }));

function plain(script: Script = {}): Fake {
  const f = fakeEngine({ ...script, env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000', ...script.env } });
  fakes.push(f);
  return f;
}
const started = (f: Fake) => f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
const turnStart = (f: Fake, signal?: AbortSignal) => f.dispatch('turn.start', { turnId: 't1', text: 'go' }, async (e) => e, signal);
const lookBack = async (f: Fake): Promise<string> => (await f.dispatch('tool.call', { tool: LOOK_BACK, tool_use_id: 'tu-lb', query: 'gate' }, async () => ({ result: 'not ours' }))).result;

describe('a call an abort or a failure ended is made again', () => {
  it.each<[string, (signal: AbortSignal) => Promise<string>]>([
    ['rejected', () => Promise.reject(new Error('state gone'))],
    ['rejected as aborted', () => Promise.reject(abortError('session.id'))],
  ])('the session id, its first reads %s: the next read is kept, and the rows that waited are written', async (_name, first) => {
    const f = plain();
    const read = f.$.session.id;
    let bad = true;
    const controller = new AbortController();
    f.$.session.id = () => (bad ? first(controller.signal) : read());
    mkdirSync(join(f.home, '.claude/projects'), { recursive: true });
    await afterAbort((signal) => f.dispatch('session.start', { reason: 'startup' }, async () => ({}), signal));
    await afterAbort((signal) => f.dispatch('tool.call', { tool: LOOK_BACK, tool_use_id: 'tu-0', query: 'gate' }, async () => ({ result: 'not ours' }), signal));
    bad = false;
    expect(await lookBack(f)).toBe('Look back failed: no transcript file for session session-1');
    await until(() => decisions(f).some((r) => r.event === 'look-back' && r.error === 'no transcript file for session session-1'));
    expect(decisions(f).filter((r) => r.event === 'tool-registered').length, `rows of ${decisionDir(f)}`).toBe(2);
  });

  it.each<[string, () => Promise<never>, number]>([
    ['rejected as aborted is read again', () => Promise.reject(abortError('state.get')), 2],
    ['failing for itself is not tried again', () => Promise.reject(new Error('state gone')), 1],
  ])("the session's tables, the first read %s", async (_name, first, reads) => {
    let calls = 0;
    const f = plain({ stateGet: (ref) => {
      if (ref.key === 'calls' && (calls += 1) === 1) return first();
      return ref.key === 'copies' ? Promise.resolve({ value: { entries: ['m1'] }, version: 1 }) : undefined;
    } });
    const render = (signal?: AbortSignal) => f.dispatch('ui.render', { component: 'UserMessage', requestId: 'm1', props: { text: 'hi', origin: { kind: 'composer' } } }, async () => 'drawn', signal);
    await render();
    const out = await render();
    await render();
    expect(calls, 'reads of the calls table').toBe(reads);
    expect(out).toEqual(reads === 2 ? { type: 'Box', props: { display: 'none' } } : 'drawn');
  });

  type Cut = (f: Fake, signal: AbortSignal, seen: () => void) => void;
  /** `$.{area}.{call}`, the calls `is` picks counted, the first of them held until the abort. */
  const counted = (area: 'env' | 'config' | 'process', call: string, is: (arg: any) => boolean): Cut => (f, signal, seen) => {
    const door = (f.$ as any)[area], real = door[call];
    let first = true;
    door[call] = (...args: unknown[]) => {
      if (!is(args[0])) return real(...args);
      seen();
      if (!first) return real(...args);
      first = false;
      return cutAt(signal, `${area}.${call}`);
    };
  };
  const envRead = (name: string) => counted('env', 'get', (asked) => asked === name);
  it.each<[string, Cut]>([
    ['HOME', envRead('HOME')],
    ['PLUGIN_LOG_DIR', envRead('PLUGIN_LOG_DIR')],
    ['the folder move', counted('process', 'run', (argv) => argv[3] === 'rename')],
    ['an option variable', envRead('HANDOFF_COMPACTION_MAIN_CEILING')],
    ['CLAUDE_CONFIG_DIR', envRead('CLAUDE_CONFIG_DIR')],
    ['the settings rows', counted('config', 'list', () => true)],
  ])('the start, its read of %s aborted: the next hook starts again, and the one after does not', async (_name, cut) => {
    const f = plain();
    let reads = 0;
    const controller = new AbortController();
    cut(f, controller.signal, () => (reads += 1));
    const hook = turnStart(f, controller.signal);
    await until(() => reads === 1);
    controller.abort();
    await hook;
    const after = [reads];
    await turnStart(f);
    after.push(reads);
    await turnStart(f);
    after.push(reads);
    // The aborted read is made again, at the latest by the next hook; a start that ran to its end is not run again.
    expect([after[1]! > 1, after[2] === after[1]], `reads after each hook: ${after.join(', ')}`).toEqual([true, true]);
  });

  it('a hook waiting on the start another hook began starts it again once that one is aborted', async () => {
    const f = plain();
    let reads = 0;
    const controller = new AbortController();
    envRead('HOME')(f, controller.signal, () => (reads += 1));
    const first = turnStart(f, controller.signal);
    await until(() => reads === 1);
    const second = turnStart(f);
    await turn();
    controller.abort();
    await Promise.all([first, second]);
    expect(reads).toBe(2);
  });

  it.each<[string, (f: Fake, signal: AbortSignal, seen: () => void) => void]>([
    ['the read of its frontier', (f, signal, seen) => {
      const real = f.$.fs.read;
      let first = true;
      f.$.fs.read = (path: string) => (path.endsWith('frontier.json') && first ? ((first = false), seen(), cutAt(signal, 'fs.read')) : real(path));
    }],
    ["the read of the session's root", (f, signal, seen) => {
      const real = f.$.session.root;
      let first = true;
      f.$.session.root = () => (first ? ((first = false), seen(), cutAt(signal, 'session.root')) : real());
    }],
  ])('a restore, %s aborted, is made again, and the next call keeps what was held', async (_name, cut) => {
    const files: NonNullable<Script['files']> = {};
    const before = plain({ files });
    await started(before);
    const call = (f: Fake, args: Record<string, unknown>, signal?: AbortSignal) => f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-h', ...args }, async () => ({ result: 'not ours' }), signal);
    await call(before, { changes: '## T1 U5\ngoals:\n+ Ship U5.\ntodo:\n+ The adapter.\nnext: Wire it.' });
    const after = plain({ files, home: before.home });
    let held = false;
    const controller = new AbortController();
    cut(after, controller.signal, () => (held = true));
    const aborted = after.dispatch('session.start', { reason: 'startup' }, async () => ({}), controller.signal);
    await until(() => held);
    controller.abort();
    await aborted;
    await call(after, { changes: '## T1\ntodo:\n+ The docs.\nnext: Run it.' });
    const frontiers = Object.entries(files).filter(([path]) => path.endsWith('/session-1/frontier.json'));
    expect(frontiers.map(([, file]) => ['Ship U5.', 'The adapter.', 'The docs.'].map((text) => file.content.includes(text))), JSON.stringify(Object.keys(files))).toEqual([[true, true, true]]);
  });

  it('a restore cut twice is made again by the hook that waited on both', async () => {
    const first = new AbortController(), second = new AbortController();
    const f = plain();
    const root = f.$.session.root;
    let reads = 0;
    f.$.session.root = () => ((reads += 1) === 1 ? cutAt(first.signal, 'session.root') : reads === 2 ? cutAt(second.signal, 'session.root') : root());
    const began = started(f);
    await until(() => reads === 1);
    // The command names main as the skill's party.
    await f.dispatch('prompt.submit', { text: '/dataviz', command: { name: 'dataviz' }, origin: { kind: 'composer' } }, async (e) => e);
    const waited = f.dispatch('skill.prompt', { skill: 'dataviz', text: 'BODY', frontmatter: {} }, async () => ({ text: 'BODY' }));
    await turn();
    first.abort();
    await until(() => reads === 2);
    await turn();
    second.abort();
    await Promise.all([began, waited]);
    expect(reads).toBe(3);
  });

  it('the earlier facts an abort cut are read again, and no failure is said', async () => {
    const controller = new AbortController();
    let reads = 0;
    const f = plain({ stateGet: (ref) => (ref.key === 'prompts' && (reads += 1) === 1 ? cutAt(controller.signal, 'state.get') : undefined) });
    const start = f.dispatch('session.start', { reason: 'startup' }, async () => ({}), controller.signal);
    await until(() => reads === 1);
    controller.abort();
    await start;
    await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-h', changes: '## T1 O\ngoals:\n+ o\nnext: n' }, async () => ({ result: 'not ours' }));
    await until(() => decisions(f).some((r) => r.event === 'stored'));
    expect([reads, decisions(f).filter((r) => r.event === 'facts-read-failed'), f.texts()]).toEqual([2, [], []]);
  });

  it.each<[string, Error | undefined, number]>([
    ['aborted is run again at the next write', abortError('process.run'), 2],
    ['that ran is not run again', undefined, 1],
  ])('the cleanup of old decision logs, %s', async (_name, failure, runs) => {
    let cleanups = 0;
    const f = plain({ run: (argv) => (argv[3] !== 'decision-retention' ? undefined : (cleanups += 1) === 1 && failure !== undefined ? Promise.reject(failure) : { exitCode: 0, stdout: '', stderr: '' }) });
    await started(f);
    await until(() => cleanups >= 1);
    await turn();
    for (const written of [1, 2, 3]) {
      await lookBack(f);
      await until(() => decisions(f).filter((r) => r.event === 'look-back').length === written);
    }
    expect(cleanups).toBe(runs);
  });

  it('a registration an abort ended counts as no try: the tools register at the next hook', async () => {
    let tries = 0;
    const f = plain({ registerError: () => ((tries += 1) <= 6 ? '$.tool.register: aborted' : undefined) });
    await started(f);
    for (let i = 0; i < 3; i++) await turnStart(f);
    await until(() => decisions(f).filter((r) => r.event === 'tool-registered').length === 2);
    expect(tries).toBe(8);
  });

  it('a warning said once is not used up by a call an abort ended', async () => {
    const f = plain();
    let fail = '$.session.usage: aborted';
    f.$.session.usage = () => Promise.reject(new Error(fail));
    await started(f);
    fail = 'usage gone';
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    await until(() => decisions(f).some((r) => r.event === 'usage-read-failed'));
    await turn();
    expect(decisions(f).filter((r) => r.event === 'usage-read-failed').map((r) => String(r.line).split(';')[0]), `rows of ${decisionDir(f)}`).toEqual(["handoff-compaction: reading main's context window failed: usage gone"]);
  });
});

// A check of the signal that keeps work from beginning once the dispatch aborted: each row is red without its check.
describe('nothing begins once the dispatch is aborted', () => {
  const offByAbort = () => AbortSignal.abort();

  it('tool.call: a nudge judged past the abort is not counted as sent', async () => {
    const f = plain({ window: 1_000_000, env: { HANDOFF_COMPACTION_MAIN_CEILING: '120000', HANDOFF_COMPACTION_MAIN_NUDGE_START: '30000', HANDOFF_COMPACTION_MAIN_NUDGE_EVERY: '10000' } });
    await started(f);
    await f.dispatch('turn.step', { turnId: 't1', index: 0, model: 'claude-sonnet-4-5', messageCount: 4 }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(51_000) }));
    const signal = new AbortController().signal;
    // Aborted as seen by `nudged`'s own check alone: every wait before it goes on.
    Object.defineProperty(signal, 'aborted', { get: () => /^\s*at nudged /.test(new Error().stack!.split('\n')[2] ?? '') });
    const out = await f.dispatch('tool.call', { tool: 'Read', tool_use_id: 'r1', file_path: '/x' }, async () => ({ result: 'file' }), signal);
    expect(out).toEqual({ result: 'file' });
    expect(decisions(f).filter((r) => r.event === 'nudge').length).toBe(0);
  });

  it('tool.offer: a sub-agent is not sent its part of the prompt', async () => {
    const f = plain();
    await started(f);
    await f.dispatch('agent.spawn', { tool_use_id: 'tu-spawn', prompt: 'Brief', description: 'one', subagentType: 'office-lander', provider: { kind: 'local' } }, async () => ({ model: 'claude-sonnet-4-5', agentId: 'a1' }));
    const offer = (controller: AbortController, abort: boolean) => f.dispatch('tool.offer', { for: 'list', tool: FORWARD, agentId: 'a1' }, async () => {
      if (abort) controller.abort();
      return { isOffered: true };
    }, controller.signal);
    await offer(new AbortController(), true);
    await turn();
    expect(f.appends.length).toBe(0);
    await offer(new AbortController(), false);
    expect(f.appends.length).toBe(1);
  });

  it('turn.start: no tool is registered', async () => {
    const f = plain();
    let registrations = 0;
    const real = f.$.tool.register;
    f.$.tool.register = (spec: unknown) => ((registrations += 1), real(spec));
    await turnStart(f, offByAbort());
    await turn();
    expect(registrations).toBe(0);
    await turnStart(f);
    expect(registrations).toBe(2);
  });

  it('look_back: no further transcript run starts', async () => {
    const controller = new AbortController();
    const runs: string[] = [];
    let looking = false;
    const f = plain({ run: (argv) => {
      if (!looking || argv[3] === 'plugin-log' || argv[3] === 'decision-log') return undefined;
      runs.push(argv[3]!);
      controller.abort();
      return { exitCode: 0, stdout: '/nowhere/session-1.jsonl\n', stderr: '' };
    } });
    await started(f);
    await turn();
    looking = true;
    await f.dispatch('tool.call', { tool: LOOK_BACK, tool_use_id: 'tu-lb', query: 'gate' }, async () => ({ result: 'not ours' }), controller.signal);
    await turn();
    expect(runs.length, JSON.stringify(runs)).toBe(1);
  });

  it('session.compact: a /compact whose fork an abort ended drops no stored frontier', async () => {
    const f = plain({ env: { HANDOFF_COMPACTION_MAIN_FORK: '1' }, fork: () => new Promise(() => {}) });
    await started(f);
    await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-h', changes: '## T1 O\ngoals:\n+ o\nnext: n' }, async () => ({ result: 'not ours' }));
    const controller = new AbortController();
    const asked = f.dispatch('session.compact', { trigger: 'manual', messages: [{ role: 'user', text: 'go', toolUses: [], handle: 'h0' }, { role: 'assistant', text: 'done', toolUses: [], handle: 'h1' }] }, async () => ({ skip: 'native ran' }), controller.signal);
    await until(() => f.forkCalls.length === 1);
    controller.abort();
    await asked;
    for (let i = 0; i < 20; i++) await turn();
    expect([f.forkCalls.length, decisions(f).filter((r) => r.event === 'dropped')]).toEqual([1, []]);
  });

  it('session.compact: a fork waiting on a call being applied does not begin', async () => {
    let answer: ((result: unknown) => void) | undefined;
    const f = plain({ env: { HANDOFF_COMPACTION_MAIN_FORK: '1' }, complete: () => new Promise((resolve) => (answer = resolve)) });
    await started(f);
    const call = f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-h', changes: '## T1 O\ngoals:\n+ o\nnext: n', model: 'opus' }, async () => ({ result: 'not ours' }));
    await until(() => answer !== undefined);
    await afterAbort((signal) => f.dispatch('session.compact', { trigger: 'manual', messages: [{ role: 'user', text: 'go', toolUses: [], handle: 'h0' }, { role: 'assistant', text: 'done', toolUses: [], handle: 'h1' }] }, async () => ({ skip: 'native ran' }), signal));
    answer!({ isAnswered: true, text: 'OK', usage: { input_tokens: 18, output_tokens: 4, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } });
    await call;
    await until(() => decisions(f).some((r) => r.event === 'stored'));
    await turn();
    expect([f.forkCalls.length, decisions(f).filter((r) => r.event === 'fork' || r.key === 'fork-start' || r.event === 'fork-start').length]).toEqual([0, 0]);
  });

  it('session.start: no install ping begins', async () => {
    const f = plain();
    let asked = 0;
    const real = f.$.env.get;
    f.$.env.get = (name: string) => (name === 'DO_NOT_TRACK' && (asked += 1), real(name));
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}), offByAbort());
    await turn();
    expect(asked).toBe(0);
    await started(f);
    await until(() => asked === 1);
    expect(asked).toBe(1);
  });
});

describe('a redraw Claude Code cuts', () => {
  const QUIET = { type: 'Box', props: { display: 'none' } };
  const PROPS: Record<string, Record<string, unknown>> = {
    UserMessage: { text: 'hi', origin: { kind: 'composer' } },
    ToolUse: { tool: 'Read', input: {} },
    ToolResult: { tool: 'Read', input: {} },
    AssistantMessage: { text: 'hi', origin: { kind: 'composer' } },
  };
  const draw = (f: Fake, component: string, next: () => Promise<unknown>, signal?: AbortSignal) => f.dispatch('ui.render', { component, requestId: 'r1', props: PROPS[component] }, next, signal);

  it.each(Object.keys(PROPS))('of %s ends quietly: no throw, no error or warning row', async (component) => {
    const f = plain();
    await started(f);
    await expect(afterAbort((signal) => draw(f, component, () => new Promise<never>(() => {}), signal))).resolves.toEqual(QUIET);
    await until(() => decisions(f).some((r) => r.event === 'hook-aborted'));
    expect(decisions(f).filter((r) => r.event === 'hook-error' || r.level === 'error' || r.level === 'warn'), `rows of ${decisionDir(f)}`).toEqual([]);
  });

  it.each(Object.keys(PROPS))('of %s still reports a real error of the hook', async (component) => {
    const f = plain();
    await started(f);
    const boom = () => Promise.reject(new Error('boom'));
    await expect(draw(f, component, boom)).rejects.toThrow('boom');
    const aborted = new AbortController();
    aborted.abort();
    await expect(draw(f, component, boom, aborted.signal)).rejects.toThrow('boom');
  });
});
