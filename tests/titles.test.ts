// The rules of a titled item as the plugin's adapter keeps them: what the wake shows, what is the same item sent back.
import { describe, expect, it } from 'vitest';
import { applyCall, parseCall } from '../plugins/handoff-compaction/src/frontier.ts';
import { rewriteApply } from '../plugins/handoff-compaction/src/frontier-rewrite.ts';
import { renderFrontier } from '../plugins/handoff-compaction/src/goals.ts';
import { emptyHeld, type Held } from '../plugins/handoff-compaction/src/lists.ts';

const call = (held: Held, input: unknown) => applyCall(held, parseCall(input));
const TITLED = {
  goals: { add: [{ title: 'Parser', text: 'ship it' }] }, next: 'run tests',
  done: { add: [{ title: 'Parser merge', text: '41 tests pass' }, { title: 'Docs', text: 'Docs written' }] },
};

describe('an item with a title', () => {
  it('stands in the wake with its title before its text, unless the text already says it', () => {
    expect(renderFrontier(call(emptyHeld(), TITLED).held)).toBe('## Goals\n[1] Parser: ship it\n\n## Done\n[1] Parser merge: 41 tests pass\n[2] Docs written\n\n## Next\nrun tests');
  });

  it('is skipped as already held when an add sends it back as the wake showed it', () => {
    const out = call(call(emptyHeld(), TITLED).held, { done: { add: ['Parser merge: 41 tests pass'] } });
    expect([out.lines, out.held.lists.done.items.length]).toEqual([['Skipped in done: already [1]', 'next kept: run tests'], 2]);
  });

  it('keeps its title and its text through a rewrite that sends it back as the wake showed it, a goal too', () => {
    const before = call(emptyHeld(), TITLED).held;
    const out = rewriteApply(before, parseCall({ rewrite: true, goals: { add: ['Parser: ship it'] }, done: { add: ['Parser merge: 41 tests pass'] }, next: 'go' })).held;
    expect([out.lists.goals.items[0], out.lists.done.items[0]].map((item) => [item?.title, item?.text])).toEqual([['Parser', 'ship it'], ['Parser merge', '41 tests pass']]);
  });

  it('keeps the title a rewrite names for a goal', () => {
    const out = rewriteApply(call(emptyHeld(), TITLED).held, parseCall({ rewrite: true, goals: { add: [{ title: 'Release', text: 'cut the release' }] }, next: 'go' })).held;
    expect(out.lists.goals.items.map((item) => item.title)).toEqual(['Release']);
  });

  it('gives its title to the done item its close leaves', () => {
    const out = call(call(emptyHeld(), TITLED).held, { goals: { close: [{ id: 1, result: 'merged' }] } });
    expect(out.held.lists.done.items[2]).toMatchObject({ text: 'Goal 1 closed: ship it — merged', title: 'Parser' });
  });
});
