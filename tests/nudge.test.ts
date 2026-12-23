import { describe, expect, it } from 'vitest';
import { callCompacts, compactsFrom, contextSizeLine, holds, k, lastNudge, noticeFor, nudgeLevel, nudgeStart, nudgeText, resultPrompts, withPrompts } from '../plugins/handoff-compaction/src/nudge.ts';
import { Parties } from '../plugins/handoff-compaction/src/parties.ts';
import { emptyHeld } from '../plugins/handoff-compaction/src/lists.ts';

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
  ])('a floor of %i under a ceiling of %i with the working room %s starts the nudges at %i', (floor, ceiling, room, want) => {
    expect(nudgeStart(floor, { start: 200_000, every: 15_000, ceiling, ...(room === undefined ? {} : { room }) })).toBe(want);
  });
});

const TOOL = 'mcp__handoff-compaction__handoff_compaction';
const DEV_TOOL = 'mcp__handoff-compaction-dev__handoff_compaction';
const ARGS = `with goals, next and what the rest of the work needs added to orders, decisions, done, remaining and findings`;
const SUB_ARGS = `with goals, next and what the rest of the work needs added to orders, decisions, done, remaining and findings, the rules of your brief that still bind in orders, in its words`;
const CHANGED = `with only what changed since your last frontier`;
const FINISH = 'If the whole work finishes first, call it with the final report passed as reply.';
const END = `Only if ${TOOL} is missing from your tools, carry on without it.`;
const lastText = (size: string, how: string, limit?: string): string => `context ${size}${limit === undefined ? '' : `, the plugin's limit ${limit}`}. Last notice: call ${TOOL} now, before your next reply or tool call; a reply you have ready goes in it as reply. Without it the plugin compacts this context itself${limit === undefined ? '' : ` at ${limit}`}, with no frontier from you: you wake on its recorded facts alone, and every finding, edit and open question you have not stored is gone. Send it ${how}.`;

describe('nudgeText (R29)', () => {
  it('gives every notice since the last compaction its own text, each firmer than the one before', () => {
    const rows: [notice: number, party: 'main' | 'subagent', text: string][] = [
      [1, 'main', `handoff-compaction: context 55k and increasing. Once the step in hand has its result saved and checked, and before you read for the next step, call ${TOOL} ${ARGS}. ${FINISH} ${END}`],
      [2, 'main', `handoff-compaction: context 55k, and every request re-sends all of it. As soon as the step in hand has its result saved and checked, and before any reading for the next step, call ${TOOL} ${ARGS}. ${FINISH} ${END}`],
      [3, 'main', `handoff-compaction: context 55k. Start no new step and read nothing new: save the work in hand, then call ${TOOL} ${ARGS}. ${FINISH} ${END}`],
      [1, 'subagent', `handoff-compaction: context 55k and increasing. Once the step in hand has its result saved and checked, and before you read for the next step, call ${TOOL} ${SUB_ARGS}. Skip it if all your work ends within a few calls. ${END}`],
      [2, 'subagent', `handoff-compaction: context 55k, and every request re-sends all of it. As soon as the step in hand has its result saved and checked, and before any reading for the next step, call ${TOOL} ${SUB_ARGS}. Skip it only if your work ends within a few calls. ${END}`],
      [3, 'subagent', `handoff-compaction: context 55k. Start no new step and read nothing new: save the work in hand, then call ${TOOL} ${SUB_ARGS}. Skip it only if the step in hand is your last. ${END}`],
      [4, 'main', `handoff-compaction: context 55k. Compact now: your next call is ${TOOL} ${ARGS}. ${END}`],
      [5, 'main', `handoff-compaction: context 55k. Nothing ahead needs this context. Stop and call ${TOOL} ${ARGS}. ${END}`],
      [6, 'main', `handoff-compaction: context 55k, 5 notices unanswered. Leave the work where it stands, finished or not, and call ${TOOL} ${ARGS}. ${END}`],
      [7, 'main', `handoff-compaction: context 55k, 6 notices unanswered. Call ${TOOL} ${ARGS}, and nothing else: all other work waits for the wake. ${END}`],
      [9, 'subagent', `handoff-compaction: context 55k, 8 notices unanswered. Call ${TOOL} ${SUB_ARGS}, and nothing else: all other work waits for the wake. ${END}`],
    ];
    for (const [notice, party, text] of rows) expect(nudgeText({ tokens: 55_400, party, notice })).toBe(text);
  });

  it('gives a sub-agent the same text as main from the fourth notice on', () => {
    for (const notice of [4, 5, 6, 7]) expect(nudgeText({ tokens: 55_400, party: 'subagent', notice, held: true })).toBe(nudgeText({ tokens: 55_400, party: 'main', notice, held: true }));
  });

  it('is the first notice to a main that holds no frontier when only the size is given, with the exact text', () => {
    expect(nudgeText({ tokens: 55_400 })).toBe(
      'handoff-compaction: context 55k and increasing. Once the step in hand has its result saved and checked, and before you read for the next step, call mcp__handoff-compaction__handoff_compaction with goals, next and what the rest of the work needs added to orders, decisions, done, remaining and findings. If the whole work finishes first, call it with the final report passed as reply. Only if mcp__handoff-compaction__handoff_compaction is missing from your tools, carry on without it.',
    );
  });

  it('asks a party that holds a frontier for its changes, in every notice and with the exact text', () => {
    expect(nudgeText({ tokens: 55_400, held: true })).toBe(
      'handoff-compaction: context 55k and increasing. Once the step in hand has its result saved and checked, and before you read for the next step, call mcp__handoff-compaction__handoff_compaction with only what changed since your last frontier. If the whole work finishes first, call it with the final report passed as reply. Only if mcp__handoff-compaction__handoff_compaction is missing from your tools, carry on without it.',
    );
    expect(nudgeText({ tokens: 55_400, held: true, notice: 4 })).toBe(`handoff-compaction: context 55k. Compact now: your next call is ${TOOL} ${CHANGED}. ${END}`);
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
      `handoff-compaction: context 55k. Compact now: your next call is ${TOOL} with goals, next and what the rest of the work needs added to orders, decisions, done, remaining and findings; your storage folder is /h/.local/state/handoff-compaction/shop/s1/storage/. ${END}`,
    );
  });

  it('names the registered tool, so a -dev copy is called by its own name', () => {
    expect(nudgeText({ tokens: 213_000, tool: DEV_TOOL, notice: 4 })).toBe(
      `handoff-compaction: context 213k. Compact now: your next call is ${DEV_TOOL} ${ARGS}. Only if ${DEV_TOOL} is missing from your tools, carry on without it.`,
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
    expect(noticeFor(parties, 'main', 100_000, MARKS, ['haiku'])).toEqual({ level: 1, sent: { row: { event: 'nudge', party: 'main', level: 1, notice: 1, last: false, tokens: 100_000, start: 100_000, every: 50_000 }, text: `handoff-compaction: context 100k and increasing. Once the step in hand has its result saved and checked, and before you read for the next step, call ${TOOL} ${ARGS}. ${FINISH} ${END}` } });
    expect([noticeFor(parties, 'main', 149_999, MARKS, ['haiku']), noticeFor(parties, 'main', 150_000, MARKS, ['haiku']).sent?.row.notice]).toEqual([{ level: 1, withheld: 'not-due' }, 2]);
  });

  it('sends each nudge from a set start with its count since the last compaction, a sub-agent\'s in its own words, asking a party that holds nothing for a first frontier, the one before the ceiling as the last', () => {
    const parties = new Parties();
    expect(noticeFor(parties, 'agent:a1', 160_000, SUB, ['haiku'], DEV_TOOL)).toEqual({
      level: 1,
      sent: { row: { event: 'nudge', party: 'agent:a1', level: 1, notice: 1, last: false, tokens: 160_000, start: 150_000, every: 50_000 }, text: `handoff-compaction: context 160k and increasing. Once the step in hand has its result saved and checked, and before you read for the next step, call ${DEV_TOOL} ${SUB_ARGS}. Skip it if all your work ends within a few calls. Only if ${DEV_TOOL} is missing from your tools, carry on without it.` },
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
    expect(noticeFor(parties, 'agent:a1', 160_000, SUB, ['haiku'], DEV_TOOL).sent?.text).toBe(`handoff-compaction: context 160k and increasing. Once the step in hand has its result saved and checked, and before you read for the next step, call ${DEV_TOOL} ${whole}. Skip it if all your work ends within a few calls. Only if ${DEV_TOOL} is missing from your tools, carry on without it.`);
    expect(noticeFor(parties, 'main', 120_000, MARKS, ['haiku'], DEV_TOOL).sent?.text).toBe(nudgeText({ tokens: 120_000, tool: DEV_TOOL, rewrite: true, ceiling: 600_000 }));
    expect(noticeFor(new Parties(), 'agent:a1', 160_000, SUB, ['haiku'], DEV_TOOL).sent?.text).toBe(`handoff-compaction: context 160k and increasing. Once the step in hand has its result saved and checked, and before you read for the next step, call ${DEV_TOOL} ${SUB_ARGS}. Skip it if all your work ends within a few calls. Only if ${DEV_TOOL} is missing from your tools, carry on without it.`);
  });

  it('with a working room set, starts a party\'s nudges that room above its floor, whatever its nudge start, again above the larger of its first two readings after a compaction, and again as the first notice above a reading that fell below its floor; a party with no floor yet is at its floor, and a floor alone is no frontier', () => {
    const marks = { start: 165_000, room: 60_000, every: 15_000, ceiling: 800_000 };
    const parties = new Parties();
    const at = (tokens: number) => (parties.read('agent:a1', tokens), noticeFor(parties, 'agent:a1', tokens, marks, ['haiku']));
    expect(noticeFor(parties, 'agent:a2', 70_000, marks, ['haiku'])).toEqual({ level: 0, withheld: 'below-start' });
    expect([at(42_000), at(101_999)]).toEqual([{ level: 0, withheld: 'below-start' }, { level: 0, withheld: 'below-start' }]);
    expect(at(102_000)).toEqual({
      level: 1,
      sent: { row: { event: 'nudge', party: 'agent:a1', level: 1, notice: 1, last: false, tokens: 102_000, start: 102_000, every: 15_000 }, text: `handoff-compaction: context 102k and increasing. Once the step in hand has its result saved and checked, and before you read for the next step, call ${TOOL} ${SUB_ARGS}. Skip it if all your work ends within a few calls. ${END}` },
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
    expect(noticeFor(parties, 'main', 160_000, MARKS, ['haiku'])?.sent?.text).toBe(`handoff-compaction: context 160k and increasing. Once the step in hand has its result saved and checked, and before you read for the next step, call ${TOOL} ${CHANGED}. ${FINISH} ${END}`);
    expect(noticeFor(parties, 'main', 210_000, MARKS, ['haiku'])?.sent?.text).toBe(`handoff-compaction: context 210k, and every request re-sends all of it. As soon as the step in hand has its result saved and checked, and before any reading for the next step, call ${TOOL} ${CHANGED}. ${FINISH} ${END}`);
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
    ['a sub-agent after a wake, as much again above the settled floor', { start: 200_000, every: 50_000, ceiling: 600_000 }, undefined, [45_000, 50_000], 250_000],
    ['a sub-agent after a wake, held two steps below its ceiling', { start: 80_000, every: 20_000, ceiling: 160_000 }, undefined, [46_560, 66_560], 120_000],
    ['a sub-agent after a wake already past that hold, one step', { start: 80_000, every: 20_000, ceiling: 160_000 }, undefined, [90_000, 110_000], 130_000],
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
    expect([99_999, 100_000, 109_999, 110_000, 171_000, 175_000, 165_000, undefined].map((tokens) => at(tokens))).toEqual([undefined, '[Context-size: 10%]', undefined, '[Context-size: 11%]', '[Context-size: 17%]', undefined, undefined, undefined]);
    const restarted = new Parties();
    restarted.restoreKept('main', parties.kept('main', (row) => row)!, () => 0);
    expect([contextSizeLine(restarted, 'main', 175_000, marks, [], []), contextSizeLine(restarted, 'main', 180_000, marks, [], [])]).toEqual([undefined, '[Context-size: 18%]']);
    parties.installed('main');
    expect(at(undefined)).toBeUndefined();
    parties.read('main', 20_000), parties.read('main', 20_000);
    expect([at(119_999), at(120_000)]).toEqual([undefined, '[Context-size: 12%]']);
    parties.read('main', 15_000); // a compaction this plugin did not make
    expect(at(115_000)).toBe('[Context-size: 11%]');
    parties.describe('agent:h', { model: 'claude-haiku-4-5' }), parties.describe('agent:l', { type: 'flights:lander' });
    expect([at(200_000, 'agent:h'), at(43_000, 'agent:l', ['flights:lander']), contextSizeLine(parties, 'main', 300_000, undefined, [], [])]).toEqual([undefined, '[Context-size: 4%]', undefined]);
  });

  it('prints thousands as k and a million or more as M with at most one decimal', () => {
    expect([0, 999, 51_400, 999_499].map(k)).toEqual(['0k', '1k', '51k', '999k']);
    expect([999_500, 1_000_000, 1_049_999, 1_500_000, 2_000_000].map(k)).toEqual(['1M', '1M', '1M', '1.5M', '2M']);
  });
});
