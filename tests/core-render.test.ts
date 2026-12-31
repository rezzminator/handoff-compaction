import { describe, expect, it } from 'vitest';
import { emptyLists } from '../plugins/handoff-compaction/core/frontier.ts';
import { frontierBody, itemLine, wholeFrontier } from '../plugins/handoff-compaction/core/render.ts';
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

describe('wholeFrontier: the frontier a rewrite replaced, as its file holds it', () => {
  it('puts the orders first, under the numbers they had and with no rounds tag', () => {
    const lists = emptyLists();
    lists.orders = { next_id: 5, items: [{ id: 4, text: 'Never push.', round: 0 }] };
    lists.remaining = { next_id: 3, items: [{ id: 2, text: 'Ask.', waits: 'user' }] };
    expect(wholeFrontier(lists, {}, 'go', (item) => (item.waits ? ` (${item.waits})` : ''))).toBe('## Orders\n[4] Never push.\n\n## Remaining\n[2] Ask. (user)\n\n## Next\ngo');
    expect(wholeFrontier(emptyLists(), {}, undefined, () => '')).toBe('');
  });
});

describe('rowsOf: an item\'s rows as ranges of its text', () => {
  it('gives each row where it stands in the text, so a change in it can be marked', () => {
    const text = 'One; two.\n  Then three';
    expect(rowsOf(text).map((r) => [text.slice(r.from, r.to), r.bullet])).toEqual([['One', false], ['two.', true], ['Then three', false]]);
  });
});
