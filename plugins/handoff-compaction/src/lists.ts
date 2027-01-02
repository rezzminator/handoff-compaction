// The Claude Code adapter's side of the frontier: what the plugin holds of one party (the frontier core/frontier.ts
// defines, with its storage listing and the plugin's own state), what of it left at a change, for its history, and how
// it is rendered and measured. Pure: the files that keep it are disk.ts's.
import { emptyFrontier, foldFinished, frontierSize, isEmpty, itemsOf, unchanged, type Frontier, type FrontierSize, type Item } from '../core/frontier';
import { UNCHANGED_TAG } from '../core/items';
import { frontierBody, itemLine } from '../core/render';
import { placeOf } from '../core/result';
import { UNCHANGED_NOTE } from '../core/words';
import { shorterLine, waitsShown, WAITS_GONE, WAITS_UNKNOWN } from './goals-text';
import type { ModelSwitch } from './model-switch';
import type { AgentRow } from './wake';

export { frontierSize, holdsTask } from '../core/frontier';

/** One storage entry as the wake lists it (storage.ts). */
export type StorageEntry = { name: string; description: string };

/** Everything the plugin holds of one party's frontier. `floor`: the party's context, in tokens as Claude Code reported it, at its first reading ever, or after its last compaction the larger of its first two readings, `settling` while only the first is in; a compaction that frees next to nothing is told by it (nudge.ts `compactsFrom`), and with a working room set the party's nudges start that room above it (nudge.ts `nudgeStart`). An item's `added` lives only in the files on disk: no text the plugin hands a model or draws on the user's card carries it. */
export type Held = Frontier & { storage: StorageEntry[]; floor?: number; settling?: true; modelSwitch?: ModelSwitch };

export const emptyHeld = (): Held => ({ ...emptyFrontier(), storage: [] });

/** What a wake says once, after lists that show a tag; '' when none of `shown` does. */
export const unchangedNote = (...shown: (string | undefined)[]): string =>
  shown.some((text) => text !== undefined && UNCHANGED_TAG.test(text)) ? ` ${UNCHANGED_NOTE}` : '';

/** A value that left the frontier, as its history line: an item removed, or replaced by an edit or a tick, one that went with its closed or folded thread, a closed thread's line (`at` `closed`, `id` the thread's), or a next replaced (no `id`). `at`: where it stood, as a result line names it. */
export type Left = { id?: number; at: string; text: string; left: 'removed' | 'edited' | 'ticked' | 'closed' | 'folded'; added?: string };

/** What left between two frontiers, told apart by number, so no item goes unsaved whatever took it out; `folded`: a thread gone into `closed` was folded by code, not closed by a call. */
export function leftOf(before: Frontier, after: Frontier, folded = false): Left[] {
  const now = new Map(itemsOf(after).map((i) => [i.id, i])), shut = new Set(after.closed.map((c) => c.id));
  const from = (at: string, items: readonly Item[], gone: Left['left']): Left[] =>
    items.flatMap((item) => {
      const is = now.get(item.id);
      if (is !== undefined && (unchanged(is, item) || (is.text === item.text && is.title === item.title))) return [];
      const left = is === undefined ? gone : is.done && !item.done ? 'ticked' : 'edited';
      return [{ id: item.id, at: placeOf(at, item), text: item.title === undefined ? item.text : `${item.title}: ${item.text}`, left, ...(item.added === undefined ? {} : { added: item.added }) }];
    });
  return [
    ...from('orders', before.orders, 'removed'),
    ...from('places', before.places, 'removed'),
    ...before.threads.flatMap((t) => from(`T${t.id}`, t.items, shut.has(t.id) ? (folded ? 'folded' : 'closed') : 'removed')),
    ...before.closed.flatMap((c): Left[] => {
      const is = after.closed.find((a) => a.id === c.id);
      return is?.text === c.text ? [] : [{ id: c.id, at: 'closed', text: `${c.name}: ${c.text}`, left: is === undefined ? 'removed' : 'edited' }];
    }),
    ...(before.next === undefined || before.next === after.next ? [] : [{ at: 'next', text: before.next, left: after.next === undefined ? ('removed' as const) : ('edited' as const) }]),
  ];
}

/** What a held frontier lacks for a whole wake: a goal, when none was ever held (one closed is finished work, nothing missing), and next. */
export const missingOf = (held: Frontier): string[] => [...(held.closed.length === 0 && !held.threads.some((t) => t.items.some((i) => i.kind === 'goal')) ? ['goals'] : []), ...(held.next === undefined ? ['next'] : [])];

/** The frontier rendered for the wake and the card, orders left to orders.ts; '' when nothing is held. `waits` says a step's waits as the wake prints it (parties.ts `heldShown`). */
export const renderFrontier = (held: Frontier, waits?: (item: Item) => string): string => frontierBody(held, (item) => itemLine(item, held.rounds, waits));

/** A count as text, thousands grouped: `9,321`. */
export const num = (n: number): string => n.toLocaleString('en-US');

/** The result's size line, each part that holds something, and over `warnAt` characters with goals alone, the line asking for shorter goals and next. A frontier holding more is asked nothing: an item folded into another loses what told it apart (which row, which test), and the model then reports from the fold. No automatic cut. */
export function sizeLines(held: Frontier, warnAt: number): string[] {
  const { chars, items, parts }: FrontierSize = frontierSize(held);
  const lines = [`Frontier: ${num(chars)} characters in ${items} items${parts.length === 0 ? '' : ` (${parts.map((p) => `${p.name} ${p.items}`).join(', ')})`}`];
  if (chars > warnAt && held.closed.length === 0 && itemsOf(held).every((i) => i.kind === 'goal')) lines.push(shorterLine(num(chars), num(warnAt)));
  return lines;
}

/** `held` after one more installed compaction: each finished thread folded (core `foldFinished`) and the round counted; a frontier holding nothing counts nothing and is returned as it is. */
export function roundPassed(held: Held): Held {
  if (isEmpty(held)) return held;
  const { was: _was, ...folded } = foldFinished(held);
  return { ...folded, rounds: folded.rounds + 1 };
}

/** The state a step's `waits` names as the wake prints it: the user, or the status of the agent whose id or name it is in `agents`, gone when none is, unknown when the list could not be read. */
export const waitsOf = (agents: readonly AgentRow[] | { error: string } | undefined) => (item: Item): string => {
  if (item.waits === undefined) return '';
  const w = item.waits.trim().toLowerCase(), agent = agents === undefined || 'error' in agents ? undefined : agents.find((a) => a.id.toLowerCase() === w || a.name?.toLowerCase() === w);
  return waitsShown(item.waits, agents === undefined ? undefined : 'error' in agents ? WAITS_UNKNOWN : agent?.status ?? WAITS_GONE); // undefined: a wake that lists no agents (the error path) shows the waits alone
};
