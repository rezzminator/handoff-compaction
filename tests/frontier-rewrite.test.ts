import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeEngine, usage, type FileEntry, type Script } from './fakes/engine.ts';
import { rows } from './fakes/session.ts';
import { callRow } from '../plugins/handoff-compaction/src/call-row.ts';
import { applyCall, parseCall } from '../plugins/handoff-compaction/src/frontier.ts';
import { oversized, replacedSave, replacedText, rewriteReceipt, rewriteWake } from '../plugins/handoff-compaction/src/frontier-rewrite.ts';
import { attentionBlock, ATTENTION_HEAD } from '../plugins/handoff-compaction/src/frontier-rewrite-text.ts';
import { emptyHeld, type Held } from '../plugins/handoff-compaction/src/lists.ts';
import type { Fs } from '../plugins/handoff-compaction/src/disk.ts';

/** A frontier of 77 characters, 39 tokens at 2 a token: two orders, one goal holding a done and a remaining item, and next, two rounds passed. */
const held = (): Held => ({
  ...emptyHeld(),
  next: 'Wire session.compact.',
  rounds: 2,
  lists: { ...emptyHeld().lists, orders: { next_id: 3, items: [{ id: 1, text: 'Never push.', round: 1 }, { id: 2, text: 'Tests in tests/.' }] }, goals: { next_id: 2, items: [{ id: 1, text: 'Ship U5.' }] }, done: { next_id: 2, items: [{ id: 1, text: 'The fake.' }] }, remaining: { next_id: 3, items: [{ id: 2, text: 'The adapter.' }] } },
});
const NOW = Date.UTC(2026, 11, 18), ADDED = '2026-12-18T00:00:00.000Z';

describe('oversized: the stored frontier against HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS', () => {
  const sized = (chars: number): Held => ({ ...emptyHeld(), next: 'o'.repeat(chars) });
  it('is over only past the limit, a token being 2 characters rounded up, at the limit and one token either side; a limit of 0 or no frontier is never over', () => {
    expect([18, 20, 21, 22].map((chars) => oversized(sized(chars), 10))).toEqual([false, false, true, true]);
    expect([oversized(sized(100_000), 0), oversized(undefined, 10)]).toEqual([false, false]);
  });
});

/** A rewrite call applied to `before`; `cut`: it ended cut off. */
const rewrite = (before: Held, input: Record<string, unknown>, cut = false) => applyCall(before, { ...parseCall({ rewrite: true, ...input }), ...(cut ? { endedBroken: true } : {}) }, NOW);

describe('applyCall: a rewrite call replaces the whole frontier', () => {
  it('replaces every list by the texts sent, a copied item number cut from a text, numbers going on, empties a list left out, goals too, and gives each value that left to the files', () => {
    const applied = rewrite(held(), { orders: ['[1] Never push.'], done: { add: ['The fake, merged.'] }, findings: ['x', 7], next: 'Run it.', keep_skills: [] });
    const fresh = (id: number, text: string) => ({ id, text, round: 2, added: ADDED });
    expect(applied.held).toEqual({
      next: 'Run it.', rounds: 2, storage: [],
      lists: { orders: { next_id: 4, items: [fresh(3, 'Never push.')] }, goals: { next_id: 2, items: [] }, decisions: { next_id: 1, items: [] }, done: { next_id: 3, items: [fresh(2, 'The fake, merged.')] }, remaining: { next_id: 3, items: [] }, blocked: { next_id: 1, items: [] }, findings: { next_id: 2, items: [fresh(1, 'x')] } },
    });
    expect(applied.notes).toEqual(['findings.add[1] must be a text; got number: skipped.']);
    expect(applied.changed.map((c) => [c.key, c.left.length])).toEqual([['orders', 2], ['goals', 1], ['done', 1], ['remaining', 1], ['findings', 0], ['next', 1]]);
    expect([applied.rewrote, applied.missing]).toEqual([true, []]); // goals held before and left out: finished work, nothing missing
  });

  it('keeps a list sent as edits or removes alone and applies them, and a call that arrived cut off keeps every list and text it never reached', () => {
    const changes = rewrite(held(), { orders: { remove: [1] }, done: { add: ['The fake, merged.'], edit: [{ id: 1, text: 'x' }] }, remaining: ['The adapter.'], goals: ['Ship U5.'], next: 'Run it.' });
    expect([changes.held.lists.orders.items.map((i) => i.id), changes.held.lists.done.items.map((i) => [i.id, i.text]), changes.notes]).toEqual([[2], [[2, 'The fake, merged.']], ['done.edit[0]: [1] is not a live item: skipped.']]);
    const cut = rewrite(held(), { orders: ['Never push.'] }, true);
    expect([cut.held.lists.orders.items.map((i) => [i.id, i.text]), cut.held.lists.done, cut.held.lists.remaining, cut.held.lists.goals, cut.held.next]).toEqual([[[3, 'Never push.']], held().lists.done, held().lists.remaining, held().lists.goals, 'Wire session.compact.']);
    expect(rewrite({ ...held(), places: { old: 'a.ts:1' } }, { goals: ['Ship U5.'], places: { new: 'b.ts:2' } }, true).held.places).toEqual({ old: 'a.ts:1', new: 'b.ts:2' });
  });

  it('closes a goal it names, its result kept in done, the goal left as closed', () => {
    const out = rewrite(held(), { goals: { add: ['Docs.'], close: [{ id: 1, result: 'merged' }] }, next: 'Run it.' });
    expect([out.held.lists.goals.items.map((g) => g.text), out.held.lists.done.items.map((i) => i.text), out.changed.filter((c) => c.key === 'goals').map((c) => c.left), out.notes]).toEqual([
      ['Docs.'], ['Goal 1 closed: Ship U5. — merged'], [[], [{ id: 1, text: 'Ship U5.', left: 'closed' }]], [],
    ]);
  });

  it('with no item in it keeps the frontier, takes what it does say, and tells the model', () => {
    const out = rewrite(held(), { next: 'Run it.', remaining: { remove: [2] } });
    expect([out.rewrote, out.held.lists.orders, out.held.lists.goals, out.held.lists.remaining.items, out.held.next, out.lines, out.notes]).toEqual([
      false, held().lists.orders, held().lists.goals, [], 'Run it.', ['Removed from remaining: [2] The adapter.', 'next replaced'], ['rewrite held no item: your frontier stays, changed only as the lines here say.'],
    ]);
  });

  it.each<[string, Record<string, unknown>, Record<string, string> | undefined, string[]]>([
    ['not sent: the map stays', {}, { old: 'a.ts:1' }, []],
    ['sent: it replaces the whole map, a null held by none noted', { places: { new: 'b.ts:2', gone: null } }, { new: 'b.ts:2' }, ['places["gone"] is not held: nothing removed.']],
    ['sent empty: none are held', { places: {} }, undefined, []],
    ['sent with nulls alone: those keys leave, the rest stay', { places: { absent: null } }, { old: 'a.ts:1' }, ['places["absent"] is not held: nothing removed.']],
    ['sent with no place in it: the map stays', { places: { new: 7 } }, { old: 'a.ts:1' }, ['places["new"] must be a text or null; got number: skipped.']],
  ])('places %s', (_name, sent, want, notes) => {
    const applied = rewrite({ ...held(), places: { old: 'a.ts:1' } }, { goals: ['Ship U5.'], next: 'Run it.', ...sent });
    expect([applied.held.places, applied.notes]).toEqual([want, notes]);
    expect(applied.changed.some((c) => c.key === 'places')).toBe(JSON.stringify(want) !== JSON.stringify({ old: 'a.ts:1' }));
  });

  it('keeps an item\'s title: the one sent with it, in orders too, and the one an item held when its text is sent again without one', () => {
    const before = held();
    before.lists.done.items[0]!.title = 'Fake built';
    before.lists.orders.items[1]!.title = 'Test home';
    const out = rewrite(before, { orders: [{ title: 'No push', text: 'Never push.' }, 'tests in  TESTS/.'], done: ['The fake.', { title: 'Adapter: ', text: 'The adapter.' }], next: 'Run it.' });
    expect([out.held.lists.orders.items.map((i) => [i.id, i.title, i.text]), out.held.lists.done.items.map((i) => [i.id, i.title, i.text]), out.notes]).toEqual([
      [[3, 'No push', 'Never push.'], [4, 'Test home', 'tests in  TESTS/.']],
      [[2, 'Fake built', 'The fake.'], [3, 'Adapter', 'The adapter.']],
      [],
    ]);
  });

  it('replaces each list whole, numbering on from where it was, and keeps a step\'s waits', () => {
    const fresh = { round: 2, added: ADDED };
    const tree = rewrite(held(), { goals: ['Ship U5.', 'Docs.'], remaining: [{ text: 'The adapter.' }, { text: 'README', waits: 'user' }, { text: 'Bench.' }], done: [{ text: 'The fake.' }], next: 'Run it.' });
    expect([tree.held.lists.goals, tree.held.lists.remaining, tree.held.lists.done]).toEqual([
      { next_id: 4, items: [{ id: 2, text: 'Ship U5.', ...fresh }, { id: 3, text: 'Docs.', ...fresh }] },
      { next_id: 6, items: [{ id: 3, text: 'The adapter.', ...fresh }, { id: 4, text: 'README', waits: 'user', ...fresh }, { id: 5, text: 'Bench.', ...fresh }] },
      { next_id: 3, items: [{ id: 2, text: 'The fake.', ...fresh }] },
    ]);
    expect(tree.notes).toEqual([]);
    const objective = rewrite(held(), { objective: 'Ship U5 now.', remaining: ['The adapter.'], next: 'Run it.' });
    expect([objective.held.lists.goals.items, objective.held.lists.remaining.items, objective.notes]).toEqual([[{ id: 2, text: 'Ship U5 now.', ...fresh }], [{ id: 3, text: 'The adapter.', ...fresh }], ['objective is no field now: taken as a new goal. Send goals.']]);
    const kept = (input: Record<string, unknown>, endedBroken: boolean) => rewrite(held(), input, endedBroken).held.lists.goals.items.map((g) => g.text);
    expect([kept({ objective: 'Docs.', next: 'Run it.' }, true), kept({ objective: 'Docs.', goals: { remove: [1] }, next: 'Run it.' }, false)]).toEqual([['Ship U5.', 'Docs.'], ['Ship U5.', 'Docs.']]); // goals a cut-off call never reached, or sent in a shape that keeps them: the objective joins them
  });

  it('receipts the whole frontier and each list old → new in tokens, and says when the rewrite is still over the limit, not at it', () => {
    const after = rewrite(held(), { orders: ['Never push.'], done: ['The fake, merged.'], findings: ['x'], next: 'Run it.' }).held;
    const lines = ['Frontier rewritten: 5 → 3 items, 39 → 18 tokens', 'orders: 2 → 1 items, 14 → 6 tokens', 'goals: 1 → 0 items, 4 → 0 tokens', 'done: 1 → 1 items, 5 → 9 tokens', 'remaining: 1 → 0 items, 6 → 0 tokens', 'findings: 0 → 1 items, 0 → 1 tokens'];
    expect(rewriteReceipt(held(), after, 18)).toEqual(lines);
    expect(rewriteReceipt(held(), after, 17)).toEqual([...lines, 'Still over-sized: 18 tokens, over the 17 limit. It is stored as sent; your next compaction call is handoff_compaction with "rewrite": true again.']);
  });
});

describe('rewriteWake: what a wake shows of the over-sized state', () => {
  it('shows the limit only while over-sized with handoff_compaction registered, and names that tool', () => {
    const tools = { handoff_compaction: 'mcp__hc__handoff_compaction' };
    expect(rewriteWake({ oversized: true, replaced: '/s/p/frontier-replaced.md' }, 25_000, tools)).toEqual({ oversized: 25_000, replaced: '/s/p/frontier-replaced.md', tool: 'mcp__hc__handoff_compaction' });
    expect(rewriteWake({ oversized: true }, 25_000, {})).toEqual({});
    expect(rewriteWake({ oversized: false }, 25_000, tools)).toEqual({ tool: 'mcp__hc__handoff_compaction' });
  });
});

describe('the replaced frontier saved whole', () => {
  const REPLACED = '## Orders\n[1] Never push.\n[2] Tests in tests/.\n\n## Goals\n[1] Ship U5.\n\n## Remaining\n[2] The adapter.\n\n## Done\n[1] The fake.\n\n## Next\nWire session.compact.\n';
  it('holds orders and every section, each list numbered as it was, no rounds tag; an empty frontier says so', () => {
    expect(replacedText(held())).toBe(REPLACED);
    expect(replacedText(emptyHeld())).toBe('The replaced frontier held nothing.\n');
    expect(replacedText({ ...emptyHeld(), lists: { ...emptyHeld().lists, remaining: { next_id: 3, items: [{ id: 1, text: 'Merge.', waits: 'builder' }, { id: 2, text: 'Ask.', waits: 'user' }] } } })).toBe('## Remaining\n[1] Merge. (waits on builder)\n[2] Ask. (waiting on the user)\n');
  });
  it('writes each rewrite its own file, never over an earlier one', async () => {
    const disk = new Map<string, string>();
    const fs = { exists: async (p: string) => disk.has(p), write: async (p: string, t: string) => void disk.set(p, t), read: async (p: string) => disk.get(p)!, rename: async (from: string, to: string) => void (disk.set(to, disk.get(from)!), disk.delete(from)), remove: async () => {}, mtime: async () => 0 } as Fs;
    expect([await replacedSave(fs, '/s', held()), await replacedSave(fs, '/s', emptyHeld())]).toEqual(['/s/frontier-replaced.md', '/s/frontier-replaced.2.md']);
    expect([...disk.entries()]).toEqual([['/s/frontier-replaced.md', REPLACED], ['/s/frontier-replaced.2.md', 'The replaced frontier held nothing.\n']]);
  });
});

// The flow through the adapter: the same door as a handoff_compaction call, its state on disk.
const FORWARD = 'mcp__handoff-compaction__handoff_compaction', A1 = 'a1b2c3d4e5';
const SECTIONS = { goals: { add: ['Ship U5.'] }, next: 'Wire session.compact.', done: { add: ['The fake.'] }, remaining: { add: ['The adapter.'] } }; // 50 characters: 25 tokens
const FRONTIER = '## Goals\n[1] Ship U5.\n\n## Remaining\n[1] The adapter.\n\n## Done\n[1] The fake.\n\n## Next\nWire session.compact.';
type Fake = ReturnType<typeof fakeEngine>;
const fakes: Fake[] = [], disks = new Map<Fake, Record<string, FileEntry>>();
afterEach(() => {
  for (const f of fakes.splice(0)) (expect(f.unscripted, 'every $ call the plugin made was scripted').toEqual([]), f.cleanup());
});
async function begin(limit: string, script: Script = {}): Promise<Fake> {
  const sizes = (party: string) => ({ [`HANDOFF_COMPACTION_${party}_CEILING`]: '120000', [`HANDOFF_COMPACTION_${party}_NUDGE_START`]: '30000', [`HANDOFF_COMPACTION_${party}_NUDGE_EVERY`]: '10000' });
  const files: Record<string, FileEntry> = {}, f = fakeEngine({ window: 1_000_000, files, ...script, env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000', HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT: '1m', HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS: limit, ...sizes('MAIN'), ...sizes('SUBAGENT') } });
  fakes.push(f), disks.set(f, files);
  await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
  await f.dispatch('agent.spawn', { tool_use_id: 'tu-spawn', prompt: 'Brief for agent one', description: 'one', subagentType: 'general-purpose', provider: { kind: 'local' } }, async () => ({ model: 'sonnet', agentId: A1 }));
  return f;
}
const step = (f: Fake, tokens: number, model = 'claude-sonnet-4-5') =>
  f.dispatch('turn.step', { turnId: 't1', index: 0, model, messageCount: 4, agentId: A1 }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(tokens) }));
const call = (f: Fake, tool: string, id: string, input: Record<string, unknown>) => f.dispatch('tool.call', { tool, tool_use_id: id, agentId: A1, ...input }, async () => ({ result: 'not ours' }));
const transcript = (id: string) => [
  { role: 'user', text: 'Brief for agent one', toolUses: [], handle: 'h0' },
  { role: 'assistant', text: 'storing', toolUses: [{ tool_use_id: id, tool: FORWARD, input: SECTIONS }], handle: 'h1' },
  { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: id, text: 'Frontier stored' }], handle: 'h2' },
];
const install = async (f: Fake, id: string): Promise<string> => ((await f.dispatch('session.compact', { trigger: 'auto', agentId: A1, messages: transcript(id) }, async () => ({ skip: 'native ran' }))).messages as { text: string }[]).map((m) => m.text).find((t) => t.includes('=== frontier ==='))!;
const stored = async (f: Fake) => (await rows(f)).filter((row) => row.event === 'stored').map((row) => [row.rewrite ?? false, row.oversized]);
const fileText = (f: Fake, name: string): string | undefined => disks.get(f)![join(root(f), name)]?.content;
const root = (f: Fake) => join(f.home, '.local/state/handoff-compaction', basename(f.home), 'session-1', 'agents', A1);

describe('the over-sized frontier through the adapter', () => {
  it('sets the state past the limit, at one token under the frontier\'s size, not at it or above; a call then still stores and compacts, its result and wake asking for rewrite true', async () => {
    const lines: string[][] = [], wakes: string[] = [];
    for (const limit of ['24', '25', '26']) {
      const f = await begin(limit);
      await step(f, 64_000);
      lines.push(((await call(f, FORWARD, 'tu-h', { ...SECTIONS, keep_skills: [] })).result as string).split('\n'));
      wakes.push(await install(f, 'tu-h'));
      expect(await stored(f), `limit ${limit}`).toEqual([[false, limit === '24']]);
    }
    const line = 'Your frontier is 25 tokens, over the 24 limit: your next compaction call is handoff_compaction with "rewrite": true, which rewrites the whole frontier from scratch.';
    expect(lines.map((l) => [l.includes(line), l.some((t) => t.startsWith('Frontier stored'))])).toEqual([[true, true], [false, true], [false, true]]);
    expect(wakes[0]).toContain(`${ATTENTION_HEAD}\n\n${attentionBlock('0k')}\n\n=== frontier ===\n${FRONTIER}\n=== end of frontier ===`);
    expect([wakes[1]!.includes(`=== frontier ===\n${FRONTIER}`), wakes[1]!.includes('ATTENTION')]).toEqual([true, false]);
  });

  it('a due rewrite call replaces every list, saves each replaced frontier to its own file, stays over-sized above the limit and clears at or under it', async () => {
    const f = await begin('20');
    await step(f, 64_000);
    await call(f, FORWARD, 'tu-h', { ...SECTIONS, keep_skills: [] });
    await install(f, 'tu-h');
    await step(f, 30_000);
    const first = ((await call(f, FORWARD, 'tu-r1', { rewrite: true, goals: ['Ship U5.'], next: 'Wire session.compact.', done: ['The fake.'], remaining: ['The adapter.'], findings: ['xxxxxxxxxx'], keep_skills: [] })).result as string).split('\n');
    expect(first.slice(0, 7)).toEqual(['Frontier rewritten: 3 → 4 items, 25 → 30 tokens', 'goals: 1 → 1 items, 4 → 4 tokens', 'done: 1 → 1 items, 5 → 5 tokens', 'remaining: 1 → 1 items, 6 → 6 tokens', 'findings: 0 → 1 items, 0 → 5 tokens', 'Still over-sized: 30 tokens, over the 20 limit. It is stored as sent; your next compaction call is handoff_compaction with "rewrite": true again.', `The frontier you replaced is saved whole in ${root(f)}/frontier-replaced.md.`]);
    const second = ((await call(f, FORWARD, 'tu-r2', { rewrite: true, goals: ['Ship.'], next: 'Go.', done: ['The fake.'], keep_skills: [] })).result as string).split('\n');
    expect(second.slice(0, 6)).toEqual(['Frontier rewritten: 4 → 2 items, 30 → 9 tokens', 'goals: 1 → 1 items, 4 → 3 tokens', 'done: 1 → 1 items, 5 → 5 tokens', 'remaining: 1 → 0 items, 6 → 0 tokens', 'findings: 1 → 0 items, 5 → 0 tokens', `The frontier you replaced is saved whole in ${root(f)}/frontier-replaced.2.md.`]);
    expect(fileText(f, 'frontier-replaced.md')).toBe(`${FRONTIER}\n`);
    expect(fileText(f, 'frontier-replaced.2.md')).toBe('## Goals\n[2] Ship U5.\n\n## Remaining\n[2] The adapter.\n\n## Findings\n[1] xxxxxxxxxx\n\n## Done\n[2] The fake.\n\n## Next\nWire session.compact.\n');
    expect(await stored(f)).toEqual([[false, true], [true, true], [true, false]]);
    await step(f, 130_000);
    const wake = await install(f, 'tu-r2');
    expect(wake).toContain(`=== frontier ===\n## Goals\n[3] Ship.\n\n## Done\n[3] The fake.\n\n## Next\nGo.\n=== end of frontier ===\n\nThe frontier your rewrite call replaced is saved whole, every list numbered as it was, in ${root(f)}/frontier-replaced.2.md; the frontier each earlier rewrite replaced is beside it, as frontier-replaced*.md.`);
    expect(wake.includes('ATTENTION')).toBe(false);
  });

  it('says nothing on screen when a cancelled hook cuts the save of the frontier a rewrite replaces', async () => {
    const f = await begin('20', { writeError: (path) => (path.includes('/frontier-replaced') ? '$.fs.rename: aborted' : undefined) });
    await step(f, 64_000);
    await call(f, FORWARD, 'tu-h', { ...SECTIONS, keep_skills: [] });
    await install(f, 'tu-h');
    await step(f, 30_000);
    const shown = f.texts();
    await call(f, FORWARD, 'tu-r1', { rewrite: true, goals: ['Ship.'], next: 'Go.', keep_skills: [] });
    expect(f.texts()).toEqual(shown);
    expect((await rows(f)).filter((row) => row.event === 'hook-aborted').map((row) => [row.where, row.file])).toEqual([['applyForward', 'frontier-replaced']]);
  });

  const who = (agentId?: string) => (agentId === undefined ? {} : { agentId });
  const stepOf = (f: Fake, tokens: number, agentId?: string) =>
    f.dispatch('turn.step', { turnId: 't1', index: 0, model: 'claude-sonnet-4-5', messageCount: 4, ...who(agentId) }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(tokens) }));
  const forward = async (f: Fake, agentId: string | undefined, id: string, input: Record<string, unknown>) =>
    (await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: id, ...who(agentId), ...input }, async () => ({ result: 'not ours' }))).result as string;
  const ask = (f: Fake, agentId: string | undefined, id: string) => f.dispatch('session.compact', { trigger: 'auto', ...who(agentId), messages: transcript(id) }, async () => ({ skip: 'native ran' }));
  const folder = (f: Fake, agentId?: string) => (agentId === undefined ? join(root(f), '../..') : root(f));
  const REWRITE = { rewrite: true, goals: ['Ship.'], next: 'Go.', keep_skills: [] };

  it.each<[string, string, string | undefined]>([
    ['of a sub-agent no notice asked', '1000', A1],
    ['of main no notice asked', '1000', undefined],
    ['with the over-sized flow off', '0', A1],
  ])('a rewrite %s replaces the whole frontier and compacts below the notice size', async (_name, limit, agentId) => {
    const f = await begin(limit);
    await stepOf(f, 10_000, agentId);
    expect(await forward(f, agentId, 'tu-h', { ...SECTIONS, keep_skills: [] })).toContain('Nothing compacts');
    const result = await forward(f, agentId, 'tu-r', REWRITE), lines = result.split('\n');
    expect([lines[0], lines.includes(`The frontier you replaced is saved whole in ${folder(f, agentId)}/frontier-replaced.md.`)]).toEqual(['Frontier rewritten: 3 → 1 items, 25 → 4 tokens', true]);
    expect([lines.some((l) => l.startsWith('Frontier stored')), result.includes('Nothing compacts'), result.includes('rewrite ignored')]).toEqual([true, false, false]);
    const shown = JSON.stringify(callRow({ tool: FORWARD, input: REWRITE, output: result, isErrored: false }));
    expect([shown.includes(' · compacts'), shown.includes('nothing compacts')]).toEqual([true, false]);
    expect(disks.get(f)![join(folder(f, agentId), 'frontier-replaced.md')]?.content).toBe(`${FRONTIER}\n`);
    expect((await ask(f, agentId, 'tu-r')).messages.map((m: { text: string }) => m.text).join('\n')).toContain('=== frontier ===\n## Goals\n[2] Ship.\n\n## Next\nGo.\n=== end of frontier ===');
    expect((await rows(f)).filter((row) => row.event === 'stored').map((row) => [row.rewrite ?? false, row.compacts, row.forced ?? false])).toEqual([[false, false, false], [true, true, true]]);
  });

  it('a rewrite by a woken party with no reading since its wake compacts', async () => {
    const f = await begin('1000');
    await step(f, 64_000);
    await call(f, FORWARD, 'tu-h', { ...SECTIONS, keep_skills: [] });
    await install(f, 'tu-h');
    expect(await forward(f, A1, 'tu-r', REWRITE)).toContain('Frontier stored');
    expect((await ask(f, A1, 'tu-r')).messages).toBeDefined();
  });

  it('a rewrite with no item in it replaces nothing, saves nothing and forces no compaction', async () => {
    const f = await begin('1000');
    await step(f, 10_000);
    await forward(f, A1, 'tu-h', { ...SECTIONS, keep_skills: [] });
    const result = await forward(f, A1, 'tu-r', { rewrite: true, next: 'Go.', keep_skills: [] });
    expect([result.includes('rewrite held no item: your frontier stays'), result.includes('Nothing compacts'), result.includes('Frontier rewritten')]).toEqual([true, true, false]);
    expect([result.includes('(goals 1, done 1, remaining 1)'), fileText(f, 'frontier-replaced.md')]).toEqual([true, undefined]);
  });

  it('a rewrite without its next waits one request before it installs, as any call does', async () => {
    const f = await begin('1000');
    await step(f, 10_000);
    expect(await forward(f, A1, 'tu-r', { rewrite: true, goals: ['Ship.'], keep_skills: [] })).toContain('without next');
    expect((await ask(f, A1, 'tu-r')).skip).toContain('for one request');
    expect((await ask(f, A1, 'tu-r')).messages).toBeDefined();
  });

  it("an ignored model's rewrite stores and changes nothing", async () => {
    const f = await begin('1000');
    await step(f, 10_000, 'claude-haiku-4-5-20251001');
    expect(await forward(f, A1, 'tu-r', REWRITE)).toMatch(/^Nothing stored:/);
    expect([fileText(f, 'frontier.json'), fileText(f, 'frontier-replaced.md')]).toEqual([undefined, undefined]);
    expect((await ask(f, A1, 'tu-r')).messages).toBeUndefined();
  });

  it('a rewrite still over-sized compacts once and forces nothing further: the next notice tells the model, no ask installs', async () => {
    const f = await begin('2');
    await step(f, 10_000);
    expect(await forward(f, A1, 'tu-r', REWRITE)).toContain('Still over-sized: 4 tokens, over the 2 limit.');
    expect((await ask(f, A1, 'tu-r')).messages).toBeDefined();
    const read = async (id: string) => ((await call(f, 'Read', id, { file_path: '/x' })).context ?? []) as string[];
    await step(f, 10_000);
    expect(await read('tu-1')).toEqual([]);
    expect((await ask(f, A1, 'tu-r')).messages).toBeUndefined();
    await step(f, 10_000); // the wake's floor settles on its first two readings
    await step(f, 45_000);
    expect((await read('tu-2')).at(-1)).toContain('with "rewrite": true and your whole frontier rewritten from scratch');
  });
});
