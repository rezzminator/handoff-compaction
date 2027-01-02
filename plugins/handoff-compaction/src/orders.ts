// Standing orders: the user's orders that bind the rest of the work, shown above everything else in every wake until
// the model removes one by its number. The plugin never guesses an order from the user's wording: the model names it,
// the plugin holds it.
import type { Item } from '../core/frontier';
import { itemLine } from '../core/render';
import { ORDERS_HEADING } from '../core/words';

export { ORDERS_HEADING };

/** The wake's first section: each live order as `[n] text`, with its rounds unchanged of the party's `rounds`; undefined with none. */
export function ordersSection(orders: readonly Item[], rounds = 0): string | undefined {
  return orders.length === 0 ? undefined : [ORDERS_HEADING, ...orders.map((item) => itemLine(item, rounds))].join('\n');
}
