import { describe, expect, it } from 'vitest';
import { DEFAULTS } from '../plugins/handoff-compaction/core/sizes.ts';
import { afterEstimate, ESTIMATE_RATIO, askPointOf, ceilingTokens, charsPerToken, ignoredBy, ignoredMarks, partyMarks, RATIO_MIN_GROWTH, RATIO_RANGE, startWarnings, apiChars, trimmedBelow } from '../plugins/handoff-compaction/src/window.ts';

describe('askPointOf: the ask point from $.session.usage', () => {
  it("is the breakdown's autoCompactThreshold when Claude Code reports one", () => {
    expect(askPointOf({ autoCompactThreshold: 63_000, rawMaxTokens: 100_000, autocompactSource: 'env' }, 1_000_000)).toEqual({ tokens: 63_000, source: 'autoCompactThreshold' });
  });

  it('falls back to rawMaxTokens with auto-compaction off, naming the threshold missing', () => {
    expect(askPointOf({ rawMaxTokens: 1_000_000, autocompactSource: 'model-default' }, 1_000_000)).toEqual({ tokens: 1_000_000, source: 'rawMaxTokens', missing: 'autoCompactThreshold' });
  });

  it("falls back to main's context.window with no breakdown, naming the breakdown missing, and is undefined with no window either", () => {
    expect(askPointOf(undefined, 200_000)).toEqual({ tokens: 200_000, source: 'window', missing: 'breakdown' });
    expect(askPointOf({}, 200_000)).toEqual({ tokens: 200_000, source: 'window', missing: 'autoCompactThreshold' });
    expect(askPointOf(undefined, undefined)).toBeUndefined();
    expect(askPointOf({ autoCompactThreshold: 0 }, 0)).toBeUndefined();
  });
});

describe('ignoredBy (Ignored models)', () => {
  it('is the list entry the model id holds, case-insensitive', () => {
    expect(ignoredBy('claude-haiku-4-5-20251001', ['haiku'])).toBe('haiku');
    expect(ignoredBy('us.anthropic.Claude-HAIKU-5-5', ['haiku'])).toBe('haiku');
    expect(ignoredBy('gpt-6-sol', ['haiku', 'gpt'])).toBe('gpt');
  });

  it('is undefined for a model no entry matches, an empty list, an empty entry or a model not known yet', () => {
    expect(ignoredBy('claude-opus-5-5', ['haiku'])).toBeUndefined();
    expect(ignoredBy('claude-haiku-4-5', [])).toBeUndefined();
    expect(ignoredBy('claude-haiku-4-5', [''])).toBeUndefined();
    expect(ignoredBy(undefined, ['haiku'])).toBeUndefined();
  });
});

describe('ceilingTokens', () => {
  it("is the size against the party's max context", () => {
    expect(ceilingTokens({ percent: 60 }, 200_000)).toBe(120_000);
    expect(ceilingTokens({ percent: 60 }, 1_000_000)).toBe(600_000);
    expect(ceilingTokens({ tokens: 40_000 }, 200_000)).toBe(40_000);
  });
});

describe('apiChars and charsPerToken: the ratio measured on the growth', () => {
  const file = 'x'.repeat(35_000);
  const window = [
    { role: 'user', content: [{ type: 'text', text: 'read the files' }] },
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'both files', signature: 'sig' }, { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a.go' } }, { type: 'tool_use', id: 't2', name: 'Read', input: { file_path: 'b.go' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: file }, { type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: file }, { type: 'image', source: { type: 'base64', data: 'AAAA' } }] }] },
  ];

  it("counts a live window's text, thinking, tool inputs as JSON and tool results' text, and no media", () => {
    expect(apiChars(window)).toBe(14 + 10 + 2 * JSON.stringify({ file_path: 'a.go' }).length + 70_000);
    expect(apiChars([window[2]!])).toBe(70_000);
    expect(apiChars([{ role: 'assistant', content: [{ type: 'tool_use', id: 't3', name: 'Bash' }] }])).toBe(2);
    expect(apiChars([])).toBe(0);
  });

  it('is the character growth over the token growth since the base: 40k of fixed overhead cancels', () => {
    // base: a 12,000-character brief at a 44,800 reading (40k system prompt and tools); then 48,000 characters over 19,200 tokens
    expect(charsPerToken({ chars: 12_000, tokens: 44_800 }, 60_000, 64_000)).toEqual({ ratio: 2.5 });
  });

  it('is unmeasured with no base, reading or characters', () => {
    expect(charsPerToken(undefined, 70_000, 64_000)).toEqual({ why: 'no-base' });
    expect(charsPerToken({ chars: 0, tokens: 40_000 }, 70_000, undefined)).toEqual({ why: 'no-reading' });
    expect(charsPerToken({ chars: 0, tokens: 40_000 }, undefined, 64_000)).toEqual({ why: 'no-chars' });
  });

  it('is unmeasured while the growth is under RATIO_MIN_GROWTH tokens, and measured from it', () => {
    expect(RATIO_MIN_GROWTH).toBe(5_000);
    expect(charsPerToken({ chars: 12_000, tokens: 60_000 }, 21_997, 63_999)).toEqual({ why: 'below-min-growth' });
    expect(charsPerToken({ chars: 12_000, tokens: 60_000 }, 24_500, 65_000)).toEqual({ ratio: 2.5 });
  });

  it('is unmeasured outside RATIO_RANGE, naming the ratio it found', () => {
    expect(RATIO_RANGE).toEqual({ min: 1, max: 8 });
    expect(charsPerToken({ chars: 0, tokens: 40_000 }, 200_000, 60_000)).toEqual({ why: 'out-of-range', delta: 10 });
    expect(charsPerToken({ chars: 100_000, tokens: 40_000 }, 110_000, 60_000)).toEqual({ why: 'out-of-range', delta: 0.5 });
    expect(charsPerToken({ chars: 0, tokens: 40_000 }, 20_000, 60_000)).toEqual({ ratio: 1 });
    expect(charsPerToken({ chars: 0, tokens: 40_000 }, 160_000, 60_000)).toEqual({ ratio: 8 });
  });
});

describe("afterEstimate: a wake's first reading, estimated at its install", () => {
  const row = (id: string, tokens: number, kind = 'used') => ({ id, name: id, tokens, kind });
  const ROWS = [row('system_prompt', 1_000), row('system_tools', 2_000), row('mcp_tools', 3_000), row('memory_files', 4_000), row('skills', 5_000), row('custom_agents', 600), row('mcp_instructions', 700), row('messages', 9_000), row('mcp_tools_deferred', 8_000, 'deferred'), row('autocompact_buffer', 33_000, 'buffer'), row('free_space', 50_000, 'free')];
  const user = (text: string) => ({ role: 'user' as const, text, toolUses: [] });
  const WAKE = [user('f'.repeat(3_500)), { role: 'assistant' as const, text: 'a'.repeat(1_000), toolUses: [{ tool_use_id: 't1', tool: 'Read', input: { p: 'x'.repeat(1_492) } }] }, { role: 'user' as const, text: '', toolUses: [], toolResults: [{ tool_use_id: 't1', text: 'r'.repeat(1_000) }] }]; // 7,000 characters
  it.each<[string, Parameters<typeof afterEstimate>[0], number | undefined]>([
    ["main mid-turn: the system prompt, tools and memory files, and the wake's characters at its ratio", { party: 'main', turnStart: false, breakdown: { categories: ROWS }, messages: WAKE, ratio: 3.5 }, 12_000],
    ["main at a turn's start: every used row but its messages, all the session's first request sent being sent again, never its first reading (a resumed conversation's)", { party: 'main', turnStart: true, first: 140_000, breakdown: { categories: ROWS }, messages: WAKE, ratio: 3.5 }, 18_300],
    ["main at a turn's start with no breakdown: unknown", { party: 'main', turnStart: true, first: 40_000, messages: WAKE, ratio: 3.5 }, undefined],
    ["main never has a brief taken off", { party: 'main', turnStart: false, breakdown: { categories: ROWS }, brief: 700, messages: WAKE, ratio: 3.5 }, 12_000],
    ['a measured ratio converts the characters', { party: 'main', turnStart: false, breakdown: { categories: ROWS }, messages: WAKE, ratio: 2 }, 13_500],
    ['an unmeasured ratio converts at ESTIMATE_RATIO', { party: 'main', turnStart: false, breakdown: { categories: ROWS }, messages: WAKE }, 10_000 + Math.ceil(7_000 / ESTIMATE_RATIO)],
    ['main with no breakdown rows: unknown', { party: 'main', turnStart: false, breakdown: { autoCompactThreshold: 63_000 }, messages: WAKE, ratio: 3.5 }, undefined],
    ['main with no breakdown: unknown', { party: 'main', turnStart: false, messages: WAKE, ratio: 3.5 }, undefined],
    ["a sub-agent: its first reading less the brief it held, and the whole wake", { party: 'subagent', turnStart: false, first: 30_000, brief: 700, messages: WAKE, ratio: 3.5 }, 31_800],
    ["a sub-agent whose brief was never recorded: its first reading whole", { party: 'subagent', turnStart: false, first: 30_000, messages: WAKE, ratio: 3.5 }, 32_000],
    ['a sub-agent with no reading yet: unknown', { party: 'subagent', turnStart: false, messages: WAKE, ratio: 3.5 }, undefined],
  ])('%s', (_name, given, want) => {
    expect(afterEstimate(given)).toBe(want);
  });
});

describe('ignoredMarks: an ignored party held to the ignore ceiling', () => {
  const main = { sub: false, settings: DEFAULTS, ceiling: { percent: 60 }, nudgeStart: { percent: 15 }, nudgeEvery: { percent: 5 } };
  const sub = { sub: true, settings: DEFAULTS, ceiling: { percent: 80 }, nudgeStart: { tokens: 165_000 }, nudgeEvery: { tokens: 65_000 } };

  it('lowers the ceiling to the ignore ceiling on a 1M window, keeps the party\'s own lower percent ceiling on a small one, and keeps every other mark', () => {
    const cases: [string, ReturnType<typeof partyMarks>, Parameters<typeof ignoredMarks>[1], number | undefined][] = [
      ['main on 1M, 250k', partyMarks(main, 1_000_000, 63_000), { tokens: 250_000 }, 250_000],
      ['sub-agent on 1M, 250k', partyMarks(sub, 1_000_000, 63_000), { tokens: 250_000 }, 250_000],
      ['sub-agent on 200k, its 160k wins', partyMarks(sub, 200_000, 63_000), { tokens: 250_000 }, 160_000],
      ['main on 400k, equal 240k', partyMarks(main, 400_000, 63_000), { tokens: 240_000 }, 240_000],
      ['main on 1M, 30%', partyMarks(main, 1_000_000, 63_000), { percent: 30 }, 300_000],
      ['main window unknown', partyMarks(main, undefined, 63_000), { tokens: 250_000 }, undefined],
      ['not ignored keeps 600k', partyMarks(main, 1_000_000, 63_000), undefined, 600_000],
    ];
    for (const [name, m, size, ceiling] of cases) expect([name, ignoredMarks(m, size)?.ceiling]).toEqual([name, ceiling]);
    expect(ignoredMarks(partyMarks(main, 1_000_000, 63_000), { tokens: 250_000 })).toEqual({ maxContext: 1_000_000, askPoint: 63_000, ceiling: 250_000, start: 150_000, every: 50_000, finish: 125_000 });
  });
});

describe('partyMarks: a party sized against its max context', () => {
  const sub = { sub: true, settings: DEFAULTS, ceiling: { percent: 80 }, nudgeStart: { percent: 40 }, nudgeEvery: { percent: 10 } };

  it('sizes the ceiling, the nudge start and the step against the max context, a working room only when one is set, the ask point held at or below it (Ignored models example)', () => {
    expect(partyMarks(sub, 200_000, 63_000)).toEqual({ maxContext: 200_000, askPoint: 63_000, ceiling: 160_000, start: 80_000, every: 20_000 });
    expect(partyMarks({ ...sub, nudgeRoom: { percent: 30 } }, 200_000, 63_000)).toEqual({ maxContext: 200_000, askPoint: 63_000, ceiling: 160_000, start: 80_000, every: 20_000, room: 60_000 });
    expect(partyMarks(sub, 200_000, 963_000)).toMatchObject({ askPoint: 200_000 });
    expect(partyMarks(sub, 200_000, undefined)).toMatchObject({ askPoint: 200_000 });
  });

  it("sizes main's finish start too, a token count as it is and a percentage against the max context", () => {
    expect(partyMarks({ ...sub, finishStart: { tokens: 100_000 } }, 1_000_000, 63_000)).toEqual({ maxContext: 1_000_000, askPoint: 63_000, ceiling: 800_000, start: 400_000, every: 100_000, finish: 100_000 });
    expect(partyMarks({ ...sub, finishStart: { percent: 10 } }, 200_000, 63_000)).toMatchObject({ finish: 20_000 });
  });

  it('takes each size the party did not set from the shared rule: a sub-agent halfway to its window, main finishing from the shared start once it sets a start of its own, held below a small ceiling', () => {
    const main = { sub: false, settings: DEFAULTS };
    expect(partyMarks(main, 1_000_000, 63_000)).toEqual({ maxContext: 1_000_000, askPoint: 63_000, ceiling: 600_000, start: 125_000, every: 25_000 });
    expect(partyMarks(main, 200_000, 63_000)).toEqual({ maxContext: 200_000, askPoint: 63_000, ceiling: 120_000, start: 75_000, every: 15_000 });
    expect(partyMarks({ sub: true, settings: DEFAULTS }, 200_000, 63_000)).toEqual({ maxContext: 200_000, askPoint: 63_000, ceiling: 160_000, start: 100_000, every: 20_000 });
    expect(partyMarks({ ...main, nudgeStart: { tokens: 90_000 }, ceiling: { percent: 40 } }, 1_000_000, 63_000)).toMatchObject({ ceiling: 400_000, start: 90_000, every: 25_000, finish: 125_000 });
  });

  it("is undefined while main's max context is not known", () => {
    expect(partyMarks(sub, undefined, 63_000)).toBeUndefined();
  });
});

describe('startWarnings: what session.start names once, from the API numbers', () => {
  const sub = { maxContext: 200_000, askPoint: 63_000, ceiling: 160_000, start: 80_000, every: 20_000 };
  const main = { maxContext: 1_000_000, askPoint: 63_000, ceiling: 600_000, start: 150_000, every: 50_000 };

  it("names a compaction window past 100k by Claude Code's own rawMaxTokens, source and ask point", () => {
    const warnings = startWarnings({ rawMaxTokens: 1_000_000, autocompactSource: 'model-default', autoCompactThreshold: 967_000 }, { tokens: 967_000, source: 'autoCompactThreshold' }, main, { ...sub, askPoint: 200_000 });
    expect(warnings[0]).toEqual({
      key: 'compact-window',
      line: 'handoff-compaction: Claude Code compacts against a 1M window (model-default) and asks to compact from about 967k, so a sub-agent\'s frontier installs no earlier. To have sub-agents compact sooner, set CLAUDE_CODE_AUTO_COMPACT_WINDOW to 100000 in your settings env.',
      row: { event: 'compact-window', key: 'compact-window', rawMaxTokens: 1_000_000, autocompactSource: 'model-default', askPoint: 967_000 },
    });
  });

  it('names a party whose ceiling is below its ask point, and nothing for a 100k compaction window', () => {
    const ok = { rawMaxTokens: 100_000, autocompactSource: 'env', autoCompactThreshold: 63_000 };
    expect(startWarnings(ok, { tokens: 63_000, source: 'autoCompactThreshold' }, main, sub)).toEqual([]);
    expect(startWarnings(ok, { tokens: 63_000, source: 'autoCompactThreshold' }, { ...main, ceiling: 50_000 }, { ...sub, ceiling: 40_000 }).map((w) => [w.key, w.line])).toEqual([
      ['ceiling-below-ask', "handoff-compaction: the main ceiling 50k is below Claude Code's ask point 63k; a main with no frontier is compacted at its first ask, past its ceiling."],
      ['ceiling-below-ask:subagent', "handoff-compaction: the sub-agent ceiling 40k is below Claude Code's ask point 63k; a sub-agent with no frontier is compacted at its first ask, past its ceiling."],
    ]);
  });

  const fixedRows = (fixed: number) => [{ id: 'system_prompt', kind: 'used', tokens: 30_000 }, { id: 'system_tools', kind: 'used', tokens: fixed - 50_000 }, { id: 'skills', kind: 'used', tokens: 20_000 }, { id: 'messages', kind: 'used', tokens: 9_000 }, { id: 'autocompact_buffer', kind: 'buffer', tokens: 33_000 }, { id: 'free_space', kind: 'free', tokens: 50_000 }];
  const floorLine = (fixed: string, point: string, room: string) => `handoff-compaction: main's fixed context is ${fixed} (its system prompt, tools, memory files and listings), at or above ${point}, where main with no frontier is compacted: no compaction goes below it, so after each compaction main is held until it has grown ${room} past the size it woke at. Load fewer tools, skills and MCP servers (a gateway without tool search is sent every tool whole).`;
  it.each<[string, number, Partial<typeof main>, number, string | undefined]>([
    ['at a 120k ceiling', 120_000, { maxContext: 200_000, ceiling: 120_000 }, 120_000, floorLine('120k', '120k', '30k')],
    ['one token under a 120k ceiling', 119_999, { maxContext: 200_000, ceiling: 120_000 }, 120_000, undefined],
    ['at an ask point above the ceiling', 63_000, { ceiling: 60_000 }, 63_000, floorLine('63k', '63k', '15k')],
    ['between the ceiling and the ask point above it', 62_999, { ceiling: 60_000 }, 63_000, undefined],
    ["past Claude Code's 100k window on a 1M model, whose ceiling holds every ask to 600k", 111_000, {}, 600_000, undefined],
  ])("names main's fixed context where no compaction gets below the point main is compacted at: %s", (_name, fixed, marks, point, want) => {
    const warnings = startWarnings({ rawMaxTokens: 100_000, autocompactSource: 'env', autoCompactThreshold: 63_000, categories: fixedRows(fixed) }, { tokens: 63_000, source: 'autoCompactThreshold' }, { ...main, ...marks }, sub);
    expect(warnings.filter((w) => w.key !== 'ceiling-below-ask')).toEqual(want === undefined ? [] : [{ key: 'floor-above-compact', line: want, row: { event: 'floor-above-compact', key: 'floor-above-compact', fixed, compactPoint: point } }]);
  });

  it("names nothing it cannot read: no breakdown, no ask point, or main's marks not known", () => {
    expect(startWarnings(undefined, undefined, undefined, sub)).toEqual([]);
  });
});

describe('trimmedBelow, at the edge of the context a wake replaces', () => {
  it.each<[string, number, number, number]>([
    ['a small wake under its context stays whole', 100_000, 80_000, 0],
    ['a small wake ending at the old size stays whole', 100_000, 91_000, 0],
    ['a small wake one token past it is trimmed', 100_000, 91_001, 1],
    ['with no room beside the fixed context a small wake stays whole', 100_000, 100_000, 0],
  ])('%s', (_name, tokens, fixed, trimmed) => {
    const sizes = [9_000, 1_000]; // tokens, at one character each
    const built = trimmedBelow((trim) => ({ trim, messages: [{ role: 'user' as const, text: 'x'.repeat(sizes[trim]!), toolUses: [] }] }), 1, { tokens, fixed, ratio: 1 });
    expect(built.trim).toBe(trimmed);
  });
});
