// The frontier, the same in both engines: orders, places and closed threads that hold for all work, and a thread for
// each piece of it with its goals, steps, rulings and what is known. Numbers run once through the whole frontier, never
// shift and are never reused. core/patch.ts applies a call's changes to it. Nothing here knows an engine.
import { titled, titleOf } from './items';
import { foldedText } from './words';

/** What a thread's item is; a ticked `todo` is a finished piece. */
export type Kind = 'goal' | 'todo' | 'ruling' | 'known';
/**
 * `done`: a step or goal ticked off, its text then what came out of it. `round`: the compactions the frontier had passed
 * when the item was added or last edited. `added`: when it was added, ISO 8601 UTC, where the adapter has a clock.
 * `waits`: on a step, the agent id or name, or `user`, it waits on. A place's `title` is its key.
 */
export type Item = { id: number; kind: Kind | 'order' | 'place'; text: string; title?: string; done?: true; round: number; added?: string; waits?: string };
export type Thread = { id: number; name: string; items: Item[] };
/** A finished thread: one line of what came out of it. */
export type Closed = { id: number; name: string; text: string };
/** `was`: the numbers items had before threads, `remaining 3` to today's, until the first compaction after the upgrade shows the new ones. */
export type Frontier = { rounds: number; next_id: number; next_thread: number; orders: Item[]; places: Item[]; closed: Closed[]; threads: Thread[]; next?: string; was?: Record<string, number> };

export const emptyFrontier = (): Frontier => ({ rounds: 0, next_id: 1, next_thread: 1, orders: [], places: [], closed: [], threads: [] });

/** What of an item says the list it stands in. */
type Standing = Pick<Item, 'kind' | 'done'>;
/** A thread's lists in the order they are shown, each with the items it shows. */
export const THREAD_LISTS = [
  ['goals', (i: Standing) => i.kind === 'goal'],
  ['todo', (i: Standing) => i.kind === 'todo' && !i.done],
  ['done', (i: Standing) => i.kind === 'todo' && i.done === true],
  ['rulings', (i: Standing) => i.kind === 'ruling'],
  ['known', (i: Standing) => i.kind === 'known'],
] as const satisfies readonly (readonly [string, (i: Standing) => boolean])[];
export type ThreadList = (typeof THREAD_LISTS)[number][0];
/** The list of its thread an item stands in, `orders` or `places` for the others. */
export const listOf = (item: Standing): ThreadList | 'orders' | 'places' => (item.kind === 'order' ? 'orders' : item.kind === 'place' ? 'places' : THREAD_LISTS.find(([, holds]) => holds(item))![0]);

export const itemsOf = (f: Frontier): Item[] => [...f.orders, ...f.places, ...f.threads.flatMap((t) => t.items)];
export const isEmpty = (f: Frontier): boolean => f.next === undefined && f.closed.length === 0 && itemsOf(f).length === 0;
/** Whether a frontier holds its agent's task by itself: an open goal and a next. */
export const holdsTask = (f: Frontier): boolean => f.next !== undefined && f.threads.some((t) => t.items.some((i) => i.kind === 'goal' && !i.done));

/** An item's words with its title before them; a place always stands behind its key. */
export const worded = ({ kind, text, title }: Pick<Item, 'text' | 'title'> & { kind?: Item['kind'] }): string => (kind === 'place' && title !== undefined ? `${title}: ${text}` : titled(text, title));

/** Whether a thread is over: every goal ticked and no step open. */
const finished = (t: Thread): boolean => t.items.some((i) => i.kind === 'goal') && t.items.every((i) => i.done || (i.kind !== 'goal' && i.kind !== 'todo'));

/**
 * The frontier with each finished thread as one line of its goals and rulings: one that has passed a compaction whole
 * with nothing changed, so the model has had a call to keep what it needs of it. The only thread stays: what the user
 * says next is most likely about it.
 */
export function foldFinished<F extends Frontier>(f: F): F {
  const over = f.threads.filter((t) => finished(t) && t.items.every((i) => i.round < f.rounds));
  if (over.length === 0 || f.threads.length === 1) return f;
  const folded = over.length === f.threads.length ? over.slice(0, -1) : over;
  return {
    ...f,
    closed: [...f.closed, ...folded.map((t) => ({ id: t.id, name: t.name, text: foldedText(t.items.filter((i) => i.kind === 'goal').map(worded), t.items.filter((i) => i.kind === 'ruling').map(worded)) }))],
    threads: f.threads.filter((t) => !folded.includes(t)),
  };
}

/** One thing a call did. `at`: `orders`, `places` or the thread, `T1`. */
export type Change<I = Item> =
  | { op: 'add'; at: string; id: number; new: I }
  | { op: 'remove'; at: string; id: number; old: I }
  | { op: 'edit' | 'tick' | 'move'; at: string; id: number; old: I; new: I }
  | { op: 'open'; at: string; name: string }
  | { op: 'close'; at: string; name: string; text: string }
  | { op: 'drop'; at: string; name: string; text: string }
  | { op: 'next'; old?: string; new?: string };

const placed = (f: Frontier): Map<number, { at: string; item: Item }> =>
  new Map([...f.orders.map((item) => ({ at: 'orders', item })), ...f.places.map((item) => ({ at: 'places', item })), ...f.threads.flatMap((t) => t.items.map((item) => ({ at: `T${t.id}`, item })))].map((p) => [p.item.id, p]));
/** Whether two states of an item read the same. */
export const unchanged = (a: Item, b: Item): boolean => a.text === b.text && a.title === b.title && a.waits === b.waits && a.done === b.done && a.kind === b.kind;

/** What is different between two frontiers, by number, in the order a frontier is shown. What leaves with a closed thread is told by its close. */
export function changesOf(before: Frontier, after: Frontier): Change[] {
  const was = placed(before), is = placed(after), out: Change[] = [];
  const live = new Set(after.threads.map((t) => t.id)), shut = new Map(after.closed.map((c) => [c.id, c]));
  const section = (at: string): void => {
    for (const [id, { at: old, item }] of was) if (old === at && !is.has(id)) out.push({ op: 'remove', at, id, old: item });
    for (const [id, { at: now, item }] of is) {
      if (now !== at) continue;
      const from = was.get(id);
      if (from === undefined) out.push({ op: 'add', at, id, new: item });
      else if (!unchanged(from.item, item)) out.push({ op: item.done && !from.item.done ? 'tick' : 'edit', at, id, old: from.item, new: item });
      else if (from.at !== at) out.push({ op: 'move', at, id, old: item, new: item });
    }
  };
  section('orders');
  section('places');
  for (const c of before.closed) if (!shut.has(c.id)) out.push({ op: 'drop', at: `T${c.id}`, name: c.name, text: c.text });
  for (const t of before.threads) {
    if (live.has(t.id)) continue;
    const c = shut.get(t.id);
    if (c === undefined) section(`T${t.id}`);
    else out.push({ op: 'close', at: `T${t.id}`, name: c.name, text: c.text });
  }
  for (const t of after.threads) {
    if (!before.threads.some((b) => b.id === t.id)) out.push({ op: 'open', at: `T${t.id}`, name: t.name });
    section(`T${t.id}`);
  }
  if (before.next !== after.next) out.push({ op: 'next', ...(before.next === undefined ? {} : { old: before.next }), ...(after.next === undefined ? {} : { new: after.next }) });
  return out;
}

/** The frontier's size: the characters of every item, closed line and next; its items; and each part's own. */
export type FrontierSize = { chars: number; items: number; parts: { name: string; items: number; chars: number }[] };

export function frontierSize(f: Frontier): FrontierSize {
  const part = (name: string, held: readonly (Item | Closed)[]) => ({ name, items: held.length, chars: held.reduce((sum, i) => sum + i.text.length + ('kind' in i && i.kind === 'place' ? (i.title?.length ?? 0) : 0), 0) });
  const parts = [part('orders', f.orders), part('places', f.places), part('closed', f.closed), ...f.threads.map((t) => part(`T${t.id} ${t.name}`, t.items))].filter((p) => p.items > 0);
  return { chars: parts.reduce((sum, p) => sum + p.chars, 0) + (f.next?.length ?? 0), items: parts.reduce((sum, p) => sum + p.items, 0), parts };
}

/** Characters per token of a frontier: measured on 9,256 frontier calls of 30 days (median 1.95, interquartile range 1.64 to 2.14). */
const FRONTIER_CHARS_PER_TOKEN = 2;
/** The tokens so many of a frontier's characters are, an estimate. */
export const frontierTokensOf = (chars: number): number => Math.ceil(chars / FRONTIER_CHARS_PER_TOKEN);
/** A frontier over this many tokens is to be rewritten. */
export const FRONTIER_MOST_TOKENS = 25_000;

type FlatItem = { id: number; text: string; title?: string; round?: number; added?: string; waits?: string };
/** A frontier as it was stored before threads: ten flat lists, each with its own numbers. */
export type Flat = { rounds?: number; lists: Partial<Record<string, readonly FlatItem[] | { items: readonly FlatItem[] }>>; places?: Record<string, string>; next?: string };

/** A flat list, and what its items are in a thread. */
const FLAT = [['goals', 'goal'], ['remaining', 'todo'], ['blocked', 'todo'], ['done', 'todo'], ['decisions', 'ruling'], ['findings', 'known']] as const;
/** A goal closed before threads: a done item that says so. */
const CLOSED_GOAL = /^Goal \d+ closed: ([\s\S]+)$/;
/** The thread of a frontier that had several goals open at once. */
const MIXED_THREAD = 'All work';

/** Whether an upgraded frontier still holds several pieces of work in its one thread. */
export const mixed = (f: Frontier): boolean => f.threads.some((t) => t.name === MIXED_THREAD && t.items.filter((i) => i.kind === 'goal' && !i.done).length > 1);

/** A flat frontier as threads: everything in one, named by its goal when it has a single one open, as nothing says which item was for which goal. Nothing is lost, and `was` keeps the old numbers. */
export function upgrade(flat: Flat): Frontier {
  const f = emptyFrontier(), was: Record<string, number> = {}, items: Item[] = [];
  const held = (name: string): readonly FlatItem[] => {
    const list = flat.lists[name] ?? [];
    return 'items' in list ? list.items : list;
  };
  const take = (name: string, kind: Item['kind'], i: FlatItem): Item => {
    const goal = name === 'done' ? CLOSED_GOAL.exec(i.text)?.[1] : undefined, waits = i.waits ?? (name === 'blocked' ? 'user' : undefined);
    was[`${name} ${i.id}`] = f.next_id;
    return {
      id: f.next_id++, kind: goal === undefined ? kind : 'goal', text: goal ?? i.text, round: i.round ?? 0,
      ...(i.title === undefined ? {} : { title: i.title }), ...(name === 'done' ? { done: true as const } : {}), ...(i.added === undefined ? {} : { added: i.added }), ...(waits === undefined ? {} : { waits }),
    };
  };
  f.rounds = flat.rounds ?? 0;
  f.orders = held('orders').map((i) => take('orders', 'order', i));
  f.places = Object.entries(flat.places ?? {}).map(([title, text]) => ({ id: f.next_id++, kind: 'place', title, text, round: 0 }));
  for (const [name, kind] of FLAT) items.push(...held(name).map((i) => take(name, kind, i)));
  if (items.length > 0) {
    const goals = items.filter((i) => i.kind === 'goal'), open = goals.filter((i) => !i.done), one = open.length === 0 ? goals.at(-1) : open[0];
    f.threads = [{ id: f.next_thread++, name: open.length > 1 || one === undefined ? MIXED_THREAD : (one.title ?? titleOf(one.text) ?? MIXED_THREAD), items }];
  }
  if (flat.next !== undefined) f.next = flat.next;
  if (Object.keys(was).length > 0) f.was = was;
  return f;
}
