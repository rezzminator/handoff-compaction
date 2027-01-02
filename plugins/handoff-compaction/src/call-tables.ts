/** The session's call rows as they are kept with the conversation (`$.state` `calls`), so a resumed chat opens a row's lists as before. Each row carries the frontier the call left, its items mostly the same from one call to the next, so an item is held once and the rows name it by number. */
import type { Change } from '../core/frontier';
import type { RowItem, Sight } from '../core/rows';
import type { HandoffCompactionCalls } from '../contract';
import type { CallMeasure } from './call-row';

/** The characters the kept value may take: Claude Code keeps at most 100,000 of one value with the conversation. */
const CALLS_CHARS = 90_000;

type Kept = NonNullable<HandoffCompactionCalls['rows'][string]['sight']>;

/** A call's frontier and changes with each item as its number in the table. */
const packSight = ({ frontier: f, changes }: Sight, number: (item: RowItem) => number): Kept => ({
  frontier: { ...f, closed: [...f.closed], orders: f.orders.map(number), places: f.places.map(number), threads: f.threads.map((t) => ({ ...t, items: t.items.map(number) })) },
  changes: changes.map((c): Kept['changes'][number] => (c.op === 'next' || c.op === 'open' || c.op === 'close' || c.op === 'drop' ? c : { op: c.op, at: c.at, id: c.id, ...('old' in c ? { old: number(c.old) } : {}), ...('new' in c ? { new: number(c.new) } : {}) })),
});
const unpackSight = ({ frontier: f, changes }: Kept, items: readonly RowItem[]): Sight => ({
  frontier: { ...f, orders: f.orders.map((n) => items[n]!), places: f.places.map((n) => items[n]!), threads: f.threads.map((t) => ({ ...t, items: t.items.map((n) => items[n]!) })) },
  changes: changes.map((c) => ({ ...c, ...(typeof c.old === 'number' ? { old: items[c.old] } : {}), ...(typeof c.new === 'number' ? { new: items[c.new] } : {}) }) as Change<RowItem>),
});

/** `calls`, oldest first, as the value to keep, the newest taken first while they fit: a call whose items no longer fit keeps its sizes alone, and the calls older than one that fits not even so are left out. */
export function packCalls(calls: readonly (readonly [string, CallMeasure])[]): HandoffCompactionCalls {
  const items: RowItem[] = [], numbers = new Map<string, number>(), rows: [string, HandoffCompactionCalls['rows'][string]][] = [];
  let left = CALLS_CHARS;
  for (let i = calls.length - 1; i >= 0; i--) {
    const [key, measure] = calls[i]!, { sight, storage, ...sizes } = measure;
    const added: string[] = [];
    let cost = key.length + 4;
    const number = (item: RowItem): number => {
      const json = JSON.stringify(item);
      let at = numbers.get(json);
      if (at === undefined) numbers.set(json, (at = items.push(item) - 1)), added.push(json), (cost += json.length + 1);
      return at;
    };
    const row = { ...sizes, ...(storage === undefined ? {} : { storage }), ...(sight === undefined ? {} : { sight: packSight(sight, number) }) };
    cost += JSON.stringify(row).length;
    if (cost <= left) rows.push([key, row]), (left -= cost);
    else {
      for (const json of added) numbers.delete(json);
      items.length -= added.length;
      const short = JSON.stringify(sizes).length + key.length + 4;
      if (short > left) break;
      rows.push([key, sizes]), (left -= short);
    }
  }
  return { items, rows: Object.fromEntries(rows.reverse()) };
}

/** The calls `kept` holds, oldest first; none from a table that is not one, and a row from before threads without its lists. */
export function unpackCalls(kept: HandoffCompactionCalls | undefined): [string, CallMeasure][] {
  const { items, rows } = kept ?? {};
  if (!Array.isArray(items) || typeof rows !== 'object' || rows === null) return [];
  return Object.entries(rows).map(([key, { output, context, skills, limit, storage, sight }]) => [key, {
    ...(output === undefined ? {} : { output }), ...(context === undefined ? {} : { context }), ...(skills === undefined ? {} : { skills }), ...(limit === undefined ? {} : { limit }), ...(storage === undefined ? {} : { storage }),
    ...(sight === undefined ? {} : { sight: unpackSight(sight, items) }),
  }]);
}
