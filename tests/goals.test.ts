import { afterEach, describe, expect, it } from 'vitest';
import { begin, cleanup, step, FORWARD } from './fakes/session.ts';
import { applyCall, parseCall } from '../plugins/handoff-compaction/src/frontier.ts';
import { renderFrontier } from '../plugins/handoff-compaction/src/goals.ts';
import { emptyHeld, type Held } from '../plugins/handoff-compaction/src/lists.ts';

/** One handoff_compaction call applied as the tool applies it. */
const call = (held: Held, input: unknown) => applyCall(held, parseCall(input));
const TWO_GOALS = {
  goals: { add: ['ship the parser', 'write the docs'] }, next: 'run tests', orders: { add: ['no push'] },
  remaining: { add: ['wire parser', 'draft README'] }, decisions: { add: ['use zod'] }, findings: { add: ['README is stale'] },
};

describe('goals: a flat frontier, a goal closed into one done line', () => {
  it('the wake lists the goals numbered, then remaining, decisions and findings flat, then next', () => {
    expect(renderFrontier(call(emptyHeld(), TWO_GOALS).held)).toBe([
      '## Goals', '[1] ship the parser', '[2] write the docs', '',
      '## Remaining', '[1] wire parser', '[2] draft README', '',
      '## Decisions', '[1] use zod', '',
      '## Findings', '[1] README is stale', '',
      '## Next', 'run tests',
    ].join('\n'));
  });

  it('close leaves one done line with its result, keeps every item and the other goal, and files nothing', () => {
    const before = call(emptyHeld(), TWO_GOALS).held;
    const out = call(before, { goals: { close: [{ id: 1, result: 'merged, 41 tests pass' }] } });
    expect(out.lines).toEqual(['Closed goal [1]: ship the parser — merged, 41 tests pass. Remove or edit every item only it needed, and each order given only for it.', 'next kept: run tests']);
    expect(out.storage).toBeUndefined();
    expect(out.held.lists.goals.items).toEqual([{ id: 2, text: 'write the docs' }]);
    expect(out.held.lists.done.items).toEqual([{ id: 1, text: 'Goal 1 closed: ship the parser — merged, 41 tests pass', title: 'ship the parser' }]);
    expect(out.held.lists.decisions.items).toEqual(before.lists.decisions.items);
    expect(out.held.lists.remaining.items).toEqual(before.lists.remaining.items);
    expect(out.held.lists.findings.items).toEqual(before.lists.findings.items);
    expect(out.held.lists.orders.items).toEqual([{ id: 1, text: 'no push' }]);
  });

  it.each<[string, unknown, string[]]>([
    ['a goal not open', { goals: { close: [{ id: 7, result: 'done' }] } }, ['goals.close[0]: [7] is not an open goal: skipped.']],
    ['a goal remove', { goals: { remove: [1] } }, ['goals.remove[0]: a goal leaves only by close, with its result: nothing removed.']],
  ])('%s is a note, never a refusal', (_name, input, notes) => {
    const out = call(call(emptyHeld(), TWO_GOALS).held, input);
    expect(out.notes).toEqual(notes);
    expect(out.held.lists.goals.items.map((g) => g.id)).toEqual([1, 2]);
  });

  it.each<[string, unknown, { id: number; text: string }[], string]>([
    ['no open goal: objective adds one', {}, [{ id: 1, text: 'ship it' }], 'objective is no field now: taken as a new goal. Send goals.'],
    ['one open goal: objective edits it', { goals: { add: ['old aim'] } }, [{ id: 1, text: 'ship it' }], 'objective is no field now: taken as an edit of goal [1]. Send goals.'],
    ['several open goals: objective adds one', { goals: { add: ['a', 'b'] } }, [{ id: 1, text: 'a' }, { id: 2, text: 'b' }, { id: 3, text: 'ship it' }], 'objective is no field now: taken as a new goal. Send goals.'],
  ])('a call still sending objective, %s', (_name, first, goals, note) => {
    const out = call(call(emptyHeld(), first).held, { objective: 'ship it', next: 'go' });
    expect(out.held.lists.goals.items).toEqual(goals);
    expect(out.notes).toEqual([note]);
  });
});

describe('a close through the hook', () => {
  afterEach(cleanup);

  it('a close answers with its line and the frontier size, with no storage file', async () => {
    const f = await begin({ files: {} });
    await step(f, 20_000);
    const call = (id: string, input: Record<string, unknown>) => f.dispatch('tool.call', { tool: FORWARD, tool_use_id: id, ...input }, async () => ({ result: 'not ours' })) as Promise<{ result: string }>;
    await call('tu-1', TWO_GOALS);
    const closed = (await call('tu-2', { goals: { close: [{ id: 1, result: 'merged' }] } })).result.split('\n');
    expect(closed.slice(0, 3)).toEqual([
      'Closed goal [1]: ship the parser — merged. Remove or edit every item only it needed, and each order given only for it.',
      'next kept: run tests',
      'Frontier: 114 characters in 7 items (orders 1, goals 1, decisions 1, done 1, remaining 2, findings 1)',
    ]);
  });
});
