import { describe, expect, it } from 'vitest';
import { held } from './fakes/held.ts';
import { changesOf } from '../plugins/handoff-compaction/core/frontier.ts';
import { callSight, type CallMeasure } from '../plugins/handoff-compaction/src/call-row.ts';
import { packCalls, unpackCalls } from '../plugins/handoff-compaction/src/call-tables.ts';
import { emptyHeld } from '../plugins/handoff-compaction/src/lists.ts';

/** What one value kept with the conversation may hold, by types/claude-code.d.ts `StateSetOptions.lasts`. */
const KEPT_CHARS = 100_000;
const sight = (before: ReturnType<typeof held>, after: ReturnType<typeof held>) => callSight(after, changesOf(before, after));

describe('the call rows kept with the conversation', () => {
  it('holds an item that several calls carry once, and gives each call its own back', () => {
    const a = held(`## T1 P\ngoals:\n+ ship it\nknown:\n+ Long: ${'x'.repeat(1_000)}\nnext: go\n## places\ngate: a.ts:1`), b = held('## T1\nx 1: merged\n+ known N: new\n- 3\n## T2 Docs\n+ goal docs\nnext: on', a);
    const calls: [string, CallMeasure][] = [['a', { output: 5, sight: sight(emptyHeld(), a) }], ['b', { sight: sight(a, b) }], ['c', { context: 9 }]];
    const kept = packCalls(calls);
    expect(JSON.stringify(kept).match(/x{1000}/g)).toHaveLength(1);
    expect(unpackCalls(JSON.parse(JSON.stringify(kept)))).toEqual(JSON.parse(JSON.stringify(calls)));
  });

  it('stays inside what one kept value takes: the newest calls keep their items, older ones their sizes alone, the oldest are left out', () => {
    const calls = Array.from({ length: 200 }, (_, i): [string, CallMeasure] => [`call-${i}`, { output: i, skills: { drops: ['s'.repeat(400)], carries: [] }, sight: sight(emptyHeld(), held(`## T1 P\n+ known ${i} ${'y'.repeat(2_000)}`)) }]);
    const kept = packCalls(calls), back = unpackCalls(kept);
    expect(JSON.stringify(kept).length).toBeLessThanOrEqual(KEPT_CHARS);
    expect(back.at(-1)).toEqual(JSON.parse(JSON.stringify(calls[199])));
    expect(back.length).toBeLessThan(200);
    expect(back.map(([key]) => key)).toEqual(calls.slice(-back.length).map(([key]) => key));
    const stripped = back.filter(([, measure]) => measure.sight === undefined);
    expect([stripped.length > 0, stripped.every(([, measure]) => measure.output !== undefined), back.slice(stripped.length).every(([, measure]) => measure.sight !== undefined)]).toEqual([true, true, true]);
  });

  it('reads none from a table it did not write, and a row from before threads without its lists', () => {
    expect([unpackCalls(undefined), unpackCalls({ a1b2: { output: 1 } } as never), unpackCalls({ items: [], rows: { a: { output: 2, items: { done: [3] } } } } as never)]).toEqual([[], [], [['a', { output: 2 }]]]);
  });
});
