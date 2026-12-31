import { describe, expect, it } from 'vitest';
import { emptyLists, frontierApply, LISTS, type Frontier, type Item, type ListName } from '../plugins/handoff-compaction/core/frontier.ts';
import { lettered, letteredFrontier, readPatch, sentences } from '../plugins/handoff-compaction/core/patch.ts';
import { PLACE_WORDS, WORDS } from '../plugins/handoff-compaction/src/lists.ts';

const THREE = 'First part is long enough here.\nSecond part is long enough too. Delete /tmp/x when it is done.';
const held = (lists: Partial<Record<ListName, Omit<Item, 'id'>[]>>, places: Record<string, string> = {}): Frontier => {
  const all = emptyLists();
  for (const name of LISTS) for (const item of lists[name] ?? []) all[name].items.push({ id: all[name].next_id++, ...item });
  return { lists: all, places, next: 'Old next' };
};
const H = held({ goals: [{ text: 'Ship it' }, { text: 'Docs' }], done: [{ text: THREE, title: 'Parts' }, { text: 'One sentence only.' }], remaining: [{ text: 'Run the tests' }, { text: 'Ask for the last yes. Then merge the branch.', waits: 'user' }], orders: [{ text: 'No push' }] }, { 'old log': '/tmp/a.log', 'repo: x': '/src/x' });
/** The lists and the notes after a call. */
function after(patch: string, rewrite = false, from = H) {
  const read = readPatch(patch, from, rewrite);
  const { frontier, notes } = frontierApply(from, read, { words: WORDS, placeWords: PLACE_WORDS, rewrite });
  const of = (name: ListName) => frontier.lists[name].items.map(({ id, text, title, waits }) => `${id}${title ? ` <${title}>` : ''} ${text}${waits ? ` @${waits}` : ''}`);
  return { of, places: frontier.places, next: read.next, notes: [...read.notes, ...notes] };
}

describe('the frontier as a call is shown it', () => {
  it('gives every sentence of an item a letter, and an item of one sentence none', () => {
    expect(H.lists.done.items.map(lettered)).toEqual(['[1a] Parts: First part is long enough here. [1b] Second part is long enough too. [1c] Delete /tmp/x when it is done.', '[2] One sentence only.']);
    expect(sentences(THREE).join('')).toBe(THREE);
    expect(sentences('Yes. No. It is a sentence of its own.')).toHaveLength(1);
    expect(sentences(Array.from({ length: 40 }, (_, i) => `Sentence number ${i} is here.`).join(' '))).toHaveLength(26);
  });

  it('is written in the form a call\'s changes are read in', () => {
    const text = letteredFrontier(H);
    expect(text.split('\n').slice(0, 5)).toEqual(['next: Old next', '## goals', '[1] Ship it', '[2] Docs', '## orders']);
    expect(text).toContain('## findings: none\n## places\nold log: /tmp/a.log');
    expect(text).toContain('[2a] Ask for the last yes. [2b] Then merge the branch. (waits on user)');
    const back = after(text);
    expect([back.of('remaining'), back.places, back.next]).toEqual([['1 Run the tests', '2 Ask for the last yes. Then merge the branch. @user'], H.places, 'Old next']);
    expect(back.of('done')).toEqual([`1 <Parts> ${THREE}`, '2 One sentence only.']);
  });
});

describe('a call\'s changes, read from plain lines', () => {
  it('reads the example of the tool\'s own text', () => {
    const { of, notes, next } = after('## goals: 1 open, 2 he called it finished\n[2] closed: merged as 4f2c\n## orders: all hold\n## done: 1c is carried out\n- 1c\n[2] += words put behind\n+ Slow start: 3.1 s on a cold cache (`make bench`)\n## remaining: 1 done\n- 1\n+ before 2: Port the tests (waits on Ex)\nnext: Run the gate');
    expect([of('goals'), of('orders'), of('remaining'), next, notes]).toEqual([['1 Ship it'], ['1 No push'], ['3 Port the tests @Ex', '2 Ask for the last yes. Then merge the branch. @user'], 'Run the gate', []]);
    expect(of('done')).toEqual(['1 <Parts> First part is long enough here.\nSecond part is long enough too.', '2 One sentence only. words put behind', '3 <Slow start> 3.1 s on a cold cache (`make bench`)', '4 <Docs> Goal 2 closed: Docs — merged as 4f2c']);
  });

  it('changes one sentence by its letter and leaves the rest, its line breaks too', () => {
    expect(after('## done\n[1b] New second.\n- 1c\n[1] += And one more.').of('done')[0]).toBe('1 <Parts> First part is long enough here.\nNew second. And one more.');
    expect(after('## done\n[1a] Fresh: a new first. [1b] A new second.').of('done')[0]).toBe('1 <Fresh> a new first.\nA new second. Delete /tmp/x when it is done.');
    expect(after('## done\n[1b] += (seen)').of('done')[0]).toContain('too. (seen) Delete');
  });

  it('takes an item out when each of its sentences goes, and puts a letter past the last behind them', () => {
    expect(after('## done\n- 1a, 1b [1c]').of('done')).toEqual(['2 One sentence only.']);
    expect(after('## done\n[2f] More of it.').of('done')[1]).toBe('2 One sentence only. More of it.');
    expect(after('## done\n- 2f')).toMatchObject({ notes: ['done: [2f] is not a live item: skipped.'] });
  });

  it('lets a whole new text win over its sentences, and one taken out above come back', () => {
    expect(after('## done\n- 1c\n[1] whole').of('done')[0]).toBe('1 <Parts> whole');
    expect(after('## done\n- 1 2\n[1] whole').of('done')).toEqual(['1 <Parts> whole']);
    expect(after('## done\n[9] Numbered by itself.').of('done')[2]).toBe('3 Numbered by itself.');
  });

  it('closes a goal taken out with what its heading says, and takes closed for a text elsewhere', () => {
    expect(after('## goals: 2 is dropped\n- 2').of('done')[2]).toBe('3 <Docs> Goal 2 closed: Docs — 2 is dropped');
    expect(after('## goals\n- 2').of('done')[2]).toContain('— finished');
    expect(after('## goals\n- 2: merged as 4f2c').of('done')[2]).toBe('3 <Docs> Goal 2 closed: Docs — merged as 4f2c');
    expect(after('## done\n- 2: carried out').of('done')).toHaveLength(2);
    expect(after('## done\n[2] closed: the valve').of('done')[1]).toBe('2 <closed> the valve');
  });

  it('ends a step\'s wait when its last words are written anew without it', () => {
    expect(after('## remaining\n[2] Merge').of('remaining')[1]).toBe('2 Merge');
    expect(after('## remaining\n[2] += Then tag it.').of('remaining')[1]).toMatch(/Then tag it\. @user$/);
    expect(after('## remaining\n[1] Run them (waits on user)\n+ after 1: Between').of('remaining')).toEqual(['1 Run them @user', '3 Between', '2 Ask for the last yes. Then merge the branch. @user']);
  });

  it('sets, takes out and reads back places, a key with a colon too', () => {
    expect(after('## places: one gone\n- old log\nparser: src/a.ts:4 parseAll\nrepo: x: /src/y').places).toEqual({ 'repo: x': '/src/y', parser: 'src/a.ts:4 parseAll' });
    expect(after('## places\n- old log: /tmp/a.log\n- repo: x').places).toEqual({});
    expect(after('## places\n- old log: /tmp/b.log').places['old log']).toBe('/tmp/b.log');
  });

  it('keeps an item\'s further lines, and notes what stands under no list or is no change', () => {
    expect(after('## findings\n+ Error: it said\n  line two\n\n- a bullet of it\n## done: all hold').of('findings')).toEqual(['1 <Error> it said\n  line two\n\n- a bullet of it']);
    expect(after('hello\n## done\nwords\n## places\nno colon here').notes).toEqual(['"hello" is not under a list: skipped.', 'done "words" is not a change: skipped.', 'places "no colon here" is not "key: place": skipped.']);
    expect(after('## next\nFirst this,\nthen that').next).toBe('First this,\nthen that');
  });
});

describe('a rewrite in plain lines', () => {
  it('keeps a list its heading says it looked through, and empties one with nothing behind it', () => {
    const { of } = after('## goals\n+ Ship it\n## orders: all hold\n## done: none\n## remaining\nnext: go', true);
    expect([of('goals'), of('orders'), of('done'), of('remaining')]).toEqual([['3 Ship it'], ['1 No push'], [], []]);
  });

  it('takes a numbered item for one of the new list, and keeps one it only mends', () => {
    expect(after('## done\n[2] One sentence only.\n+ New', true).of('done')).toEqual(['3 One sentence only.', '4 New']);
    expect(after('## goals\n+ Ship it\n## done\n+ New\n- 1a\n[2] += more', true).of('done')).toEqual(['3 New', '4 <Parts> Second part is long enough too. Delete /tmp/x when it is done.', '5 One sentence only. more']);
    expect(after('## goals\n+ Ship it\n## remaining\n[2] += Then tag it.\n+ Last', true).of('remaining')).toEqual(['3 Ask for the last yes. Then merge the branch. Then tag it. @user', '4 Last']);
  });
});
