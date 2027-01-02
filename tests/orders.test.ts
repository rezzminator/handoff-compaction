import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeEngine, typePrompt, usage, type FileEntry, type Script } from './fakes/engine.ts';
import { ORDERS_HEADING, ordersSection } from '../plugins/handoff-compaction/src/orders.ts';
import type { BuiltMessage, WakeMessage } from '../plugins/handoff-compaction/src/kept.ts';
import { buildWake, mechanicalWake, type WakeFacts } from '../plugins/handoff-compaction/src/wake.ts';

// Standing orders: a numbered list the model adds to and removes from by number, shown above everything else in every
// wake. An order stays until a call removes it: a call that leaves orders out changes nothing.

const ORDER = 'do not spawn more';
/** An order as a party holds it. */
const order = (id: number, text: string, round = 0) => ({ id, kind: 'order' as const, text, round });
/** The wake's section that opens with `heading`, whole. */
const sectionOf = (text: string, heading: string): string | undefined => text.split('\n\n').find((s) => s.startsWith(heading));

describe('the wake renders the standing orders above everything', () => {
  type Msg = WakeMessage & { handle: string };
  const call: Msg = { role: 'assistant', text: 'compacting', toolUses: [{ tool_use_id: 't9', tool: 'mcp__handoff-compaction__handoff_compaction', input: {} }], handle: 'h1' };
  const answer: Msg = { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: 't9', text: 'Frontier stored' }], handle: 'h2' };
  const facts: WakeFacts = { user: [{ at: Date.UTC(2026, 9, 27, 14, 53), text: 'Alright, do not spawn more' }], notices: [], received: [], skills: [], unattributedSkills: [] };
  const shared = { messages: [call, answer], party: 'main' as const, tokens: 41_000, askPoint: 63_000, now: 0, charsPerToken: 3.5, facts: () => facts };
  const orders = [order(1, ORDER), order(3, 'never force-push')];

  it('opens the facts with each live order by its number, before every other section, and the frontier works within them', () => {
    const wake = buildWake({ ...shared, toolUseId: 't9', frontier: '## next\nround 2', orders });
    const f = (wake.messages[0] as BuiltMessage).text;
    const sections = f.split('\n\n').filter((s) => s.startsWith('## '));
    expect(sections[0]).toBe(`## Standing orders — each binds until the user lifts it or the goal it was given for is closed\n[1] ${ORDER}\n[3] never force-push`);
    expect(f.indexOf(ORDERS_HEADING)).toBeLessThan(f.indexOf("## The user's messages"));
    expect((wake.messages[1] as BuiltMessage).text.split('\n')[0]).toBe('[handoff-compaction: frontier] Below is your frontier as handoff-compaction holds it: continue from its ## next, within the standing orders above.');
    expect(wake.sizes[0]).toEqual({ section: ORDERS_HEADING, chars: sections[0]!.length });
    const aged = buildWake({ ...shared, toolUseId: 't9', frontier: '## next\nround 2', rounds: 2, orders: [orders[0]!, order(3, 'never force-push', 2)] });
    expect(sectionOf((aged.messages[0] as BuiltMessage).text, ORDERS_HEADING)).toBe(`${ORDERS_HEADING}\n[1] ${ORDER} [2 rounds unchanged]\n[3] never force-push`);
    expect((aged.messages[1] as BuiltMessage).text.split('\n')[0]).toBe('[handoff-compaction: frontier] Below is your frontier as handoff-compaction holds it: continue from its ## next, within the standing orders above. An item tagged [N rounds unchanged] has passed N compactions with no change: keep it only while it is still true and still needed, and a standing order while it binds.');
  });

  it('carries them whole whatever the budget, and the mechanical wake carries them the same way', () => {
    const long = 'never '.repeat(20_000).trim();
    const built = buildWake({ ...shared, askPoint: 1_000, toolUseId: 't9', frontier: 'h', orders: [order(1, long)] });
    expect(sectionOf((built.messages[0] as BuiltMessage).text, ORDERS_HEADING)).toBe(`${ORDERS_HEADING}\n[1] ${long}`);
    const mech = mechanicalWake({ ...shared, reason: { kind: 'ceiling', ceiling: 120_000 }, orders: [order(1, ORDER)] });
    expect(sectionOf((mech.messages[0] as BuiltMessage).text, ORDERS_HEADING)).toBe(`${ORDERS_HEADING}\n[1] ${ORDER}`);
    expect((mech.messages[1] as BuiltMessage).text).toContain('then continue, within the standing orders above;');
  });

  it('has no section and no clause with no orders', () => {
    expect(ordersSection([])).toBeUndefined();
    const wake = buildWake({ ...shared, toolUseId: 't9', frontier: 'h', orders: [] });
    expect((wake.messages[0] as BuiltMessage).text.split('\n\n')[0]).toMatch(/^\[handoff-compaction: facts\]/);
    expect(sectionOf((wake.messages[0] as BuiltMessage).text, '## Standing orders')).toBeUndefined();
    expect((wake.messages[1] as BuiltMessage).text.split('\n')[0]).toBe('[handoff-compaction: frontier] Below is your frontier as handoff-compaction holds it: continue from its ## next.');
  });
});

// The adapter, end to end: the bug as it happened (2026-10-27): frontier A quoted the user's "do not spawn more",
// frontier B dropped it, and the woken agent spawned 12 paid chats. Held as a list, B cannot drop it by leaving it out.
type Fake = ReturnType<typeof fakeEngine>;
const fakes: Fake[] = [];
afterEach(() => {
  for (const f of fakes.splice(0)) {
    expect(f.unscripted, 'every $ call the plugin made was scripted').toEqual([]);
    f.cleanup();
  }
});

const FORWARD = 'mcp__handoff-compaction__handoff_compaction';
/** A first call's lines: its orders, then one thread. */
const first = (orders: string[] = [], { todo = ['round 2'], done = ['round 1'] } = {}) =>
  [...(orders.length > 0 ? ['## orders', ...orders.map((o) => `+ ${o}`)] : []), '## T1 Round', 'goals:', '+ finish the round', 'todo:', ...todo.map((t) => `+ ${t}`), 'done:', ...done.map((d) => `+ ${d}`), 'next: wait for the chats'].join('\n');
const FIRST = { changes: first() };
const ordered = { changes: first([ORDER]) };
/** The fake clock's time at every call (`begin`), as an item's `added` stores it. */
const ADDED = '2026-10-27T14:53:00.000Z';
async function begin(script: Script = {}): Promise<Fake> {
  const env = { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000', HANDOFF_COMPACTION_MAIN_CEILING: '120000', HANDOFF_COMPACTION_MAIN_NUDGE_START: '30000', HANDOFF_COMPACTION_MAIN_NUDGE_EVERY: '10000', ...script.env };
  const f = fakeEngine({ window: 1_000_000, now: Date.UTC(2026, 9, 27, 14, 53), ...script, env });
  fakes.push(f);
  await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
  return f;
}
const say = (f: Fake, text: string) => typePrompt(f, text);
const call = (f: Fake, id: string, args: Record<string, unknown>) =>
  f.dispatch('tool.call', { tool: FORWARD, tool_use_id: id, ...args }, async () => ({ result: 'not ours' })).then((r: { result: string }) => r.result.split('\n'));
const step = (f: Fake, tokens: number, party: { agentId?: string } = {}) =>
  f.dispatch('turn.step', { turnId: 't1', index: 0, model: 'claude-sonnet-4-5', messageCount: 4, ...party }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(tokens) }));
/** A woken main past its notice point again: two readings settle its floor at 20k, the third stands its 30k nudge start above it, so its next call compacts. */
const grown = async (f: Fake) => { for (const tokens of [20_000, 20_000, 50_000]) await step(f, tokens); };
const transcript = (id: string) => [
  { role: 'user', text: 'start', toolUses: [], handle: 'h0' },
  { role: 'assistant', text: 'compacting', toolUses: [{ tool_use_id: id, tool: FORWARD, input: FIRST }], handle: 'h1' },
  { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: id, text: 'Frontier stored' }], handle: 'h2' },
];
const ask = (f: Fake, messages: unknown[], trigger = 'auto') => f.dispatch('session.compact', { trigger, messages }, async () => ({ skip: 'native ran' }));
const ordersIn = async (f: Fake, id: string): Promise<string | undefined> => sectionOf((await ask(f, transcript(id))).messages[0].text, ORDERS_HEADING);
async function rows(f: Fake): Promise<Record<string, unknown>[]> {
  await f.dispatch('session.end', { reason: 'other' }, async () => ({}));
  const dir = join(f.home, '.local/state/handoff-compaction/logs/decisions');
  return readdirSync(dir).filter((n) => n.endsWith('.jsonl')).flatMap((n) => readFileSync(join(dir, n), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
}

// Each case drives several frontier cycles through the hooks: CPU-bound seconds that a loaded host stretches past vitest's 5 s default.
describe('the standing orders and the other lists, through the hooks and their files', () => {
  it('keeps an order a later call leaves out, and drops it only on its number', async () => {
    const f = await begin();
    await say(f, 'Alright, do not spawn more, let these finish and finilize it');
    expect((await call(f, 'tu-a', ordered)).slice(0, 5)).toEqual(['Added to orders: [1]', 'Opened T1 Round', 'Added to T1 goals: [2]', 'Added to T1 todo: [3]', 'Added to T1 done: [4]']);
    expect((await call(f, 'tu-b', { changes: 'next: merge round 2' })).slice(0, 1)).toEqual(['next replaced']);
    expect(await ordersIn(f, 'tu-b')).toBe(`${ORDERS_HEADING}\n[1] ${ORDER}`);

    await grown(f);
    expect((await call(f, 'tu-c', { changes: 'next: spawn' })).slice(0, 1)).toEqual(['next replaced']);
    expect(await ordersIn(f, 'tu-c')).toBe(`${ORDERS_HEADING}\n[1] ${ORDER} [1 round unchanged]`);

    await grown(f);
    expect((await call(f, 'tu-d', { changes: '## orders\n- 1' })).slice(0, 1)).toEqual([`Removed from orders: [1] ${ORDER}`]);
    expect(await ordersIn(f, 'tu-d')).toBeUndefined();
    const r = await rows(f);
    expect(r.filter((row) => row.event === 'stored').map((row) => row.lists)).toEqual([{ open: 1, add: 4, next: 1 }, { next: 1 }, { next: 1 }, { remove: 1 }]);
    expect(JSON.stringify(r)).not.toContain(ORDER);
  });

  it.each([['standing_orders', [{ order: ORDER }]], ['lifted', [{ order: ORDER, by: 'spawn as many chats as you need' }]]])('answers `%s`, a field of an older call, with how it is sent now, and changes no order', async (field, value) => {
    const f = await begin();
    const lines = await call(f, 'tu-a', { changes: first(['never push']), [field]: value });
    expect(lines.filter((line) => line.startsWith(field))).toEqual([`${field} is no field: ignored. Send what it holds as lines of changes.`]);
    await ask(f, transcript('tu-a'));
    await call(f, 'tu-b', { changes: 'next: go on' });
    expect(await ordersIn(f, 'tu-b')).toBe(`${ORDERS_HEADING}\n[1] never push`);
  });

  it("carries the order into the mechanical wake, and across the user's /compact", async () => {
    const f = await begin();
    await call(f, 'tu-a', ordered);
    expect(await ask(f, transcript('tu-a'), 'manual')).toEqual({ skip: 'native ran' });
    await step(f, 40_000);
    await step(f, 125_000);
    const mech = await ask(f, transcript('tu-x'));
    expect(mech.messages[1].text).toMatch(/^\[handoff-compaction: no frontier written by the model\]/);
    expect(sectionOf(mech.messages[0].text, ORDERS_HEADING)).toBe(`${ORDERS_HEADING}\n[1] ${ORDER}`);
  });

  it('keeps every number and stored file across a restart, read back from its files, with each value that left in its history', async () => {
    const home = mkdtempSync(join(tmpdir(), 'fc-orders-'));
    const files: Record<string, FileEntry> = {};
    const root = join(home, '.local/state/handoff-compaction', basename(home), 'session-1');
    const before = await begin({ home, files });
    expect((await call(before, 'tu-a', { changes: first([ORDER], { todo: ['round 2', 'round 3', 'round 4'] }) })).slice(0, 5)).toEqual(['Added to orders: [1]', 'Opened T1 Round', 'Added to T1 goals: [2]', 'Added to T1 todo: [3], [4], [5]', 'Added to T1 done: [6]']);
    expect((await call(before, 'tu-b', { changes: '## T1\nx 3: round 2, green\n[4] round 3, twice\ntodo:\n+ round 5\n- 5', storage: { add: [{ name: 'API Survey', description: 'the API survey', value: '# s' }] } })).slice(0, 6)).toEqual(['Removed from T1 todo: [5] round 4', 'Ticked off in T1: [3]', 'Edited in T1 todo: [4], was: round 3', 'Added to T1 todo: [7]', 'next kept: wait for the chats', 'Stored api-survey.md (3 characters)']);
    await ask(before, transcript('tu-b'));
    const after = await begin({ home, files });
    await grown(after); // the party woke at tu-b's install, as its files keep: its next call compacts once its context grew again
    expect((await call(after, 'tu-c', { changes: '## orders\n+ never push\n## T1\n[2] finish both rounds\ntodo:\n+ round 6', storage: { add: [{ name: 'gate', description: 'the fence command', value: 'x' }], remove: ['api-survey.md'] } })).slice(0, 6)).toEqual(['Added to orders: [8]', 'Edited in T1 goals: [2], was: finish the round', 'Added to T1 todo: [9]', 'next kept: wait for the chats', 'Stored gate.md (1 characters)', 'Storage no longer lists api-survey.md']);
    const wake = await ask(after, transcript('tu-c'));
    expect(sectionOf(wake.messages[0].text, ORDERS_HEADING)).toBe(`${ORDERS_HEADING}\n[1] ${ORDER} [1 round unchanged]\n[8] never push`);
    expect(sectionOf(wake.messages[0].text, '## Storage')).toBe(`## Storage — files in ${root}/storage/\nWhat left your frontier: ${root}/history/items.jsonl\ngate.md — the fence command`);
    expect([files[`${root}/storage/gate.md`]?.content, files[`${root}/history/storage/api-survey.md`]?.content, files[`${root}/storage/api-survey.md`]?.content]).toEqual(['x', '# s', '# s']);
    expect(/=== frontier ===\n([^]*)\n=== end of frontier ===/.exec(wake.messages[1].text)?.[1]).toBe('## T1 Round\ngoals:\n[2] finish both rounds\ntodo:\n[4] round 3, twice [1 round unchanged]\n[7] round 5 [1 round unchanged]\n[9] round 6\ndone:\n[3] round 2, green [1 round unchanged]\n[6] round 1 [1 round unchanged]\n\n## next\nwait for the chats');
    expect(JSON.parse(files[`${root}/state.json`]?.content ?? 'null').rounds).toBe(2);
    expect(files[`${root}/history/items.jsonl`]?.content.trimEnd().split('\n').map((line) => JSON.parse(line))).toEqual([
      { id: 3, at: 'T1 todo', text: 'round 2', left: 'ticked', added: ADDED }, { id: 4, at: 'T1 todo', text: 'round 3', left: 'edited', added: ADDED },
      { id: 5, at: 'T1 todo', text: 'round 4', left: 'removed', added: ADDED }, { id: 2, at: 'T1 goals', text: 'finish the round', left: 'edited', added: ADDED },
    ]);
    const stored = JSON.parse(files[`${root}/frontier.json`]?.content ?? 'null');
    expect([stored.next_id, stored.threads[0].items.map((item: { id: number; round: number; done?: true }) => [item.id, item.round, item.done === true])]).toEqual([10, [[2, 1, false], [3, 0, true], [4, 0, false], [6, 0, true], [7, 0, false], [9, 1, false]]]);
  });

  it('holds a change it could not write, names the frontier and the error without the folder, logs it, and writes it at the next call', async () => {
    let failing: string | undefined = 'EACCES: permission denied';
    let keeping: string | undefined; // the save after a hook of what a restart brings back
    const files: Record<string, FileEntry> = {};
    const f = await begin({ files, writeError: (path) => (path.includes('/frontier.json') ? failing : path.includes('/state.json') ? keeping : undefined) });
    const root = join(f.home, '.local/state/handoff-compaction', basename(f.home), 'session-1');
    expect((await call(f, 'tu-a', FIRST)).slice(5, 6)).toEqual(['Not saved to disk yet: your frontier (EACCES: permission denied); it is held and saved again at your next call.']);
    expect(Object.keys(files).filter((path) => path.includes('/frontier.json'))).toEqual([]);
    expect(f.texts()).toEqual([`writing ${root}/frontier.json failed: EACCES: permission denied; the change is held in memory and written again at the next call`]);
    failing = '$.fs.rename: aborted'; // a hook cancelled mid-write: held and retried, a hook-aborted row, nothing shown, no error row
    expect((await call(f, 'tu-b', { changes: 'next: merge round 2' })).slice(1, 2)).toEqual(['Not saved to disk yet: your frontier ($.fs.rename: aborted); it is held and saved again at your next call.']);
    expect(f.texts()).toEqual([`writing ${root}/frontier.json failed: EACCES: permission denied; the change is held in memory and written again at the next call`]);
    expect((await rows(f)).filter((row) => row.event === 'hook-aborted').map((row) => [row.where, row.file, row.error])).toEqual([['answerForward', 'frontier.json', '$.fs.rename: aborted']]);
    failing = undefined;
    expect((await call(f, 'tu-c', { changes: 'next: merge round 3' })).slice(0, 2)).toEqual(['next replaced', 'Frontier: 43 characters in 3 items (T1 Round 3)']);
    expect(JSON.parse(files[`${root}/frontier.json`]?.content ?? 'null').threads[0].items.map((item: { text: string }) => item.text)).toEqual(['finish the round', 'round 2', 'round 1']);
    expect((await rows(f)).filter((row) => row.event === 'stored').map((row) => row.writeFailed ?? null)).toEqual([['frontier.json'], ['frontier.json'], null]);
    const kept = () => JSON.parse(files[`${root}/state.json`]?.content ?? 'null').kept.party.lasting.stored.toolUseId, shown = f.texts();
    keeping = '$.fs.rename: aborted';
    await call(f, 'tu-d', { changes: 'next: merge round 4' });
    expect([f.texts(), kept()]).toEqual([shown, 'tu-c']);
    expect((await rows(f)).filter((row) => row.event === 'hook-aborted' && row.where === 'keepRestart').map((row) => [row.file, row.error])).toEqual([['state.json', '$.fs.rename: aborted']]);
    keeping = undefined;
    await step(f, 40_000);
    expect(kept()).toBe('tu-d');
  });

  it('applies two calls sent in one response one after the other, the second on the first', async () => {
    const files: Record<string, FileEntry> = {};
    const f = await begin({ files });
    const root = join(f.home, '.local/state/handoff-compaction', basename(f.home), 'session-1');
    const [a, b] = await Promise.all([call(f, 'tu-a', { ...FIRST, storage: { add: [{ name: 'survey', description: 'the survey', value: 'v' }] } }), call(f, 'tu-b', { changes: '## T1\ndone:\n+ round 3' })]);
    expect([a.slice(0, 6), b.slice(0, 2)]).toEqual([['Opened T1 Round', 'Added to T1 goals: [1]', 'Added to T1 todo: [2]', 'Added to T1 done: [3]', 'next set', 'Stored survey.md (1 characters)'], ['Added to T1 done: [4]', 'next kept: wait for the chats']]);
    expect(JSON.parse(files[`${root}/frontier.json`]?.content ?? 'null').threads[0].items.map((item: { id: number; text: string }) => [item.id, item.text])).toEqual([[1, 'finish the round'], [2, 'round 2'], [3, 'round 1'], [4, 'round 3']]);
  });

  it('shows every done item in the wake, a long one cut and whole in the history', async () => {
    const files: Record<string, FileEntry> = {};
    const f = await begin({ files });
    const root = join(f.home, '.local/state/handoff-compaction', basename(f.home), 'session-1');
    const [a, b, c] = ['a', 'b', 'c'].map((letter) => letter.repeat(5_000));
    expect((await call(f, 'tu-a', { changes: first([], { done: [a!, b!, c!] }) })).slice(0, 4)).toEqual(['Opened T1 Round', 'Added to T1 goals: [1]', 'Added to T1 todo: [2]', 'Added to T1 done: [3], [4], [5]']);
    const wake = await ask(f, transcript('tu-a'));
    expect(wake.messages[1].text).toContain(`\ndone:\n${[a!, b!, c!].map((text, at) => `[${at + 3}] ${text.slice(0, 200)} …`).join('\n')}\n`);
    for (const text of [a!, b!, c!]) expect(files[`${root}/history/items.jsonl`]?.content).toContain(text);
    expect(JSON.parse(files[`${root}/frontier.json`]!.content).threads[0].items.map((item: { id: number }) => item.id)).toEqual([1, 2, 3, 4, 5]);
  });

  it("loads the frontier from its files and applies the call though the session state cannot be read", async () => {
    const home = mkdtempSync(join(tmpdir(), 'fc-orders-'));
    const root = join(home, '.local/state/handoff-compaction', basename(home), 'session-1');
    const files: Record<string, FileEntry> = { [`${root}/orders.json`]: { content: JSON.stringify({ next_id: 2, items: [{ id: 1, text: ORDER }] }) } };
    class Down extends Map<string, { value: unknown; version: number }> {
      override get(key: string) {
        if (key.includes('"prompts"')) throw new Error('state store down');
        return super.get(key);
      }
    }
    const f = await begin({ home, files, state: new Down() });
    expect((await call(f, 'tu-a', { changes: first(['never push']) })).slice(0, 2)).toEqual(['Added to orders: [2]', 'Opened T1 Round']);
    expect(await ordersIn(f, 'tu-a')).toBe(`${ORDERS_HEADING}\n[1] ${ORDER}\n[2] never push`);
    expect(f.texts().filter((line) => line.includes('state store down')).length).toBeGreaterThan(0);
  });

  it('keeps each party its own places, in its wake and its file, across two compactions', async () => {
    const files: Record<string, FileEntry> = {}, A1 = 'a1b2c3d4e5';
    const f = await begin({ files, env: { HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT: '1m', HANDOFF_COMPACTION_SUBAGENT_CEILING: '120000', HANDOFF_COMPACTION_SUBAGENT_NUDGE_START: '30000' } });
    await f.dispatch('agent.spawn', { tool_use_id: 'tu-s', prompt: 'Brief', description: 'one', subagentType: 'general-purpose', provider: { kind: 'local' } }, async () => ({ model: 'sonnet', agentId: A1 }));
    const run = async (agentId: string | undefined, id: string, changes: string): Promise<string | undefined> => {
      const party = agentId ? { agentId } : {};
      for (const tokens of [20_000, 20_000, 110_000]) await step(f, tokens, party); // a floor well under the reading the call is made at
      await call(f, id, { keep_skills: [], changes, ...party });
      const out = await f.dispatch('session.compact', { trigger: 'auto', messages: transcript(id), ...party }, async () => ({ skip: 'native ran' }));
      return /## places\n\[.*/.exec(out.messages.map((m: { text: string }) => m.text).join('\n'))?.[0];
    };
    const shown = [await run(undefined, 'tu-1', `${first()}\n## places\n+ main: m.ts:1`), await run(A1, 'tu-2', `${first()}\n## places\n+ agent: a.ts:2`), await run(undefined, 'tu-3', 'next: Again.'), await run(A1, 'tu-4', 'next: Again.')];
    expect(shown).toEqual(['## places\n[4] main: m.ts:1', '## places\n[4] agent: a.ts:2', '## places\n[4] main: m.ts:1 [1 round unchanged]', '## places\n[4] agent: a.ts:2 [1 round unchanged]']);
    const root = join(f.home, '.local/state/handoff-compaction', basename(f.home), 'session-1');
    const kept = (path: string) => JSON.parse(files[join(root, path)]!.content).places.map((item: { id: number; title: string; text: string }) => [item.id, item.title, item.text]);
    expect([kept('frontier.json'), kept(`agents/${A1}/frontier.json`)]).toEqual([[[4, 'main', 'm.ts:1']], [[4, 'agent', 'a.ts:2']]]);
  });
});
