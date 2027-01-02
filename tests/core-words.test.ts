import { describe, expect, it } from 'vitest';
import { emptyFrontier } from '../plugins/handoff-compaction/core/frontier.ts';
import { waitsOn } from '../plugins/handoff-compaction/core/items.ts';
import { applyPatch } from '../plugins/handoff-compaction/core/patch.ts';

describe('a step that waits', () => {
  it('is read back as its text and its waits when a wake\'s line is sent again', () => {
    for (const [shown, waits] of [[waitsOn('a1'), 'a1'], [waitsOn('a1', 'running, 3 calls'), 'a1'], [waitsOn('the user'), 'the user'], [' (waiting on the user)', 'user']] as const)
      expect(applyPatch(`## new A\ntodo:\n+ Land it${shown} [2 rounds unchanged]`, emptyFrontier()).frontier.threads[0]?.items).toEqual([{ id: 1, kind: 'todo', text: 'Land it', waits, round: 0 }]);
  });
});
