// The goals frontier: what a goal's close does to the lists (`closeGoals`), how a call's legacy `objective` is taken
// (`objectiveChange`), and the frontier rendered for the wake and the card (`renderFrontier`). The goals list
// itself is a list like the others (lists.ts); every word a model reads here is goals-text.ts's.
import { titled } from '../core/items';
import { closedDone, closedLine, goalHeading, GOALS_HEADING, goalNotes, NO_RESULT, OBJECTIVE_TAKEN } from './goals-text';
import { itemLines, kind, placeLines, type Close, type Held, type Item, type Left, type ListName } from './lists';

export type Closed = { held: Held; lines: string[]; notes: string[]; left: Partial<Record<ListName, Left[]>> };

/**
 * Closes each goal of `closes` in `held`: the goal leaves goals and one done item keeps its result. A goal that is not open,
 * or closed twice, is one note. `round` and `addedAt` stamp the done item as listApply stamps an add.
 */
export function closeGoals(held: Held, closes: readonly Close[], round = 0, addedAt?: string): Closed {
  const out: Closed = { held: { ...held, lists: { ...held.lists } }, lines: [], notes: [], left: {} };
  const leave = (name: ListName, item: Item): void => void (out.left[name] ??= []).push({ id: item.id, text: item.text, left: 'closed', ...(item.added !== undefined ? { added: item.added } : {}) });
  for (const close of closes) {
    const lists = out.held.lists, goal = lists.goals.items.find((g) => g.id === close.id);
    if (goal === undefined) {
      out.notes.push(goalNotes.notOpen(close.at, close.id));
      continue;
    }
    if (close.result === undefined) out.notes.push(goalNotes.noResult(close.at));
    const result = close.result ?? NO_RESULT;
    leave('goals', goal);
    lists.goals = { ...lists.goals, items: lists.goals.items.filter((g) => g.id !== goal.id) };
    const done: Item = { id: lists.done.next_id, text: closedDone(goal.id, goal.text, result), ...(round > 0 ? { round } : {}), ...(addedAt !== undefined ? { added: addedAt } : {}), ...(goal.title !== undefined ? { title: goal.title } : {}) };
    lists.done = { next_id: lists.done.next_id + 1, items: [...lists.done.items, done] };
    out.lines.push(closedLine(goal.id, goal.text, result));
  }
  return out;
}

/** A call's legacy `objective` as a goals change: with no open goal a new goal, with one an edit of it, with several a new goal; anything but a text is ignored. One note says which. */
export function objectiveChange(held: Held, sent: unknown): { change?: Record<string, unknown>; note: string } {
  if (typeof sent !== 'string' || sent.trim() === '') return { note: goalNotes.objective(`${typeof sent === 'string' ? 'blank' : `got ${kind(sent)}`}, ignored`) };
  const open = held.lists.goals.items;
  if (open.length === 1) return { change: { edit: [{ id: open[0]!.id, text: sent }] }, note: goalNotes.objective(OBJECTIVE_TAKEN.edited(open[0]!.id)) };
  return { change: { add: [sent] }, note: goalNotes.objective(OBJECTIVE_TAKEN.added) };
}

/** The sub-sections of a goal's block, in the order the wake shows them. */
const BLOCK: readonly { list: Exclude<ListName, 'orders' | 'goals'>; heading: string }[] = [
  { list: 'remaining', heading: 'Remaining' },
  { list: 'blocked', heading: 'Blocked' },
  { list: 'decisions', heading: 'Decisions' },
  { list: 'findings', heading: 'Findings' },
  { list: 'done', heading: 'Done' },
];

/**
 * The frontier rendered from what is held, orders left to orders.ts: the open goals as a numbered list, then
 * remaining, blocked, decisions, findings, places and done, then next; an empty list left out; '' when nothing is held. `waits` says a step's waits as the wake
 * prints it (parties.ts `heldShown`); absent, a step's waits is not shown.
 */
export function renderFrontier(held: Held, waits?: (item: Item) => string): string {
  const goals = held.lists.goals.items;
  return [
    ...(goals.length === 0 ? [] : [[GOALS_HEADING, ...goals.map((g) => goalHeading(g.id, titled(g.text, g.title)))].join('\n')]),
    ...BLOCK.flatMap(({ list, heading }) => [
      ...(list !== 'done' || held.places === undefined ? [] : [`## Places\n${placeLines(held.places).join('\n')}`]),
      ...(held.lists[list].items.length === 0 ? [] : [`## ${heading}\n${itemLines(held.lists[list], held.rounds, list === 'remaining' ? waits : undefined).join('\n')}`]),
    ]),
    ...(held.next === undefined ? [] : [`## Next\n${held.next}`]),
  ].join('\n\n');
}
