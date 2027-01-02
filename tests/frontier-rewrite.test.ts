import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeEngine, usage, type FileEntry, type Script } from './fakes/engine.ts';
import { held as heldBy } from './fakes/held.ts';
import { rows, SECTIONS } from './fakes/session.ts';
import { callRow } from '../plugins/handoff-compaction/src/call-row.ts';
import { applyCall, parseCall } from '../plugins/handoff-compaction/src/frontier.ts';
import { oversized, replacedSave, replacedText, frontierTokens, rewriteReceipt, rewriteWake } from '../plugins/handoff-compaction/src/frontier-rewrite.ts';
import { attentionBlock, ATTENTION_HEAD } from '../plugins/handoff-compaction/src/frontier-rewrite-text.ts';
import { emptyHeld, type Held } from '../plugins/handoff-compaction/src/lists.ts';
import type { Fs } from '../plugins/handoff-compaction/src/disk.ts';

/** Two orders, one thread holding a goal, an open step and a finished piece, and next, two rounds passed. */
const held = (): Held => ({ ...heldBy('## orders\n+ Never push.\n+ Tests in tests/.\n## T1 U5\ngoals:\n+ Ship U5.\ntodo:\n+ The adapter.\ndone:\n+ The fake.\nnext: Wire session.compact.'), rounds: 2 });
/** Every item as `[id, where, text]`, in the frontier's order. */
const listed = (f: Held) => [...f.orders.map((i) => [i.id, 'orders', i.text]), ...f.threads.flatMap((t) => t.items.map((i) => [i.id, `T${t.id} ${i.kind}${i.done ? ' ✓' : ''}`, i.text]))];
const NOW = Date.UTC(2026, 11, 18), ADDED = '2026-12-18T00:00:00.000Z';

describe('oversized: the stored frontier against HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS', () => {
  const sized = (chars: number): Held => ({ ...emptyHeld(), next: 'o'.repeat(chars) });
  it('is over only past the limit, a token being 2 characters rounded up, at the limit and one token either side; a limit of 0 or no frontier is never over', () => {
    expect([18, 20, 21, 22].map((chars) => oversized(sized(chars), 10))).toEqual([false, false, true, true]);
    expect([oversized(sized(100_000), 0), oversized(undefined, 10)]).toEqual([false, false]);
  });
});

/** A rewrite call applied to `before`; `cut`: it ended cut off. */
const rewrite = (before: Held, changes: string, cut = false) => applyCall(before, { ...parseCall({ rewrite: true, changes }), ...(cut ? { endedBroken: true } : {}) }, NOW);

describe('applyCall: a rewrite call replaces the whole frontier', () => {
  it('holds what it was sent alone: an item said again keeps its number, a new one numbers on, and each that left goes to the files', () => {
    const out = rewrite(held(), '## orders\n+ Never push.\n## T1 U5\ngoals:\n+ Ship U5.\ndone:\n+ The fake, merged.\nnext: Run it.');
    expect([listed(out.held), out.held.next, out.held.rounds]).toEqual([[[1, 'orders', 'Never push.'], [3, 'T1 goal', 'Ship U5.'], [6, 'T1 todo ✓', 'The fake, merged.']], 'Run it.', 2]);
    expect(out.held.threads[0]!.items.find((i) => i.text === 'The fake, merged.')).toMatchObject({ round: 2, added: ADDED });
    expect([out.left.map((l) => [l.id, l.at, l.left]), out.rewrote, out.missing, out.notes]).toEqual([[[2, 'orders', 'removed'], [4, 'T1 todo', 'removed'], [5, 'T1 done', 'removed'], [undefined, 'next', 'edited']], true, [], []]);
  });

  it('keeps a part sent as edits or removes alone and applies them, and a call that arrived cut off keeps every part it never reached', () => {
    const changes = rewrite(held(), '## orders\n- 1\n## T1 U5\ngoals:\n+ Ship U5.\nnext: Run it.');
    expect([listed(changes.held), changes.notes]).toEqual([[[2, 'orders', 'Tests in tests/.'], [3, 'T1 goal', 'Ship U5.']], []]);
    const cut = rewrite(held(), '## orders\n+ Never push.\n', true);
    expect([listed(cut.held), cut.held.next]).toEqual([listed(held()).filter(([id]) => id !== 2), 'Wire session.compact.']);
  });

  it('ticks a goal it names, its result behind it', () => {
    const out = rewrite(held(), '## T1 U5\ngoals:\n[3] Ship U5.\nx 3: merged\n+ Docs.\nnext: Run it.');
    expect([listed(out.held), out.notes]).toEqual([[[3, 'T1 goal ✓', 'Ship U5. — merged'], [6, 'T1 goal', 'Docs.']], []]);
  });

  it('with no item in it keeps the frontier, takes what it does say, and tells the model', () => {
    const out = rewrite(held(), '## T1 U5\n- 4\nnext: Run it.');
    expect([out.rewrote, listed(out.held), out.held.next, out.lines, out.notes]).toEqual([
      false, listed(held()).filter(([id]) => id !== 4), 'Run it.', ['Removed from T1 todo: [4] The adapter.', 'next replaced'], ['rewrite held no item: your frontier stays, changed only as the lines here say.'],
    ]);
  });

  it.each<[string, string, string[]]>([
    ['not named: they stay', '', ['old: a.ts:1']],
    ['sent: they replace the whole list', '## places\n+ new: b.ts:2\n', ['new: b.ts:2']],
    ['only removed from: the rest stay', '## places\n- absent\n', ['old: a.ts:1']],
  ])('places %s', (_name, sent, want) => {
    const out = rewrite(heldBy('## places\n+ old: a.ts:1', held()), `${sent}## T1 U5\ngoals:\n+ Ship U5.\nnext: Run it.`);
    expect(out.held.places.map((p) => `${p.title}: ${p.text}`)).toEqual(want);
  });

  it("keeps an item's title and a step's wait: those sent with it, and the title it held when its text is sent again without one", () => {
    const before = heldBy('## orders\n+ Test home: tests in tests/\n## T1 U5\ngoals:\n+ Ship U5.\ntodo:\n+ Ask: which port (waits on user)');
    const out = rewrite(before, '## orders\n+ No push: never push\n+ tests in  TESTS/\n## T1 U5\ngoals:\n+ Ship U5.\ntodo:\n+ Ask: which port (waits on user)\n+ README (waits on builder)\nnext: Run it.');
    expect([out.held.orders.map((i) => [i.title, i.text]), out.held.threads[0]!.items.map((i) => [i.title, i.text, i.waits]), out.notes]).toEqual([
      [['No push', 'never push'], ['Test home', 'tests in tests/']],
      [[undefined, 'Ship U5.', undefined], ['Ask', 'which port', 'user'], [undefined, 'README', 'builder']],
      [],
    ]);
  });

  it('receipts the whole frontier and each part old → new in tokens, and says when the rewrite is still over the limit, not at it', () => {
    const after = rewrite(held(), '## orders\n+ Never push.\n## T1 U5\ngoals:\n+ Ship U5.\nknown:\n+ x\nnext: Run it.').held;
    const size = frontierTokens(after), lines = rewriteReceipt(held(), after, size);
    expect([size, lines]).toEqual([14, ['Frontier rewritten: 5 → 3 items, 39 → 14 tokens', 'orders: 2 → 1 items, 14 → 6 tokens', 'T1 U5: 3 → 2 items, 15 → 5 tokens']]);
    expect(rewriteReceipt(held(), after, size - 1)).toEqual([...lines, `Still over-sized: ${size} tokens, over the ${size - 1} limit. It is stored as sent; your next compaction call is handoff_compaction with "rewrite": true again.`]);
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
  const REPLACED = '## orders\n[1] Never push.\n[2] Tests in tests/.\n\n## T1 U5\ngoals:\n[3] Ship U5.\ntodo:\n[4] The adapter.\ndone:\n[5] The fake.\n\n## next\nWire session.compact.\n';
  it('holds orders, every thread and next, numbered as they were, no rounds tag, each wait said; an empty frontier says so', () => {
    expect(replacedText(held())).toBe(REPLACED);
    expect(replacedText(emptyHeld())).toBe('The replaced frontier held nothing.\n');
    expect(replacedText(heldBy('## T1 U5\ntodo:\n+ Merge. (waits on builder)\n+ Ask. (waits on user)'))).toBe('## T1 U5\ntodo:\n[1] Merge. (waits on builder)\n[2] Ask. (waiting on the user)\n');
  });
  it('writes each rewrite its own file, never over an earlier one', async () => {
    const disk = new Map<string, string>();
    const fs = { exists: async (p: string) => disk.has(p), write: async (p: string, t: string) => void disk.set(p, t), read: async (p: string) => disk.get(p)!, rename: async (from: string, to: string) => void (disk.set(to, disk.get(from)!), disk.delete(from)), remove: async () => {} } as Fs;
    expect([await replacedSave(fs, '/s', held()), await replacedSave(fs, '/s', emptyHeld())]).toEqual(['/s/frontier-replaced.md', '/s/frontier-replaced.2.md']);
    expect([...disk.entries()]).toEqual([['/s/frontier-replaced.md', REPLACED], ['/s/frontier-replaced.2.md', 'The replaced frontier held nothing.\n']]);
  });
});

// The flow through the adapter: the same door as a handoff_compaction call, its state on disk.
const FORWARD = 'mcp__handoff-compaction__handoff_compaction', A1 = 'a1b2c3d4e5';
const FRONTIER = '## T1 U5\ngoals:\n[1] Ship U5.\ntodo:\n[2] The adapter.\ndone:\n[3] The fake.\n\n## next\nWire session.compact.'; // SECTIONS in a wake: 50 characters, 25 tokens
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
    const first = ((await call(f, FORWARD, 'tu-r1', { rewrite: true, changes: `${SECTIONS.changes.replace('\nnext', '\nknown:\n+ xxxxxxxxxx\nnext')}`, keep_skills: [] })).result as string).split('\n');
    expect(first.slice(0, 4)).toEqual(['Frontier rewritten: 3 → 4 items, 25 → 30 tokens', 'T1 U5: 3 → 4 items, 15 → 20 tokens', 'Still over-sized: 30 tokens, over the 20 limit. It is stored as sent; your next compaction call is handoff_compaction with "rewrite": true again.', `The frontier you replaced is saved whole in ${root(f)}/frontier-replaced.md.`]);
    const second = ((await call(f, FORWARD, 'tu-r2', { rewrite: true, changes: '## T1 U5\ngoals:\n+ Ship.\ndone:\n+ The fake.\nnext: Go.', keep_skills: [] })).result as string).split('\n');
    expect(second.slice(0, 3)).toEqual(['Frontier rewritten: 4 → 2 items, 30 → 9 tokens', 'T1 U5: 4 → 2 items, 20 → 7 tokens', `The frontier you replaced is saved whole in ${root(f)}/frontier-replaced.2.md.`]);
    expect(fileText(f, 'frontier-replaced.md')).toBe(`${FRONTIER}\n`);
    expect(fileText(f, 'frontier-replaced.2.md')).toBe('## T1 U5\ngoals:\n[1] Ship U5.\ntodo:\n[2] The adapter.\ndone:\n[3] The fake.\nknown:\n[4] xxxxxxxxxx\n\n## next\nWire session.compact.\n');
    expect(await stored(f)).toEqual([[false, true], [true, true], [true, false]]);
    await step(f, 130_000);
    const wake = await install(f, 'tu-r2');
    expect(wake).toContain(`=== frontier ===\n## T1 U5\ngoals:\n[5] Ship.\ndone:\n[3] The fake. [1 round unchanged]\n\n## next\nGo.\n=== end of frontier ===\n\nThe frontier your rewrite call replaced is saved whole, every item under its number, in ${root(f)}/frontier-replaced.2.md; the frontier each earlier rewrite replaced is beside it, as frontier-replaced*.md.`);
    expect(wake.includes('ATTENTION')).toBe(false);
  });

  it('says nothing on screen when a cancelled hook cuts the save of the frontier a rewrite replaces', async () => {
    const f = await begin('20', { writeError: (path) => (path.includes('/frontier-replaced') ? '$.fs.rename: aborted' : undefined) });
    await step(f, 64_000);
    await call(f, FORWARD, 'tu-h', { ...SECTIONS, keep_skills: [] });
    await install(f, 'tu-h');
    await step(f, 30_000);
    const shown = f.texts();
    await call(f, FORWARD, 'tu-r1', { rewrite: true, changes: '## T1 U5\ngoals:\n+ Ship.\nnext: Go.', keep_skills: [] });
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
  const REWRITE = { rewrite: true, changes: '## T1 U5\ngoals:\n+ Ship.\nnext: Go.', keep_skills: [] };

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
    expect((await ask(f, agentId, 'tu-r')).messages.map((m: { text: string }) => m.text).join('\n')).toContain('=== frontier ===\n## T1 U5\ngoals:\n[4] Ship.\n\n## next\nGo.\n=== end of frontier ===');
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
    const result = await forward(f, A1, 'tu-r', { rewrite: true, changes: 'next: Go.', keep_skills: [] });
    expect([result.includes('rewrite held no item: your frontier stays'), result.includes('Nothing compacts'), result.includes('Frontier rewritten')]).toEqual([true, true, false]);
    expect([result.includes('(T1 U5 3)'), fileText(f, 'frontier-replaced.md')]).toEqual([true, undefined]);
  });

  it('a rewrite without its next waits one request before it installs, as any call does', async () => {
    const f = await begin('1000');
    await step(f, 10_000);
    expect(await forward(f, A1, 'tu-r', { rewrite: true, changes: '## T1 U5\ngoals:\n+ Ship.', keep_skills: [] })).toContain('without next');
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
