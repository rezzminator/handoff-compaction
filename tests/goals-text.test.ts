import { expect, it } from 'vitest';
import { waitsShown } from '../plugins/handoff-compaction/src/goals-text.ts';

it('prints a waits on the user, in any case, apart from one on an agent', () => {
  expect([waitsShown(' User '), waitsShown('a1', 'running'), waitsShown('a1')]).toEqual([' (waiting on the user)', ' (waits on a1: running)', ' (waits on a1)']);
});
