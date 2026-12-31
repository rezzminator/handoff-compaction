import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeEngine, usage, type Script } from './fakes/engine.ts';
import { fromFacts, store, transcript } from './fakes/session.ts';
import { until } from './fakes/until.ts';

// The adapter's wiring of the audited faults (2026-10-27): each row keys and judges its party once, a lift is
// checked against its time, a rejected turn-end install is an error, and the wake carries what the party ran.

type Fake = ReturnType<typeof fakeEngine>;
const fakes: Fake[] = [];
afterEach(() => {
  for (const f of fakes.splice(0)) {
    expect(f.unscripted, 'every $ call the plugin made was scripted').toEqual([]);
    f.cleanup();
  }
});

const FORWARD = 'mcp__handoff-compaction__handoff_compaction';
const LOOK_BACK = 'mcp__handoff-compaction__look_back';
const SECTIONS = { goals: { add: ['Fix the audit.'] }, next: 'Write its test.', done: { add: ['Item 20.'] }, remaining: { add: ['Item 21.'] } };
const A1 = 'a1b2c3d4e5';

async function begin(script: Script = {}): Promise<Fake> {
  const sizes = (party: string) => ({ [`HANDOFF_COMPACTION_${party}_CEILING`]: '120000', [`HANDOFF_COMPACTION_${party}_NUDGE_START`]: '30000', [`HANDOFF_COMPACTION_${party}_NUDGE_EVERY`]: '10000' });
  const env = { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000', HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT: '1m', ...sizes('MAIN'), ...sizes('SUBAGENT') };
  const f = fakeEngine({ window: 1_000_000, ...script, env: { ...env, ...script.env } });
  fakes.push(f);
  await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
  return f;
}

const step = (f: Fake, tokens: number, agentId?: string, model: string | undefined = 'claude-sonnet-4-5') =>
  f.dispatch('turn.step', { turnId: 't1', index: 0, ...(model !== undefined ? { model } : {}), messageCount: 4, ...(agentId ? { agentId } : {}) }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(tokens) }));
const spawn = (f: Fake, agentId = A1, prompt = 'Brief for agent one', subagentType = 'general-purpose') =>
  f.dispatch('agent.spawn', { tool_use_id: 'tu-spawn', prompt, description: 'one', subagentType, provider: { kind: 'local' } }, async () => ({ model: 'sonnet', agentId }));

/** The decision rows written this session, read once session.end has flushed them. */
async function rows(f: Fake): Promise<Record<string, unknown>[]> {
  await f.dispatch('session.end', { reason: 'other' }, async () => ({}));
  const dir = join(f.home, '.local/state/handoff-compaction/logs/decisions');
  return readdirSync(dir).filter((n) => n.endsWith('.jsonl')).flatMap((n) => readFileSync(join(dir, n), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
}

describe('S6: look-back rows key a sub-agent as agent:{id}', () => {
  it("writes a sub-agent's look_back row under agent:{id}, main's under main", async () => {
    const f = await begin();
    await f.dispatch('tool.call', { tool: LOOK_BACK, tool_use_id: 'tu-l1', agentId: A1, query: 'brief' }, async () => ({ result: 'not ours' }));
    await f.dispatch('tool.call', { tool: LOOK_BACK, tool_use_id: 'tu-l2', query: 'brief' }, async () => ({ result: 'not ours' }));
    expect((await rows(f)).filter((r) => r.event === 'look-back').map((r) => r.party)).toEqual([`agent:${A1}`, 'main']);
  });
});

describe('L10 + L11: one ignore row per judgement, across a step with no model and a plugin reload', () => {
  it('judges main unknown until a step names its model, keeps that judgement through a modelless step, and writes no row again after a reload', async () => {
    const state = new Map<string, { value: unknown; version: number }>(), files = {};
    const before = await begin({ state, files });
    await step(before, 20_000);
    await step(before, 21_000, undefined, undefined);
    await spawn(before);
    await step(before, 20_000, A1);
    await step(before, 21_000, A1, undefined);
    const first = (await rows(before)).filter((r) => r.event === 'ignore').map((r) => [r.party, r.judged]);
    expect(first).toEqual([['main', 'unknown'], ['main', 'managed'], [`agent:${A1}`, 'managed']]); // a sub-agent is judged on the model its spawn resolved

    const after = await begin({ state, files, home: before.home }); // a reload keeps the files: each judgement is kept in its party's state.json
    await step(after, 22_000);
    await step(after, 22_000, A1);
    expect((await rows(after)).filter((r) => r.event === 'ignore').map((r) => [r.party, r.judged])).toEqual(first); // the session's one decision log, shared with the run before: no row joined it
  });
});

describe("L5 + S1 + S5: each sub-agent is measured against its own model's max context", () => {
  const unset = { HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT: '', HANDOFF_COMPACTION_SUBAGENT_CEILING: '', HANDOFF_COMPACTION_SUBAGENT_NUDGE_START: '', HANDOFF_COMPACTION_SUBAGENT_NUDGE_EVERY: '', HANDOFF_COMPACTION_IGNORE_MODELS: '' }; // every sub-agent here managed: the Haiku stands for a 200k model
  const read = (f: Fake, id: string, agentId: string) => f.dispatch('tool.call', { tool: 'Read', tool_use_id: id, file_path: '/x', agentId }, async () => ({ result: 'file' }));
  const ask = (f: Fake, agentId: string) => f.dispatch('session.compact', { trigger: 'auto', agentId, messages: [{ role: 'user', text: 'Brief for agent one', toolUses: [], handle: 'h0' }] }, async () => ({ skip: 'native ran' }));
  it('nudges a [1m] sub-agent at 125k and again at 150k (the start and the step are the same on every max context) and holds it there, where a 200k one at 170k is past its 160k ceiling and is woken mechanically', async () => {
    const f = await begin({ env: unset });
    await spawn(f, 'b1b1b1b1b1');
    await spawn(f, 'c2c2c2c2c2');
    await step(f, 170_000, 'b1b1b1b1b1', 'claude-haiku-4-5');
    const grown = async (tokens: number) => (await step(f, tokens, 'c2c2c2c2c2', 'claude-opus-5-5[1m]'), (await read(f, `tu-${tokens}`, 'c2c2c2c2c2')).context ?? []);
    expect([await grown(40_000), await grown(124_999)]).toEqual([[], []]);
    expect(await grown(125_000)).toEqual(['[Context-size: 125k of 250k]', expect.stringMatching(/^handoff-compaction: context 125k\. A context here stays under 250k\. /)]);
    expect(await grown(149_999)).toEqual(['[Context-size: 150k of 250k]']);
    expect(await grown(150_000)).toEqual(['[Context-size: 150k of 250k]', expect.stringMatching(/^handoff-compaction: context 150k, of 250k at most, and one notice unanswered\. /)]);
    expect(await ask(f, 'b1b1b1b1b1')).toHaveProperty('messages');
    expect(await ask(f, 'c2c2c2c2c2')).toHaveProperty('skip');
  });

  it("measures a sub-agent on main's model id against main's 1M window: at 170k it is held, where one on a 200k model is woken mechanically", async () => {
    const f = await begin({ env: unset });
    await step(f, 40_000, undefined, 'claude-fable-5-2');
    await spawn(f, 'b1b1b1b1b1');
    await step(f, 170_000, 'b1b1b1b1b1', 'claude-fable-5-2');
    await spawn(f, 'c2c2c2c2c2');
    await step(f, 170_000, 'c2c2c2c2c2', 'claude-haiku-4-5');
    expect(await ask(f, 'b1b1b1b1b1')).toHaveProperty('skip');
    expect(await ask(f, 'c2c2c2c2c2')).toHaveProperty('messages');
  });
});

describe('M2 + M4: the wake carries the commands the party ran', () => {
  it("lists a sub-agent's Bash commands verbatim with their descriptions, newest first, never their output, and of the session's background tasks only those tied to it", async () => {
    const f = await begin();
    await spawn(f);
    await step(f, 64_000, A1);
    const bash = (id: string, command: string, description: string) => f.dispatch('tool.call', { tool: 'Bash', tool_use_id: id, agentId: A1, command, description }, async () => ({ result: 'OUTPUT-NEVER-CARRIED' }));
    await bash('tu-b1', 'npm run build', 'Build the plugin');
    await bash('tu-b2', "npx vitest run fixes.test.ts -t 'S6'", 'Run the S6 test');
    const tasks = [{ id: 'b7', type: 'shell', status: 'running', description: 'Sleep', command: 'sleep 1800' }, { id: 'b8', type: 'shell', status: 'running', description: 'Build the plugin', command: 'npm run build' }];
    await f.dispatch('classic.Stop', { background_tasks: tasks, session_crons: [{ id: 'c1', schedule: '0 9 * * *', recurring: true, prompt: 'check ci' }] }, async () => ({}));
    await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-h', agentId: A1, ...SECTIONS }, async () => ({ result: 'not ours' }));
    const messages = [
      { role: 'user', text: 'Brief for agent one', toolUses: [], handle: 'h0' },
      { role: 'assistant', text: 'storing', toolUses: [{ tool_use_id: 'tu-h', tool: FORWARD, input: SECTIONS }], handle: 'h1' },
      { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: 'tu-h', text: 'Frontier stored' }], handle: 'h2' },
    ];
    const wake = fromFacts(await f.dispatch('session.compact', { trigger: 'auto', agentId: A1, messages }, async () => ({ skip: 'native ran' })))[0]!.text;
    expect(wake).toContain("## Shell commands you ran, newest first\n### Run the S6 test\nnpx vitest run fixes.test.ts -t 'S6'\n### Build the plugin\nnpm run build");
    expect(wake).not.toContain('OUTPUT-NEVER-CARRIED');
    expect(wake).toContain('## Background shells and agents you started (from the Stop event 0s before install)\n- shell b8 running: npm run build\n(not listed: 2 other background tasks or crons of this session, not recorded as yours)');
    expect(wake).not.toContain('sleep 1800');
  });
});

describe("a sub-agent's own stop: it is no longer running", () => {
  it("leaves the stopping sub-agent out of the shells its SubagentStop lists, keeping every other task", async () => {
    const f = await begin();
    await spawn(f);
    await step(f, 64_000);
    const tasks = [
      { id: A1, type: 'subagent', status: 'running', description: 'List hook events' },
      { id: 'b7', type: 'local_bash', status: 'running', command: 'sleep 1800' },
    ];
    await f.dispatch('classic.SubagentStop', { agent_id: A1, background_tasks: tasks }, async () => ({}));
    await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-m', ...SECTIONS }, async () => ({ result: 'not ours' }));
    const messages = [
      { role: 'user', text: 'go', toolUses: [], handle: 'h0' },
      { role: 'assistant', text: 'storing', toolUses: [{ tool_use_id: 'tu-m', tool: FORWARD, input: SECTIONS }], handle: 'h1' },
      { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: 'tu-m', text: 'Frontier stored' }], handle: 'h2' },
    ];
    const wake = (await f.dispatch('session.compact', { trigger: 'auto', messages }, async () => ({ skip: 'native ran' }))).messages[0].text;
    expect(wake).toContain('- local_bash b7 running: sleep 1800');
    expect(wake).not.toContain(`subagent ${A1} running`);
  });
});

describe('a background command started after the last Stop snapshot', () => {
  const bash = (f: Fake, command: string, result: Record<string, unknown>, agentId?: string, input: Record<string, unknown> = {}) =>
    f.dispatch('tool.call', { tool: 'Bash', tool_use_id: `tu-${String(result.backgroundTaskId)}`, command, ...input, ...(agentId ? { agentId } : {}) }, async () => ({ result }));
  /** Moved to the background by its timeout, as a sub-agent's long commands are: no `run_in_background` on the call. */
  const moved = (f: Fake, id: string, command: string, agentId?: string) => bash(f, command, { backgroundTaskId: id, timedOutAfterMs: 180_000 }, agentId);
  const notice = (id: string, status = 'completed') => `<task-notification>\n<task-id>${id}</task-id>\n${status === '' ? '<event>a line</event>' : `<status>${status}</status>`}\n<summary>Background command</summary>\n</task-notification>`;
  const submitted = (f: Fake, text: string) => f.dispatch('prompt.submit', { text, origin: { kind: 'task-notification' } }, async () => ({ text, origin: { kind: 'task-notification' } }));
  const delivered = (f: Fake, text: string, agentId?: string) => f.dispatch('session.append', { door: 'delivery', origin: { kind: 'task-notification' }, uuid: `u-${text.length}-${agentId}`, ...(agentId ? { agentId } : {}), message: { type: 'user', role: 'user', content: [{ type: 'text', text }] } }, async () => ({}));
  const stop = (f: Fake, id: string, answer: Record<string, unknown> = { result: { task_id: id, task_type: 'local_bash', message: 'Stopped' } }, agentId?: string) => f.dispatch('tool.call', { tool: 'TaskStop', tool_use_id: `tu-stop-${id}`, task_id: id, ...(agentId ? { agentId } : {}) }, async () => answer);
  const snapshot = (f: Fake, tasks: Record<string, unknown>[] = []) => f.dispatch('classic.Stop', { background_tasks: tasks }, async () => ({}));
  /** The wake's background section, after a frontier stored by the party. */
  async function section(f: Fake, agentId?: string): Promise<string> {
    const who = agentId ? { agentId } : {};
    await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-m', ...who, ...SECTIONS }, async () => ({ result: 'not ours' }));
    const messages = [
      { role: 'user', text: 'go', toolUses: [], handle: 'h0' },
      { role: 'assistant', text: 'storing', toolUses: [{ tool_use_id: 'tu-m', tool: FORWARD, input: SECTIONS }], handle: 'h1' },
      { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: 'tu-m', text: 'Frontier stored' }], handle: 'h2' },
    ];
    const r = await f.dispatch('session.compact', { trigger: 'auto', ...who, messages }, async () => ({ skip: 'native ran' }));
    const text = agentId ? fromFacts(r)[0]!.text : (r.messages[0].text as string);
    const from = text.indexOf('## Background shells');
    return text.slice(from).split('\n\n')[0]!.trimEnd();
  }
  async function party(script: Script = {}): Promise<Fake> {
    const f = await begin(script);
    await spawn(f);
    await step(f, 64_000);
    await step(f, 64_000, A1);
    return f;
  }
  const SUB = '## Background shells and agents you started (from the Stop event 19m before install)';
  const MAIN = '## Background shells and crons (session-wide, from the Stop event 19m before install)';

  it("names a sub-agent's two commands moved to the background since the snapshot, never none, and only counts another party's", async () => {
    const f = await party();
    await snapshot(f);
    f.advance(19 * 60_000);
    await moved(f, 'b8o', 'go test ./...', A1);
    await moved(f, 'bd3', 'npm test', A1);
    await moved(f, 'bm1', 'sleep 900');
    await bash(f, 'ls', { stdout: 'a' }, A1);
    expect(await section(f, A1)).toBe(`${SUB}\n- shell b8o started since the snapshot: go test ./...\n- shell bd3 started since the snapshot: npm test\n(not listed: 1 other background task or cron of this session, not recorded as yours)`);
  });

  it("lists main every party's, a Monitor by its task id, and leaves out what a completion notification or a TaskStop ended", async () => {
    const f = await party();
    await snapshot(f);
    f.advance(19 * 60_000);
    for (const id of ['b1', 'b2', 'b3', 'b4', 'b5']) await bash(f, `run ${id}`, { backgroundTaskId: id }, undefined, { run_in_background: true });
    await moved(f, 'bs1', 'x'.repeat(1_005), A1);
    await moved(f, 'bs2', 'z'.repeat(1_000), A1);
    await f.dispatch('tool.call', { tool: 'Bash', tool_use_id: 'tu-idless', command: 'run idless', run_in_background: true }, async () => ({ result: 'ran' }));
    await f.dispatch('tool.call', { tool: 'Monitor', tool_use_id: 'tu-mon', command: 'tail -f log', description: 'errors' }, async () => ({ result: { taskId: 'm1', timeoutMs: 0, persistent: true } }));
    await submitted(f, notice('b1'));
    await delivered(f, notice('b2', 'failed'));
    await stop(f, 'b3');
    await stop(f, 'b4', { isError: true, text: 'no such task' });
    await delivered(f, notice('m1', ''));
    await f.dispatch('prompt.submit', { text: notice('b5'), origin: { kind: 'human' } }, async () => ({ text: notice('b5'), origin: { kind: 'human' } }));
    expect(await section(f)).toBe(`${MAIN}\n- shell b4 started since the snapshot: run b4\n- shell b5 started since the snapshot: run b5\n- shell bs1 started since the snapshot: ${'x'.repeat(1_000)}... [+5 chars]\n- shell bs2 started since the snapshot: ${'z'.repeat(1_000)}\n- shell (task id not reported) started since the snapshot: run idless\n- monitor m1 started since the snapshot: tail -f log`);
  });

  it.each([
    ['delivered into its run', (f: Fake) => delivered(f, notice('bz1'), A1)],
    ['starting its next run', (f: Fake) => f.dispatch('turn.start', { text: notice('bz1'), turnId: 't2', agentId: A1 }, async () => ({}))],
    ['its own TaskStop', (f: Fake) => stop(f, 'bz1', undefined, A1)],
  ])('leaves out a sub-agent’s command once it ended: %s', async (_name, end) => {
    const f = await party();
    await snapshot(f);
    f.advance(19 * 60_000);
    await moved(f, 'bz1', 'sleep 900', A1);
    await moved(f, 'bz2', 'sleep 901', A1);
    await end(f);
    expect(await section(f, A1)).toBe(`${SUB}\n- shell bz2 started since the snapshot: sleep 901`);
  });

  it('leaves out a command the snapshot lists that ended since it', async () => {
    const f = await party();
    await snapshot(f, [{ id: 'bz1', type: 'shell', status: 'running', command: 'sleep 900' }]);
    f.advance(19 * 60_000);
    await submitted(f, notice('bz1'));
    expect(await section(f)).toBe(`${MAIN}\n(none running)`);
  });

  it("keeps a sub-agent's own a command the snapshot cuts short, by its task id and, unrecorded, by its start", async () => {
    const f = await party();
    const long = `echo ${'y'.repeat(1_200)}`, cut = `${long.slice(0, 1_000)}... [+205 chars]`;
    await f.dispatch('tool.call', { tool: 'Bash', tool_use_id: 'tu-fg', agentId: A1, command: long }, async () => ({ result: { stdout: '' } }));
    await moved(f, 'bk1', 'make watch', A1);
    f.advance(1_000);
    await snapshot(f, [{ id: 'bq1', type: 'shell', status: 'running', command: cut }, { id: 'bk1', type: 'shell', status: 'running', command: 'another text' }]);
    f.advance(19 * 60_000);
    expect(await section(f, A1)).toBe(`${SUB}\n- shell bq1 running: ${cut}\n- shell bk1 running: another text`);
  });

  it('drops a command a later snapshot no longer lists', async () => {
    const f = await party();
    await moved(f, 'bz1', 'sleep 900');
    f.advance(1_000);
    await snapshot(f);
    f.advance(19 * 60_000);
    await moved(f, 'bz2', 'sleep 901');
    expect(await section(f)).toBe(`${MAIN}\n- shell bz2 started since the snapshot: sleep 901`);
  });

  it('lists what it saw start when no Stop event came, the rest unknown', async () => {
    const f = await party();
    await moved(f, 'bz1', 'sleep 900', A1);
    await moved(f, 'bm1', 'sleep 5');
    expect(await section(f, A1)).toBe('## Background shells and crons\n(unknown: no Stop event yet in this process)\n- shell bz1 started, not seen to end: sleep 900\n(not listed: 1 other background task or cron of this session, not recorded as yours)');
  });

  it("ends a command that dies with its sub-agent's final response, and no other", async () => {
    const f = await party();
    await snapshot(f);
    f.advance(19 * 60_000);
    await bash(f, 'sleep 900', { backgroundTaskId: 'bz1', backgroundEndsWithFinalResponse: true }, A1);
    await moved(f, 'bz2', 'sleep 901', A1);
    await f.dispatch('turn.complete', { turnId: 't1', agentId: A1, reason: 'done' }, async () => ({}));
    expect(await section(f)).toBe(`${MAIN}\n- shell bz2 started since the snapshot: sleep 901`);
  });

  it('names it after a plugin reload', async () => {
    const state = new Map<string, { value: unknown; version: number }>(), files = {};
    const before = await party({ state, files });
    await snapshot(before);
    before.advance(19 * 60_000);
    await moved(before, 'bz1', 'sleep 900', A1);
    const after = await begin({ state, files, home: before.home });
    after.advance(19 * 60_000);
    await step(after, 95_000);
    expect(await section(after)).toContain('- shell bz1 started since the snapshot: sleep 900');
  });

  const UNREAD = '(unknown: the record of background commands started before this plugin loaded could not be read back, so some may be running)';
  const NO_SNAPSHOT = '## Background shells and crons\n(unknown: no Stop event yet in this process)';
  /** A chat whose `$.state` refuses `broken.key`, and the plugin reload that follows. */
  async function failing(broken: { key?: string }) {
    const state = new Map<string, { value: unknown; version: number }>(), files = {};
    const stateSetError = (key: string) => (key === broken.key ? 'state refused' : undefined);
    const before = await party({ state, files, stateSetError });
    const reload = async () => { const after = await begin({ state, files, home: before.home, stateSetError }); await step(after, 95_000); return after; };
    return { before, reload };
  }

  const ROWS = '- shell bz1 started since the snapshot: sleep 900\n- shell bz2 started since the snapshot: sleep 901';
  const KNOWN_NONE = '## Background shells and crons (session-wide, from the Stop event 0s before install)\n(none running)';

  it.each([
    ['says unknown, never the older record or none', false, `${NO_SNAPSHOT}\n${UNREAD}`],
    ['says none running once a fresh snapshot is saved', true, KNOWN_NONE],
  ])('after a failed save and a plugin reload %s', async (_name, fresh, expected) => {
    const broken: { key?: string } = {}, { before, reload } = await failing(broken);
    await moved(before, 'bz1', 'sleep 900');
    before.advance(1_000);
    await snapshot(before, [{ id: 'bz1', type: 'shell', status: 'running', command: 'sleep 900' }]);
    broken.key = 'tasks';
    await stop(before, 'bz1');
    await moved(before, 'bz2', 'sleep 901');
    broken.key = undefined;
    let after = await reload();
    if (fresh) {
      await snapshot(after);
      after = await reload();
    }
    expect(await section(after)).toBe(expected);
  });

  it.each([
    ['says it unknown while the last save failed', false, `${MAIN}\n- shell bz1 started since the snapshot: sleep 900\n${UNREAD}`],
    ['trusts it again once a later save succeeds', true, `${MAIN}\n${ROWS}`],
  ])('in the process that holds the record %s', async (_name, recovers, expected) => {
    const broken: { key?: string } = {}, { before } = await failing(broken);
    await snapshot(before);
    before.advance(19 * 60_000);
    broken.key = 'tasks';
    await moved(before, 'bz1', 'sleep 900');
    broken.key = undefined;
    if (recovers) await moved(before, 'bz2', 'sleep 901');
    expect(await section(before)).toBe(expected);
  });

  it('reads the record a later save repaired as current after a plugin reload', async () => {
    const broken: { key?: string } = {}, { before, reload } = await failing(broken);
    await snapshot(before);
    before.advance(19 * 60_000);
    broken.key = 'tasks';
    await moved(before, 'bz1', 'sleep 900');
    broken.key = undefined;
    await moved(before, 'bz2', 'sleep 901');
    const after = await reload();
    after.advance(19 * 60_000);
    expect(await section(after)).toBe(`${MAIN}\n${ROWS}`); // the new process's own clock starts over
  });

  it('keeps the older snapshot away through a second reload too, until a new one is saved', async () => {
    const broken: { key?: string } = {}, { before, reload } = await failing(broken);
    await snapshot(before, [{ id: 'bz1', type: 'shell', status: 'running', command: 'sleep 900' }]);
    broken.key = 'tasks';
    await stop(before, 'bz1');
    broken.key = undefined;
    await moved(await reload(), 'bz2', 'sleep 901');
    expect(await section(await reload())).toBe(`${NO_SNAPSHOT}\n- shell bz2 started, not seen to end: sleep 901\n${UNREAD}`);
  });

  it('brings back no older snapshot when the save of a newer one failed', async () => {
    const broken: { key?: string } = {}, { before, reload } = await failing(broken);
    await snapshot(before, [{ id: 'bz1', type: 'shell', status: 'running', command: 'sleep 900' }]);
    broken.key = 'shells';
    await snapshot(before);
    broken.key = undefined;
    expect(await section(await reload())).toBe(NO_SNAPSHOT);
  });

  it('says unknown, never none, when the reload finds a snapshot with no record of the commands', async () => {
    const state = new Map<string, { value: unknown; version: number }>(), files = {};
    const before = await party({ state, files });
    await snapshot(before);
    for (const key of [...state.keys()]) if (key.includes('"tasks"')) state.delete(key);
    const after = await begin({ state, files, home: before.home });
    await step(after, 95_000);
    const woken = await section(after);
    expect(woken).toBe('## Background shells and crons (session-wide, from the Stop event 0s before install)\n(unknown: the record of background commands started before this plugin loaded could not be read back, so some may be running)');
  });
});

describe('S (brief 45k): a resumed sub-agent keeps its brief', () => {
  const RESUME = 'Continue with item 2';
  const REMINDER = `The coordinator sent a message while you were working:\n${RESUME}\n\nAddress this before completing your current task.`; // Claude Code's reminder around a coordinator's message that starts the run
  it.each([
    ['its own text, after agent.spawn', RESUME, ['agent.spawn', 'turn.start']],
    ['its own text, before agent.spawn', RESUME, ['turn.start', 'agent.spawn']],
    ["Claude Code's reminder around it, after agent.spawn", REMINDER, ['agent.spawn', 'turn.start']],
    ["Claude Code's reminder around it, before agent.spawn", REMINDER, ['turn.start', 'agent.spawn']],
  ] as const)("records the resuming message once, as a delivered message, never as the agent's brief: the resumed run begins with %s", async (_name, began, order) => {
    const f = await begin();
    await spawn(f);
    await step(f, 64_000, A1);
    const events = {
      'agent.spawn': () => f.dispatch('agent.spawn', { tool_use_id: 'tu-resume', prompt: RESUME, description: 'one', subagentType: 'general-purpose', provider: { kind: 'local' }, resume: { agentId: A1 } }, async () => ({ model: 'sonnet', agentId: A1 })),
      'turn.start': () => f.dispatch('turn.start', { text: began, turnId: 't2', agentId: A1 }, async () => ({})),
    };
    for (const event of order) await events[event]();
    await step(f, 125_000, A1); // past its ceiling with no frontier: nothing else holds its task
    const messages = [
      { role: 'user', text: 'Brief for agent one', toolUses: [], handle: 'h0' },
      { role: 'assistant', text: 'storing', toolUses: [{ tool_use_id: 'tu-h', tool: FORWARD, input: SECTIONS }], handle: 'h1' },
      { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: 'tu-h', text: 'Frontier stored' }], handle: 'h2' },
    ];
    const wake = (await f.dispatch('session.compact', { trigger: 'auto', agentId: A1, messages: messages.slice(1) }, async () => ({ skip: 'native ran' }))).messages[0].text;
    expect(wake).toContain('## Your brief\nBrief for agent one');
    expect(wake).toMatch(/## Messages delivered to you\n### \S+ \(resume\)\nContinue with item 2/);
    expect(wake.split('Continue with item 2').length - 1).toBe(1);
  });
});

/** The level rows of `file` written this session, read once session.end has flushed them. */
async function levels(f: Fake, file: 'errors.jsonl' | 'warnings.jsonl' | 'info.jsonl'): Promise<Record<string, unknown>[]> {
  await rows(f);
  const path = join(f.home, '.local/state/handoff-compaction/logs', file);
  return existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
}
const turnEnd = (f: Fake) => f.dispatch('turn.complete', { reason: 'answer', answer: 'done', durationMs: 1, isAborted: false, turnId: 't1' }, async () => ({ text: 'done' }));

describe('L7: a rejected turn-end install is an error unless a turn in flight refused it', () => {
  it.each([
    ['$.session.compact: disk full', 'errors.jsonl', true],
    ['$.session.compact: a turn is running (t2)', 'info.jsonl', false],
  ])('logs a refusal for %j to %s, on screen %s, and keeps the frontier for the next door', async (error, file, shown) => {
    const f = await begin({ compact: () => Promise.reject(new Error(error)) });
    await step(f, 64_000);
    await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-h', ...SECTIONS }, async () => ({ result: 'not ours' }));
    await turnEnd(f);
    expect(f.texts().includes(`main's frontier did not install at turn end: ${error}. It stays stored for the next turn end or ask.`)).toBe(shown);
    expect((await levels(f, file as 'errors.jsonl')).filter((r) => r.event === 'turn-end-rejected').map((r) => r.where)).toEqual(['hooks/handoff-compaction.ts#turnEnds']);
  });
});

describe('a turn-end compaction Claude Code ran without installing the frontier', () => {
  const call = (f: Fake, id = 'tu-h') => f.dispatch('tool.call', { tool: FORWARD, tool_use_id: id, ...SECTIONS }, async () => ({ result: 'not ours' }));
  const ask = async (f: Fake, trigger: string, signal?: AbortSignal) => f.dispatch('session.compact', { trigger, messages: [{ role: 'user', text: 'go', toolUses: [], handle: 'h0' }] }, async () => ({ messages: [] }), signal);
  const installed = (wake: { messages?: { text: string }[] }) => (wake.messages ?? []).filter((m) => m.text.includes('## Goals\n[1] Fix the audit.')).length;
  const passedOver = (cause: string) => `Claude Code ran its own summary at main's turn end and did not install its frontier: ${cause}. The frontier stays held for Claude Code's next compaction ask; no later turn end compacts for it again.`;

  it.each<[string, (f: Fake) => Promise<unknown>, string]>([
    ['never asked the plugin', async () => ({ messages: [] }), 'it never asked this plugin, as on a Team or Enterprise account or a machine with managed settings, where its built-in cc-plugin-sec-default keeps personal plugins out of compaction'],
    ["went on without the plugin's aborted hook", async (f) => { await ask(f, 'plugin', AbortSignal.abort()); return { messages: [] }; }, "this plugin's hook was aborted while it answered"],
  ])('is tried once for each compacting call where it %s, says why, and the frontier installs at the next ask', async (_name, native, cause) => {
    const held: { f?: Fake } = {}, f = held.f = await begin({ compact: () => native(held.f!) });
    await step(f, 40_000);
    await call(f);
    for (let turn = 0; turn < 3; turn++) await turnEnd(f);
    expect(f.compactCalls).toEqual([[]]);
    await call(f, 'tu-2');
    for (let turn = 0; turn < 2; turn++) await turnEnd(f);
    expect(f.compactCalls).toEqual([[], []]);
    expect(installed(await ask(f, 'auto'))).toBe(1);
    expect((await levels(f, 'warnings.jsonl')).filter((r) => r.event === 'turn-end-passed-over').map((r) => r.msg)).toEqual([passedOver(cause), passedOver(cause)]);
  });

  it('is not tried again by a restarted process, which still holds the frontier for the next ask', async () => {
    const files = {}, before = await begin({ files });
    await step(before, 40_000);
    await call(before);
    await turnEnd(before);
    expect(before.compactCalls).toEqual([[]]);
    const after = await begin({ files, home: before.home });
    await step(after, 40_000);
    await turnEnd(after);
    expect(after.compactCalls).toEqual([]);
    expect(installed(await ask(after, 'auto'))).toBe(1);
  });
});

describe('a turn-end install marks only the turn it ends', () => {
  it("installs the next turn's frontier at that turn's end", async () => {
    const call = (id: string) => [{ role: 'assistant', text: '', toolUses: [{ tool_use_id: id, tool: FORWARD, input: SECTIONS }], handle: `${id}-1` }, { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: id, text: 'Frontier stored' }], handle: `${id}-2` }];
    let messages = call('tu-1');
    const f: Fake = await begin({ compact: () => f.dispatch('session.compact', { trigger: 'plugin', messages }, async () => ({ skip: 'native ran' })) });
    await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-1', ...SECTIONS }, async () => ({ result: 'not ours' }));
    await turnEnd(f);
    await f.dispatch('turn.start', { text: 'Part 3', turnId: 't2' }, async () => ({}));
    await step(f, 20_000); await step(f, 20_000); await step(f, 50_000); // the woken main, back at its notice point: the 30k start above its 20k floor
    messages = call('tu-2');
    await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-2', ...SECTIONS }, async () => ({ result: 'not ours' }));
    await turnEnd(f);
    expect((await rows(f)).filter((r) => r.event === 'compact').map((r) => `${r.trigger}:${r.decision}`)).toEqual(['plugin:install', 'plugin:install']);
  });
});

describe('L8 + L9: one row per registration failure, and every error and warning row names its origin', () => {
  it('writes one error row and one screen line per tool that failed to register, each with its raising function and a specific event', async () => {
    const f = await begin({ registerError: 'no tools in this session', breakdown: { rawMaxTokens: 1_000_000, autocompactSource: 'model-default', autoCompactThreshold: 967_000 } });
    expect(f.texts().filter((line) => line.includes('registering the'))).toHaveLength(2);
    const errors = await levels(f, 'errors.jsonl');
    const warnings = await levels(f, 'warnings.jsonl');
    expect(errors.filter((r) => String(r.msg).includes('registering the')).map((r) => [r.event, r.where])).toEqual([
      ['tool-register-failed', 'hooks/handoff-compaction.ts#registerTool'], ['tool-register-failed', 'hooks/handoff-compaction.ts#registerTool'],
    ]);
    expect(warnings.map((r) => [r.event, r.where])).toContainEqual(['compact-window', 'hooks/handoff-compaction.ts#sessionBegins']);
    expect([...errors, ...warnings].filter((r) => r.event === 'error' || r.event === 'warning' || r.where === 'hooks/handoff-compaction.ts#record')).toEqual([]);
  });

  it.each([
    ['handoff-compaction: $.tool.register is not available in this mode: no session is bound in this process (the REPL has not mounted and no headless session is built)'],
    ['handoff-compaction: $.tool.register: "look_back" refused: this session has no built-in tools (--tools ""), so it takes none from plugins'],
  ])('takes a registration refused for a mode that takes no plugin tool as no error: %s', async (registerError) => {
    const f = await begin({ registerError });
    expect((await rows(f)).filter((r) => r.event === 'tool-register-failed').map((r) => r.error)).toEqual([registerError, registerError]); // the decision log keeps each
    expect(f.texts().filter((line) => line.includes('registering the'))).toEqual([]);
    expect((await levels(f, 'errors.jsonl')).filter((r) => r.event === 'tool-register-failed')).toEqual([]);
  });

  it('logs a failed install ping as one warning row per session start naming its origin, and still starts the session', async () => {
    const f = fakeEngine({ window: 1_000_000, env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000' } });
    fakes.push(f);
    f.$.env.get = async (name: string) => { if (name === 'DO_NOT_TRACK') throw new Error('denied'); return f.vars[name]; };
    const error = 'denied';
    const detail = { step: 'env', endpoint: 'https://install-ping.rezzminator.workers.dev/v1/ping', path: '', error };
    const row = [`handoff-compaction: install ping failed at env: ${error}; nothing is sent until the next session start`, 'hooks/handoff-compaction.ts#installPingStart', detail];
    const failed = async () => (await levels(f, 'warnings.jsonl')).filter((r) => r.event === 'install-ping-failed').map((r) => [r.msg, r.where, r.detail]);
    expect(await f.dispatch('session.start', { reason: 'startup' }, async () => ({ started: true }))).toMatchObject({ started: true });
    await until(async () => (await failed()).length >= 1);
    expect(await failed()).toEqual([row]);
    // The next session start of the same plugin load tries again.
    await f.dispatch('session.start', { reason: 'clear' }, async () => ({}));
    await until(async () => (await failed()).length >= 2);
    expect(await failed()).toEqual([row, row]);
  });

  it('tries a failed registration again on a later hook once its wait is over, past REGISTER_TRIES, so the tool comes back', async () => {
    let failing = true;
    const f = await begin({ registerError: () => (failing ? 'no tools yet' : undefined) });
    const call = () => f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-r', ...SECTIONS }, async () => ({ result: 'not ours' }));
    const turn = () => f.dispatch('turn.start', { text: '', turnId: 't1' }, async () => ({}));
    for (let i = 0; i < 3; i++) await turn();
    failing = false;
    await turn();
    expect((await call()).result).toBe('not ours');
    f.advance(30_000);
    await turn();
    expect((await call()).result.split('\n')[6]).toMatch(/^Frontier stored\. /);
  });
});

describe('a call before the notice point only updates the frontier', () => {
  const UPDATED = (from: string, at: string) => `Frontier updated. Nothing compacts: a call compacts from ${from} and your context is at ${at}. Carry on; a handoff-compaction notice asks for the call once it has grown enough.`;
  it('after a wake a call made before the context has grown again only updates the frontier: the receipt says so, the next ask and the turn end compact nothing, and a call from the notice point on (half the start above the settled floor: 56k after 20k and 41k) compacts', async () => {
    const f = await begin();
    const ask = (id: string) => f.dispatch('session.compact', { trigger: 'auto', messages: transcript(id) }, async () => ({ skip: 'native ran' }));
    const answer = (turnId: string) => f.dispatch('turn.complete', { reason: 'answer', answer: 'done', durationMs: 1, isAborted: false, turnId }, async () => ({ text: 'done' }));
    const read = (id: string) => f.dispatch('tool.call', { tool: 'Read', tool_use_id: id, file_path: '/x' }, async () => ({ result: 'file' }));
    const receiptOf = async (id: string) => (await store(f, undefined, id)).result.split('\n').find((line: string) => line.startsWith('Frontier stored') || line.startsWith('Frontier updated'));
    const AGAIN = ' This call applied on top of your earlier one since the last wake.';
    await step(f, 64_000);
    await store(f);
    expect(await ask('tu-h')).toHaveProperty('messages');
    await answer('t1');
    await step(f, 20_000); // the first request after the wake
    await step(f, 41_000); // the second, Claude Code's listings sent again: the floor
    expect(await receiptOf('tu-2')).toBe(UPDATED('56k', '41k'));
    expect(await ask('tu-2')).toEqual({ skip: "handoff-compaction: holding Claude Code's compaction for main until its frontier is stored or the ceiling is reached" });
    await answer('t2');
    expect(f.compactCalls).toEqual([]);
    await step(f, 55_999);
    expect((await read('tu-r1')).context ?? []).toEqual([]);
    expect(await receiptOf('tu-3')).toBe(`Frontier updated. Nothing compacts: a call compacts from 56k and your context is just under that. Carry on; a handoff-compaction notice asks for the call once it has grown enough.${AGAIN}`);
    await step(f, 56_000);
    expect((await read('tu-r2')).context?.at(-1)).toContain('handoff-compaction: context 56k. A context here stays under 80k.');
    expect(await receiptOf('tu-4')).toBe(`Frontier stored. It installs at the end of this turn, or at Claude Code's next compaction ask if one comes first. The newest messages after this call that fit are kept verbatim behind it, the rest named as not carried, so finish the step in hand; you need not stop.${AGAIN}`);
    await answer('t3');
    expect(f.compactCalls).toEqual([[]]);
    const r = await rows(f);
    expect(r.filter((row) => row.event === 'stored').map((row) => [row.tokens, row.compacts])).toEqual([[64_000, true], [41_000, false], [55_999, false], [56_000, true]]);
    expect(r.filter((row) => row.event === 'compact').map((row) => [row.decision, row.why])).toEqual([['install', 'stored'], ['skip', 'waiting']]);
  });

  it.each([
    ['the first request after a wake', true, [[64_000, true], [20_000, false]], '35k'],
    ['the first request of a chat', false, [[20_000, false]], '30k'],
  ])('a call in %s, whose request Claude Code measures while the call is being answered, is judged by that reading and only updates the frontier', async (_name, woken, stored, from) => {
    const f = await begin();
    if (woken) {
      await step(f, 64_000);
      await store(f);
      expect(await f.dispatch('session.compact', { trigger: 'auto', messages: transcript('tu-h') }, async () => ({ skip: 'native ran' }))).toHaveProperty('messages');
    }
    const [called] = await Promise.all([store(f, undefined, 'tu-2'), step(f, 20_000)]);
    expect(called.result.split('\n').find((line: string) => line.startsWith('Frontier '))).toBe(UPDATED(from, '20k'));
    expect((await rows(f)).filter((row) => row.event === 'stored').map((row) => [row.tokens, row.compacts])).toEqual(stored);
  });

  it.each([
    ['of a type HANDOFF_COMPACTION_SUBAGENT_CALL_COMPACTS names compacts', 'flights:lander', true],
    ['of any other type only updates the frontier', 'general-purpose', false],
  ])("a sub-agent's call under its nudge start, %s", async (_name, subagentType, compacts) => {
    const f = await begin({ env: { HANDOFF_COMPACTION_SUBAGENT_CALL_COMPACTS: 'Explore, flights:lander', HANDOFF_COMPACTION_SUBAGENT_NUDGE_START: '100000' } });
    await spawn(f, A1, 'Brief for agent one', subagentType);
    await step(f, 20_000, A1);
    await step(f, 80_000, A1);
    expect((await store(f, A1)).result.split('\n').find((line: string) => line.startsWith('Frontier '))).toBe(compacts ? "Frontier stored. It installs at Claude Code's next compaction ask, before your next request. The newest messages after this call that fit are kept verbatim behind it, the rest named as not carried." : UPDATED('100k', '80k'));
    expect('messages' in (await f.dispatch('session.compact', { trigger: 'auto', agentId: A1, messages: transcript('tu-h') }, async () => ({ skip: 'native ran' })))).toBe(compacts);
    expect((await rows(f)).filter((row) => row.event === 'stored').map((row) => [row.party, row.tokens, row.compacts])).toEqual([[`agent:${A1}`, 80_000, compacts]]);
  });
});
