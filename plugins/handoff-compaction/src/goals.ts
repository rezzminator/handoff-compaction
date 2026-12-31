// The goals frontier: how a call's legacy `objective` is taken (`objectiveChange`), and the frontier rendered for the wake and the card (`renderFrontier`). The goals list
// itself is a list like the others (lists.ts); every word a model reads here is goals-text.ts's or core/words.ts's.
import { kind, type Item } from '../core/frontier';
import { titled } from '../core/items';
import { frontierBody, itemLine } from '../core/render';
import { goalHeading, goalNotes, OBJECTIVE_TAKEN } from './goals-text';
import type { Held } from './lists';

/** A call's legacy `objective` as a goals change: with no open goal a new goal, with one an edit of it, with several or in a rewrite a new goal; anything but a text is ignored. One note says which. */
export function objectiveChange(held: Held, sent: unknown, rewrite = false): { change?: Record<string, unknown>; note: string } {
  if (typeof sent !== 'string' || sent.trim() === '') return { note: goalNotes.objective(`${typeof sent === 'string' ? 'blank' : `got ${kind(sent)}`}, ignored`) };
  const open = held.lists.goals.items;
  if (open.length === 1 && !rewrite) return { change: { edit: [{ id: open[0]!.id, text: sent }] }, note: goalNotes.objective(OBJECTIVE_TAKEN.edited(open[0]!.id)) };
  return { change: { add: [sent] }, note: goalNotes.objective(OBJECTIVE_TAKEN.added) };
}

/**
 * The frontier rendered from what is held, orders left to orders.ts: the open goals as a numbered list, then
 * remaining, blocked, decisions, findings, places and done, then next; an empty list left out; '' when nothing is held. `waits` says a step's waits as the wake
 * prints it (parties.ts `heldShown`); absent, a step's waits is not shown.
 */
export function renderFrontier(held: Held, waits?: (item: Item) => string): string {
  return frontierBody(held.lists, held.places ?? {}, held.next, (list, item) => (list === 'goals' ? goalHeading(item.id, titled(item.text, item.title)) : itemLine(item, held.rounds ?? 0, list === 'remaining' ? waits : undefined)));
}
