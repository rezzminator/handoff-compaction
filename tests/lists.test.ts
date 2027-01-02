import { describe, expect, it } from 'vitest';
import { held } from './fakes/held.ts';
import { leftOf } from '../plugins/handoff-compaction/core/left.ts';
import { applyCall, parseCall } from '../plugins/handoff-compaction/src/frontier.ts';
import { emptyHeld, holdsTask, missingOf, renderFrontier, roundPassed, sizeLines } from '../plugins/handoff-compaction/src/lists.ts';

const ONE = held('## orders\n+ never push\n## T1 Parser\ngoals:\n+ ship it\ntodo:\n+ Wire: the hook\nrulings:\n+ one file\nnext: wire the hook');

describe('leftOf: what a change took out, for the history', () => {
  const AT = '2026-10-27T14:53:00.000Z';
  it('tells an item removed, edited, ticked and gone with its closed thread, each with its title, place and time, and the next replaced', () => {
    const before = applyCall(emptyHeld(), parseCall({ changes: '## orders\n+ never push\n## T1 Parser\ngoals:\n+ ship it\ntodo:\n+ Wire: the hook\nknown:\n+ it is slow\n## T2 Docs\ngoals:\n+ write docs\n## places\ngate: a.ts:1\nnext: wire' }), Date.parse(AT)).held;
    const after = held('## orders\n- 1\n## T1\nx 3: wired, 41 pass\n[4] it is slow on a cold cache\n## T2\nclosed: merged\n## places\ngate: b.ts:2\nnext: merge', before);
    expect(leftOf(before, after)).toEqual([
      { id: 1, at: 'orders', text: 'never push', left: 'removed', added: AT },
      { id: 6, at: 'places', text: 'gate: a.ts:1', left: 'edited', added: AT },
      { id: 3, at: 'T1 todo', text: 'Wire: the hook', left: 'ticked', added: AT },
      { id: 4, at: 'T1 known', text: 'it is slow', left: 'edited', added: AT },
      { id: 5, at: 'T2 goals', text: 'write docs', left: 'closed', added: AT },
      { at: 'next', text: 'wire', left: 'edited' },
    ]);
  });

  it('tells a removed closed line, and nothing where nothing changed or an item only moved', () => {
    const closed = held('## T2 Docs\ngoals:\n+ write docs\n', ONE), shut = held('## T2\nclosed: merged', closed);
    expect(leftOf(shut, held('## closed\n- T2', shut))).toEqual([{ id: 2, at: 'closed', text: 'Docs: merged', left: 'removed' }]);
    expect([leftOf(ONE, ONE), leftOf(closed, held('## T2\n> 3', closed))]).toEqual([[], []]);
  });
});

describe("the frontier's rounds, what it lacks, and its size", () => {
  it('counts one more round for a frontier that holds something, none for an empty one, and drops the numbers from before threads', () => {
    expect([roundPassed(ONE, true).rounds, roundPassed({ ...ONE, rounds: 2 }, true).rounds, roundPassed(emptyHeld(), true).rounds]).toEqual([1, 3, 0]);
    expect(roundPassed({ ...ONE, was: { 'remaining 1': 3 } }, true).was).toBeUndefined();
  });

  it('folds a finished thread the model has seen once whole since it was finished, never the only one', () => {
    const two = held('## T1\nx 3: wired\nx 2: merged\n## T2 Docs\ngoals:\n+ write docs', ONE);
    const seen = roundPassed(two, true), gone = roundPassed(seen, true);
    expect([seen.threads.map((t) => t.id), gone.threads.map((t) => t.id), gone.closed]).toEqual([[1, 2], [2], [{ id: 1, name: 'Parser', text: 'ship it — merged. Rulings: one file' }]]);
    expect(roundPassed(roundPassed(held('## T1\nx 3: wired\nx 2: merged', ONE), true), true).threads.map((t) => t.id)).toEqual([1]);
  });

  it('names a goal and next as missing while the frontier lacks them, a ticked goal and a closed thread being finished work', () => {
    const goal = held('## T1 G\n+ goal g'), done = held('## T1\nx 1: ok\nnext: n', goal), closed = held('## T1\nclosed: ok\nnext: n', goal);
    expect([emptyHeld(), held('next: n'), goal, held('next: n', goal), done, closed].map(missingOf)).toEqual([['goals', 'next'], ['goals'], ['next'], [], [], []]);
    expect([emptyHeld(), held('next: n'), goal, held('next: n', goal), done, closed].map(holdsTask)).toEqual([false, false, false, true, false, false]); // a task needs an open goal
  });

  it('counts the characters of every item and next, each part that holds something', () => {
    expect(sizeLines(ONE, 12_000)).toEqual(['Frontier: 46 characters in 4 items (orders 1, T1 Parser 3)']);
  });

  it('asks for shorter goals and next over the threshold, not at it, and asks nothing of a frontier that holds more', () => {
    const goals = held(`## T1 G\n+ goal ${'x'.repeat(10)}\nnext: ${'y'.repeat(10)}`);
    expect(sizeLines(goals, 20)).toEqual(['Frontier: 20 characters in 1 items (T1 G 1)']);
    expect(sizeLines(goals, 19)[1]).toBe('Frontier is 20 characters, over 19: in your next handoff_compaction call send shorter goals and next.');
    expect(sizeLines(ONE, 30)).toHaveLength(1);
  });

  it('renders the wake\'s parts under their headings, the orders left out, each item with the rounds it passed', () => {
    const later = held('## T1\n+ known K: new\n## places\ngate: a.ts:1', { ...ONE, rounds: 2 });
    expect(renderFrontier(later)).toBe('## places\n[6] gate: a.ts:1\n\n## T1 Parser\ngoals:\n[2] ship it [2 rounds unchanged]\ntodo:\n[3] Wire: the hook [2 rounds unchanged]\nrulings:\n[4] one file [2 rounds unchanged]\nknown:\n[5] K: new\n\n## next\nwire the hook');
  });
});
