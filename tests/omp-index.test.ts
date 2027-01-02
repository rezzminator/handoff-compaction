import { describe, expect, it } from 'vitest';
import { KEEP, marksOf, upgraded, type Entry, type Stored } from '../plugins/handoff-compaction/omp/index.ts';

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
