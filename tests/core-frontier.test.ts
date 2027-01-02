import { describe, expect, it } from 'vitest';
import { changesOf, emptyFrontier, foldFinished, frontierSize, holdsTask, itemsOf, upgrade, type Frontier } from '../plugins/handoff-compaction/core/frontier.ts';
import { applyPatch } from '../plugins/handoff-compaction/core/patch.ts';

const call = (patch: string, f: Frontier): Frontier => applyPatch(patch, f).frontier;
const H = call('## orders\n+ No push: never\n## new Parser\n+ goal Speed: make it fast\n+ todo Cut reads\n+ ruling Form: plain\n+ known Server: runs 2.3\n## new Docs\n+ goal Docs: write them\nnext: T1', emptyFrontier());

describe('the upgrade of a frontier from before threads', () => {
  const flat = { rounds: 5, lists: {
    orders: { next_id: 9, items: [{ id: 8, text: 'Never push', round: 1 }] }, goals: [{ id: 4, text: 'Ship it', title: 'Ship' }], remaining: [{ id: 2, text: 'Ask', waits: 'Ex' }], blocked: [{ id: 2, text: 'Which name?' }],
    done: [{ id: 1, text: 'Goal 3 closed: docs — live' }, { id: 2, text: 'Built' }], decisions: [{ id: 2, text: 'Plain' }], findings: [{ id: 2, text: 'Slow', added: '2027-01-01T00:00:00Z' }],
  }, places: { log: '/tmp/a' }, next: 'Ask' };

  it('keeps every item and its old number, all in one thread named by its open goal', () => {
    const f = upgrade(flat);
    expect([f.rounds, f.next, f.orders[0]?.round, f.places[0]?.title, f.threads.map((t) => t.name)]).toEqual([5, 'Ask', 1, 'log', ['Ship']]);
    expect(f.threads[0]!.items.map((i) => [i.kind, i.done === true, i.text, i.waits])).toEqual([['goal', false, 'Ship it', undefined], ['todo', false, 'Ask', 'Ex'], ['todo', false, 'Which name?', 'user'], ['goal', true, 'docs — live', undefined], ['todo', true, 'Built', undefined], ['ruling', false, 'Plain', undefined], ['known', false, 'Slow', undefined]]);
    const byId = new Map(itemsOf(f).map((i) => [i.id, i.text]));
    expect(Object.entries(f.was!).map(([old, id]) => `${old}: ${byId.get(id)}`)).toEqual(['orders 8: Never push', 'goals 4: Ship it', 'remaining 2: Ask', 'blocked 2: Which name?', 'done 1: docs — live', 'done 2: Built', 'decisions 2: Plain', 'findings 2: Slow']);
  });

  it('names no single goal when several are open, and is empty when nothing was held', () => {
    expect(upgrade({ ...flat, lists: { goals: [{ id: 1, text: 'A' }, { id: 2, text: 'B' }] } }).threads.map((t) => t.name)).toEqual(['All work']);
    expect(upgrade({ lists: {} })).toEqual(emptyFrontier());
  });
});

describe('a finished thread folded into its closed line', () => {
  const over = (f: Frontier, rounds: number): Frontier => ({ ...f, rounds });
  const done = call('## T1\nx 3\nx 2: 0.8 s', H);

  it('once it passed a compaction whole with nothing changed', () => {
    expect(foldFinished(over(done, 0)).threads).toHaveLength(2);
    const f = foldFinished(over(done, 1));
    expect([f.threads.map((t) => t.name), f.closed]).toEqual([['Docs'], [{ id: 1, name: 'Parser', text: 'Speed: make it fast — 0.8 s. Rulings: Form: plain' }]]);
  });

  it('never with a goal or step open, and never the only one', () => {
    expect(foldFinished(over(call('## T1\n+ todo Tell him', done), 1)).threads).toHaveLength(2);
    expect(foldFinished(over(call('## T1\n+ goal More: more', done), 1)).threads).toHaveLength(2);
    expect(foldFinished(over(call('## T2\nclosed: live', done), 1)).threads).toHaveLength(1);
    expect(foldFinished(over(call('## T2\nx 7: live', done), 1)).threads.map((t) => t.name)).toEqual(['Docs']);
  });
});

describe('what a call changed', () => {
  const did = (patch: string, from = H) => changesOf(from, call(patch, from)).map((c) => `${c.op}${'at' in c ? ` ${c.at}` : ''}${'id' in c ? ` ${c.id}` : ''}`);

  it('is told by number, part by part', () => {
    expect(did('## orders\n- 1\n+ New: one\n## T1\nx 3: cut\n[5] Server: runs 2.4\n- 4\n> 6\n## new Third\n+ goal G: g\n## places\n+ a: /b\nnext: T3')).toEqual(['remove orders 1', 'add orders 7', 'add places 9', 'remove T1 4', 'tick T1 3', 'edit T1 5', 'move T1 6', 'open T3', 'add T3 8', 'next']);
  });

  it('tells a closed thread once, not each item that left with it', () => {
    expect(did('## T1\nclosed: fast')).toEqual(['close T1']);
    expect(did('## closed\n- T1', call('## T1\nclosed: fast', H))).toEqual(['drop T1']);
    expect(did('## T1 Parser: all holds')).toEqual([]);
  });
});

describe('size and task', () => {
  it('counts the characters of items, places, closed lines and next', () => {
    const f = call('## places\n+ k: vv\n## new A\n+ goal abcd\nnext: nn', emptyFrontier());
    expect(frontierSize(f)).toMatchObject({ chars: 9, items: 2, parts: [{ name: 'places', items: 1, chars: 3 }, { name: 'T1 A', items: 1, chars: 4 }] });
  });

  it('holds its agent\'s task with an open goal and a next', () => {
    expect([holdsTask(H), holdsTask({ ...H, next: undefined } as Frontier), holdsTask(call('## T1\nx 2: a\n## T2\nx 6: b', H)), holdsTask(emptyFrontier())]).toEqual([true, false, false, false]);
  });
});
