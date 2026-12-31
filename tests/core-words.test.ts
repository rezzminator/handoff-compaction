import { describe, expect, it } from 'vitest';
import { listApply, readChange, type Words } from '../plugins/handoff-compaction/core/frontier.ts';
import { waitsOn } from '../plugins/handoff-compaction/core/items.ts';

const silent = new Proxy({}, { get: () => () => undefined }) as Words;

describe('a step that waits', () => {
  it('is read back as its text and its waits when a wake\'s line is sent again', () => {
    for (const [shown, waits] of [[waitsOn('a1'), 'a1'], [waitsOn('a1', 'running, 3 calls'), 'a1'], [waitsOn('the user'), 'the user'], [' (waiting on the user)', 'user']] as const) {
      const { adds } = readChange('remaining', { add: [`Land it${shown}`] }, silent);
      expect(listApply('remaining', { next_id: 1, items: [] }, { adds, edits: [], removes: [], closes: [], notes: [] }, { round: 0, words: silent }).list.items).toEqual([{ id: 1, text: 'Land it', waits }]);
    }
  });
});
