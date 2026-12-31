import { describe, expect, it } from 'vitest';
import { closedLine } from '../plugins/handoff-compaction/core/words.ts';
import { waitsShown } from '../plugins/handoff-compaction/src/goals-text.ts';

describe('the goals wording', () => {
  it('the close line names the goal, its result and what to clean up', () => {
    expect(closedLine(2, 'docs', 'merged')).toBe('Closed goal [2]: docs — merged. Remove or edit every item only it needed, and each order given only for it.');
  });

  it('prints a waits on the user, in any case, apart from one on an agent', () => {
    expect([waitsShown(' User '), waitsShown('a1', 'running'), waitsShown('a1')]).toEqual([' (waiting on the user)', ' (waits on a1: running)', ' (waits on a1)']);
  });
});
