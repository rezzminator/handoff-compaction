import { describe, expect, it } from 'vitest';
import { emptyList, type Item, type List, type ListName } from '../plugins/handoff-compaction/core/frontier.ts';
import { emptyHeld, frontierSize, holdsTask, listApply, missingOf, roundPassed, sizeLines, textApply } from '../plugins/handoff-compaction/src/lists.ts';

const list = (...texts: string[]): List => ({ next_id: texts.length + 1, items: texts.map((text, i) => ({ id: i + 1, text })) });
const shown = (l: List): string[] => l.items.map((item) => `[${item.id}] ${item.text}`);

describe('listApply: one call\'s change to one list, by item number', () => {
  const cases: { name: string; list: List; change: unknown; list_: string[]; next: number; lines: string[]; notes: string[] }[] = [
    { name: 'a first call of adds numbers them from 1', list: emptyList(), change: { add: ['a', 'b'] }, list_: ['[1] a', '[2] b'], next: 3, lines: ['Added to decisions: [1], [2]'], notes: [] },
    { name: 'a remove leaves the other numbers as they were, never shifted', list: list('a', 'b', 'c'), change: { remove: [2] }, list_: ['[1] a', '[3] c'], next: 4, lines: ['Removed from decisions: [2] b'], notes: [] },
    { name: 'a number is never reused: an add after a remove takes the next free one', list: { next_id: 4, items: [{ id: 1, text: 'a' }, { id: 3, text: 'c' }] }, change: { add: ['d'] }, list_: ['[1] a', '[3] c', '[4] d'], next: 5, lines: ['Added to decisions: [4]'], notes: [] },
    { name: 'an edit replaces the whole text and keeps its number and place', list: list('a', 'b'), change: { edit: [{ id: 1, text: 'A' }] }, list_: ['[1] A', '[2] b'], next: 3, lines: ['Edited in decisions: [1], was: a'], notes: [] },
    { name: 'removes and edits aim at the numbers seen, then the adds', list: list('a', 'b'), change: { add: ['c'], remove: [1], edit: [{ id: 2, text: 'B' }] }, list_: ['[2] B', '[3] c'], next: 4, lines: ['Added to decisions: [3]', 'Removed from decisions: [1] a', 'Edited in decisions: [2], was: b'], notes: [] },
    { name: 'a number both removed and edited is removed, with a note', list: list('a'), change: { remove: [1], edit: [{ id: 1, text: 'A' }] }, list_: [], next: 2, lines: ['Removed from decisions: [1] a'], notes: ['decisions.edit[0]: [1] is also removed: removed.'] },
    { name: 'an add equal to a live item across spacing and case is skipped as already', list: list('Keep the gate under 200 s.'), change: { add: ['keep  the gate\nunder 200 S.', 'new'] }, list_: ['[1] Keep the gate under 200 s.', '[2] new'], next: 3, lines: ['Added to decisions: [2]', 'Skipped in decisions: already [1]'], notes: [] },
    { name: 'the same text added twice in one call is added once', list: emptyList(), change: { add: ['x', 'X'] }, list_: ['[1] x'], next: 2, lines: ['Added to decisions: [1]', 'Skipped in decisions: already [1]'], notes: [] },
    { name: 'a number not live, a blank text and a malformed entry are each skipped with a note naming its place', list: list('a'), change: { add: ['', 7], remove: [9, 'x'], edit: [{ id: 5, text: 't' }, { id: 1, text: ' ' }, { text: 'no id' }] }, list_: ['[1] a'], next: 2, lines: [], notes: ['decisions.add[0] is blank: skipped.', 'decisions.add[1] must be a text; got number: skipped.', 'decisions.remove[1] must be an item number; got string: skipped.', 'decisions.edit[1].text is blank: skipped.', 'decisions.edit[2].id must be an item number; got undefined: skipped.', 'decisions.remove[0]: [9] is not a live item: skipped.', 'decisions.edit[0]: [5] is not a live item: skipped.'] },
    { name: 'an item of 80 characters that left is shown whole', list: list('a'.repeat(80), 'b'.repeat(80)), change: { remove: [1], edit: [{ id: 2, text: 'B' }] }, list_: ['[2] B'], next: 3, lines: [`Removed from decisions: [1] ${'a'.repeat(80)}`, `Edited in decisions: [2], was: ${'b'.repeat(80)}`], notes: [] },
    { name: 'a longer one is shown by its first 80 characters, on one line', list: list(`one\ntwo ${'a'.repeat(73)}`, 'b'.repeat(81)), change: { remove: [1], edit: [{ id: 2, text: 'B' }] }, list_: ['[2] B'], next: 3, lines: [`Removed from decisions: [1] one two ${'a'.repeat(72)}…`, `Edited in decisions: [2], was: ${'b'.repeat(80)}…`], notes: [] },
    { name: 'a plain text is one added item', list: emptyList(), change: 'the whole section, as before', list_: ['[1] the whole section, as before'], next: 2, lines: ['Added to decisions: [1]'], notes: ['decisions was a text, not {add, remove, edit}: taken as one added item.'] },
    { name: 'an operation name sent alone is no item', list: list('a'), change: ' Add ', list_: ['[1] a'], next: 2, lines: [], notes: ['decisions was only the word "add", an operation with no item: nothing changed.'] },
    { name: 'an added text loses the number written before it, an edit only its own number, and a number that is the whole text or runs into a word stays', list: list('a', 'b'), change: { add: ['[3] c', '[9] d', '[5]', '[2]nd run'], edit: [{ id: 1, text: '[1] A' }, { id: 2, text: '[7] see B' }] }, list_: ['[1] A', '[2] [7] see B', '[3] c', '[4] d', '[5] [5]', '[6] [2]nd run'], next: 7, lines: ['Added to decisions: [3], [4], [5], [6]', 'Edited in decisions: [1], was: a', 'Edited in decisions: [2], was: b'], notes: [] },
    { name: 'an array sent straight is its adds', list: emptyList(), change: ['a', 'b'], list_: ['[1] a', '[2] b'], next: 3, lines: ['Added to decisions: [1], [2]'], notes: ['decisions was an array, not {add, remove, edit}: taken as its adds.'] },
    { name: 'a number sent as a string and a lone number are read as numbers', list: list('a', 'b', 'c'), change: { remove: ['[1]', '3'] }, list_: ['[2] b'], next: 4, lines: ['Removed from decisions: [1] a', 'Removed from decisions: [3] c'], notes: [] },
    { name: 'an unknown operation and a non-object change are named', list: list('a'), change: { replace: 'x' }, list_: ['[1] a'], next: 2, lines: [], notes: ['decisions.replace is not add, remove or edit: ignored.'] },
    { name: 'an edit to the same text changes nothing', list: list('a'), change: { edit: [{ id: 1, text: 'a' }] }, list_: ['[1] a'], next: 2, lines: [], notes: ['decisions.edit[0]: [1] already reads so: unchanged.'] },
    { name: 'before is for remaining only', list: emptyList(), change: { add: [{ before: 1, text: 'x' }] }, list_: ['[1] x'], next: 2, lines: ['Added to decisions: [1]'], notes: ['decisions.add[0].before is for remaining only: added last.'] },
    { name: 'an edit entry that is no {id, text} and an add entry with a key it does not take are each named', list: list('a'), change: { add: [{ id: 1, text: 'b' }], edit: [1] }, list_: ['[1] a', '[2] b'], next: 3, lines: ['Added to decisions: [2]'], notes: ['decisions.add[0].id is not title, text, before or waits: ignored.', 'decisions.edit[0] must be {id, text}; got number: skipped.'] },
  ];
  it.each(cases)('$name', ({ list: before, change, list_, next, lines, notes }) => {
    const out = listApply('decisions', before, change);
    expect([shown(out.list), out.list.next_id, out.lines, out.notes]).toEqual([list_, next, lines, notes]);
  });

  it('names a change that is no list change at all', () => {
    expect(listApply('done', list('a'), 5).notes).toEqual(['done must be {add, remove, edit}; got number: nothing changed.']);
    expect(listApply('done', list('a'), '  ').notes).toEqual(['done was blank: nothing changed.']);
  });

  it('records each value that left, and counts each kind of change', () => {
    const out = listApply('done', list('a', 'b', 'c'), { remove: [1], edit: [{ id: 2, text: 'B' }], add: ['c', 'd'] });
    expect([out.left, out.count]).toEqual([[{ id: 2, text: 'b', left: 'edited' }, { id: 1, text: 'a', left: 'removed' }], { added: 1, removed: 1, edited: 1, skipped: 1 }]);
  });

  it('stamps an added or edited item with the round it happened in, leaves an untouched one its own, and stamps none at round 0', () => {
    const before: List = { next_id: 4, items: [{ id: 1, text: 'a' }, { id: 2, text: 'b', round: 1 }, { id: 3, text: 'c', round: 1 }] };
    expect(listApply('done', before, { edit: [{ id: 3, text: 'C' }], add: ['d'] }, 2).list).toEqual({ next_id: 5, items: [{ id: 1, text: 'a' }, { id: 2, text: 'b', round: 1 }, { id: 3, text: 'C', round: 2 }, { id: 4, text: 'd', round: 2 }] });
    expect(listApply('done', emptyList(), { add: ['a'] }).list).toEqual({ next_id: 2, items: [{ id: 1, text: 'a' }] });
  });

  it('stamps an added item with the call\'s time, keeps it through an edit, carries it into each value that leaves, and invents none for an item stored without one', () => {
    const at = '2026-10-27T14:53:00.000Z', later = '2026-10-28T09:00:00.000Z';
    const first = listApply('done', { next_id: 2, items: [{ id: 1, text: 'old' }] }, { add: ['a', 'b'] }, 0, at);
    expect(first.list).toEqual({ next_id: 4, items: [{ id: 1, text: 'old' }, { id: 2, text: 'a', added: at }, { id: 3, text: 'b', added: at }] });
    const second = listApply('done', first.list, { edit: [{ id: 1, text: 'OLD' }, { id: 2, text: 'A' }], remove: [3], add: ['c'] }, 2, later);
    expect([second.list, second.left]).toEqual([
      { next_id: 5, items: [{ id: 1, text: 'OLD', round: 2 }, { id: 2, text: 'A', added: at, round: 2 }, { id: 4, text: 'c', round: 2, added: later }] },
      [{ id: 1, text: 'old', left: 'edited' }, { id: 2, text: 'a', left: 'edited', added: at }, { id: 3, text: 'b', left: 'removed', added: at }],
    ]);
  });

  it('drops a tag the model copied back from a wake, in an add and in an edit', () => {
    expect(shown(listApply('done', list('a'), { add: ['b [2 rounds unchanged]'], edit: [{ id: 1, text: 'A [1 round unchanged] ' }] }).list)).toEqual(['[1] A', '[2] b']);
  });

  it('in remaining, places a step before a live one, and last before a number not live', () => {
    const out = listApply('remaining', list('one', 'three'), { remove: [1], add: [{ before: 2, text: 'two' }, { before: 1, text: 'four' }, { before: 'x', text: 'five' }] });
    expect([shown(out.list), out.notes]).toEqual([['[3] two', '[2] three', '[4] four', '[5] five'], ['remaining.add[2].before must be a step number; got string: added last.', 'remaining.add[1].before: [1] is not a live step: added last.']]);
  });
});

describe('textApply: next', () => {
  it.each([
    { name: 'set when none is stored', held: undefined, sent: 'x', out: { text: 'x', lines: ['next set'], notes: [] } },
    { name: 'replaced, the old one leaving', held: 'old', sent: 'new', out: { text: 'new', lines: ['next replaced'], notes: [], left: 'old' } },
    { name: 'unchanged when sent again', held: 'x', sent: 'x', out: { text: 'x', lines: ['next unchanged'], notes: [] } },
    { name: 'kept when blank', held: 'x', sent: ' ', out: { text: 'x', lines: [], notes: ['next was blank: kept.'] } },
    { name: 'kept when not a text', held: undefined, sent: ['x'], out: { lines: [], notes: ['next must be a text; got array: nothing stored.'] } },
  ])('next $name', ({ held, sent, out }) => {
    expect(textApply('next', held, sent)).toEqual(out);
  });
  it('says next is kept, with its text, when the call leaves it out', () => {
    expect(textApply('next', 'run the gate', undefined)).toEqual({ text: 'run the gate', lines: ['next kept: run the gate'], notes: [] });
  });
});

describe('the frontier\'s rounds, what it lacks, and its size', () => {
  const held = emptyHeld();
  held.next = 'wire the hook';
  held.lists.decisions = { next_id: 5, items: [{ id: 1, text: 'one' }, { id: 4, text: 'four' }] };
  held.lists.orders = { next_id: 2, items: [{ id: 1, text: 'never push' }] };
  held.lists.findings = { next_id: 2, items: [{ id: 1, text: 'f' }] };

  it('counts a round for a frontier holding an item, and none for one holding no item', () => {
    expect([roundPassed(held).rounds, roundPassed({ ...held, rounds: 2 }).rounds, roundPassed({ ...emptyHeld(), next: 'x' }).rounds]).toEqual([1, 3, undefined]);
  });

  it('counts one more round for a frontier holding an item, and none for an empty one', () => {
    const held = { ...emptyHeld(), lists: { ...emptyHeld().lists, goals: { next_id: 2, items: [{ id: 1, text: 'g1' }] } }, rounds: 2 };
    expect([roundPassed(held).rounds, roundPassed(held).lists.goals.items, roundPassed(emptyHeld()).rounds]).toEqual([3, [{ id: 1, text: 'g1' }], undefined]);
  });

  it('names an open goal and next as missing while the frontier lacks them', () => {
    const goal = { ...emptyHeld().lists, goals: { next_id: 2, items: [{ id: 1, text: 'g' }] } };
    expect([missingOf(emptyHeld()), missingOf({ ...emptyHeld(), next: 'n' }), missingOf({ ...emptyHeld(), lists: goal }), missingOf({ ...emptyHeld(), lists: goal, next: 'n' }), missingOf({ ...emptyHeld(), lists: { ...goal, goals: { next_id: 2, items: [] } }, next: 'n' })]).toEqual([['goals', 'next'], ['goals'], ['next'], [], []]); // every goal closed: finished, nothing missing
    expect([undefined, emptyHeld(), { ...emptyHeld(), next: 'n' }, { ...emptyHeld(), lists: goal }, { ...emptyHeld(), lists: goal, next: 'n' }, { ...emptyHeld(), lists: { ...goal, goals: { next_id: 2, items: [] } }, next: 'n' }].map(holdsTask)).toEqual([false, false, false, false, true, false]); // a task needs an open goal
  });

  it('counts the characters of every live item and next', () => {
    const size = frontierSize(held);
    expect([size.chars, size.items]).toEqual([13 + 3 + 4 + 10 + 1, 4]);
    expect(sizeLines(size, 12_000)).toEqual(['Frontier: 31 characters in 4 items (orders 1, decisions 2, findings 1)']);
  });

  it('asks for shorter goals and next over the threshold, not at it, and asks nothing of a frontier whose other lists hold items', () => {
    const texts = frontierSize({ ...emptyHeld(), lists: { ...emptyHeld().lists, goals: { next_id: 2, items: [{ id: 1, text: 'x'.repeat(10) }] } }, next: 'y'.repeat(10) });
    expect(sizeLines(texts, 20)).toEqual(['Frontier: 20 characters in 1 items (goals 1)']);
    expect(sizeLines(texts, 19)).toEqual([
      'Frontier: 20 characters in 1 items (goals 1)',
      'Frontier is 20 characters, over 19: in your next handoff_compaction call send shorter goals and next.',
    ]);
    expect(sizeLines(frontierSize(held), 30)).toEqual(['Frontier: 31 characters in 4 items (orders 1, decisions 2, findings 1)']);
  });
});

describe('listApply: an item\'s waits, a goals change', () => {
  const cases: { name: string; list: ListName; change: unknown; items: Item[]; notes: string[] }[] = [
    { name: 'a step keeps its waits, trimmed; a waits that is no text is ignored with a note', list: 'remaining', change: { add: [{ text: 's', waits: ' builder ' }, { text: 't', waits: 4 }] }, items: [{ id: 1, text: 's', waits: 'builder' }, { id: 2, text: 't' }], notes: ['remaining.add[1].waits must be a text; got number: ignored.'] },
    { name: 'waits on another list is ignored with a note', list: 'decisions', change: { add: [{ text: 'a', waits: 'x' }] }, items: [{ id: 1, text: 'a' }], notes: ['decisions.add[0].waits is for remaining only: ignored.'] },
    { name: 'only goals close', list: 'decisions', change: { close: [{ id: 3, result: 'r' }] }, items: [], notes: ['decisions.close[0]: only goals close: ignored.'] },
    { name: 'an unknown goals operation is named with close among those taken', list: 'goals', change: { finish: [1] }, items: [], notes: ['goals.finish is not add, edit or close: ignored.'] },
    { name: 'an edit naming before or a key no edit takes is named', list: 'remaining', change: { edit: [{ id: 1, text: 'x', before: 2, at: 3 }] }, items: [], notes: ['remaining.edit[0].before is for add only: ignored.', 'remaining.edit[0].at is not id, title, text or waits: ignored.', 'remaining.edit[0]: [1] is not a live item: skipped.'] },
    { name: 'an added item keeps its title on one line, without a closing colon or period, cut at 32 characters; a blank one is none and one that is no text is ignored with a note', list: 'findings', change: { add: [{ title: '  Voice \n gallery: ', text: 'a' }, { title: 5, text: 'b' }, { title: ' . ', text: 'c' }, { title: 'x'.repeat(32), text: 'd' }, { title: 'y'.repeat(33), text: 'e' }] }, items: [{ id: 1, text: 'a', title: 'Voice gallery' }, { id: 2, text: 'b' }, { id: 3, text: 'c' }, { id: 4, text: 'd', title: 'x'.repeat(32) }, { id: 5, text: 'e', title: `${'y'.repeat(31)}…` }], notes: ['findings.add[1].title must be a text; got number: ignored.'] },
  ];
  it.each(cases)('$name', ({ list: name, change, items, notes }) => {
    const out = listApply(name, emptyList(), change);
    expect([out.list.items, out.notes]).toEqual([items, notes]);
  });

  it('reads a goals change: adds, an edit, each close with its result, a remove refused with a note', () => {
    const out = listApply('goals', list('ship'), { add: ['fix', 'docs'], remove: [1], close: [{ id: 1, result: ' merged ' }, { id: 'x' }, 'two'], edit: [{ id: 1, text: 'ship it' }] });
    expect([shown(out.list), out.closes, out.notes]).toEqual([
      ['[1] ship it', '[2] fix', '[3] docs'],
      [{ id: 1, result: 'merged', at: 'goals.close[0]' }],
      ['goals.remove[0]: a goal leaves only by close, with its result: nothing removed.', 'goals.close[1] must be {id, result}; got id string: skipped.', 'goals.close[2] must be {id, result}; got string: skipped.'],
    ]);
  });

  it('edits an item\'s waits without its text, keeps it through a text edit, and clears waits sent blank', () => {
    const before: List = { next_id: 3, items: [{ id: 1, text: 's', waits: 'builder' }, { id: 2, text: 't' }] };
    const out = listApply('remaining', before, { edit: [{ id: 1, waits: '' }, { id: 2, waits: 'user' }, { id: 1, text: 'S' }] });
    expect([out.list.items, out.lines, out.notes]).toEqual([[{ id: 1, text: 'S' }, { id: 2, text: 't', waits: 'user' }], ['Edited in remaining: [1]', 'Edited in remaining: [2]', 'Edited in remaining: [1], was: s'], []]);
  });

  it('edits an item\'s title without its text or its round, keeps it through a text edit, and clears a title sent blank', () => {
    const before: List = { next_id: 4, items: [{ id: 1, text: 'a', title: 'Old name', round: 1 }, { id: 2, text: 'b', title: 'Stays' }, { id: 3, text: 'c', title: 'Goes' }] };
    const out = listApply('done', before, { edit: [{ id: 1, title: 'New name' }, { id: 2, text: 'B' }, { id: 3, title: '' }, { id: 2, title: 'Stays' }] }, 4);
    expect([out.list.items, out.lines, out.notes]).toEqual([
      [{ id: 1, text: 'a', title: 'New name', round: 1 }, { id: 2, text: 'B', title: 'Stays', round: 4 }, { id: 3, text: 'c' }],
      ['Edited in done: [1]', 'Edited in done: [2], was: b', 'Edited in done: [3]'],
      ['done.edit[3]: [2] already reads so: unchanged.'],
    ]);
  });
});
