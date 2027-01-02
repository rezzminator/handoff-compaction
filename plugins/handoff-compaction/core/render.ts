// The frontier as text, the same in both engines and in both showings, the wake and the call's notice: each part under
// its heading, one line an item. In a wake the orders stand apart, under ORDERS_HEADING, and each adapter places them; a
// step's waits is each adapter's to word.
import { THREAD_LISTS, worded, type Frontier, type Item } from './frontier';
import { unchangedTag, waitsOn } from './items';

/** What stands behind the number of a goal ticked off. */
export const TICKED = '✓ ';
/** An item's line with what both showings add to it: a ticked goal's mark, a step's waits. */
export const marked = (item: Item, line: string, waits = item.waits === undefined ? '' : waitsOn(item.waits)): string => (item.kind === 'goal' && item.done ? line.replace(/^\[\w+\] /, (number) => number + TICKED) : line) + waits;

/** One item's line: its number, its title and text, what `waits` says of it, and the compactions it has passed unchanged of the frontier's `rounds`. */
export const itemLine = (item: Item, rounds: number, waits?: (item: Item) => string): string => marked(item, `[${item.id}] ${worded(item)}`, waits?.(item)) + unchangedTag(rounds - item.round);

/** A part under its heading; nothing when it is empty. */
const part = (heading: string, lines: readonly string[]): string[] => (lines.length === 0 ? [] : [[heading, ...lines].join('\n')]);

/** The parts behind the orders, `line` writing an item. An empty part, and an empty list of a thread, is left out. */
const shared = (f: Frontier, line: (item: Item) => string): string[] => [
  ...part('## places', f.places.map(line)),
  ...part('## closed', f.closed.map((c) => `T${c.id} ${c.name}: ${c.text}`)),
  ...f.threads.map((t) => [`## T${t.id} ${t.name}`, ...THREAD_LISTS.flatMap(([name, holds]) => part(`${name}:`, t.items.filter(holds).map(line)))].join('\n')),
];
/** Every part, the orders first. */
export const parts = (f: Frontier, line: (item: Item) => string): string[] => [...part('## orders', f.orders.map(line)), ...shared(f, line)];

const nextPart = ({ next }: Frontier): string[] => (next === undefined ? [] : [`## next\n${next}`]);

/** The frontier without its orders, as a wake writes it; '' when nothing is held. */
export const frontierBody = (f: Frontier, line: (item: Item) => string): string => [...shared(f, line), ...nextPart(f)].join('\n\n');

/** The whole frontier as the file of a replaced one holds it, with no rounds tag; '' when nothing is held. */
export const wholeFrontier = (f: Frontier, waits?: (item: Item) => string): string => [...parts(f, (item) => itemLine(item, item.round, waits)), ...nextPart(f)].join('\n\n');
