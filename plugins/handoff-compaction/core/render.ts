// The frontier as a wake writes it, the same in both engines: the sections in their order under their headings, one line
// an item. The orders stand apart, under ORDERS_HEADING, and each adapter places them; a step's waits is each
// adapter's to word.
import { titled, unchangedTag } from './items.ts';
import { placeLines, type Item, type ListName, type Lists } from './frontier.ts';
import { GOALS_HEADING } from './words.ts';

/** One item's line: its number, its title and text (`titled`), what `waits` says of it, and the compactions it has passed unchanged of the frontier's `rounds`. */
export const itemLine = (item: Item, rounds: number, waits?: (item: Item) => string): string =>
  `[${item.id}] ${titled(item.text, item.title)}${waits?.(item) ?? ''}${unchangedTag(rounds - (item.round ?? 0))}`;

/** The sections after the orders, in the order a wake shows them; `places` and `next` stand among the lists. */
const SECTIONS = [
  ['goals', GOALS_HEADING],
  ['remaining', '## Remaining'],
  ['blocked', '## Blocked'],
  ['decisions', '## Decisions'],
  ['findings', '## Findings'],
  ['places', '## Places'],
  ['done', '## Done'],
] as const satisfies readonly (readonly [ListName | 'places', string])[];

/** The frontier without its orders, an empty section left out; '' when nothing is held. `line` writes a list's item (`itemLine`). */
export function frontierBody(lists: Lists, places: Record<string, string>, next: string | undefined, line: (list: ListName, item: Item) => string): string {
  return [
    ...SECTIONS.flatMap(([name, heading]) => {
      const lines = name === 'places' ? placeLines(places) : lists[name].items.map((item) => line(name, item));
      return lines.length === 0 ? [] : [`${heading}\n${lines.join('\n')}`];
    }),
    ...(next === undefined ? [] : [`## Next\n${next}`]),
  ].join('\n\n');
}

/** The whole frontier as the file of a replaced one holds it: the orders, then every section, each list under its numbers, with no rounds tag; '' when nothing is held. */
export function wholeFrontier(lists: Lists, places: Record<string, string>, next: string | undefined, waits: (item: Item) => string): string {
  const line = (item: Item): string => itemLine(item, 0, waits);
  const orders = lists.orders.items.map(line);
  return [...(orders.length === 0 ? [] : [`## Orders\n${orders.join('\n')}`]), frontierBody(lists, places, next, (_list, item) => line(item))].filter(Boolean).join('\n\n');
}
