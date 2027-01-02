import { describe, expect, it } from 'vitest';
import { emptyFrontier, type Frontier } from '../plugins/handoff-compaction/core/frontier.ts';
import { frontierBody, itemLine, wholeFrontier } from '../plugins/handoff-compaction/core/render.ts';
import { rowsOf } from '../plugins/handoff-compaction/core/rows.ts';

const F: Frontier = {
  ...emptyFrontier(), rounds: 2, next: 'T1, go',
  orders: [{ id: 1, kind: 'order', text: 'Never push.', round: 0 }],
  places: [{ id: 2, kind: 'place', title: 'src', text: 'the src folder', round: 2 }],
  closed: [{ id: 1, name: 'Docs', text: 'live' }],
  threads: [{ id: 2, name: 'Parser', items: [{ id: 3, kind: 'goal', text: 'Fast', done: true, round: 2 }, { id: 5, kind: 'todo', text: 'built', title: 'Port', done: true, round: 2 }, { id: 4, kind: 'todo', text: 'Ask.', waits: 'user', round: 1 }] }],
};

describe('the frontier as a wake writes it', () => {
  it('writes an item with its title first and the rounds it passed unchanged', () => {
    expect(itemLine({ id: 3, kind: 'todo', text: 'tests pass', title: 'Parser', waits: 'X', round: 1 }, 3, () => ' (waits on X: running)')).toBe('[3] Parser: tests pass (waits on X: running) [2 rounds unchanged]');
  });

  it('keeps each thread together with open steps before finished ones, next last, an empty part left out', () => {
    expect(frontierBody(F, (i) => itemLine(i, F.rounds))).toBe('## places\n[2] src: the src folder\n\n## closed\nT1 Docs: live\n\n## T2 Parser\ngoals:\n[3] ✓ Fast\ntodo:\n[4] Ask. (waits on user) [1 round unchanged]\ndone:\n[5] Port: built\n\n## next\nT1, go');
  });

  it('puts the orders first in the file of a replaced one, with no rounds tag', () => {
    expect(wholeFrontier(F)).toMatch(/^## orders\n\[1\] Never push\.\n\n## places/);
    expect(wholeFrontier(F)).not.toContain('unchanged');
    expect(wholeFrontier(emptyFrontier())).toBe('');
  });
});

describe('rowsOf: an item\'s rows as ranges of its text', () => {
  it('gives each row where it stands in the text, so a change in it can be marked', () => {
    const text = 'One; two.\n  Then three';
    expect(rowsOf(text).map((r) => [text.slice(r.from, r.to), r.bullet])).toEqual([['One', false], ['two.', true], ['Then three', false]]);
  });
});
