import { describe, expect, it } from 'vitest';
import { sameItem, titled, titleOf, unchangedTag } from '../plugins/handoff-compaction/core/items.ts';

describe('an item as a model reads it', () => {
  it('stands after its title, unless the text already says it', () => {
    expect([titled('41 tests pass', 'Parser merge'), titled('Parser merged, 41 tests pass', 'Parser merge'), titled('The parser  MERGE is done', 'Parser merge'), titled('41 tests pass', 'Parser merge of the whole…'), titled('x', undefined)]).toEqual([
      'Parser merge: 41 tests pass', 'Parser merged, 41 tests pass', 'The parser  MERGE is done', 'Parser merge of the whole…: 41 tests pass', 'x',
    ]);
  });

  it('is the same item when it is sent back with its title before it', () => {
    const item = { text: '41 tests pass', title: 'Parser merge' };
    expect(['41 tests  PASS', 'Parser merge: 41 tests pass', 'Parser merge: 40 tests pass', 'Other: 41 tests pass'].map((sent) => sameItem(item, sent))).toEqual([true, true, false, false]);
  });

  it('cuts a title at 32 characters and drops its closing colon or period', () => {
    expect([titleOf(' Parser\nmerge: '), titleOf('a'.repeat(40))?.length, titleOf(':.'), titleOf(3)]).toEqual(['Parser merge', 32, undefined, undefined]);
  });

  it('is tagged with the compactions it passed unchanged', () => {
    expect([0, 1, 4].map(unchangedTag)).toEqual(['', ' [1 round unchanged]', ' [4 rounds unchanged]']);
  });
});
