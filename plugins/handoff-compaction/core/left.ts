// What left the frontier at a change, whole, for the file each engine keeps it in.
import { itemsOf, unchanged, type Frontier, type Item } from './frontier';
import { placeOf } from './result';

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
