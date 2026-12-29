// Main chats whose fixed context sits at or near the ceiling, driven through the hooks as Claude Code asks: when an ask is held, when it compacts, and what the user is told.
import { afterEach, describe, expect, it } from 'vitest';
import { A1, FORWARD, SECTIONS, begin, cleanup, fromFacts, logged, rows, spawn, step, store, transcript, type Fake } from './fakes/session.ts';
import type { Script } from './fakes/engine.ts';

afterEach(cleanup);

/** Main on a 200k window: ceiling 120k, room 30k, a nudge every 10k; Claude Code asks from 63k. */
const heavy = (script: Script = {}): Promise<Fake> => begin({ window: 200_000, ...script });
const NATIVE = { messages: [{ role: 'user', text: "Claude Code's own summary", toolUses: [], handle: 's1' }] };
/** One automatic ask, by what answered it: held, compacted by the plugin, or left to Claude Code's own summary. */
async function ask(f: Fake, agentId?: string): Promise<'hold' | 'mechanical' | 'frontier' | 'native'> {
  const out = await f.dispatch('session.compact', { trigger: 'auto', messages: transcript(), ...(agentId ? { agentId } : {}) }, async () => NATIVE);
  if (out === NATIVE) return 'native';
  if (out.skip !== undefined) return 'hold';
  return out.messages.some((m: { text: string }) => m.text.startsWith('[handoff-compaction: no frontier written by the model]')) ? 'mechanical' : 'frontier';
}
/** Main woken by a compaction at `wake`: its first request at `fixed`, then a request too long, which compacts at any size. */
async function woken(f: Fake, fixed: number, wake: number): Promise<void> {
  await step(f, fixed);
  const first = await ask(f);
  expect(first === 'hold' ? await ask(f) : first).toBe('mechanical');
  await step(f, wake);
  await step(f, wake);
}

describe("main's compaction point: its ceiling, or its nudge room past the size it last woke at", () => {
  it.each<[string, number, number, number, string]>([
    ['fixed 130k, woke at 135k, read at 140k', 130_000, 135_000, 140_000, 'hold'],
    ['one token under its room', 130_000, 135_000, 164_999, 'hold'],
    ['fixed 130k, woke at 135k, read at 165k', 130_000, 135_000, 165_000, 'mechanical'],
    ['fixed 100k, its wake pushed it over the ceiling to 125k, read at 130k', 100_000, 125_000, 130_000, 'hold'],
    ['fixed 60k, woke at 70k, read at the 120k ceiling', 60_000, 70_000, 120_000, 'mechanical'],
    ['one token under the ceiling', 60_000, 70_000, 119_999, 'hold'],
    ['room past the window: one token under the window', 180_000, 185_000, 199_999, 'hold'],
    ['room past the window: at the window, where no request fits', 180_000, 185_000, 200_000, 'mechanical'],
  ])('%s', async (_name, fixed, wake, reading, want) => {
    const f = await heavy();
    await woken(f, fixed, wake);
    await step(f, reading);
    expect(await ask(f)).toBe(want);
  });

  it.each([[159_999, 'hold'], [160_000, 'mechanical']])('before its first wake its first size, 130k, stands in: read at %i', async (reading, want) => {
    const f = await heavy();
    await step(f, 130_000);
    await step(f, reading);
    expect(await ask(f)).toBe(want);
  });

  it('holds every ask of a chat that never fits under its ceiling, one a request, and compacts the first request too long', async () => {
    const f = await heavy();
    await woken(f, 130_000, 135_000);
    const asks: string[] = [];
    for (const tokens of [136_000, 140_000, 150_000, 160_000]) (await step(f, tokens), asks.push(await ask(f)));
    expect([asks, await ask(f)]).toEqual([['hold', 'hold', 'hold', 'hold'], 'mechanical']);
    const held = (await rows(f)).filter((r) => r.event === 'compact' && r.why === 'floor'); // the first of each streak; the rest are folded
    expect(held.map((r) => [r.decision, r.tokens, r.ceiling, r.point])).toEqual([['skip', 130_000, 120_000, 160_000], ['skip', 136_000, 120_000, 165_000]]);
  });

  it('measures the room from the size the wake left, never what its next request read', async () => {
    const f = await heavy();
    await step(f, 60_000);
    expect([await ask(f), await ask(f)]).toEqual(['hold', 'mechanical']);
    for (const tokens of [110_000, 139_999]) await step(f, tokens);
    expect(await ask(f)).toBe('hold');
    await step(f, 140_000);
    expect(await ask(f)).toBe('mechanical');
  });

  it.each<[string, Record<string, string>, number, number, [number, string][]]>([
    ['a 100k ceiling on a 1M window, whose 150k nudge start counts as a quarter of it', { HANDOFF_COMPACTION_MAIN_CEILING: '100000', HANDOFF_COMPACTION_MAIN_NUDGE_START: '' }, 44_000, 70_000, [[99_999, 'hold'], [100_000, 'mechanical']]],
    ['that chat woken at 90k', { HANDOFF_COMPACTION_MAIN_CEILING: '100000', HANDOFF_COMPACTION_MAIN_NUDGE_START: '' }, 44_000, 90_000, [[114_999, 'hold'], [115_000, 'mechanical']]],
    ['a working room the user set, taken whole', { HANDOFF_COMPACTION_MAIN_NUDGE_ROOM: '50000' }, 130_000, 135_000, [[184_999, 'hold'], [185_000, 'mechanical']]],
  ])('by the sizes set: %s', async (_name, env, fixed, wake, want) => {
    const f = await heavy({ window: 1_000_000, env });
    await woken(f, fixed, wake);
    const got: [number, string][] = [];
    for (const [tokens] of want) (await step(f, tokens), got.push([tokens, await ask(f)]));
    expect(got).toEqual(want);
  });

  it("measures the room from the size Claude Code's own summary left too, under HANDOFF_COMPACTION_CEILING_NATIVE", async () => {
    const f = await heavy({ env: { HANDOFF_COMPACTION_CEILING_NATIVE: '1' } }), asks: string[] = [];
    await step(f, 80_000);
    for (const tokens of [120_000, 122_000, 151_999, 152_000]) (await step(f, tokens), asks.push(await ask(f)));
    expect(asks).toEqual(['native', 'hold', 'hold', 'native']);
  });

  it('installs a stored frontier at the next ask under the point, and leaves a sub-agent its plain ceiling', async () => {
    const f = await heavy();
    await woken(f, 130_000, 135_000);
    await step(f, 146_000);
    await store(f);
    expect(await ask(f)).toBe('frontier');
    await spawn(f);
    await step(f, 130_000, A1);
    expect(await ask(f, A1)).toBe('mechanical');
  });

  it("calls a notice the last only once one more step reaches the point, naming the point as the plugin's limit", async () => {
    const f = await heavy();
    await woken(f, 130_000, 135_000);
    const said: string[] = [];
    for (const tokens of [145_000, 155_000]) {
      await step(f, tokens);
      const out = await f.dispatch('tool.call', { tool: 'Read', tool_use_id: `tu-${tokens}` }, async () => ({ result: 'ok' }));
      said.push(/the plugin's limit \d+k/.exec(out.context.join('\n'))?.[0] ?? 'none');
    }
    expect(said).toEqual(['none', "the plugin's limit 165k"]);
    expect((await rows(f)).filter((r) => r.event === 'nudge').map((r) => [r.tokens, r.last]).slice(-2)).toEqual([[145_000, false], [155_000, true]]);
  });
});

describe('what the user is told of a chat held past its ceiling', () => {
  const breakdown = { rawMaxTokens: 100_000, autocompactSource: 'env', autoCompactThreshold: 63_000, isAutoCompactEnabled: true, model: 'claude-sonnet-4-5', categories: [{ id: 'system_prompt', kind: 'used', tokens: 20_000 }, { id: 'mcp_tools', kind: 'used', tokens: 80_000 }, { id: 'memory_files', kind: 'used', tokens: 10_000 }, { id: 'messages', kind: 'used', tokens: 9_000 }, { id: 'free_space', kind: 'free', tokens: 81_000 }] };
  const LOAD = 'Load fewer tools, skills and MCP servers (a gateway without tool search is sent every tool whole).';
  const told = (f: Fake) => f.texts().filter((t) => t.includes('past its ceiling'));

  it('is one line a wake, however many asks are held, naming the size it woke at and the largest part of its fixed context', async () => {
    const f = await heavy({ breakdown });
    await woken(f, 100_000, 125_000);
    for (const tokens of [126_000, 130_000, 140_000]) (await step(f, tokens), expect(await ask(f)).toBe('hold'));
    const line = (woke: string, until: string) => `main is held past its ceiling 120k until ${until}: it was ${woke} after its last compaction, and compacted now it would wake there again. Its fixed context, which no compaction removes, is 110k, most of it its MCP tools (80k). ${LOAD}`;
    expect(told(f)).toEqual([line('125k', 'it reaches 155k')]);
    expect(await ask(f)).toBe('mechanical'); // no request between: too long
    for (const tokens of [180_000, 180_000, 185_000]) await step(f, tokens);
    for (let held = 0; held < 2; held += 1) (expect(await ask(f)).toBe('hold'), await step(f, 190_000));
    expect(told(f)).toEqual([line('125k', 'it reaches 155k'), line('180k', 'a request no longer fits its 200k window')]);
    expect(await logged(f, 'warnings', 'floor-held')).toEqual(told(f));
  });

  it('says so with no breakdown to name the cause from, and nothing in a chat whose ceiling holds', async () => {
    const f = await heavy({ breakdown: null }), light = await heavy({ breakdown });
    await step(f, 130_000), await step(f, 131_000);
    expect(await ask(f)).toBe('hold');
    expect(told(f)).toEqual([]); // with no breakdown the ask point is the whole window: the point lies under it, and Claude Code asks there
    await woken(light, 60_000, 70_000);
    await step(light, 100_000);
    expect([await ask(light), told(light)]).toEqual(['hold', []]);
  });
});

const note = (f: Fake, n: number) => f.dispatch('prompt.submit', { text: `<task-notification>${n} ${'y'.repeat(3_000)}</task-notification>`, origin: { kind: 'task-notification' } }, async () => ({ text: '', origin: { kind: 'task-notification' } }));
/** Main at 110k with 600k characters of notifications, its measured ratio 12 (out of range: unmeasured). */
async function noisy(): Promise<Fake> {
  let chars = 1_000;
  const f = await heavy({ messages: (args) => ((args as { as?: string } | undefined)?.as === 'api' ? [{ role: 'user', content: [{ type: 'text', text: 'x'.repeat(chars) }] }] : []) });
  await step(f, 100_000);
  chars = 121_000;
  await step(f, 110_000);
  for (let n = 0; n < 200; n += 1) await note(f, n);
  return f;
}
const size = (messages: { text: string }[]) => messages.reduce((n, m) => n + m.text.length, 0);

describe('a chat with a huge notification history and no measured ratio', () => {
  it('is never woken mechanically for an ask held before its turn was aborted', async () => {
    const f = await noisy();
    expect(await ask(f)).toBe('hold');
    await f.dispatch('turn.complete', { reason: 'aborted', answer: '', durationMs: 1, isAborted: true, turnId: 't1' }, async () => ({}));
    expect(await ask(f)).toBe('hold');
    expect((await rows(f)).filter((r) => r.event === 'compact' && r.decision !== 'skip')).toEqual([]);
  });

  it('wakes below the context it replaces on a request too long inside a turn, naming what it left out', async () => {
    const f = await noisy();
    expect(await ask(f)).toBe('hold');
    const r = await f.dispatch('session.compact', { trigger: 'auto', messages: transcript() }, async () => NATIVE);
    expect(size(r.messages)).toBeLessThan(40_000); // the notices' share of the budget, never their 600k characters
    expect(fromFacts(r)[0]!.text).toMatch(/\n\(\d+ older not carried\)/);
  });
});

/** The receipt's first sentence line of a handoff_compaction call, `args` beside the sections. */
async function called(f: Fake, args: Record<string, unknown> = {}): Promise<string> {
  const out = await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-h', ...SECTIONS, ...args }, async () => ({ result: 'not ours' }));
  return out.result.split('\n').find((l: string) => l.startsWith('Frontier ')) ?? out.result;
}
/** Main whose lean wake settled at 107k, then a mechanical one that landed at 325k above the 123k it replaced. */
async function inflated(script: Script = {}): Promise<Fake> {
  const f = await heavy({ window: 1_000_000, ...script });
  await step(f, 200_000);
  expect([await ask(f), await ask(f)]).toEqual(['hold', 'mechanical']);
  await step(f, 107_000);
  await step(f, 107_000);
  await step(f, 123_000);
  expect([await ask(f), await ask(f)]).toEqual(['hold', 'mechanical']);
  await step(f, 325_000);
  await step(f, 325_000);
  return f;
}

describe('what a call is judged against', () => {
  it('compacts a call at 325k after a mechanical wake landed above what it replaced', async () => {
    const f = await inflated();
    expect(await called(f)).toMatch(/^Frontier stored/);
    expect(await ask(f)).toBe('frontier');
  });

  it('judges a chat no wake ever measured lean by the plain nudge start', async () => {
    const f = await heavy({ window: 1_000_000 });
    await step(f, 60_000);
    expect([await ask(f), await ask(f)]).toEqual(['hold', 'mechanical']);
    await step(f, 200_000);
    await step(f, 200_000);
    expect(await called(f)).toMatch(/^Frontier stored/);
  });

  it('comes right for a chat whose state an older build saved inflated', async () => {
    const state = new Map<string, { value: unknown; version: number }>(), files = {};
    const first = await inflated({ state, files });
    const strip = (v: unknown): unknown => (Array.isArray(v) ? v.map(strip) : typeof v === 'object' && v !== null ? Object.fromEntries(Object.entries(v).filter(([k]) => !['inflated', 'woke', 'leanFloor'].includes(k)).map(([k, x]) => [k, strip(x)])) : v);
    for (const [key, held] of state) state.set(key, { ...held, value: strip(held.value) });
    for (const [path, file] of Object.entries(files as Record<string, { content: string }>)) if (path.endsWith('state.json')) file.content = JSON.stringify(strip(JSON.parse(file.content)));
    const f = await heavy({ window: 1_000_000, state, files, home: first.home });
    await step(f, 325_000);
    expect(await called(f)).toMatch(/^Frontier stored/);
  });

  it("counts from the usual size once Claude Code's own summary ran because both wakes failed", async () => {
    const f = await inflated();
    const poisoned = [{ role: 'user', get text(): string { throw new Error('unreadable message'); }, toolUses: [] }];
    expect(await ask(f)).toBe('hold');
    expect(await f.dispatch('session.compact', { trigger: 'auto', messages: poisoned }, async () => NATIVE)).toBe(NATIVE);
    await step(f, 330_000); // under the 325k the summary left plus its room, over the old lean floor plus it
    expect(await called(f)).toMatch(/^Frontier updated/);
  });

  it('says from what size a call compacts and where the context is, when it compacts nothing', async () => {
    const f = await heavy({ window: 1_000_000 });
    await step(f, 10_000);
    expect(await called(f)).toBe('Frontier updated. Nothing compacts: a call compacts from 30k and your context is at 10k. Carry on; a handoff-compaction notice asks for the call once it has grown enough.');
  });

  it.each([[undefined, /^Frontier updated/, 'hold'], [false, /^Frontier updated/, 'hold'], ['false', /^Frontier updated/, 'hold'], [true, /^Frontier stored/, 'frontier']])('with now %s at 10k', async (now, receipt, next) => {
    const f = await heavy({ window: 1_000_000 });
    await step(f, 10_000);
    expect(await called(f, now === undefined ? {} : { now })).toMatch(receipt);
    expect(await ask(f)).toBe(next);
  });
});
