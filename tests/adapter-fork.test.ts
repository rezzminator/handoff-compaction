// The adapter under HANDOFF_COMPACTION_MAIN_FORK: a /compact the user types in an idle main chat awaits a fork inside its
// compaction ask, stores the reply through the handoff_compaction door and installs it; every failure ends in Claude
// Code's own summary; every other point is the model-written path (fork.ts).
import { afterEach, describe, expect, it } from 'vitest';
import { heldBlock } from '../plugins/handoff-compaction/core/notice.ts';
import { fakeEngine, type Script } from './fakes/engine.ts';
import { A1, logged, rows, spawn, store } from './fakes/session.ts';

const FORWARD = 'mcp__handoff-compaction__handoff_compaction';
const SECTIONS = { changes: '## T1 U5\ngoals:\n+ Ship U5.\ntodo:\n+ The adapter.\ndone:\n+ The fake.\nnext: Wire session.compact.' };
const FORKED = { changes: '## T1\ntodo:\n+ The docs.\nnext: Write the docs.' };
const FRONTIER = '## T1 U5\ngoals:\n[1] Ship U5.\ntodo:\n[2] The adapter.\n[4] The docs.\ndone:\n[3] The fake.\n\n## next\nWrite the docs.';
const USAGE = { input_tokens: 3, output_tokens: 400, cache_read_input_tokens: 50_000, cache_creation_input_tokens: 0 };
const ANSWER = { isAnswered: true, text: JSON.stringify(FORKED), usage: USAGE, effort: 'low' };
/** A mid-turn transcript: main's last call is answered by a result the model has not answered yet. */
const MID = [
  { role: 'user', text: 'go', toolUses: [], handle: 'h0' },
  { role: 'assistant', text: 'reading the parser', toolUses: [{ tool_use_id: 'r1', tool: 'Read', input: { file_path: '/x' } }], handle: 'h1' },
  { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: 'r1', text: 'file body' }], handle: 'h2' },
];
/** An idle transcript: main's turn ended with its answer. */
const END = [{ role: 'user', text: 'go', toolUses: [], handle: 'h0' }, { role: 'assistant', text: 'all done', toolUses: [], handle: 'h1' }];

type Fake = ReturnType<typeof fakeEngine>;
const fakes: Fake[] = [];
afterEach(() => {
  for (const f of fakes.splice(0)) {
    expect(f.unscripted, 'every $ call the plugin made was scripted').toEqual([]);
    f.cleanup();
  }
});

/** adapter.test.ts's session (main nudged from 30k every 10k, ceiling 120k, Claude Code asking at 63k) with the fork on. */
async function begin(script: Script = {}): Promise<Fake> {
  const env = { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000', HANDOFF_COMPACTION_MAIN_CEILING: '120000', HANDOFF_COMPACTION_MAIN_NUDGE_START: '30000', HANDOFF_COMPACTION_MAIN_NUDGE_EVERY: '10000', HANDOFF_COMPACTION_MAIN_FORK: '1', HANDOFF_COMPACTION_MAIN_FORK_EFFORT: 'low' };
  const f = fakeEngine({ window: 1_000_000, ...script, env: { ...env, ...script.env } });
  fakes.push(f);
  await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
  return f;
}
const step = (f: Fake, tokens: number) => f.dispatch('turn.step', { turnId: 't1', index: 0, model: 'claude-sonnet-4-5', messageCount: 4 }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', usage: { input_tokens: 0, cache_read_input_tokens: tokens, cache_creation_input_tokens: 0, output_tokens: 0 } }));
const read = async (f: Fake, id: string): Promise<string[]> => (await f.dispatch('tool.call', { tool: 'Read', tool_use_id: id, file_path: '/x' }, async () => ({ result: 'file' }))).context ?? [];
const call = (f: Fake, sections: Record<string, unknown> = SECTIONS) => f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-h', ...sections }, async () => ({ result: 'not ours' }));
const compact = (f: Fake, messages: unknown[] = END, instructions?: string) => f.dispatch('session.compact', { trigger: 'manual', messages, ...(instructions !== undefined ? { instructions } : {}) }, async () => ({ skip: 'native ran' }));
const answer = (f: Fake) => f.dispatch('turn.complete', { reason: 'answer', answer: 'done', durationMs: 1, isAborted: false, turnId: 't1' }, async () => ({ text: 'done' }));
const picked = (all: Record<string, unknown>[], event: string, keys: string[]) => all.filter((r) => r.event === event).map((r) => Object.fromEntries(keys.map((key) => [key, r[key]])));

describe('a handoff_compaction call of main while its fork writes', () => {
  it('wins over the fork\'s reply, written against the older frontier, so no item is stored twice', async () => {
    const f: Fake = await begin({ fork: async () => { await call(f, FORKED); return ANSWER; } });
    await step(f, 51_000);
    await call(f);
    const out = await compact(f);
    expect(out.messages.at(-2).text as string).toContain(`=== frontier ===\n${FRONTIER}\n=== end of frontier ===`);
    const all = await rows(f);
    expect(picked(all, 'stored', ['writer'])).toEqual([{ writer: undefined }, { writer: undefined }]);
    expect(picked(all, 'fork', ['outcome', 'overtaken'])).toEqual([{ outcome: 'applied', overtaken: true }]);
    expect(await logged(f, 'info', 'fork')).toEqual(["/compact: main's own handoff_compaction call came while the fork wrote; its frontier installs and the fork's is dropped."]);
  });
});

describe('a /compact typed in an idle main chat', () => {
  it('forks with the stored lists and the typed text, stores the reply as a call and installs it, the stored frontier kept', async () => {
    const f = await begin({ fork: () => ANSWER });
    await step(f, 51_000);
    const [longer, longest] = ['b', 'c'].map((letter) => letter.repeat(6_500)); // a done list over 12,000 characters: the prompt shows every item whole, the wake each long one cut
    await call(f, { changes: SECTIONS.changes.replace('The fake.', `The fake.\n+ ${longer!}\n+ ${longest!}`) });
    const out = await compact(f, END, 'keep the parser');
    expect(f.forkCalls.map((c) => c.effort)).toEqual(['low']);
    const { prompt } = f.forkCalls[0]!;
    expect(prompt.split('\n\n')[2]).toBe('The user typed this with /compact: keep the parser');
    expect(prompt.endsWith(`done:\n[3] The fake.\n[4] ${longer}\n[5] ${longest}`)).toBe(true);
    expect(out.messages.at(-1)).toEqual(END[1]);
    const head = out.messages.at(-2).text as string;
    expect(head).toMatch(/^\[handoff-compaction: frontier\] Below is your frontier, brought up to date by handoff-compaction from the conversation at this compaction: continue from its ## next\. The rest of a done item that ends in … is in \/\S+\/history\/items\.jsonl\.\n\n=== frontier ===/);
    expect(head).toContain(`=== frontier ===\n${FRONTIER.replace('[4] The docs.', '[6] The docs.').replace('[3] The fake.', `[3] The fake.\n[4] ${longer!.slice(0, 200)} …\n[5] ${longest!.slice(0, 200)} …`)}\n=== end of frontier ===`);
    const all = await rows(f);
    expect(picked(all, 'stored', ['writer', 'compacts'])).toEqual([{ writer: undefined, compacts: true }, { writer: 'fork', compacts: true }]);
    expect(picked(all, 'fork', ['trigger', 'outcome', 'effort', 'usage', 'trailing'])).toEqual([{ trigger: 'manual', outcome: 'applied', effort: 'low', usage: { input: 3, cacheRead: 50_000, cacheWritten: 0, output: 400 }, trailing: 1 }]);
    expect(picked(all, 'compact', ['trigger', 'decision', 'why'])).toEqual([{ trigger: 'manual', decision: 'install', why: 'fork' }]);
    expect(picked(all, 'dropped', ['why'])).toEqual([]);
    expect(await logged(f, 'info', 'fork-start')).toEqual(["/compact at 51,000 tokens: a fork is writing main's frontier."]);
    expect(await logged(f, 'info', 'fork')).toEqual(["/compact: the fork wrote main's frontier in 0.0 s; it installs now."]);
  });

  it.each<[string, boolean, string, string]>([
    ['delivered while the fork writes is printed word for word in the wake, under what arrived after the frontier', true, "## The user's messages\n(none recorded since 2026-10-23T12:00:00.000Z)\n", '## Arrived after you wrote your frontier: you have not read these yet\n### 2026-10-23T12:00:00.000Z (user)\nalso bump the version\n'],
    ['still queued at the install is left for Claude Code to deliver after the wake', false, "## The user's messages\n(none recorded since 2026-10-23T12:00:00.000Z)\n", ''],
  ])('a prompt typed during the fork and %s', async (_name, delivered, shown, arrived) => {
    const typed = 'also bump the version';
    const f: Fake = await begin({ fork: async () => {
      await f.dispatch('prompt.submit', { text: typed, origin: { kind: 'composer' } }, async () => ({}));
      if (delivered) await f.dispatch('session.append', { door: 'delivery', origin: { kind: 'composer' }, uuid: 'u-9', message: { type: 'user', role: 'user', content: [{ type: 'text', text: typed }] } }, async (e) => e);
      return ANSWER;
    } });
    await step(f, 51_000);
    await call(f);
    await answer(f);
    const facts = (await compact(f)).messages[0].text as string, from = facts.indexOf("## The user's messages"), at = facts.indexOf('## Arrived after');
    expect(facts.slice(from, facts.indexOf('\n## ', from + 1))).toBe(shown);
    expect(at < 0 ? '' : facts.slice(at, facts.indexOf('\n## ', at + 1) < 0 ? undefined : facts.indexOf('\n## ', at + 1)).trimEnd()).toBe(arrived.trimEnd());
  });

  it('with nothing stored, the fork writes the first frontier and no typed text adds nothing', async () => {
    const f = await begin({ fork: () => ({ ...ANSWER, text: JSON.stringify(SECTIONS) }) });
    await step(f, 20_000);
    const out = await compact(f);
    expect(f.forkCalls[0]!.prompt.split('\n\n')[2]!.startsWith('Reply with one JSON object')).toBe(true);
    expect(out.messages.at(-2).text).toContain('=== frontier ===\n## T1 U5\ngoals:\n[1] Ship U5.\ntodo:\n[2] The adapter.\ndone:\n[3] The fake.\n\n## next\nWire session.compact.\n=== end of frontier ===');
    expect(picked(await rows(f), 'compact', ['decision', 'why'])).toEqual([{ decision: 'install', why: 'fork' }]);
  });

  it("a fork's keep_skills carries a loaded skill whole in the wake it writes, its context small or not", async () => {
    const f = await begin({ fork: () => ({ ...ANSWER, text: JSON.stringify({ ...SECTIONS, keep_skills: ['notes'] }) }) });
    await f.dispatch('tool.call', { tool: 'Skill', tool_use_id: 'tu-notes', skill: 'notes' }, async () => {
      await f.dispatch('skill.prompt', { skill: 'notes', text: 'NOTES BODY', frontmatter: {}, source: 'user', path: '/s/notes/SKILL.md' }, async () => ({ text: 'NOTES BODY' }));
      return { result: 'loaded' };
    });
    await step(f, 20_000);
    const out = await compact(f);
    expect(out.messages.at(-3).text).toContain('## Skills in force, as loaded\n### notes (user, /s/notes/SKILL.md, named in your keep_skills)\nNOTES BODY\n\n');
    expect(picked(await rows(f), 'stored', ['writer', 'compacts', 'keep'])).toEqual([{ writer: 'fork', compacts: false, keep: { kept: ['notes'], pinned: [], unknown: [] } }]);
  });

  const failures: [string, Script['fork'], string, number][] = [
    ['aborted', () => ({ isAnswered: false, reason: 'aborted' }), 'aborted', 1],
    ['an API error', () => ({ isAnswered: false, reason: 'api-error', status: null, error: 'invalid_request', usage: null }), 'api-error', 1],
    ['an empty reply', () => ({ isAnswered: false, reason: 'empty-reply', status: 200, usage: USAGE }), 'empty-reply', 1],
    ['a reply holding no JSON object', () => ({ ...ANSWER, text: 'I cannot do that.' }), 'no-json', 1],
    ['a rejected call', () => { throw new Error('socket hang up'); }, 'threw', 1],
  ];
  it.each(failures)("%s: Claude Code's own summary runs and the stored frontier is dropped", async (_name, fork, outcome, calls) => {
    const f = await begin({ fork });
    await step(f, 51_000);
    await call(f);
    expect(await compact(f)).toEqual({ skip: 'native ran' });
    expect(f.forkCalls.length).toBe(calls);
    const all = await rows(f);
    expect(picked(all, 'fork', ['outcome'])).toEqual([{ outcome }]);
    expect(picked(all, 'compact', ['decision', 'why', 'fork'])).toEqual([{ decision: 'native', why: 'manual', fork: outcome }]);
    expect(await logged(f, 'errors', 'fork')).toEqual([`/compact: the fork wrote no frontier (${outcome}, 0.0 s); Claude Code's own compaction ran instead and main's stored frontier was dropped.`]);
    expect([await logged(f, 'errors', 'dropped'), await logged(f, 'warnings', 'dropped')]).toEqual([[], ["/compact ran Claude Code's own summary; main's stored frontier was dropped."]]);
  });

  it("a failed fork with nothing stored: Claude Code's own summary, the fork's line alone", async () => {
    const f = await begin({ fork: () => ({ ...ANSWER, text: 'I cannot do that.' }) });
    await step(f, 51_000);
    expect(await compact(f)).toEqual({ skip: 'native ran' });
    const all = await rows(f);
    expect([picked(all, 'compact', ['decision', 'fork']), picked(all, 'dropped', ['why'])]).toEqual([[{ decision: 'native', fork: 'no-json' }], []]);
    expect(await logged(f, 'errors', 'fork')).toEqual(["/compact: the fork wrote no frontier (no-json, 0.0 s); Claude Code's own compaction ran instead."]);
  });

  it("mid-turn: no fork, Claude Code's own summary, the stored frontier dropped", async () => {
    const f = await begin({ fork: () => ANSWER });
    await step(f, 51_000);
    await call(f);
    expect(await compact(f, MID)).toEqual({ skip: 'native ran' });
    expect(f.forkCalls).toEqual([]);
    const all = await rows(f);
    expect(picked(all, 'compact', ['decision', 'why'])).toEqual([{ decision: 'native', why: 'manual' }]);
    expect(picked(all, 'dropped', ['why'])).toEqual([{ why: 'manual' }]);
  });

  it("with the option off: no fork, Claude Code's own summary", async () => {
    const f = await begin({ env: { HANDOFF_COMPACTION_MAIN_FORK: '0' }, fork: () => ANSWER });
    await step(f, 51_000);
    expect(await compact(f)).toEqual({ skip: 'native ran' });
    expect(f.forkCalls).toEqual([]);
    expect(picked(await rows(f), 'compact', ['decision', 'why'])).toEqual([{ decision: 'native', why: 'manual' }]);
  });
});

const TOOLS = [
  { role: 'user', text: 'go', toolUses: [], handle: 'h0' },
  { role: 'assistant', text: 'reading the parser', toolUses: [{ tool_use_id: 'r1', tool: 'Read', input: { file_path: '/x' } }], handle: 'h1' },
  { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: 'r1', text: 'file body' }], handle: 'h2' },
  { role: 'assistant', text: 'all done', toolUses: [], handle: 'h3' },
];
const TRANSCRIPT = '[handoff-compaction: the conversation so far, as text]\n\n[user]\ngo\n\n[assistant]\nreading the parser\n\n[assistant tool call r1 Read]\n{"file_path":"/x"}\n\n[user tool result r1]\nfile body\n\n[assistant]\nall done\n\n[end of the conversation]\n\n[handoff-compaction: write the frontier]';
const refusals: [string, Script['fork'], string][] = [
  ['Claude Code finds nothing to fork', () => ({ isAnswered: false, reason: 'nothing-to-fork' }), 'nothing-to-fork'],
  ['a Claude Code without $.model.fork', null, 'no-fork'],
  ['a Claude Code without $.model', () => { throw new TypeError("Cannot read properties of undefined (reading 'fork')"); }, 'no-fork'],
  ['a Claude Code without $.model, as Bun says it', () => { throw new TypeError("undefined is not an object (evaluating '$.model.fork')"); }, 'no-fork'],
];
const FAILED = { isAnswered: false, reason: 'api-error', status: 529, error: 'overloaded', usage: null };

describe('a /compact whose fork Claude Code refuses', () => {
  it.each(refusals)('%s: the plugin asks for the frontier itself and installs the reply as a fork reply', async (_name, fork, refused) => {
    const f = await begin({ fork, complete: () => ANSWER });
    await step(f, 51_000);
    await call(f);
    const out = await compact(f, TOOLS, 'keep the parser');
    expect(f.completeCalls.map((c) => [c.model, c.maxTokens, c.effort])).toEqual([['claude-sonnet-4-5', 32_000, 'low']]);
    expect((f.completeCalls[0]!.prompt as string).slice(0, TRANSCRIPT.length)).toBe(TRANSCRIPT);
    expect(f.completeCalls[0]!.prompt as string).toContain('\n\nThe user typed this with /compact: keep the parser\n\n');
    expect(out.messages.at(-1)).toEqual(TOOLS[3]);
    expect(out.messages.at(-2).text).toContain(`=== frontier ===\n${FRONTIER}\n=== end of frontier ===`);
    const all = await rows(f);
    expect(picked(all, 'stored', ['writer', 'compacts'])).toEqual([{ writer: undefined, compacts: true }, { writer: 'fork', compacts: true }]);
    expect(picked(all, 'fork', ['route', 'refused', 'outcome', 'usage', 'trailing'])).toEqual([{ route: 'complete', refused, outcome: 'applied', usage: { input: 3, cacheRead: 50_000, cacheWritten: 0, output: 400 }, trailing: 1 }]);
    expect(picked(all, 'compact', ['decision', 'why'])).toEqual([{ decision: 'install', why: 'fork' }]);
    expect(await logged(f, 'info', 'fork')).toEqual([`/compact: the plugin's own request (the fork was refused: ${refused}) wrote main's frontier in 0.0 s; it installs now.`]);
  });

  const failures: [string, (request: unknown) => unknown, string][] = [
    ['an API error', () => FAILED, 'api-error'],
    ['an empty reply', () => ({ isAnswered: false, reason: 'empty-reply', status: 200, usage: USAGE }), 'empty-reply'],
    ['a reply holding no JSON object', () => ({ ...ANSWER, text: 'I cannot do that.' }), 'no-json'],
    ['a rejected request', () => { throw new Error('socket hang up'); }, 'threw'],
  ];
  it.each(failures)('%s: main wakes on its stored frontier, mechanically, and keeps it', async (_name, complete, outcome) => {
    const f = await begin({ fork: () => ({ isAnswered: false, reason: 'nothing-to-fork' }), complete });
    await step(f, 51_000);
    await call(f);
    const out = await compact(f, TOOLS);
    expect(f.completeCalls.length).toBe(1);
    const head = out.messages.at(-1).text as string;
    expect(head).toContain('=== frontier ===\n## T1 U5\ngoals:\n[1] Ship U5.\ntodo:\n[2] The adapter.\ndone:\n[3] The fake.\n\n## next\nWire session.compact.\n=== end of frontier ===');
    expect(head).toContain('The user asked for this compaction with /compact at 51k tokens, whose fork Claude Code refused and whose own frontier request failed, before a handoff_compaction call compacted it, so the plugin compacted it mechanically');
    const all = await rows(f);
    expect(picked(all, 'compact', ['decision', 'why', 'fork', 'route'])).toEqual([{ decision: 'mechanical', why: 'fork-failed', fork: outcome, route: 'complete' }]);
    expect(picked(all, 'fork', ['route', 'refused', 'outcome'])).toEqual([{ route: 'complete', refused: 'nothing-to-fork', outcome }]);
    expect(picked(all, 'dropped', ['why'])).toEqual([]);
    expect(await logged(f, 'errors', 'fork')).toEqual([`/compact: the fork was refused (nothing-to-fork) and the plugin's own request wrote no frontier (${outcome}, 0.0 s); main woke on its last stored frontier.`]);
  });

  it("with no frontier stored, a failed own request: Claude Code's own summary, the lines saying so", async () => {
    const f = await begin({ fork: () => ({ isAnswered: false, reason: 'nothing-to-fork' }), complete: () => FAILED });
    await step(f, 20_000);
    expect(await compact(f, TOOLS)).toEqual({ skip: 'native ran' });
    const all = await rows(f);
    expect([picked(all, 'compact', ['decision', 'why', 'fork', 'route']), picked(all, 'dropped', ['why'])]).toEqual([[{ decision: 'native', why: 'manual', fork: 'api-error', route: 'complete' }], []]);
    expect(await logged(f, 'errors', 'fork')).toEqual(["/compact: the fork was refused (nothing-to-fork) and the plugin's own request wrote no frontier (api-error, 0.0 s); Claude Code's own compaction ran instead."]);
  });

  it("an abort during the own request cuts it and ends as an aborted fork: Claude Code's own summary, no wake", async () => {
    const stop = new AbortController();
    let cut: AbortSignal | undefined;
    const f = await begin({ fork: () => ({ isAnswered: false, reason: 'nothing-to-fork' }), complete: (_request, options) => new Promise((resolve) => { cut = options?.signal; cut?.addEventListener('abort', () => resolve({ isAnswered: false, reason: 'aborted', usage: null })); stop.abort(); }) });
    await step(f, 51_000);
    await call(f);
    const out = await f.dispatch('session.compact', { trigger: 'manual', messages: TOOLS }, async () => ({ skip: 'native ran' }), stop.signal);
    expect([cut?.aborted, out]).toEqual([true, { skip: 'native ran' }]);
    const all = await rows(f);
    expect(picked(all, 'fork', ['route', 'refused', 'outcome'])).toEqual([{ route: 'complete', refused: 'nothing-to-fork', outcome: 'aborted' }]);
    expect(picked(all, 'compact', ['decision', 'why', 'fork', 'route'])).toEqual([{ decision: 'native', why: 'manual', fork: 'aborted', route: 'complete' }]);
  });

  it.each([[9_999, 'too-large', 0], [32_000 + 8, 'too-large', 0], [200_000, 'applied', 1]])('a window of %i tokens: %s, %i request(s) sent', async (window, outcome, sent) => {
    const f = await begin({ env: { HANDOFF_COMPACTION_MAIN_MAX_CONTEXT: String(window) }, fork: () => ({ isAnswered: false, reason: 'nothing-to-fork' }), complete: () => ANSWER });
    await step(f, 20_000);
    await compact(f, TOOLS);
    expect(f.completeCalls.length).toBe(sent);
    expect(picked(await rows(f), 'fork', ['route', 'outcome'])).toEqual([{ route: 'complete', outcome }]);
  });

  it('a fork that was made and failed never reaches the own request', async () => {
    const f = await begin({ fork: () => FAILED });
    await step(f, 51_000);
    await call(f);
    expect(await compact(f, TOOLS)).toEqual({ skip: 'native ran' });
    expect(f.completeCalls).toEqual([]);
    expect(picked(await rows(f), 'fork', ['route', 'outcome'])).toEqual([{ route: 'fork', outcome: 'api-error' }]);
  });
});

describe('with the option on, the model writes its own frontier everywhere else', () => {
  it('a nudge level sends its nudge, and an automatic ask is held with no fork', async () => {
    const f = await begin({ fork: () => ANSWER });
    await step(f, 51_000);
    const nudge = await read(f, 'tu-1');
    expect([nudge.length, nudge[0], nudge[1]!.startsWith('handoff-compaction: context 51k. A context here stays under 80k.')]).toEqual([2, '[Context-size: 51k of 80k]', true]);
    expect(await f.dispatch('session.compact', { trigger: 'auto', messages: MID }, async () => ({ skip: 'native ran' }))).toHaveProperty('skip');
    expect(f.forkCalls).toEqual([]);
    const all = await rows(f);
    expect(picked(all, 'nudge', ['level'])).toEqual([{ level: 3 }]);
    expect(picked(all, 'compact', ['decision', 'why'])).toEqual([{ decision: 'skip', why: 'waiting' }]);
    expect(picked(all, 'fork', ['outcome'])).toEqual([]);
  });

  it('past the finish point main reads its first nudge, and its turn end with nothing stored compacts nothing', async () => {
    const f = await begin({ env: { HANDOFF_COMPACTION_MAIN_FINISH_START: '20000' }, fork: () => ANSWER });
    await step(f, 15_000);
    await step(f, 25_000); // the finish point: past its start and one nudge-every above the floor the first reading set
    expect((await read(f, 'tu-1')).length).toBe(2); // its size line and the nudge
    await answer(f);
    expect([f.compactCalls, f.forkCalls]).toEqual([[], []]);
    expect(picked(await rows(f), 'nudge', ['tokens'])).toEqual([{ tokens: 25_000 }]);
  });
});

describe("a held main's notice ends with the user's prompts since its last frontier call, then its frontier", () => {
  const say = async (f: Fake, text: string) => {
    f.advance(1_000);
    await f.dispatch('prompt.submit', { text, origin: { kind: 'composer' } }, async () => ({}));
    await f.dispatch('session.append', { door: 'delivery', origin: { kind: 'composer' }, uuid: `u-${text}`, message: { type: 'user', role: 'user', content: [{ type: 'text', text }] } }, async (e) => e);
  };
  const SHOWN = 'next: Wire session.compact.\n## T1 U5\ngoals:\n[1] Ship U5.\ntodo:\n[2] The adapter.\ndone:\n[3] The fake.';
  const BLOCK = (...lines: string[]) => `\n\nThe user's messages since your last frontier call (${lines.length}):\n${lines.map((l) => `- "${l}"`).join('\n')}\nEach one's outcome goes in this call.`;

  it.each<[string, string[], string[], string[]]>([
    ['a notice with no prompt since the call has no block of them', ['before the call'], [], []],
    ['a notice lists each prompt received after the call, and none from before it', ['before the call'], ['also bump the version', 'and the changelog'], ['also bump the version', 'and the changelog']],
  ])('%s', async (_name, before, after, listed) => {
    const f = await begin({ fork: () => ANSWER });
    await step(f, 20_000); // below the nudge start: the call holds its frontier and compacts nothing
    for (const text of before) await say(f, text);
    f.advance(1_000);
    await call(f);
    for (const text of after) await say(f, text);
    await step(f, 51_000);
    const notice = (await read(f, 'tu-1')).at(-1);
    expect(notice!.startsWith('handoff-compaction: context 51k. A context here stays under 80k.')).toBe(true);
    expect(notice!.endsWith(`carry on without it.${listed.length === 0 ? '' : BLOCK(...listed)}\n\n${heldBlock(SHOWN, false)}`)).toBe(true);
    expect(notice!.includes("The user's messages since")).toBe(listed.length > 0);
  });

  const RESULT = (...lines: string[]) => `\n\nThe user's messages since your previous frontier call (${lines.length}):\n${lines.map((l) => `- "${l}"`).join('\n')}\nIs each one's outcome in the frontier you just sent? One that is missing goes in your next frontier call.`;
  const resultOf = async (r: Promise<{ result?: unknown }>): Promise<string> => String((await r).result);

  it.each<[string, string[], string[]]>([
    ['no prompt since the previous call: the result carries no block', [], []],
    ['one prompt and no notice between: the result lists it', ['bump the version'], ['bump the version']],
    ['a notice showed the prompt: the result leaves it out', ['bump the version', 'notice'], []],
    ['a prompt after the notice: the result lists only that one', ['bump the version', 'notice', 'and the changelog'], ['and the changelog']],
  ])('a main call: %s', async (_name, events, listed) => {
    const f = await begin({ fork: () => ANSWER });
    await step(f, 20_000);
    await call(f);
    for (const text of events) { if (text === 'notice') { await step(f, 51_000); expect((await read(f, 'tu-1')).at(-1)).toContain("The user's messages since your last frontier call"); } else await say(f, text); }
    f.advance(1_000);
    const text = await resultOf(call(f));
    if (listed.length > 0) expect(text.includes(`${RESULT(...listed)}\nhandoff-compaction is experimental`)).toBe(true); // the block ends the call's own text, before the footer
    expect(text.includes('Is each one')).toBe(listed.length > 0);
  });

  it('a rewrite call and a sub-agent call end with no block, though main has prompts since the previous call', async () => {
    const f = await begin({ fork: () => ANSWER, env: { HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS: '1' } });
    await step(f, 20_000);
    await call(f);
    await spawn(f);
    await store(f, A1);
    await say(f, 'bump the version');
    f.advance(1_000);
    expect(await resultOf(store(f, A1, 'tu-a2'))).not.toContain('Is each one');
    expect(await resultOf(call(f, { ...SECTIONS, rewrite: true }))).not.toContain('Is each one');
    await say(f, 'and the changelog');
    f.advance(1_000);
    expect(await resultOf(call(f))).toContain(`${RESULT('and the changelog')}\nhandoff-compaction is experimental`); // the rewrite call set the mark: only this later prompt is listed
  });
});
