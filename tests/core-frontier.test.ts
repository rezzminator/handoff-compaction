import { describe, expect, it } from 'vitest';
import { closeGoals, emptyLists, frontierSize, holdsTask, idOf, listApply, placeLines, placesApply, readChange, type List, type ListName, type Words } from '../plugins/handoff-compaction/core/frontier.ts';

/** Words that name their rule and what it was given: `notLive remaining.remove[0] 9`. */
const words = new Proxy({}, { get: (_, name: string) => (...args: unknown[]) => [name, ...args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a)))].join(' ') }) as Words;
const list = (...texts: string[]): List => ({ next_id: texts.length + 1, items: texts.map((text, i) => ({ id: i + 1, text })) });
const change = (name: ListName, held: List, sent: unknown, round = 0) => listApply(name, held, readChange(name, sent, words), { round, words });
const texts = (l: List) => l.items.map((item) => `${item.id} ${item.text}`);

describe('an item number', () => {
  it('is a number, its text, or an item carrying it', () => {
    expect([3, '3', '[3]', '[3] its text', { id: 3 }, 'item 3', 0, 1.5].map(idOf)).toEqual([3, 3, 3, 3, 3, undefined, undefined, undefined]);
  });
});

describe('a list change, read leniently', () => {
  it('takes a text, one item and an array as adds, and an operation word alone as nothing', () => {
    expect(['Ship it', { text: 'Ship it' }, ['Ship it'], 'add'].map((sent) => [readChange('done', sent, words).adds.map((a) => a.text), readChange('done', sent, words).notes])).toEqual([
      [['Ship it'], ['takenAsAdd done text']], [['Ship it'], ['takenAsAdd done item']], [['Ship it'], ['takenAsAdd done array']], [[], ['onlyOperation done add']],
    ]);
  });

  it('cuts what a model copies back from a wake: the number, the tag and a step\'s waits, which it keeps as waits', () => {
    const read = readChange('remaining', { add: ['[4] Run tests (waits on Ex: running) [2 rounds unchanged]', 'Ask him (waiting on the user)'], edit: [{ id: 2, text: '[2] [7] stays' }] }, words);
    expect([read.adds.map((a) => [a.text, a.waits]), read.edits.map((e) => e.text)]).toEqual([[['Run tests', 'Ex'], ['Ask him', 'user']], ['[7] stays']]);
    expect(readChange('done', 'Parser (waits on Ex)', words).adds[0]?.text).toBe('Parser (waits on Ex)');
  });

  it('takes an add\'s title as its text when it has none, and numbers in one text as removes', () => {
    expect([readChange('done', { add: [{ title: 'Parser merge' }] }, words).adds[0]?.text, readChange('done', { remove: '1, [3]' }, words).removes.map((r) => r.id)]).toEqual(['Parser merge', [1, 3]]);
  });
});

describe('one call applied to one list', () => {
  it('removes and edits by the numbers seen, then adds, skipping what is held and never reusing a number', () => {
    const out = change('remaining', list('a', 'b', 'c'), { remove: [1, 1, 9], edit: [{ id: 2, text: 'B' }, { id: 1, text: 'x' }, { id: 3, text: 'c' }], add: ['B ', { text: 'd', before: 3 }, { text: 'e', before: 1 }] }, 2);
    expect([texts(out.list), out.list.next_id, out.skipped, out.changes.map((c) => `${c.op} ${c.id}`), out.notes]).toEqual([
      ['2 B', '4 d', '3 c', '5 e'], 6, [2], ['remove 1', 'edit 2', 'add 4', 'add 5'],
      ['notLive remaining.remove[2] 9', 'alsoRemoved remaining.edit[1] 1', 'same remaining.edit[2] 3', 'addedLast remaining.add[2] 1'],
    ]);
    expect(out.list.items.map((i) => i.round)).toEqual([2, 2, undefined, 2]);
  });

  it('leaves the round of an item whose title alone changed, and clears a title or waits sent empty', () => {
    const held: List = { next_id: 2, items: [{ id: 1, text: 'a', title: 'T', waits: 'user', round: 1 }] };
    expect(change('remaining', held, { edit: [{ id: 1, title: 'U' }] }, 3).list.items[0]).toEqual({ id: 1, text: 'a', title: 'U', waits: 'user', round: 1 });
    expect(change('remaining', held, { edit: [{ id: 1, title: '', waits: null }] }, 3).list.items[0]).toEqual({ id: 1, text: 'a', round: 3 });
  });
});

describe('a goal closed', () => {
  it('leaves goals for one done item with its result and title; a goal not open, or closed twice, is a note', () => {
    const lists = { ...emptyLists(), goals: { next_id: 3, items: [{ id: 1, text: 'ship', title: 'Release' }, { id: 2, text: 'docs' }] } };
    const out = closeGoals(lists, [{ at: 'a', id: 1, result: 'merged' }, { at: 'b', id: 1 }, { at: 'c', id: 2 }], { words });
    expect([out.lists.goals.items, out.lists.done.items.map((i) => [i.text, i.title]), out.notes]).toEqual([
      [], [['Goal 1 closed: ship — merged', 'Release'], ['Goal 2 closed: docs — (no result given)', 'docs']], ['notOpen b 1', 'noResult c'],
    ]);
  });
});

describe('places, size and task', () => {
  it('sets a key, removes it by null and notes what it cannot do', () => {
    const out = placesApply({ a: '1', b: '2' }, { a: ' ', b: null, c: '3', d: null, ' ': 'x' }, { notPlaces: () => 'np', emptyKey: () => 'empty', notHeld: (k) => `notHeld ${k}`, notPlace: (k) => `notPlace ${k}` });
    expect([out.places, out.changes.map((c) => `${c.op} ${c.key}`), out.notes, placeLines(out.places)]).toEqual([{ a: '1', c: '3' }, ['remove b', 'add c'], ['notPlace a', 'notHeld d', 'empty'], ['- a: 1', '- c: 3']]);
  });

  it('counts the characters of items, places and next, and holds its task with a goal and a next', () => {
    const lists = { ...emptyLists(), goals: list('abcd') };
    expect(frontierSize(lists, { k: 'vv' }, 'nn')).toMatchObject({ chars: 9, items: 2 });
    expect([holdsTask(lists, 'go'), holdsTask(lists, undefined), holdsTask(emptyLists(), 'go')]).toEqual([true, false, false]);
  });
});
