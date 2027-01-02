// The adapter's turn.step hook giving main's requests the asked model, never a sub-agent's but a fork of main's switch,
// only once a trial request naming it was answered, only from the first request after a compaction of main known before
// it, across a plugin restart, and until Claude Code names another.
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type ModelSwitch, SWITCH_RESTORE_WAIT_MS } from '../plugins/handoff-compaction/src/model-switch.ts';
import { IGNORED_CALL } from '../plugins/handoff-compaction/src/decide.ts';
import { fakeEngine, type Script } from './fakes/engine.ts';
import { level, rows, transcript } from './fakes/session.ts';
import { firstPastBound, latch, manualClock, slowRestore, until } from './fakes/until.ts';

import { SONNET, OPUS, row, active, ANSWERED, NOT_FOUND, TIMED_OUT, REFUSED } from './fakes/model-switch.ts';

type Fake = ReturnType<typeof fakeEngine>;
const fakes: Fake[] = [];
afterEach(() => {
  for (const f of fakes.splice(0)) {
    expect(f.unscripted, 'every $ call the plugin made was scripted').toEqual([]);
    f.cleanup();
  }
});

describe("the turn.step hook gives main's requests the asked model", () => {
  const FORWARD = 'mcp__handoff-compaction__handoff_compaction';
  const A1 = 'a1b2c3d4e5';
  /** The one trial request the switch makes, as `$.model.complete` received it. */
  const TRIAL = { model: 'opus', prompt: 'Reply with the single word OK.', maxTokens: 4, timeoutMs: 30_000 };
  /** A plugin started with the session, or (`started` false) reloaded within it, so main's next request is the first hook it sees. */
  async function begin(script: Script = {}, started = true): Promise<Fake> {
    const env = { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000', HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT: '1m', HANDOFF_COMPACTION_MAIN_CEILING: '120000', HANDOFF_COMPACTION_MAIN_NUDGE_START: '30000', HANDOFF_COMPACTION_MAIN_NUDGE_EVERY: '10000' };
    const f = fakeEngine({ window: 1_000_000, ...script, env: { ...env, ...script.env } });
    fakes.push(f);
    if (started) await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    return f;
  }
  /** One request of main's, or of agent `agentId`, named `given` by Claude Code, read at `tokens` and answered by `answered`: what the hook handed beneath it joins `sent`. */
  const step = (f: Fake, sent: string[], given: string, answered: string, agentId?: string, tokens = 20_000) =>
    f.dispatch('turn.step', { turnId: 't1', index: 0, model: given, messageCount: 4, ...(agentId ? { agentId } : {}) }, async (x: { model: string }) => (sent.push(x.model), { turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', usage: { input_tokens: tokens, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, model: answered } }));
  /** Main's handoff_compaction call asking for opus: the lines of its result about the model. */
  const askOpus = async (f: Fake): Promise<string[]> => String((await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-m', changes: '## T1 Gate\ngoals:\n+ Ship it.\nnext: Run the gate.', model: 'opus' }, async () => ({ result: 'not ours' }))).result).split('\n').filter((line) => line.startsWith('model opus:'));

  /** A /compact typed in main: Claude Code's own summary, answered by `answer`. */
  const typedCompact = (f: Fake, answer: unknown) => f.dispatch('session.compact', { trigger: 'manual', messages: transcript() }, async () => answer);
  /** An ask past main's ceiling whose wake and mechanical wake both throw: Claude Code's own summary, answered by `answer`. */
  const failedCompact = async (f: Fake, sent: string[], answer: unknown) => {
    await step(f, sent, SONNET, SONNET, undefined, 125_000);
    await f.dispatch('session.compact', { trigger: 'auto', messages: [{ role: 'user', get text(): string { throw new Error('unreadable message'); }, toolUses: [] }] }, async () => answer);
  };
  const switchRows = async (f: Fake) => (await level(f, 'debug')).filter((r) => r.event === 'model-switch').map((r) => r.detail as Record<string, unknown>);
  const spawnAgent = (f: Fake, agentId: string, fork: boolean, parentAgentId?: string) => f.dispatch('agent.spawn', { tool_use_id: `tu-${agentId}`, prompt: 'Brief', description: 'one', subagentType: fork ? 'fork' : 'general-purpose', provider: { kind: 'local' }, parentModel: SONNET, background: false, fork, ...(parentAgentId !== undefined ? { parentAgentId } : {}) }, async () => ({ model: SONNET, agentId }));

  it.each<[string, string, string]>([
    ['a /model pick ends the switch, even of the model it started from', 'Set model to \u001b[1mFable 5.2\u001b[22m and saved as your default for new sessions', SONNET],
    ['a /model the user cancelled changes nothing', 'Kept model as Fable 5.2', 'opus'],
  ])('%s', async (_name, stdout, next) => {
    const sent: string[] = [], f = await begin({ complete: async () => ANSWERED });
    await askOpus(f); await typedCompact(f, { messages: transcript() });
    await step(f, sent, SONNET, OPUS);
    await f.dispatch('session.append', { door: 'command', origin: { kind: 'composer' }, uuid: 'u-model', message: { type: 'user', role: 'user', content: [{ type: 'text', text: `<local-command-stdout>${stdout}</local-command-stdout>` }] } }, async (e: unknown) => e);
    await step(f, sent, SONNET, SONNET);
    expect(sent).toEqual(['opus', next]);
  });

  it("waits for main's next compaction known before its request, gives a sub-agent its own, keeps the switch across a plugin reload, restored before main's first request, and ends it when Claude Code names another", async () => {
    const files: NonNullable<Script['files']> = {}, sent: string[] = [];
    const f = await begin({ files, complete: async () => ANSWERED });
    await step(f, sent, SONNET, SONNET);
    expect(await askOpus(f)).toEqual([`model opus: you continue on it from the first request after this compaction.`]);
    expect(f.completeCalls).toEqual([TRIAL]);
    await step(f, sent, SONNET, SONNET); // before the compaction the call makes, main stays on the model its cache holds
    expect(await typedCompact(f, { messages: transcript() })).toEqual({ messages: transcript() });
    await spawnAgent(f, A1, false);
    await step(f, sent, SONNET, OPUS);
    await step(f, sent, SONNET, SONNET, A1);
    expect(sent).toEqual([SONNET, SONNET, 'opus', SONNET]);
    expect(f.texts()).toEqual(["/compact ran Claude Code's own summary; main's stored frontier was dropped.", `main switches to opus from this request; Claude Code's header and /model still show ${SONNET}.`]);
    expect(JSON.parse(files[join(f.home, '.local/state/handoff-compaction', basename(f.home), 'session-1', 'state.json')]!.content).modelSwitch).toEqual({ active: { model: 'opus', from: SONNET, took: true, answered: OPUS } });
    const after = await begin({ files, home: f.home }, false), again: string[] = [];
    await step(after, again, SONNET, OPUS); // waits for the kept switch's restore: never the header's model in between
    await step(after, again, SONNET, OPUS);
    await step(after, again, 'claude-haiku-5-5', 'claude-haiku-5-5');
    await step(after, again, 'claude-haiku-5-5', 'claude-haiku-5-5');
    expect(again).toEqual(['opus', 'opus', 'claude-haiku-5-5', 'claude-haiku-5-5']);
    expect(after.texts()).toEqual(['the switch to opus ended: Claude Code now gives main claude-haiku-5-5.']);
  });

  it("records the model answering main when a switch begins over one that took, and says main is back, not that it stays, when Claude Code's own model answers the new one", async () => {
    const sent: string[] = [], files: NonNullable<Script['files']> = {};
    const f = await begin({ files, complete: async () => ANSWERED });
    await askOpus(f); await typedCompact(f, { messages: transcript() });
    await step(f, sent, SONNET, OPUS);
    const fable = String((await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-f', changes: '## T1 Gate\ngoals:\n+ Ship it.\nnext: Run the gate.', model: 'fable' }, async () => ({ result: 'not ours' }))).result).split('\n').filter((line) => line.startsWith('model fable:'));
    expect(fable).toEqual(['model fable: you continue on it from the first request after this compaction.']);
    await typedCompact(f, { messages: transcript() });
    await step(f, sent, SONNET, SONNET);
    expect(sent).toEqual(['opus', 'fable']);
    expect(f.texts().slice(-1)).toEqual([`main is back on ${SONNET}: the switch to ${OPUS} ended.`]);
    expect((await switchRows(f)).filter((d) => d.phase === 'ended' || d.phase === 'begin').slice(1).map(({ ts: _ts, version: _v, event: _e, party: _p, where: _w, ...d }) => d)).toEqual([{ phase: 'begin', asked: 'fable', from: SONNET, was: OPUS }, { phase: 'ended', reason: 'asked-back', asked: 'fable', from: SONNET, given: SONNET }]);
  });

  it.each<[string, string, (f: Fake, sent: string[]) => Promise<unknown>, number, Record<string, unknown>]>([
    ['a /compact whose summary stands', 'opus', (f) => typedCompact(f, { messages: transcript() }), 20_000, { phase: 'armed', asked: 'opus', where: 'compactAsk' }],
    ['a /compact whose summary was skipped', SONNET, (f) => typedCompact(f, { skip: 'cancelled' }), 20_000, { phase: 'passed', asked: 'opus', why: 'skipped', where: 'compactAsk' }],
    ["Claude Code's summary after both wakes failed, standing", 'opus', (f, sent) => failedCompact(f, sent, { messages: transcript() }), 20_000, { phase: 'armed', asked: 'opus', where: 'compactFailed' }],
    ["Claude Code's summary after both wakes failed, skipped", SONNET, (f, sent) => failedCompact(f, sent, { skip: 'cancelled' }), 125_000, { phase: 'passed', asked: 'opus', why: 'skipped', where: 'compactFailed' }],
    ['a fall seen only at the request after it', SONNET, async (f, sent) => (await step(f, sent, SONNET, SONNET, undefined, 90_000), step(f, sent, SONNET, SONNET, undefined, 20_000)), 20_000, { phase: 'passed', asked: 'opus', why: 'seen-late', where: 'readStep' }],
  ])("a waiting switch at %s: main's next request goes out on %s", async (_, model, compaction, reading, logged) => {
    const sent: string[] = [];
    const f = await begin({ complete: async () => ANSWERED, env: { HANDOFF_COMPACTION_DEBUG: '1' } });
    await step(f, sent, SONNET, SONNET);
    await askOpus(f);
    await compaction(f, sent);
    sent.length = 0;
    await step(f, sent, SONNET, model === 'opus' ? OPUS : SONNET, undefined, reading);
    expect(sent).toEqual([model]);
    expect((await switchRows(f)).filter((d) => d.phase === logged.phase).map(({ ts: _ts, version: _v, event: _e, party: _p, ...d }) => d)).toEqual([logged]);
  });

  const keptAt = (f: Fake) => join(f.home, '.local/state/handoff-compaction', basename(f.home), 'session-1', 'state.json');
  it.each<[string, Script['stateGet'], string[], string, string, string, Record<string, unknown>]>([
    ['fails to read its facts goes out on the switch its files still restored, as every later one does, the failure said once', (ref) => (ref.key === 'prompts' ? Promise.reject(new Error('state store gone')) : undefined), ['opus', 'opus'], 'errors', 'facts-read-failed', 'reading the facts recorded for main failed: state store gone; its wake carries what this process records', { party: 'main', error: 'state store gone' }],
  ])("main's first request after a reload whose restore %s", async (_, stateGet, models, file, event, msg, detail) => {
    const files: NonNullable<Script['files']> = {}, after = await begin({ files, stateGet }, false), sent: string[] = [];
    files[join(after.home, '.local/state/handoff-compaction', basename(after.home), 'session-1', 'state.json')] = { content: JSON.stringify({ modelSwitch: { active: { model: 'opus', from: SONNET, took: true } } }) };
    for (const model of models) await step(after, sent, SONNET, model === 'opus' ? OPUS : SONNET);
    expect(sent).toEqual(models);
    expect((await level(after, file)).filter((r) => r.event === event).map((r) => [r.msg, r.detail])).toEqual([[msg, detail]]);
  });

  it("spends a kept arm once main's first request after a reload went out unswitched past the restore's bound: the request after the restore lands stays on Claude Code's model", async () => {
    const files: NonNullable<Script['files']> = {}, sent: string[] = [], clock = manualClock(), restore = latch();
    const after = await begin({ files, after: clock.after, stateGet: (ref) => (ref.key === 'prompts' ? restore.promise : undefined) }, false), kept = keptAt(after);
    files[kept] = { content: JSON.stringify({ modelSwitch: { pending: { model: 'opus', from: SONNET, armed: true } } }) };
    await firstPastBound(clock, SWITCH_RESTORE_WAIT_MS, sent, step(after, sent, SONNET, SONNET), restore);
    await until(() => !files[kept]!.content.includes('armed'));
    await step(after, sent, SONNET, SONNET);
    expect(sent).toEqual([SONNET, SONNET]);
    expect(JSON.parse(files[kept]!.content).modelSwitch, kept).toEqual({ pending: { model: 'opus', from: SONNET } });
  });

  it("keeps main on Claude Code's model once its first request after a reload went out unswitched past the restore's bound: an active switch waits again for main's next compaction, said once", async () => {
    const files: NonNullable<Script['files']> = {}, sent: string[] = [], clock = manualClock(), restore = latch();
    const after = await begin({ files, after: clock.after, stateGet: slowRestore(restore.promise), complete: async () => ANSWERED }, false), kept = keptAt(after);
    files[kept] = { content: JSON.stringify({ modelSwitch: { active: { model: 'opus', from: SONNET, took: true } } }) };
    await firstPastBound(clock, SWITCH_RESTORE_WAIT_MS, sent, step(after, sent, SONNET, SONNET), restore);
    await until(() => !files[kept]!.content.includes('active'));
    await step(after, sent, SONNET, SONNET);
    expect(JSON.parse(files[kept]!.content).modelSwitch, kept).toEqual({ pending: { model: 'opus', from: SONNET } });
    expect((await level(after, 'warnings')).filter((r) => r.event === 'model-switch').map((r) => r.msg)).toEqual([
      `main's request goes out on ${SONNET}, unswitched: restoring what main kept did not finish within 2 s.`,
      `the switch to opus waits for main's next compaction: a request went out on ${SONNET} while restoring what main kept ran past 2 s.`,
    ]);
    await typedCompact(after, { messages: transcript() });
    await step(after, sent, SONNET, OPUS);
    expect(sent).toEqual([SONNET, SONNET, 'opus']);
  });

  it("waits for a restore still running past its bound once: later requests, main's and a fork's, go out as named at once, said by the first alone, and the fork's follow ends once it lands", async () => {
    const files: NonNullable<Script['files']> = {}, sent: string[] = [], clock = manualClock(), restore = latch();
    const after = await begin({ files, after: clock.after, stateGet: slowRestore(restore.promise) }, false), kept = keptAt(after);
    files[kept] = { content: JSON.stringify({ modelSwitch: { active: { model: 'opus', from: SONNET, took: true }, forks: { f1: { model: 'opus', from: SONNET }, f2: { model: 'opus', from: SONNET } } } }) };
    const first = step(after, sent, SONNET, SONNET); // its hook awaits main's restore after the request too, so the next ones start while it runs
    await firstPastBound(clock, SWITCH_RESTORE_WAIT_MS, sent);
    const second = step(after, sent, SONNET, SONNET, 'f1');
    await until(() => sent.length === 2);
    const third = step(after, sent, SONNET, SONNET);
    await until(() => sent.length === 3);
    restore.release();
    await Promise.all([first, second, third]);
    await until(() => !files[kept]!.content.includes('active'));
    await step(after, sent, SONNET, OPUS, 'f2');
    expect(sent).toEqual([SONNET, SONNET, SONNET, 'opus']);
    expect(JSON.parse(files[kept]!.content).modelSwitch, kept).toEqual({ pending: { model: 'opus', from: SONNET }, forks: { f2: { model: 'opus', from: SONNET } } });
    expect((await level(after, 'warnings')).filter((r) => r.event === 'model-switch').map((r) => r.msg)).toEqual([
      `main's request goes out on ${SONNET}, unswitched: restoring what main kept did not finish within 2 s.`,
      `the switch to opus waits for main's next compaction: a request went out on ${SONNET} while restoring what main kept ran past 2 s.`,
    ]);
    expect((await switchRows(after)).filter((d) => d.phase === 'unfollow').map(({ ts: _ts, version: _v, ...d }) => d)).toEqual([{ event: 'model-switch', party: 'agent:f1', phase: 'unfollow', asked: 'opus', from: SONNET, why: 'unrestored', where: 'turn.step' }]);
  });

  it("arms nothing at the plugin's own install whose hook was aborted before it handed the wake back: main's next request stays on Claude Code's model", async () => {
    const sent: string[] = [], stop = new AbortController(), written: string[] = [];
    let installing = false; // state.json is written at every hook: the abort lands at the install's own write of it
    const f = await begin({ complete: async () => ANSWERED, env: { HANDOFF_COMPACTION_DEBUG: '1' }, writeError: (path) => void (installing && !stop.signal.aborted && (written.push(path), path.includes('/state.json') && stop.abort())) });
    await step(f, sent, SONNET, SONNET, undefined, 64_000);
    await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-m', changes: '## T1 Gate\ngoals:\n+ Ship it.\ntodo:\n+ Tag it.\nnext: Run the gate.', model: 'opus' }, async () => ({ result: 'not ours' })); // a list item, so the install writes state.json (its rounds), where the abort lands
    installing = true;
    await f.dispatch('session.compact', { trigger: 'auto', messages: transcript('tu-m') }, async () => ({ skip: 'native ran' }), stop.signal);
    await step(f, sent, SONNET, SONNET);
    expect([stop.signal.aborted, written.map((path) => path.replace(/\/state\.json\.tmp-.*$/, '/state.json.tmp-'))], written.join('\n')).toEqual([true, [join(f.home, '.local/state/handoff-compaction', basename(f.home), 'session-1', 'state.json.tmp-')]]);
    expect(sent).toEqual([SONNET, SONNET]);
    expect((await switchRows(f)).filter((d) => d.phase === 'armed' || d.phase === 'passed').map(({ ts: _ts, version: _v, event: _e, party: _p, ...d }) => d)).toEqual([{ phase: 'passed', asked: 'opus', why: 'aborted', where: 'compactAsk' }]);
  });

  it("gives a fork of main spawned while its switch is active the switched model for its whole life, and its forks too; a fork spawned while the switch waits, and any other agent, keep theirs", async () => {
    const sent: string[] = [];
    const f = await begin({ complete: async () => ANSWERED, env: { HANDOFF_COMPACTION_DEBUG: '1' } });
    await step(f, sent, SONNET, SONNET, undefined, 64_000);
    await askOpus(f);
    await spawnAgent(f, 'p1', true); // the switch only waits: its context is cached on Claude Code's model
    await f.dispatch('session.compact', { trigger: 'auto', messages: transcript('tu-m') }, async () => ({ skip: 'native ran' }));
    await step(f, sent, SONNET, OPUS);
    await spawnAgent(f, 'f1', true);
    await spawnAgent(f, A1, false);
    await step(f, sent, SONNET, SONNET, 'f1'); // a fork's answer by from never ends main's switch
    await spawnAgent(f, 'f2', true, 'f1');
    await step(f, sent, SONNET, OPUS, 'f2');
    await step(f, sent, SONNET, SONNET, A1);
    await step(f, sent, SONNET, SONNET, 'p1');
    await step(f, sent, SONNET, OPUS);
    expect(sent).toEqual([SONNET, 'opus', 'opus', 'opus', SONNET, SONNET, 'opus']);
    expect((await switchRows(f)).filter((d) => d.phase === 'follow' || d.phase === 'ended').map(({ ts: _ts, version: _v, ...d }) => d)).toEqual([
      { event: 'model-switch', party: 'agent:f1', phase: 'follow', asked: 'opus', from: SONNET, parent: 'main', where: 'agent.spawn' },
      { event: 'model-switch', party: 'agent:f2', phase: 'follow', asked: 'opus', from: SONNET, parent: 'f1', where: 'agent.spawn' },
    ]);
  });

  it.each<[string, boolean]>([
    ['a plugin reload while it still runs', false],
    ['a restart, then a resume of the fork', true],
  ])("keeps a followed fork on the switched model across %s, read from main's kept switch once main's restore settled", async (_, restart) => {
    const files: NonNullable<Script['files']> = {}, sent: string[] = [];
    const f = await begin({ files, complete: async () => ANSWERED });
    await step(f, sent, SONNET, SONNET, undefined, 64_000);
    await askOpus(f);
    await f.dispatch('session.compact', { trigger: 'auto', messages: transcript('tu-m') }, async () => ({ skip: 'native ran' }));
    await step(f, sent, SONNET, OPUS);
    await spawnAgent(f, 'f1', true);
    await step(f, sent, SONNET, OPUS, 'f1');
    await until(() => files[keptAt(f)]?.content.includes('f1') === true);
    const after = await begin({ files, home: f.home }, false), again: string[] = [];
    if (restart) {
      await after.dispatch('session.start', { reason: 'resume' }, async () => ({}));
      await after.dispatch('agent.spawn', { tool_use_id: 'tu-r', prompt: 'Go on', description: 'one', subagentType: 'fork', provider: { kind: 'local' }, parentModel: SONNET, background: false, fork: true, resume: { agentId: 'f1' } }, async () => ({ model: SONNET, agentId: 'f1' }));
    }
    await step(after, again, SONNET, OPUS, 'f1');
    expect([sent, again]).toEqual([[SONNET, 'opus', 'opus'], ['opus']]);
  });

  const FOLLOWED: ModelSwitch = { active: { model: 'opus', from: SONNET, took: true, answered: OPUS }, forks: { f1: { model: 'opus', from: SONNET } } };
  it.each<[string, boolean, boolean, string[], ModelSwitch]>([
    ['not begun', false, false, ['opus', 'opus'], FOLLOWED],
    ["still running at the fork's first request", true, false, ['opus', 'opus'], FOLLOWED],
    ["past its bound, main's own request gone out unswitched: the fork follows nothing", true, true, [SONNET, SONNET, SONNET], { pending: { model: 'opus', from: SONNET } }],
  ])("takes the follow of a fork spawned after a plugin reload as the restore of main's kept switch lands, that restore %s", async (_, held, mainFirst, expected, keptAfter) => {
    const files: NonNullable<Script['files']> = {}, sent: string[] = [], clock = manualClock(), restore = latch();
    const after = await begin({ files, after: clock.after, ...(held ? { stateGet: slowRestore(restore.promise) } : {}) }, false), kept = keptAt(after);
    files[kept] = { content: JSON.stringify({ modelSwitch: { active: { model: 'opus', from: SONNET, took: true } } }) };
    const first = mainFirst ? step(after, sent, SONNET, SONNET) : undefined; // past the bound it goes out as named, its hook still awaiting main's restore
    if (mainFirst) await firstPastBound(clock, SWITCH_RESTORE_WAIT_MS, sent);
    const spawned = spawnAgent(after, 'f1', true); // a spawn can be the first hook after a reload: main's kept switch is not restored yet
    const asked = held && !mainFirst ? step(after, sent, SONNET, OPUS, 'f1') : undefined; // the fork's first request waits on the restore, within its bound
    if (asked) await until(() => clock.waiting(SWITCH_RESTORE_WAIT_MS));
    restore.release();
    await Promise.all([spawned, first, asked]);
    if (mainFirst) await until(() => !files[kept]!.content.includes('active'));
    if (asked === undefined) await step(after, sent, SONNET, mainFirst ? SONNET : OPUS, 'f1');
    await step(after, sent, SONNET, mainFirst ? SONNET : OPUS);
    if (!mainFirst) await until(() => files[kept]!.content.includes('f1'));
    expect([sent, JSON.parse(files[kept]!.content).modelSwitch], kept).toEqual([expected, keptAfter]);
  });

  it.each<[string, Record<string, unknown>, boolean]>([
    ['an agent seen spawning has nothing kept of its own: its first request does not wait on its files', {}, false],
    ['a resumed one may: its first request waits for them', { resume: 'a1' }, true],
  ])('%s', async (_name, extra, waits) => {
    const sent: string[] = [], clock = manualClock(), restore = latch();
    let restoring = false;
    const after = await begin({ after: clock.after, stateGet: (ref) => (ref.key === 'prompts' && ref.id?.endsWith(`/agent:${A1}`) === true ? ((restoring = true), restore.promise) : undefined) }, false);
    const spawned = after.dispatch('agent.spawn', { tool_use_id: 'tu-s', prompt: 'Brief', description: 'one', subagentType: 'general-purpose', provider: { kind: 'local' }, parentModel: SONNET, background: true, fork: false, ...extra }, async () => ({ model: SONNET, agentId: A1 }));
    await until(() => restoring);
    const first = step(after, sent, SONNET, SONNET, A1);
    await until(() => (waits ? clock.waiting(SWITCH_RESTORE_WAIT_MS) : sent.length === 1));
    expect([sent.length, clock.waiting(SWITCH_RESTORE_WAIT_MS)]).toEqual(waits ? [0, true] : [1, false]);
    restore.release();
    await Promise.all([spawned, first]);
    expect(sent).toEqual([SONNET]);
  });

  const follows = (id: string): ModelSwitch => ({ forks: { [id]: { model: 'opus', from: SONNET } } });
  it.each<[string, ModelSwitch | undefined, string | undefined, string[]]>([
    ["main's, with no switch kept", undefined, undefined, []],
    ["a sub-agent's, with no switch kept", undefined, A1, []],
    ["a sub-agent's, only another fork following", follows('other'), A1, []],
    ["a sub-agent's that follows one", follows(A1), A1, [`agent ${A1}'s request goes out on ${SONNET}, unswitched: restoring what main and agent ${A1} kept did not finish within 2 s.`]],
  ])('warns of a request gone out past the bound only when a switch or follow turns out to exist: %s', async (_name, modelSwitch, agentId, warnings) => {
    const files: NonNullable<Script['files']> = {}, sent: string[] = [], clock = manualClock(), restore = latch();
    const after = await begin({ files, after: clock.after, stateGet: slowRestore(restore.promise) }, false);
    if (modelSwitch !== undefined) files[keptAt(after)] = { content: JSON.stringify({ modelSwitch }) };
    await firstPastBound(clock, SWITCH_RESTORE_WAIT_MS, sent, step(after, sent, SONNET, SONNET, agentId), restore);
    expect(sent).toEqual([SONNET]);
    expect((await level(after, 'debug')).filter((r) => r.event === 'restore-past-bound')).toHaveLength(1);
    expect((await level(after, 'warnings')).filter((r) => r.event === 'model-switch').map((r) => r.msg)).toEqual(warnings);
  });

  it.each<[string, () => Promise<unknown>, string, string]>([
    ['an API error', async () => NOT_FOUND, 'model_not_found, status 404', 'api-error'],
    ['a refusal', async () => { throw new Error(REFUSED('opus')); }, 'model "opus" is not in this organization\'s allowlist', 'rejected'],
    ['no answer within its limit', async () => TIMED_OUT, 'no answer within 30 s', 'aborted'],
  ])("a name whose trial got %s switches nothing: main's next request goes out as Claude Code named it", async (_, answer, why, outcome) => {
    const sent: string[] = [];
    const f: Fake = await begin({ complete: async () => (f.advance(190), answer()) });
    await step(f, sent, SONNET, SONNET);
    expect(await askOpus(f)).toEqual([`model opus: not taken (${why}); you stay on ${SONNET}.`]);
    await step(f, sent, SONNET, SONNET);
    expect([sent, f.completeCalls, f.texts()]).toEqual([[SONNET, SONNET], [TRIAL], [`main stays on ${SONNET}: a trial request naming opus was not answered (${why}).`]]);
    expect((await rows(f)).filter((r) => r.event === 'model-switch').map(({ ts: _ts, version: _v, ...r }) => r)).toEqual([{ ...row('tried', { asked: 'opus', outcome, why, ms: 190 }), where: 'applyForward' }]);
  });

  it("gives main the asked model from its first request after the plugin's own install when the call compacts, and not before", async () => {
    const sent: string[] = [];
    const f = await begin({ complete: async () => ANSWERED, env: { HANDOFF_COMPACTION_DEBUG: '1' } });
    await step(f, sent, SONNET, SONNET, undefined, 64_000);
    expect(await askOpus(f)).toEqual(['model opus: you continue on it from the first request after this compaction.']);
    await step(f, sent, SONNET, SONNET, undefined, 66_000);
    const said = `You are powered by the model named Sonnet 5.5. The exact model ID is ${SONNET}.`, cutoff = ' Assistant knowledge cutoff is June 2026.', identity = async (agentId?: string) => [(await f.dispatch('prompt.section', { name: 'env_info_simple', text: `Platform: darwin\n\n${said}${cutoff}` }, async (e: { text: string }) => ({ text: e.text }))).text, (await f.dispatch('prompt.attachment', { type: 'model', text: `${said}${cutoff}`, origin: { kind: 'engine' }, ...(agentId ? { agentId } : {}) }, async (e: { text: string }) => ({ text: e.text }))).text];
    expect(await identity()).toEqual([`Platform: darwin\n\n${said}${cutoff}`, `${said}${cutoff}`]);
    await f.dispatch('session.compact', { trigger: 'auto', messages: transcript('tu-m') }, async () => ({ skip: 'native ran' }));
    expect(f.invalidated).toContain('prompt.section'); expect(await identity()).toEqual(['Platform: darwin\n\nYou are powered by the model named opus, as requested; its exact model ID is not confirmed yet.', 'You are powered by the model named opus, as requested; its exact model ID is not confirmed yet.']);
    await step(f, sent, SONNET, OPUS);
    expect(sent).toEqual([SONNET, SONNET, 'opus']);
    expect(await identity()).toEqual([`Platform: darwin\n\nYou are powered by the model with the exact model ID ${OPUS}.`, `You are powered by the model with the exact model ID ${OPUS}.`]);
    expect((await identity('a9'))[1]).toEqual(`${said}${cutoff}`);
    const phases = (await level(f, 'debug')).filter((r) => r.event === 'model-switch').map((r) => r.detail as Record<string, unknown>).map((d) => `${String(d.phase)}@${String(d.where)}`);
    expect(phases).toEqual(['tried@applyForward', 'pending@applyForward', 'armed@compactAsk', 'begin@turn.step', 'step@turn.step', 'took@turn.step']);
  });

  /** Main's call with `args` and `id`: its result's door line, cut to whether it compacts, then its model and cache_1h lines. */
  const callLines = async (f: Fake, id: string, args: Record<string, unknown>): Promise<string[]> => String((await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: id, ...args }, async () => ({ result: 'not ours' }))).result).split('\n').filter((line) => /^(Frontier (stored|updated)|Nothing compacts|cache_1h |model )/.test(line)).map((line) => line.replace(/^(Frontier (?:stored|updated)).*$/, '$1'));
  const FULL = { changes: '## orders\n+ No push.\n## T1 Gate\ngoals:\n+ Ship it.\ndone:\n+ Parser fixed.\nnext: Run the gate.' };

  it("compacts at the call after one held for its missing objective that asked for the model, below every notice point, and begins the switch at main's next request", async () => {
    const sent: string[] = [];
    const f = await begin({ complete: async () => ANSWERED, env: { HANDOFF_COMPACTION_DEBUG: '1' } });
    await step(f, sent, SONNET, SONNET); // 20k, below main's first notice point at 30k
    expect(await callLines(f, 'tu-1', { changes: 'next: Run the gate.', model: 'opus' })).toEqual(['Frontier stored', 'model opus: you continue on it from the first request after this compaction.']);
    expect(await callLines(f, 'tu-2', FULL)).toEqual(['Frontier stored', 'model opus: you continue on it from the first request after this compaction.']);
    await f.dispatch('session.compact', { trigger: 'auto', messages: transcript('tu-2') }, async () => ({ skip: 'native ran' }));
    await step(f, sent, SONNET, OPUS);
    expect(sent).toEqual([SONNET, 'opus']);
    expect((await rows(f)).filter((r) => r.event === 'stored').map((r) => [r.compacts, r.forced ?? false])).toEqual([[true, true], [true, true]]);
    expect((await switchRows(f)).map((d) => `${String(d.phase)}@${String(d.where)}`)).toEqual(['tried@applyForward', 'pending@applyForward', 'armed@compactAsk', 'begin@turn.step', 'step@turn.step', 'took@turn.step']);
  });

  it("compacts at the call after one held for its missing objective that asked for a cache length, and sets it at that compaction", async () => {
    const f = await begin();
    await step(f, [], SONNET, SONNET);
    expect(await callLines(f, 'tu-1', { changes: 'next: Run the gate.', cache_1h: true })).toEqual(['Frontier stored', "cache_1h true: main's prompt cache lasts 1 hour from this compaction on."]);
    expect(await callLines(f, 'tu-2', FULL)).toEqual(['Frontier stored', "cache_1h true: main's prompt cache lasts 1 hour from this compaction on."]);
    await f.dispatch('session.compact', { trigger: 'auto', messages: transcript('tu-2') }, async () => ({ skip: 'native ran' }));
    expect(f.vars.CLAUDE_CODE_PROMPT_CACHE_TTL).toBe('1h');
  });

  /** Main's handoff_compaction call sending cache_1h true at 64k, then the compaction it feeds: its result's cache_1h lines, the variable before and after the compaction. */
  const cacheOneHour = async (f: Fake): Promise<{ result: string[]; before: string | undefined; after: string | undefined }> => {
    await step(f, [], SONNET, SONNET, undefined, 64_000);
    const result = String((await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-m', changes: '## T1 Gate\ngoals:\n+ Ship it.\nnext: Run the gate.', cache_1h: true }, async () => ({ result: 'not ours' }))).result).split('\n').filter((line) => line.startsWith('cache_1h'));
    await step(f, [], SONNET, SONNET, undefined, 66_000);
    const before = f.vars.CLAUDE_CODE_PROMPT_CACHE_TTL;
    await f.dispatch('session.compact', { trigger: 'auto', messages: transcript('tu-m') }, async () => ({ skip: 'native ran' }));
    return { result, before, after: f.vars.CLAUDE_CODE_PROMPT_CACHE_TTL };
  };

  it("sets main's prompt cache to 1 hour once the compaction its call feeds is handed back, not before, and says it in an info row", async () => {
    const f = await begin({ env: { HANDOFF_COMPACTION_DEBUG: '1' } });
    expect(await cacheOneHour(f)).toEqual({ result: ["cache_1h true: main's prompt cache lasts 1 hour from this compaction on."], before: undefined, after: '1h' });
    expect((await level(f, 'info')).filter((r) => r.event === 'cache-ttl').map((r) => [r.msg, r.where])).toEqual([["main's prompt cache now lasts 1 hour (CLAUDE_CODE_PROMPT_CACHE_TTL=1h), from this compaction on.", 'hooks/handoff-compaction.ts#compactAsk']]);
  });

  it('compacts below its notice point for a call that changes the cache length or the model, and not for one asking the length already set', async () => {
    const f = await begin({ complete: async () => ANSWERED });
    /** Main's call with `args`: its result's door line, cut to whether it compacts, then its model and cache_1h lines. */
    const call = async (id: string, args: Record<string, unknown>): Promise<string[]> => String((await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: id, changes: '## T1 Gate\ngoals:\n+ Ship it.\nnext: Run the gate.', ...args }, async () => ({ result: 'not ours' }))).result).split('\n').filter((line) => /^(Frontier (stored|updated)|cache_1h |model )/.test(line)).map((line) => line.replace(/^(Frontier (?:stored|updated)).*$/, '$1'));
    await step(f, [], SONNET, SONNET); // 20k, below main's first notice point at 30k
    expect(await call('tu-1', {})).toEqual(['Frontier updated']);
    expect(await call('tu-2', { cache_1h: true })).toEqual(['Frontier stored', "cache_1h true: main's prompt cache lasts 1 hour from this compaction on."]);
    await f.dispatch('session.compact', { trigger: 'plugin', messages: transcript('tu-2') }, async () => ({ skip: 'native ran' })); // main's turn end installs it
    expect(f.vars.CLAUDE_CODE_PROMPT_CACHE_TTL).toBe('1h');
    await step(f, [], SONNET, SONNET);
    expect(await call('tu-3', { cache_1h: true })).toEqual(['Frontier updated', "cache_1h true: main's prompt cache already lasts 1 hour; nothing changes."]);
    expect(await call('tu-4', { model: 'opus' })).toEqual(['Frontier stored', 'model opus: you continue on it from the first request after this compaction.']);
    expect(await call('tu-5', { model: 7 })).toEqual(['Frontier stored', 'model must be a model name; got number: ignored.', 'model opus: you continue on it from the first request after this compaction.']); // refused while opus still waits: the refusal, then the waiting switch's line
    expect((await rows(f)).filter((r) => r.event === 'stored').map((r) => [r.compacts, r.forced ?? false])).toEqual([[false, false], [true, true], [false, false], [true, true], [true, true]]);
  });

  it('leaves the variable unset and claims no hour when FORCE_PROMPT_CACHING_5M=1 keeps the cache at 5 minutes', async () => {
    const f = await begin({ env: { FORCE_PROMPT_CACHING_5M: '1' } });
    expect(await cacheOneHour(f)).toEqual({ result: ["cache_1h true: FORCE_PROMPT_CACHING_5M=1 keeps main's prompt cache at 5 minutes, so this call changes nothing."], before: undefined, after: undefined });
  });

  it.each([
    ['refuses it', () => 'not allowed', 'not allowed'],
    ['throws', () => new Error('env is read-only'), 'env is read-only'],
  ])("says one error line and claims no length when Claude Code %s, and the compaction still stands", async (_name, envSet, why) => {
    const f = await begin({ envSet });
    expect(await cacheOneHour(f)).toEqual({ result: ["cache_1h true: main's prompt cache lasts 1 hour from this compaction on."], before: undefined, after: undefined });
    expect(f.texts().filter((t) => t.includes('prompt cache'))).toEqual([`setting main's prompt cache to 1 hour failed (${why}); its cache length may be unchanged.`]);
  });

  /** Agent `agentId`'s handoff_compaction call with `args`: its result's door line, cut to whether it compacts, then its model and cache_1h lines. */
  const agentLines = async (f: Fake, agentId: string, id: string, args: Record<string, unknown>): Promise<string[]> => String((await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: id, agentId, changes: '## T1 Gate\ngoals:\n+ Ship it.\nnext: Run the gate.', ...args }, async () => ({ result: 'not ours' }))).result).split('\n').filter((line) => /^(Frontier (stored|updated)|Nothing compacts|Nothing stored|cache_1h|model )/.test(line)).map((line) => line.replace(/^(Frontier (?:stored|updated)).*$/, '$1'));
  /** Agent `agentId`'s compaction asked by Claude Code, the call `id` its stored frontier. */
  const agentCompact = (f: Fake, agentId: string, id: string) => f.dispatch('session.compact', { trigger: 'auto', agentId, messages: transcript(id) }, async () => ({ skip: 'native ran' }));
  const A2 = 'b2c3d4e5f6';
  const agentKept = (f: Fake, agentId: string) => join(f.home, '.local/state/handoff-compaction', basename(f.home), 'session-1', 'agents', agentId, 'state.json');

  it("switches a sub-agent's own requests from its next request after its call, leaves main and a sibling on theirs, keeps it across a plugin reload, and ends it when Claude Code names that agent another", async () => {
    const files: NonNullable<Script['files']> = {}, sent: string[] = [];
    const f = await begin({ files, complete: async () => ANSWERED });
    await spawnAgent(f, A1, false); await spawnAgent(f, A2, false);
    await step(f, sent, SONNET, SONNET, A1);
    expect(await agentLines(f, A1, 'tu-a', { model: 'opus' })).toEqual(['Frontier stored', 'model opus: you continue on it from your next request.']);
    expect(f.completeCalls).toEqual([TRIAL]);
    await step(f, sent, SONNET, OPUS, A1); // its very next request, no compaction between
    await agentCompact(f, A1, 'tu-a');
    await step(f, sent, SONNET, OPUS, A1);
    await step(f, sent, SONNET, SONNET);
    await step(f, sent, SONNET, SONNET, A2);
    expect(sent).toEqual([SONNET, 'opus', 'opus', SONNET, SONNET]);
    expect(f.texts()).toEqual([`agent ${A1} switches to opus from its next request; Claude Code's header and /model still show ${SONNET}.`]);
    expect(JSON.parse(files[agentKept(f, A1)]!.content).modelSwitch).toEqual({ active: { model: 'opus', from: SONNET, took: true, answered: OPUS } });
    const after = await begin({ files, home: f.home }, false), again: string[] = [];
    await step(after, again, SONNET, OPUS, A1);
    await step(after, again, SONNET, SONNET);
    await step(after, again, 'claude-haiku-5-5', 'claude-haiku-5-5', A1);
    await step(after, again, SONNET, SONNET, A1);
    expect(again).toEqual(['opus', SONNET, 'claude-haiku-5-5', SONNET]);
    expect(after.texts()).toEqual([`the switch to opus ended: Claude Code now gives agent ${A1} claude-haiku-5-5.`]);
  });

  it("answers a sub-agent naming the model it is on: already on it, no trial, nothing compacts for it", async () => {
    const f = await begin({ complete: async () => ANSWERED });
    await spawnAgent(f, A1, false);
    await step(f, [], SONNET, SONNET, A1);
    expect(await agentLines(f, A1, 'tu-a', { model: SONNET })).toEqual(['Frontier updated', `model ${SONNET}: you are already on it; nothing changes.`]);
    expect(f.completeCalls).toEqual([]);
  });

  it("gives a fork of main that set its own switch its own model, not main's it followed", async () => {
    const sent: string[] = [];
    const f = await begin({ complete: async () => ANSWERED });
    await step(f, sent, SONNET, SONNET, undefined, 64_000);
    await askOpus(f);
    await f.dispatch('session.compact', { trigger: 'auto', messages: transcript('tu-m') }, async () => ({ skip: 'native ran' }));
    await step(f, sent, SONNET, OPUS);
    await spawnAgent(f, 'f1', true);
    await step(f, sent, SONNET, OPUS, 'f1');
    expect(await agentLines(f, 'f1', 'tu-o', { model: 'opus' })).toEqual(['Frontier updated', 'model opus: you are already on it; nothing changes.']); // the model its follow puts it on: no trial
    expect(f.completeCalls).toEqual([TRIAL]);
    expect(await agentLines(f, 'f1', 'tu-f', { model: 'fable' })).toEqual(['Frontier stored', 'model fable: you continue on it from your next request.']);
    await step(f, sent, SONNET, 'fable-1', 'f1');
    await agentCompact(f, 'f1', 'tu-f');
    await step(f, sent, SONNET, 'fable-1', 'f1');
    await step(f, sent, SONNET, OPUS);
    expect(sent).toEqual([SONNET, 'opus', 'opus', 'fable', 'fable', 'opus']);
  });

  it('withholds handoff_compaction from a sub-agent once its own switch put it on an ignored model, and declines its next call', async () => {
    const f = await begin({ complete: async () => ANSWERED });
    await spawnAgent(f, A1, false);
    await step(f, [], SONNET, SONNET, A1);
    const offered = async () => (await f.dispatch('tool.offer', { for: 'list', tool: FORWARD, agentId: A1 }, async () => ({ isOffered: true }))).isOffered;
    expect(await offered()).toBe(true);
    await agentLines(f, A1, 'tu-a', { model: 'claude-haiku-5-5' });
    await agentCompact(f, A1, 'tu-a');
    await step(f, [], SONNET, 'claude-haiku-5-5', A1);
    expect(await offered()).toBe(false);
    expect(await agentLines(f, A1, 'tu-b', {})).toEqual([IGNORED_CALL]);
  });

  it("keeps a sub-agent on Claude Code's model once its first request after a reload went out unswitched past the bound of its own restore: its active switch waits again for its next compaction, said once", async () => {
    const files: NonNullable<Script['files']> = {}, sent: string[] = [], clock = manualClock(), restore = latch();
    const after = await begin({ files, after: clock.after, stateGet: (ref) => (ref.key === 'prompts' && ref.id?.endsWith(`/agent:${A1}`) === true ? restore.promise : undefined) }, false), kept = agentKept(after, A1);
    files[kept] = { content: JSON.stringify({ modelSwitch: { active: { model: 'opus', from: SONNET, took: true, answered: OPUS } } }) };
    await firstPastBound(clock, SWITCH_RESTORE_WAIT_MS, sent, step(after, sent, SONNET, SONNET, A1), restore);
    await until(() => !files[kept]!.content.includes('active'));
    await step(after, sent, SONNET, SONNET, A1);
    expect(sent).toEqual([SONNET, SONNET]);
    expect(JSON.parse(files[kept]!.content).modelSwitch, kept).toEqual({ pending: { model: 'opus', from: SONNET } });
    expect((await level(after, 'warnings')).filter((r) => r.event === 'model-switch').map((r) => r.msg)).toEqual([
      `agent ${A1}'s request goes out on ${SONNET}, unswitched: restoring what main and agent ${A1} kept did not finish within 2 s.`,
      `the switch to opus waits for agent ${A1}'s next compaction: a request went out on ${SONNET} while restoring what agent ${A1} kept ran past 2 s.`,
    ]);
    await after.dispatch('session.start', { reason: 'resume' }, async () => ({}));
    expect(await agentLines(after, A1, 'tu-w', {})).toEqual(['Frontier stored', 'model opus: you continue on it from the first request after this compaction.']); // the waiting switch makes its next call compact at any size
  });

  it("answers a sub-agent's cache_1h with the truth and sets nothing at its compaction", async () => {
    const f = await begin();
    await spawnAgent(f, A1, false);
    await step(f, [], SONNET, SONNET, A1);
    expect(await agentLines(f, A1, 'tu-a', { cache_1h: true })).toEqual(['Frontier updated', 'cache_1h: the prompt-cache length is one per Claude Code process, set by the main chat and shared by every sub-agent; a sub-agent cannot set its own, so nothing changes.']);
    await agentCompact(f, A1, 'tu-a');
    expect(f.vars.CLAUDE_CODE_PROMPT_CACHE_TTL).toBeUndefined();
  });
});
