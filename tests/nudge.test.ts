import { describe, expect, it } from 'vitest';
import { fakeEngine, usage } from './fakes/engine.ts';
import { rows } from './fakes/session.ts';
import { callCompacts, compactsFrom, configuredMost, contextSizeLine, holds, k, lastNudge, noticeFor, nudgeLevel, nudgeStart, nudgeText, resultPrompts, withPrompts } from '../plugins/handoff-compaction/src/nudge.ts';
import { Parties } from '../plugins/handoff-compaction/src/parties.ts';
import { emptyHeld } from '../plugins/handoff-compaction/src/lists.ts';
import { resolveOptions } from '../plugins/handoff-compaction/src/options.ts';
import { partyMarks } from '../plugins/handoff-compaction/src/window.ts';
import { basePrompt, BASE_PROMPT } from '../plugins/handoff-compaction/src/base-prompt.ts';

describe('holds', () => {
  it('counts a live item or a next, never places alone', () => {
    const places = { ...emptyHeld(), places: { gate: 'b.ts:2' } };
    expect([holds(undefined), holds(emptyHeld()), holds(places), holds({ ...places, next: 'Run it.' })]).toEqual([false, false, false, true]);
  });
});

describe('nudgeLevel (R29)', () => {
  it('is 0 below the start, 1 at it, and one more per step of growth', () => {
    expect(nudgeLevel(0, 50_000, 10_000)).toBe(0);
    expect(nudgeLevel(49_000, 50_000, 10_000)).toBe(0);
    expect(nudgeLevel(50_000, 50_000, 10_000)).toBe(1);
    expect(nudgeLevel(59_999, 50_000, 10_000)).toBe(1);
    expect(nudgeLevel(60_000, 50_000, 10_000)).toBe(2);
    expect(nudgeLevel(71_000, 50_000, 10_000)).toBe(3);
  });

  it('never divides by a step below 1', () => {
    expect(nudgeLevel(50_005, 50_000, 0)).toBe(6);
  });
});

describe('lastNudge', () => {
  it('is true once one more step of growth reaches the ceiling', () => {
    expect([109_999, 110_000, 110_001].map((tokens) => lastNudge(tokens, 10_000, 120_000))).toEqual([false, true, true]);
  });
});

describe('nudgeStart', () => {
  it.each<[floor: number, ceiling: number, room: number | undefined, want: number]>([
    [42_000, 800_000, undefined, 200_000], // no working room: the nudge start, whatever the floor
    [250_000, 800_000, undefined, 200_000],
    [42_000, 800_000, 60_000, 102_000], // far from the ceiling: the whole 60k room
    [69_999, 160_000, 60_000, 129_999], // the whole room still fits two steps below the ceiling
    [70_001, 160_000, 60_000, 130_000], // held to two steps below the ceiling
    [110_000, 160_000, 60_000, 130_000],
    [115_001, 160_000, 60_000, 130_001], // never under one step
    [150_000, 160_000, 60_000, 165_000],
    [42_000, 230_000, undefined, 200_000], // a start two steps below the ceiling stands
    [42_000, 229_999, undefined, 199_999], // one token past that it is held two steps below
    [184_999, 229_999, undefined, 199_999],
    [190_000, 229_999, undefined, 205_000], // held, never under one step past the floor
  ])('a floor of %i under a ceiling of %i with the working room %s starts the nudges at %i', (floor, ceiling, room, want) => {
    expect(nudgeStart(floor, { start: 200_000, every: 15_000, ceiling, ...(room === undefined ? {} : { room }) })).toBe(want);
  });
});

const TOOL = 'mcp__handoff-compaction__handoff_compaction';
const DEV_TOOL = 'mcp__handoff-compaction-dev__handoff_compaction';
const ARGS = `with goals, next and what the rest of the work needs added to orders, decisions, done, remaining and findings`;
const SUB_ARGS = `with goals, next and what the rest of the work needs added to orders, decisions, done, remaining and findings, the rules of your brief that still bind in orders, in its words`;
const CHANGED = `with only what changed since your last frontier`;
const END = `Only if ${TOOL} is missing from your tools, carry on without it.`;
const lastText = (size: string, how: string, limit?: string): string => `context ${size}${limit === undefined ? '' : `, the plugin's limit ${limit}`}. Last notice: call ${TOOL} now, before your next reply or tool call; a reply you have ready goes in it as reply. Without it the plugin compacts this context itself${limit === undefined ? '' : ` at ${limit}`}, with no frontier from you: you wake on its recorded facts alone, and every finding, edit and open question you have not stored is gone. Send it ${how}.`;

describe('nudgeText (R29)', () => {
  it('gives every notice since the last compaction its own text, each firmer than the one before', () => {
    const rows: [notice: number, party: 'main' | 'subagent'][] = [[1, 'main'], [2, 'main'], [3, 'main'], [4, 'main'], [7, 'main'], [1, 'subagent'], [2, 'subagent'], [3, 'subagent'], [4, 'subagent'], [9, 'subagent']];
    for (const [n, party] of rows) expect(nudgeText({ tokens: 55_400, party, notice: n })).toBe(notice(party, n, '55k', '250k'));
    expect(nudgeText({ tokens: 55_400, most: 160_000 })).toBe(notice('main', 1, '55k', '160k'));
  });

  it('gives a sub-agent the same text as main from the fourth notice on', () => {
    for (const notice of [4, 5, 6, 7]) expect(nudgeText({ tokens: 55_400, party: 'subagent', notice, held: true })).toBe(nudgeText({ tokens: 55_400, party: 'main', notice, held: true }));
  });

  it('is the first notice to a main that holds no frontier when only the size is given, with the exact text', () => {
    expect(nudgeText({ tokens: 55_400 })).toBe(notice('main', 1, '55k', '250k'));
  });

  it('asks a party that holds a frontier for its changes, in every notice and with the exact text', () => {
    expect(nudgeText({ tokens: 55_400, held: true })).toBe(notice('main', 1, '55k', '250k').replace(ARGS, CHANGED));
    expect(nudgeText({ tokens: 55_400, held: true, notice: 4 })).toBe(notice('main', 4, '55k', '250k').replace(ARGS, CHANGED));
    expect(nudgeText({ tokens: 213_000, held: true, last: true })).toBe(`handoff-compaction: ${lastText('213k', CHANGED)} ${END}`);
  });

  it('names what the plugin does next in the last notice before the ceiling, whatever its count or party', () => {
    const last = (args: string) => `handoff-compaction: ${lastText('213k', args)} ${END}`;
    expect(nudgeText({ tokens: 213_000, notice: 1, last: true })).toBe(last(ARGS));
    expect(nudgeText({ tokens: 213_000, party: 'subagent', notice: 4, last: true })).toBe(last(SUB_ARGS));
    expect(nudgeText({ tokens: 213_000, notice: 4, last: true, ceiling: 240_000 })).toBe(`handoff-compaction: ${lastText('213k', ARGS, '240k')} ${END}`);
  });

  it('names the storage folder when the party has one', () => {
    expect(nudgeText({ tokens: 55_400, notice: 4, storage: '/h/.local/state/handoff-compaction/shop/s1/storage' })).toBe(
      notice('main', 4, '55k', '250k').replace(`${ARGS}, and nothing`, `${ARGS}; your storage folder is /h/.local/state/handoff-compaction/shop/s1/storage/, and nothing`),
    );
  });

  it('names the registered tool, so a -dev copy is called by its own name', () => {
    expect(nudgeText({ tokens: 213_000, tool: DEV_TOOL, notice: 4 })).toBe(
      notice('main', 4, '213k', '250k').replaceAll(TOOL, DEV_TOOL),
    );
  });
});

describe('withPrompts', () => {
  const NOTICE = 'the notice', CLOSING = "Each one's outcome goes in this call.";
  const numbered = (n: number): string[] => Array.from({ length: n }, (_, i) => `prompt ${i + 1}`);

  it('is the notice itself with no prompt, byte for byte', () => {
    expect(withPrompts(NOTICE, [])).toBe(NOTICE);
  });

  it('ends the notice with the heading, one line a prompt, oldest first, and the closing line', () => {
    expect(withPrompts(NOTICE, ['fix the parser'])).toBe(`${NOTICE}\n\nThe user's messages since your last frontier call (1):\n- "fix the parser"\n${CLOSING}`);
  });

  it('lists the 12 newest of 13 and says one older is not shown, but all 12 of 12 without that line', () => {
    const lines = (from: number, to: number) => numbered(13).slice(from, to).map((p) => `- "${p}"`);
    expect(withPrompts(NOTICE, numbered(13))).toBe([NOTICE, '', "The user's messages since your last frontier call (13):", '(1 older not shown)', ...lines(1, 13), CLOSING].join('\n'));
    expect(withPrompts(NOTICE, numbered(12))).toBe([NOTICE, '', "The user's messages since your last frontier call (12):", ...lines(0, 12), CLOSING].join('\n'));
  });

  it.each<[string, number, string]>([['299 characters', 299, 'x'.repeat(299)], ['300 characters', 300, 'x'.repeat(300)], ['301 characters', 301, `${'x'.repeat(299)}…`], ['900 characters', 900, `${'x'.repeat(299)}…`]])('shows a prompt of %s as %#', (_name, n, shown) => {
    expect(withPrompts(NOTICE, ['x'.repeat(n)]).split('\n')[3]).toBe(`- "${shown}"`);
  });
});

describe('resultPrompts', () => {
  const CLOSING = "Is each one's outcome in the frontier you just sent? One that is missing goes in your next frontier call.";
  const numbered = (n: number): string[] => Array.from({ length: n }, (_, i) => `prompt ${i + 1}`);
  const lines = (from: number, to: number) => numbered(13).slice(from, to).map((p) => `- "${p}"`);

  it('is no line at all when no message is due', () => {
    expect(resultPrompts([])).toEqual([]);
  });

  it('ends the result with a blank line, the heading with its count, one line a message oldest first, and the closing line', () => {
    expect(resultPrompts(['fix the parser', 'then the docs'])).toEqual(['', "The user's messages since your previous frontier call (2):", '- "fix the parser"', '- "then the docs"', CLOSING]);
  });

  it('lists the 12 newest of 13 and says one older is not shown, but all 12 of 12 without that line', () => {
    expect(resultPrompts(numbered(13))).toEqual(['', "The user's messages since your previous frontier call (13):", '(1 older not shown)', ...lines(1, 13), CLOSING]);
    expect(resultPrompts(numbered(12))).toEqual(['', "The user's messages since your previous frontier call (12):", ...lines(0, 12), CLOSING]);
  });

  it.each<[string, number, string]>([['300 characters', 300, 'x'.repeat(300)], ['301 characters', 301, `${'x'.repeat(299)}…`]])('shows a message of %s as %#', (_name, n, shown) => {
    expect(resultPrompts(['x'.repeat(n)])[2]).toBe(`- "${shown}"`);
  });
});

describe('noticeFor', () => {
  const MARKS = { start: 150_000, every: 50_000, ceiling: 600_000, finish: 100_000 };
  const SUB = { start: 150_000, every: 50_000, ceiling: 600_000 };
  const haiku = (): Parties => { const parties = new Parties(); parties.describe('main', { label: 'main', model: 'claude-haiku-4-5' }); return parties; };

  it('names why no nudge goes, and sends nothing, with no reading, no marks, below the point a call compacts from, or to an ignored model', () => {
    expect(noticeFor(new Parties(), 'main', undefined, MARKS, ['haiku'])).toEqual({ level: 0, withheld: 'no-reading' });
    expect(noticeFor(new Parties(), 'main', 120_000, undefined, ['haiku'])).toEqual({ level: 0, withheld: 'window-unknown' });
    expect(noticeFor(new Parties(), 'main', 99_999, MARKS, ['haiku'])).toEqual({ level: 0, withheld: 'below-start' });
    expect(noticeFor(haiku(), 'main', 120_000, MARKS, ['haiku'])).toEqual({ level: 1, withheld: 'ignored-model' });
  });

  it('sends main its first nudge from its finish start, below its nudge start, and the next one a step later', () => {
    const parties = new Parties();
    expect(noticeFor(parties, 'main', 100_000, MARKS, ['haiku'])).toEqual({ level: 1, sent: { row: { event: 'nudge', party: 'main', level: 1, notice: 1, last: false, tokens: 100_000, start: 100_000, every: 50_000 }, text: notice('main', 1, '100k', '400k') } });
    expect([noticeFor(parties, 'main', 149_999, MARKS, ['haiku']), noticeFor(parties, 'main', 150_000, MARKS, ['haiku']).sent?.row.notice]).toEqual([{ level: 1, withheld: 'not-due' }, 2]);
  });

  it('sends each nudge from a set start with its count since the last compaction, a sub-agent\'s in its own words, asking a party that holds nothing for a first frontier, the one before the ceiling as the last', () => {
    const parties = new Parties();
    expect(noticeFor(parties, 'agent:a1', 160_000, SUB, ['haiku'], DEV_TOOL)).toEqual({
      level: 1,
      sent: { row: { event: 'nudge', party: 'agent:a1', level: 1, notice: 1, last: false, tokens: 160_000, start: 150_000, every: 50_000 }, text: notice('subagent', 1, '160k', '400k').replaceAll(TOOL, DEV_TOOL) },
    });
    expect(noticeFor(parties, 'agent:a1', 170_000, SUB, ['haiku'])).toEqual({ level: 1, withheld: 'not-due' });
    expect(noticeFor(parties, 'agent:a1', 550_000, SUB, ['haiku'])).toEqual({
      level: 9,
      sent: { row: { event: 'nudge', party: 'agent:a1', level: 9, notice: 2, last: true, tokens: 550_000, start: 150_000, every: 50_000 }, text: `handoff-compaction: ${lastText('550k', SUB_ARGS, '600k')} ${END}` },
    });
  });

  it.each<[string, string, boolean, boolean, boolean]>([
    ['main holding a frontier', 'main', true, false, true],
    ['main holding none', 'main', false, false, false],
    ['main holding an over-sized frontier, asked for a rewrite', 'main', true, true, false],
    ['a sub-agent holding a frontier', 'agent:a1', true, false, false],
  ])('marks the nudge to end with the prompts since the last frontier call only for %s', (_name, key, held, rewrite, want) => {
    const parties = new Parties();
    if (held) Object.assign(parties.get(key), { held: Object.assign(emptyHeld(), { next: 'carry on' }) });
    if (rewrite) parties.get(key).oversized = true;
    const sent = noticeFor(parties, key, 160_000, MARKS, ['haiku'], DEV_TOOL).sent;
    expect([sent?.row.event, sent?.prompts === true]).toEqual(['nudge', want]);
  });

  it('asks for handoff_compaction with rewrite true and the whole frontier while the party is over-sized, in every nudge; a party under its limit is asked for its changes', () => {
    const parties = new Parties(), whole = `with "rewrite": true and your whole frontier rewritten from scratch: goals, next and every list, each item sent with add, nothing that is still needed left out`;
    parties.get('agent:a1').oversized = true, parties.get('main').oversized = true;
    expect(noticeFor(parties, 'agent:a1', 160_000, SUB, ['haiku'], DEV_TOOL).sent?.text).toBe(notice('subagent', 1, '160k', '400k').replaceAll(TOOL, DEV_TOOL).replace(SUB_ARGS, whole));
    expect(noticeFor(parties, 'main', 120_000, MARKS, ['haiku'], DEV_TOOL).sent?.text).toBe(nudgeText({ tokens: 120_000, tool: DEV_TOOL, rewrite: true, ceiling: 600_000, most: 400_000 }));
    expect(noticeFor(new Parties(), 'agent:a1', 160_000, SUB, ['haiku'], DEV_TOOL).sent?.text).toBe(notice('subagent', 1, '160k', '400k').replaceAll(TOOL, DEV_TOOL));
  });

  it('with a working room set, starts a party\'s nudges that room above its floor, whatever its nudge start, again above the larger of its first two readings after a compaction, and again as the first notice above a reading that fell below its floor; a party with no floor yet is at its floor, and a floor alone is no frontier', () => {
    const marks = { start: 165_000, room: 60_000, every: 15_000, ceiling: 800_000 };
    const parties = new Parties();
    const at = (tokens: number) => (parties.read('agent:a1', tokens), noticeFor(parties, 'agent:a1', tokens, marks, ['haiku']));
    expect(noticeFor(parties, 'agent:a2', 70_000, marks, ['haiku'])).toEqual({ level: 0, withheld: 'below-start' });
    expect([at(42_000), at(101_999)]).toEqual([{ level: 0, withheld: 'below-start' }, { level: 0, withheld: 'below-start' }]);
    expect(at(102_000)).toEqual({
      level: 1,
      sent: { row: { event: 'nudge', party: 'agent:a1', level: 1, notice: 1, last: false, tokens: 102_000, start: 102_000, every: 15_000 }, text: notice('subagent', 1, '102k', '240k') },
    });
    parties.installed('agent:a1');
    expect([at(45_000), at(52_000), at(111_999)]).toEqual([{ level: 0, withheld: 'below-start' }, { level: 0, withheld: 'below-start' }, { level: 0, withheld: 'below-start' }]);
    expect(at(112_000).sent?.row).toEqual({ event: 'nudge', party: 'agent:a1', level: 1, notice: 1, last: false, tokens: 112_000, start: 112_000, every: 15_000 });
    expect(at(126_999)).toEqual({ level: 1, withheld: 'not-due' });
    expect(at(127_000).sent?.row).toEqual({ event: 'nudge', party: 'agent:a1', level: 2, notice: 2, last: false, tokens: 127_000, start: 112_000, every: 15_000 });
    expect([at(30_000), at(89_999)]).toEqual([{ level: 0, withheld: 'below-start' }, { level: 0, withheld: 'below-start' }]); // a compaction this plugin did not make
    expect(at(90_000).sent?.row).toEqual({ event: 'nudge', party: 'agent:a1', level: 1, notice: 1, last: false, tokens: 90_000, start: 90_000, every: 15_000 });
  });

  it('asks a party holding a frontier for its changes and shows it no list, in every notice of a cycle', () => {
    const parties = new Parties(), held = emptyHeld();
    held.lists.goals.items.push({ id: 1, text: 'Fix the parser' });
    held.lists.orders.items.push({ id: 1, text: 'no new dependencies' });
    parties.get('main').held = held;
    expect(noticeFor(parties, 'main', 160_000, MARKS, ['haiku'])?.sent?.text).toBe(notice('main', 1, '160k', '400k').replace(ARGS, CHANGED));
    expect(noticeFor(parties, 'main', 210_000, MARKS, ['haiku'])?.sent?.text).toBe(notice('main', 2, '210k', '400k').replace(ARGS, CHANGED));
  });
});

describe('k', () => {
  it('callCompacts judges a call by the marks the party\'s notices go by: its nudge start, its working room above its floor when one is set, main\'s finish start; no marks are not judged; a sub-agent of a type the host names compacts at any size', () => {
    const START = { start: 165_000, every: 65_000, ceiling: 800_000 }, ROOM = { ...START, every: 15_000, room: 60_000 }, MAIN = { start: 200_000, every: 50_000, ceiling: 600_000, finish: 100_000 };
    const at = (key: string, floor: number, tokens: number, marks: typeof START & { room?: number; finish?: number } | undefined, type?: string) => {
      const parties = new Parties();
      if (type !== undefined) parties.describe(key, { type });
      parties.read(key, floor);
      parties.read(key, tokens);
      return callCompacts(parties, key, tokens, marks, ['Explore', 'flights:lander']);
    };
    expect([164_999, 165_000].map((tokens) => at('agent:a1', 42_000, tokens, START))).toEqual([false, true]);
    expect([101_999, 102_000].map((tokens) => at('agent:a1', 42_000, tokens, ROOM))).toEqual([false, true]);
    expect([107_999, 108_000].map((tokens) => at('main', 58_000, tokens, MAIN))).toEqual([false, true]);
    expect([at('agent:a1', 42_000, 43_000, undefined), at('agent:a1', 42_000, 43_000, START)]).toEqual([true, false]);
    expect([at('agent:a1', 42_000, 43_000, START, 'flights:lander'), at('agent:a1', 42_000, 43_000, START, 'flights:foreman')]).toEqual([true, false]);
  });

  it.each<[string, { start: number; every: number; ceiling: number; room?: number; finish?: number }, floor: number | undefined, woke: [number, number] | undefined, want: number]>([
    ['main at its finish start while that is lower', { start: 200_000, every: 50_000, ceiling: 600_000, finish: 100_000 }, 30_000, undefined, 100_000],
    ['main at its nudge start while that is lower', { start: 30_000, every: 10_000, ceiling: 120_000, finish: 100_000 }, 20_000, undefined, 30_000],
    ['main a step above its floor when its finish start is below that', { start: 200_000, every: 50_000, ceiling: 600_000, finish: 100_000 }, 58_000, undefined, 108_000],
    ['main after a wake, a step above the larger of its first two readings', { start: 200_000, every: 50_000, ceiling: 600_000, finish: 100_000 }, undefined, [58_000, 85_000], 135_000],
    ['a sub-agent at its nudge start', { start: 200_000, every: 50_000, ceiling: 600_000 }, 45_000, undefined, 200_000],
    ['a sub-agent after a wake that landed low, its nudge start with nothing added for the wake', { start: 200_000, every: 50_000, ceiling: 600_000 }, undefined, [45_000, 50_000], 200_000],
    ['a sub-agent after a wake less than a step under its start, a step above the wake', { start: 80_000, every: 20_000, ceiling: 160_000 }, undefined, [46_560, 66_560], 86_560],
    ['a sub-agent after a wake past its start, one step above the wake', { start: 80_000, every: 20_000, ceiling: 160_000 }, undefined, [90_000, 110_000], 130_000],
    ['main on a 200k window, its nudge and finish starts both held two steps below the ceiling', { start: 125_000, every: 25_000, ceiling: 120_000, finish: 125_000 }, 30_000, undefined, 70_000],
    ['main on a 200k window after a wake, a step above the wake', { start: 125_000, every: 25_000, ceiling: 120_000, finish: 125_000 }, undefined, [60_000, 60_000], 85_000],
    ['a sub-agent on a 200k max context, held two steps below its 160k ceiling', { start: 125_000, every: 25_000, ceiling: 160_000 }, 45_000, undefined, 110_000],
  ])('one point starts the nudges, the size line and compacting calls: %s', (_name, marks, floor, woke, want) => {
    const at = (tokens: number) => {
      const parties = new Parties();
      if (floor !== undefined) parties.read('p', floor);
      if (woke !== undefined) parties.installed('p'), woke.forEach((reading) => parties.read('p', reading));
      return [compactsFrom(parties.get('p'), marks, tokens), callCompacts(parties, 'p', tokens, marks, []), noticeFor(parties, 'p', tokens, marks, []).sent !== undefined, contextSizeLine(parties, 'p', tokens, { ...marks, maxContext: 1_000_000 }, [], []) !== undefined];
    };
    expect([at(want - 1), at(want)]).toEqual([[want, false, false, false], [want, true, true, true]]);
  });

  it('contextSizeLine shows each new whole percent of the max context once, the current one when several passed, again after a compaction, and never to an ignored model or below the point', () => {
    const parties = new Parties(), marks = { start: 100_000, every: 50_000, ceiling: 900_000, maxContext: 1_000_000 };
    const at = (tokens: number | undefined, key = 'main', always: string[] = []) => contextSizeLine(parties, key, tokens, marks, ['haiku'], always);
    expect([99_999, 100_000, 109_999, 110_000, 171_000, 175_000, 165_000, undefined].map((tokens) => at(tokens))).toEqual([undefined, '[Context-size: 100k of 350k]', undefined, '[Context-size: 110k of 350k]', '[Context-size: 171k of 350k]', undefined, undefined, undefined]);
    const restarted = new Parties();
    restarted.restoreKept('main', parties.kept('main', (row) => row)!, () => 0);
    expect([contextSizeLine(restarted, 'main', 175_000, marks, [], []), contextSizeLine(restarted, 'main', 180_000, marks, [], [])]).toEqual([undefined, '[Context-size: 180k of 350k]']);
    parties.installed('main');
    expect(at(undefined)).toBeUndefined();
    parties.read('main', 20_000), parties.read('main', 20_000);
    expect([at(99_999), at(100_000)]).toEqual([undefined, '[Context-size: 100k of 350k]']);
    parties.read('main', 15_000); // a compaction this plugin did not make
    expect(at(115_000)).toBe('[Context-size: 115k of 350k]');
    parties.describe('agent:h', { model: 'claude-haiku-4-5' }), parties.describe('agent:l', { type: 'flights:lander' });
    expect([at(200_000, 'agent:h'), at(43_000, 'agent:l', ['flights:lander']), contextSizeLine(parties, 'main', 300_000, undefined, [], [])]).toEqual([undefined, '[Context-size: 43k of 350k]', undefined]);
  });

  it('prints thousands as k and a million or more as M with at most one decimal', () => {
    expect([0, 999, 51_400, 999_499].map(k)).toEqual(['0k', '1k', '51k', '999k']);
    expect([999_500, 1_000_000, 1_049_999, 1_500_000, 2_000_000].map(k)).toEqual(['1M', '1M', '1M', '1.5M', '2M']);
  });
});

/** The first four notices as tested live, word for word. */
const OPEN = 'what is unfinished goes in remaining, and you go on from it right after';
const FINISH_MAIN = 'If your very next message is the final reply, pass it in the call as reply.';
const FINISH_SUB = 'Only if your very next message is the final report, send that instead.';
const notice = (party: 'main' | 'subagent', n: number, size: string, most: string): string => {
  const call = `${TOOL} ${party === 'main' ? ARGS : SUB_ARGS}`;
  const body = [
    `context ${size}. A context here stays under ${most}. Compact at the end of the step in hand, which is the one edit or check you are in the middle of, never the whole piece of work: then, before you read or start anything else, call ${call}. The work need not be finished: ${OPEN}.`,
    `context ${size}, of ${most} at most, and one notice unanswered. Your next call is ${call}. Finish nothing first: ${OPEN}.`,
    `context ${size}, of ${most} at most, and 2 notices unanswered. Before any other call or text, call ${call}. That only a few calls are left, or that there is still room, is no reason to wait: ${OPEN}.`,
  ][n - 1] ?? `context ${size}, of ${most} at most, and ${n - 1} notices unanswered. Stop where you are, finished or not, and call ${call}, and nothing else: all other work waits for the wake.`;
  return `handoff-compaction: ${body}${n > 2 ? '' : ` ${party === 'main' ? FINISH_MAIN : FINISH_SUB}`} ${END}`;
};

const shipped = resolveOptions();
const DEFAULTS = { main: partyMarks(shipped.main, 1_000_000, undefined)!, subagent: partyMarks(shipped.subagent, 1_000_000, undefined)! };

describe('the shipped sizes: a first notice at 125k, then every 25k, for main and a sub-agent alike', () => {
  it.each<['main' | 'subagent', string]>([['main', 'main'], ['subagent', 'agent:a1']])('a %s that ignores every notice from 125k to 250k gets six, at 125k, 150k, 175k, 200k, 225k and 250k, each naming 250k', (party, key) => {
    const parties = new Parties(), sent: [number, string][] = [], lines: string[] = [];
    for (let tokens = 120_000; tokens <= 250_000; tokens += 1_000) {
      const text = noticeFor(parties, key, tokens, DEFAULTS[party], []).sent?.text;
      const line = contextSizeLine(parties, key, tokens, DEFAULTS[party], [], []);
      if (text !== undefined) sent.push([tokens, text]);
      if (line !== undefined) lines.push(line);
    }
    expect(sent).toEqual([125, 150, 175, 200, 225, 250].map((at, i) => [at * 1000, notice(party, i + 1, `${at}k`, '250k')]));
    expect(noticeFor(parties, key, 275_000, DEFAULTS[party], []).sent?.text).toBe(notice(party, 7, '275k', '250k')); // a party that ignored its way past the limit reads the same one
    expect(lines).toEqual([125, 130, 140, 150, 160, 170, 180, 190, 200, 210, 220, 230, 240, 250].map((at) => `[Context-size: ${at}k of 250k]`));
  });

  it('holds main back below 125k, finish start included', () => {
    expect([noticeFor(new Parties(), 'main', 124_999, DEFAULTS.main, []).withheld, compactsFrom(new Parties().get('main'), DEFAULTS.main, 30_000)]).toEqual(['below-start', 125_000]);
  });
});

describe('a start past the ceiling less two steps', () => {
  it('is held there when it is a percentage too, and stands where the window leaves two steps above it', () => {
    const { main } = resolveOptions({ vars: { HANDOFF_COMPACTION_MAIN_NUDGE_START: '55%', HANDOFF_COMPACTION_MAIN_FINISH_START: '55%' } });
    expect([200_000, 1_000_000].map((window) => compactsFrom(new Parties().get('main'), { ...partyMarks(main, window, undefined)!, finish: undefined }, 0))).toEqual([70_000, 550_000]);
  });

  it('is held after a wake that grew the context with no lean wake measured', () => {
    const marks = { start: 125_000, every: 25_000, ceiling: 120_000, finish: 125_000 };
    expect(compactsFrom({ inflated: true, wokeAt: 90_000 }, marks, 90_000)).toBe(70_000);
  });
});

describe('after a wake', () => {
  it.each<[landed: number, first: number, most: string]>([
    [40_000, 125_000, '250k'],
    [100_000, 125_000, '250k'],
    [101_000, 126_000, '250k'],
    [110_000, 135_000, '250k'],
    [225_000, 250_000, '250k'],
    [226_000, 251_000, '276k'],
    [240_000, 265_000, '290k'],
  ])('one landing at %i sends the first notice at %i, naming %s', (landed, first, most) => {
    for (const [party, key] of [['main', 'main'], ['subagent', 'agent:a1']] as const) for (const mechanical of [false, true]) {
      const parties = new Parties();
      parties.read(key, 40_000);
      parties.installed(key, undefined, undefined, { mechanical });
      parties.read(key, landed), parties.read(key, landed);
      expect(noticeFor(parties, key, first - 1, DEFAULTS[party], []).sent).toBeUndefined();
      expect(noticeFor(parties, key, first, DEFAULTS[party], []).sent?.text).toBe(notice(party, 1, `${first / 1000}k`, most));
      expect(contextSizeLine(parties, key, first, DEFAULTS[party], [], [])).toBe(`[Context-size: ${first / 1000}k of ${most}]`);
      expect(noticeFor(parties, key, first + 25_000, DEFAULTS[party], []).sent?.text).toBe(notice(party, 2, `${first / 1000 + 25}k`, most));
    }
  });
});

describe('the most a context may reach, as the notices name it', () => {
  const said = (marks: typeof DEFAULTS.main, tokens: number): string | undefined => {
    const parties = new Parties();
    parties.read('agent:a1', 40_000);
    return contextSizeLine(parties, 'agent:a1', tokens, marks, [], []);
  };

  it('is the configured start plus five steps, held to the ceiling, or one step past a first reading that is already past it', () => {
    const small = partyMarks(shipped.subagent, 200_000, undefined)!; // a 160k ceiling
    const set = partyMarks(resolveOptions({ vars: { HANDOFF_COMPACTION_SUBAGENT_NUDGE_START: '100k', HANDOFF_COMPACTION_SUBAGENT_NUDGE_EVERY: '10k' } }).subagent, 1_000_000, undefined)!;
    expect([said(small, 130_000), said(set, 100_000), said(set, 150_000), said(set, 150_001)]).toEqual(['[Context-size: 130k of 160k]', '[Context-size: 100k of 150k]', '[Context-size: 150k of 150k]', '[Context-size: 150k of 160k]']);
    const wide = partyMarks(shipped.subagent, 1_000_000, undefined)!; // an 800k ceiling
    expect([said(wide, 790_000), said(wide, 800_000)]).toEqual(['[Context-size: 790k of 800k]', '[Context-size: 800k of 825k]']);
  });

  it('is the same in the base prompt: the configured value, the smaller of the two parties, 250k where a percentage leaves it unknown', () => {
    const of = (vars: Record<string, string>) => { const c = resolveOptions({ vars }); return configuredMost([c.main, c.subagent]); };
    expect([
      of({}),
      of({ HANDOFF_COMPACTION_SUBAGENT_NUDGE_START: '100k', HANDOFF_COMPACTION_SUBAGENT_NUDGE_EVERY: '10k' }),
      of({ HANDOFF_COMPACTION_MAIN_NUDGE_START: '200k', HANDOFF_COMPACTION_SUBAGENT_NUDGE_START: '200k' }),
      of({ HANDOFF_COMPACTION_MAIN_NUDGE_START: '10%', HANDOFF_COMPACTION_SUBAGENT_NUDGE_START: '10%' }),
      of({ HANDOFF_COMPACTION_MAIN_CEILING: '180k', HANDOFF_COMPACTION_SUBAGENT_CEILING: '190k' }),
    ]).toEqual([250_000, 150_000, 325_000, 250_000, 180_000]);
    expect(basePrompt(250_000)).toBe(BASE_PROMPT);
    expect(basePrompt(150_000)).toContain('`[Context-size: 150k of 150k]`');
    expect(basePrompt(325_000)).toContain('`[Context-size: 152k of 325k]`');
  });
});

describe('the shipped sizes on a 200k main window, through the hooks: a 125k start past the 120k ceiling', () => {
  it('sends the first notice at 70k and the last at 95k, installs the mechanical wake at 120k, and after a wake landing at 60k sends the first at 85k', async () => {
    const f = fakeEngine({ window: 200_000 });
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    expect(f.registrations.find((spec) => spec.name === 'handoff_compaction')?.description).toContain('`[Context-size: 120k of 120k]`');
    const step = (tokens: number) => f.dispatch('turn.step', { turnId: 't1', index: 0, model: 'claude-sonnet-4-5', messageCount: 4 }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(tokens) }));
    const at = async (tokens: number) => {
      await step(tokens);
      const r = await f.dispatch('tool.call', { tool: 'Read', tool_use_id: `tu-${tokens}`, file_path: '/x' }, async () => ({ result: 'file' }));
      return (r.context ?? []).filter((line: string) => line.startsWith('handoff-compaction:')) as string[];
    };
    const messages = [{ role: 'user', text: 'Do the work', toolUses: [], handle: 'h0' }, { role: 'assistant', text: 'p'.repeat(200_000), toolUses: [], handle: 'h1' }];
    const ask = () => f.dispatch('session.compact', { trigger: 'auto', messages }, async () => ({ skip: 'native ran' }));
    const said: string[][] = [];
    for (const tokens of [30_000, 69_999, 70_000, 95_000, 119_999]) said.push(await at(tokens));
    expect(said.map((lines) => lines.length)).toEqual([0, 0, 1, 1, 0]);
    expect(said[2]![0]!.split('. ').slice(0, 2)).toEqual(['handoff-compaction: context 70k', 'A context here stays under 120k']);
    expect(said[3]![0]!.split('. ').slice(0, 2)).toEqual(["handoff-compaction: context 95k, the plugin's limit 120k", `Last notice: call ${TOOL} now, before your next reply or tool call; a reply you have ready goes in it as reply`]);
    await ask();
    await step(120_000);
    await ask();
    const woken: number[] = [];
    for (const tokens of [60_000, 60_000, 84_999, 85_000]) woken.push((await at(tokens)).length);
    expect(woken).toEqual([0, 0, 0, 1]);
    const logged = await rows(f);
    expect(logged.filter((r) => r.event === 'compact').map((r) => [r.decision, r.tokens, r.ceiling])).toEqual([['skip', 119_999, 120_000], ['mechanical', 120_000, 120_000]]);
    expect(logged.filter((r) => r.event === 'nudge').map((r) => [r.tokens, r.notice, r.last, r.start])).toEqual([[70_000, 1, false, 70_000], [95_000, 2, true, 70_000], [85_000, 1, false, 85_000]]);
    expect(f.unscripted).toEqual([]);
    f.cleanup();
  });
});
