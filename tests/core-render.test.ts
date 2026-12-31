import { describe, expect, it } from 'vitest';
import { emptyLists } from '../plugins/handoff-compaction/core/frontier.ts';
import { frontierBody, itemLine } from '../plugins/handoff-compaction/core/render.ts';
import { rowsOf } from '../plugins/handoff-compaction/core/rows.ts';

describe('the frontier as a wake writes it', () => {
  it('writes an item with its title first and the rounds it passed unchanged', () => {
    expect(itemLine({ id: 3, text: 'tests pass', title: 'Parser', round: 1 }, 3, () => ' (waits on X)')).toBe('[3] Parser: tests pass (waits on X) [2 rounds unchanged]');
  });

  it('keeps the sections in order, places before done and next last, an empty one left out', () => {
    const lists = emptyLists();
    lists.done = { next_id: 2, items: [{ id: 1, text: 'd' }] };
    lists.remaining = { next_id: 2, items: [{ id: 1, text: 'r' }] };
    expect(frontierBody(lists, { where: 'there' }, 'go', (_list, item) => itemLine(item, 0))).toBe('## Remaining\n[1] r\n\n## Places\n- where: there\n\n## Done\n[1] d\n\n## Next\ngo');
  });
});

describe('rowsOf: an item\'s rows as ranges of its text', () => {
  it('gives each row where it stands in the text, so a change in it can be marked', () => {
    const text = 'One; two.\n  Then three';
    expect(rowsOf(text).map((r) => [text.slice(r.from, r.to), r.bullet])).toEqual([['One', false], ['two.', true], ['Then three', false]]);
  });
});
