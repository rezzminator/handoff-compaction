import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { foldFinished } from '../plugins/handoff-compaction/core/frontier.ts';
import { leftOf } from '../plugins/handoff-compaction/core/left.ts';
import { applyCall, emptyFrontier, KEEP, liveOf, marksOf, saveLeft, upgraded, type Entry, type Frontier, type Stored } from '../plugins/handoff-compaction/omp/index.ts';

describe('the numbers a frontier had before threads', () => {
  const flat = { frontier: { rounds: 2, lists: { goals: [{ id: 1, text: 'Ship it' }], remaining: [{ id: 3, text: 'Ask' }] }, places: {}, next: 'Ask' }, changes: [] } as unknown as Stored;
  const FACTS = '## Facts\n## T9 a user text\n';
  const wake = (by: string, frontier: string): Entry => ({ type: 'compaction', id: 'c', summary: FACTS + frontier, details: { by, facts: [0, FACTS.length] } }) as unknown as Entry;
  const was = (e: Entry) => marksOf([{ type: 'custom', id: 'k', customType: KEEP, data: flat } as unknown as Entry, e]).held?.was;

  it('stay readable behind a wake that shows them, and no longer behind one that shows the new', () => {
    const old = upgraded(flat).frontier.was;
    expect(old).toMatchObject({ 'remaining 3': expect.any(Number) });
    expect([was(wake(KEEP, '\n## Remaining\n[3] Ask')), was(wake('soft', '## T1 Ship it')), was(wake(KEEP, '\n## T1 Ship it\ntodo:\n[2] Ask'))]).toEqual([old, old, undefined]);
  });
});

const TWO = applyCall(emptyFrontier(), { changes: '## orders\n+ never push\n## new Parser\n+ goal ship it\n+ todo Wire: the hook\n+ known it is slow\n## new Docs\n+ goal write docs\n+ known two pages\n## next\nT1, wire it' }, false).frontier;

describe('the file of what left a frontier', () => {
  const root = mkdtempSync(join(tmpdir(), 'left-'));
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const call = (before: Frontier, changes: string) => {
    const { frontier } = applyCall(before, { changes }, false);
    saveLeft(root, leftOf(before, frontier));
    return frontier;
  };
  const rows = (name = 'left-the-frontier.md') => readFileSync(join(root, name), 'utf8').split('\n').filter((l) => l.startsWith('['));

  it('grows by each item removed, edited, ticked, closed or folded, whole and with its number, and not by a new next', () => {
    let f = call(TWO, '## next\nT2, write');
    expect(() => rows()).toThrow('ENOENT');
    f = call(f, '## orders\n- 1\n## T1\nx 3: wired\n[4] it is fast\n## T2\nclosed: merged');
    expect(rows()).toEqual(['[1] orders, removed: never push', '[3] T1 todo, ticked: Wire: the hook', '[4] T1 known, edited: it is slow', '[5] T2 goals, closed: write docs', '[6] T2 known, closed: two pages']);
    f = call(f, '## T1\nx 2: shipped\n## new Next one\n+ goal go on');
    const last = { ...f, rounds: f.rounds + 1 };
    saveLeft(root, leftOf(last, foldFinished(last), true));
    expect(rows().slice(5)).toEqual(expect.arrayContaining(['[4] T1 known, folded: it is fast']));
  });

  it("is a sub-agent's own, under its name", () => {
    saveLeft(root, [{ id: 4, at: 'T1 known', text: 'x', left: 'removed' }], 'Main/Builder 1');
    expect(readdirSync(root)).toEqual(['left-the-frontier-Main_Builder_1.md']);
  });
});

describe('the lines open while a call is written', () => {
  it('are those of the change being written, which stay until the next one starts', () => {
    const text = '## orders\n- 1\n## T2\n[6] three pages now\n## T1\nx 3: wired\n+ known Cache: cold is slow\n## next\nT2, write';
    let live: ReturnType<typeof liveOf> | undefined;
    const shown: string[] = [];
    for (let n = 1; n <= text.length; n++) {
      live = liveOf(applyCall(TWO, { changes: text.slice(0, n) }, false), live);
      const keys = [...live.keys].join(', ');
      if (keys !== shown.at(-1)) shown.push(keys);
    }
    expect(shown).toEqual(['', 'orders, orders:1', 'T2, T2 known, T2 known:6', 'T1, T1 done, T1 done:3', 'T1, T1 known, T1 known:7', 'next']);
  });

  it('do not open for what a rewrite has not sent yet', () => {
    const live = liveOf(applyCall(TWO, { rewrite: true, changes: '## T1 Parser\n+ goal ship it\n+ known it is very slow' }, false));
    expect([...live.keys]).toEqual(['T1', 'T1 known', expect.stringMatching(/^T1 known:/)]);
  });
});
