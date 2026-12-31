import { describe, expect, it } from 'vitest';
import type { CallMeasure } from '../plugins/handoff-compaction/src/call-row.ts';
import { packCalls, unpackCalls } from '../plugins/handoff-compaction/src/call-tables.ts';

/** What one value kept with the conversation may hold, by types/claude-code.d.ts `StateSetOptions.lasts`. */
const KEPT_CHARS = 100_000;

describe('the call rows kept with the conversation', () => {
  it('holds an item that several calls carry once, and gives each call its own back', () => {
    const same = { id: 1, text: 'x'.repeat(1_000), title: 'Long' }, calls: [string, CallMeasure][] = [
      ['a', { output: 5, items: { done: [same] }, places: [{ key: 'brief', place: 'b.md' }] }],
      ['b', { items: { done: [same, { id: 2, text: 'new' }], findings: [] } }],
      ['c', { context: 9 }],
    ];
    const kept = packCalls(calls);
    expect([kept.items.length, JSON.stringify(kept).length < 1_400]).toEqual([2, true]);
    expect(unpackCalls(JSON.parse(JSON.stringify(kept)))).toEqual(calls);
  });

  it('stays inside what one kept value takes: the newest calls keep their items, older ones their sizes alone, the oldest are left out', () => {
    const calls = Array.from({ length: 200 }, (_, i): [string, CallMeasure] => [`call-${i}`, { output: i, skills: { drops: ['s'.repeat(400)], carries: [] }, items: { findings: [{ id: i + 1, text: `${i} ${'y'.repeat(2_000)}` }] } }]);
    const kept = packCalls(calls), back = unpackCalls(kept);
    expect(JSON.stringify(kept).length).toBeLessThanOrEqual(KEPT_CHARS);
    expect(back.at(-1)).toEqual(calls[199]);
    expect(back.length).toBeLessThan(200);
    expect(back.map(([key]) => key)).toEqual(calls.slice(-back.length).map(([key]) => key));
    const stripped = back.filter(([, measure]) => measure.items === undefined);
    expect([stripped.length > 0, stripped.every(([, measure]) => measure.output !== undefined), back.slice(stripped.length).every(([, measure]) => measure.items !== undefined)]).toEqual([true, true, true]);
  });

  it('reads none from a table it did not write, and drops a number that names no item', () => {
    expect([unpackCalls(undefined), unpackCalls({ a1b2: { output: 1 } } as never), unpackCalls({ items: [], rows: { a: { items: { done: [3] } } } })]).toEqual([[], [], [['a', { items: { done: [] } }]]]);
  });
});
