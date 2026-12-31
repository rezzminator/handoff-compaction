/** The session's call rows as they are kept with the conversation (`$.state` `calls`), so a resumed chat opens a row's lists as before. Each row carries its lists' items as the call left them, mostly the same from one call to the next, so an item is held once and the rows name it by number. */
import type { HandoffCompactionCalls } from '../contract';
import type { CallMeasure } from './call-row';

/** The characters the kept value may take: Claude Code keeps at most 100,000 of one value with the conversation. */
const CALLS_CHARS = 90_000;

type Item = HandoffCompactionCalls['items'][number];

/** `calls`, oldest first, as the value to keep, the newest taken first while they fit: a call whose items no longer fit keeps its sizes alone, and the calls older than one that fits not even so are left out. */
export function packCalls(calls: readonly (readonly [string, CallMeasure])[]): HandoffCompactionCalls {
  const items: Item[] = [], numbers = new Map<string, number>(), rows: [string, HandoffCompactionCalls['rows'][string]][] = [];
  let left = CALLS_CHARS;
  for (let i = calls.length - 1; i >= 0; i--) {
    const [key, measure] = calls[i]!, { items: lists, places, storage, ...sizes } = measure;
    const added: string[] = [];
    let cost = key.length + 4;
    const number = (item: Item): number => {
      const json = JSON.stringify(item);
      let at = numbers.get(json);
      if (at === undefined) numbers.set(json, (at = items.push(item) - 1)), added.push(json), (cost += json.length + 1);
      return at;
    };
    const row = { ...sizes, ...(places === undefined ? {} : { places }), ...(storage === undefined ? {} : { storage }), ...(lists === undefined ? {} : { items: Object.fromEntries(Object.entries(lists).map(([name, list]) => [name, list.map(number)])) }) };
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

/** The calls `kept` holds, oldest first; none from a table an earlier build wrote, or none at all. */
export function unpackCalls(kept: HandoffCompactionCalls | undefined): [string, CallMeasure][] {
  const { items, rows } = kept ?? {};
  if (!Array.isArray(items) || typeof rows !== 'object' || rows === null) return [];
  return Object.entries(rows).map(([key, { items: lists, ...rest }]) => [key, lists === undefined ? rest : { ...rest, items: Object.fromEntries(Object.entries(lists).map(([name, at]) => [name, at.flatMap((n) => items[n] ?? [])])) }]);
}
