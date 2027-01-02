import { describe, expect, it } from 'vitest';
import { changesOf, emptyFrontier, mixed, upgrade } from '../plugins/handoff-compaction/core/frontier.ts';
import { applyPatch } from '../plugins/handoff-compaction/core/patch.ts';
import { resultLines } from '../plugins/handoff-compaction/core/result.ts';

const held = applyPatch(`## orders\n+ Only this\n## new A\n+ goal Make it\n+ todo One step\n+ todo Two step\n+ known It runs 2.3\n## new B\n+ goal Write it\n${Array.from({ length: 9 }, (_, i) => `+ known Fact number ${i}`).join('\n')}\nnext: T1, one`, emptyFrontier()).frontier;
const lines = (patch: string): string[] => resultLines(changesOf(held, applyPatch(patch, held).frontier));

describe('a call\'s result', () => {
  it('tells each thing done, by where it stands', () => {
    expect(lines('## T1\nx 3: done\n- 5\n[4] Two steps\n+ todo Three\n+ todo Four\n+ ruling No\n## places\n+ log: /tmp/a\nnext: T1, four')).toEqual([
      'Added to places: [19]', 'Removed from T1 known: [5] It runs 2.3', 'Ticked off in T1: [3]', 'Edited in T1 todo: [4], was: Two step', 'Added to T1 todo: [16], [17]', 'Added to T1 rulings: [18]', 'next replaced',
    ]);
  });
  it('tells threads opened, filled by a move, and closed', () => {
    expect(lines('## new C\n> 3, 4\n## T2 B: he called it finished\nclosed: written.\n## orders\n- 1')).toEqual([
      'Removed from orders: [1] Only this', 'Closed T2 B: written. Remove or edit each order given only for it.', 'Opened T3 C', 'Moved to T3: [3], [4]',
    ]);
  });
  it('tells many removals from one list by number alone', () => {
    expect(lines('## T2\nknown:\n- 7-15')).toEqual(['Removed from T2 known: [7], [8], [9], [10], [11], [12], [13], [14], [15]']);
  });
});

describe('a frontier from before threads with several goals', () => {
  it('is mixed until one goal alone is left in its thread', () => {
    const f = upgrade({ lists: { goals: [{ id: 1, text: 'One' }, { id: 2, text: 'Two' }] } });
    expect([mixed(f), mixed(applyPatch('## new Two\n> 2', f).frontier), mixed(held)]).toEqual([true, false, false]);
  });
});
