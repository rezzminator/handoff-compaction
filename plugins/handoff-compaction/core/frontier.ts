// The frontier's rules, the same in both engines: numbered lists a call changes by item number, goals a call closes,
// places and next. A number is per list, starts at 1, never shifts and is never reused. What cannot be read is a note,
// never a refusal; each adapter words its own notes (`Words`) and draws the changes. Nothing here knows an engine.
import { plain, sameItem, titleOf, unnumbered, untagged, WAITS_SHOWN } from './items';
import { closedItem, NO_RESULT, REWRITE_EMPTY_NOTE } from './words';

/** The lists, in the order a call's changes are applied and its result lines read. */
export const LISTS = ['orders', 'goals', 'decisions', 'done', 'remaining', 'blocked', 'findings'] as const;
export type ListName = (typeof LISTS)[number];

/** `round`: the compactions the frontier had passed when the item was added or last edited; absent is 0. `added`: when it was added, ISO 8601 UTC, where the adapter has a clock. `waits`: on a remaining step, the agent id or name, or `user`, it waits on. */
export type Item = { id: number; text: string; round?: number; added?: string; waits?: string; title?: string };
/** A list: its live items in shown order, and the next free number. */
export type List = { next_id: number; items: Item[] };
export type Lists = Record<ListName, List>;

export const emptyList = (): List => ({ next_id: 1, items: [] });
export const emptyLists = (): Lists => Object.fromEntries(LISTS.map((name) => [name, emptyList()])) as Lists;

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const kind = (v: unknown): string => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
const blank = (v: unknown): boolean => typeof v !== 'string' || v.trim() === '';

/** An item number as sent: a whole number, `"3"`, `"[3]"`, `"[3] its text"` or `{id: 3}`; undefined for anything else. */
export function idOf(v: unknown): number | undefined {
  if (isObject(v)) return idOf(v.id);
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number((/^\s*(\d+)\s*$/.exec(v) ?? /^\s*\[(\d+)\]/.exec(v))?.[1]) : NaN;
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/**
 * How an adapter words what a change could not be read as, or had nothing to act on. `at` names the place in the call
 * (`remaining.add[1]`). A word that is undefined says nothing.
 */
export type Words = {
  blankList(list: ListName): string | undefined;
  onlyOperation(list: ListName, word: string): string | undefined;
  /** A list sent as something else than its operations, read as its adds. */
  takenAsAdd(list: ListName, as: 'text' | 'item' | 'array'): string | undefined;
  notList(list: ListName, sent: unknown): string | undefined;
  notOperation(list: ListName, key: string): string | undefined;
  notArray(list: ListName, key: string, sent: unknown): string | undefined;
  notField(at: string, key: string, edit: boolean): string | undefined;
  addOnly(at: string, key: string): string | undefined;
  onlyFor(at: string, key: string, list: ListName): string | undefined;
  badTitle(at: string, sent: unknown): string | undefined;
  badWaits(at: string, sent: unknown): string | undefined;
  addText(at: string, sent: unknown): string | undefined;
  beforeElsewhere(at: string): string | undefined;
  badBefore(at: string, sent: unknown): string | undefined;
  removeId(at: string, sent: unknown): string | undefined;
  goalsRemove(at: string): string | undefined;
  editShape(at: string, sent: unknown): string | undefined;
  editId(at: string, sent: unknown): string | undefined;
  editText(at: string, sent: unknown): string | undefined;
  noClose(at: string, list: ListName): string | undefined;
  badClose(at: string, sent: unknown): string | undefined;
  notLive(at: string, id: number): string | undefined;
  alsoRemoved(at: string, id: number): string | undefined;
  same(at: string, id: number): string | undefined;
  addedLast(at: string, id: number): string | undefined;
  notOpen(at: string, id: number): string | undefined;
  noResult(at: string): string | undefined;
};

export type Add = { at: string; text: string; title?: string; waits?: string; before?: number };
/** `title` and `waits`: '' clears. */
export type Edit = { at: string; id: number; text?: string; title?: string; waits?: string };
export type Close = { at: string; id: number; result?: string };
export type Read = { adds: Add[]; edits: Edit[]; removes: { at: string; id: number }[]; closes: Close[]; notes: string[] };

/** Adds `note` to `notes` once: an adapter may word several entries the same. */
const say = (notes: string[], note: string | undefined): void => void (note === undefined || notes.includes(note) || notes.push(note));

/** The keys an item may carry, and the one list each list-bound key is for. */
const ITEM_KEYS: Record<string, ListName | undefined> = { text: undefined, title: undefined, before: 'remaining', waits: 'remaining' };

/** An item's text as sent, without what a model copies back from a wake: its number, its tag and, on a step, its waits. */
function copied(list: ListName, sent: string, id?: number): { text: string; waits?: string } {
  const text = unnumbered(untagged(sent), id);
  const waits = list === 'remaining' ? WAITS_SHOWN.exec(text) : null;
  return waits === null ? { text } : { text: text.slice(0, waits.index), waits: waits[1]?.trim() ?? 'user' };
}

/** A list's change as the call sent it, read leniently: `{add, remove, edit}` (goals: `{add, edit, close}`), a text or an item as one added item, an array as its adds. */
export function readChange(list: ListName, change: unknown, words: Words): Read {
  const out: Read = { adds: [], edits: [], removes: [], closes: [], notes: [] };
  if (change === undefined || change === null) return out;
  let ops: Record<string, unknown>;
  if (typeof change === 'string') {
    const word = change.trim().toLowerCase();
    if (word === '' || ['add', 'remove', 'edit'].includes(word)) {
      say(out.notes, word === '' ? words.blankList(list) : words.onlyOperation(list, word));
      return out;
    }
    say(out.notes, words.takenAsAdd(list, 'text'));
    ops = { add: [change] };
  } else if (Array.isArray(change)) {
    say(out.notes, words.takenAsAdd(list, 'array'));
    ops = { add: change };
  } else if (!isObject(change)) {
    say(out.notes, words.notList(list, change));
    return out;
  } else if ('text' in change && !['add', 'remove', 'edit', 'close'].some((op) => op in change)) {
    say(out.notes, words.takenAsAdd(list, 'item'));
    ops = { add: [change] };
  } else ops = change;
  for (const key of Object.keys(ops)) if (!['add', 'remove', 'edit', 'close'].includes(key)) say(out.notes, words.notOperation(list, key));
  const entries = (key: string, one: (v: unknown) => boolean): unknown[] => {
    const v = ops[key];
    if (v === undefined || v === null) return [];
    if (Array.isArray(v)) return v;
    if (one(v)) return [v];
    say(out.notes, words.notArray(list, key, v));
    return [];
  };
  /** An entry's title and waits, and the keys it may not carry. */
  const extras = (at: string, entry: Record<string, unknown>, edit: boolean): { title?: string; waits?: string } => {
    for (const key of Object.keys(entry)) {
      if (key === 'text' || (edit && key === 'id')) continue;
      if (!(key in ITEM_KEYS)) say(out.notes, words.notField(at, key, edit));
      else if (key === 'before' && edit) say(out.notes, words.addOnly(at, key));
      else if (key !== 'before' && ITEM_KEYS[key] !== undefined && ITEM_KEYS[key] !== list) say(out.notes, words.onlyFor(at, key, ITEM_KEYS[key]));
    }
    const waits = list === 'remaining' ? entry.waits : undefined;
    if (waits !== undefined && waits !== null && typeof waits !== 'string') say(out.notes, words.badWaits(at, waits));
    if (entry.title !== undefined && entry.title !== null && typeof entry.title !== 'string') say(out.notes, words.badTitle(at, entry.title));
    return {
      ...(waits === null ? { waits: '' } : typeof waits === 'string' ? { waits: waits.trim() } : {}),
      ...(typeof entry.title === 'string' ? { title: titleOf(entry.title) ?? '' } : {}),
    };
  };
  for (const [i, entry] of entries('add', (v) => typeof v === 'string' || isObject(v)).entries()) {
    const at = `${list}.add[${i}]`;
    const sent = isObject(entry) ? entry.text : entry;
    const { title, waits } = isObject(entry) ? extras(at, entry, false) : { title: undefined, waits: undefined };
    const item = blank(sent) ? undefined : copied(list, (sent as string).trim());
    // An item sent with a title and no text is its title.
    const text = item?.text || (sent === undefined ? title : undefined);
    if (text === undefined || text === '') {
      say(out.notes, words.addText(at, sent));
      continue;
    }
    const before = isObject(entry) ? (entry.before ?? undefined) : undefined;
    const step = list === 'remaining' && before !== undefined ? idOf(before) : undefined;
    if (before !== undefined && list !== 'remaining') say(out.notes, words.beforeElsewhere(at));
    else if (before !== undefined && step === undefined) say(out.notes, words.badBefore(at, before));
    const waiting = waits ?? item?.waits;
    out.adds.push({ at, text, ...(step !== undefined ? { before: step } : {}), ...(waiting ? { waits: waiting } : {}), ...(title ? { title } : {}) });
  }
  const numbers = typeof ops.remove === 'string' && /^[\d\s,[\]]+$/.test(ops.remove) ? ops.remove.match(/\d+/g) : null;
  for (const [i, entry] of (numbers ?? entries('remove', (v) => idOf(v) !== undefined)).entries()) {
    const at = `${list}.remove[${i}]`;
    const id = idOf(entry);
    if (list === 'goals') say(out.notes, words.goalsRemove(at));
    else if (id === undefined) say(out.notes, words.removeId(at, entry));
    else out.removes.push({ at, id });
  }
  for (const [i, entry] of entries('edit', isObject).entries()) {
    const at = `${list}.edit[${i}]`;
    if (!isObject(entry)) {
      say(out.notes, words.editShape(at, entry));
      continue;
    }
    const id = idOf(entry.id);
    const { title, waits } = extras(at, entry, true);
    const item = blank(entry.text) ? undefined : copied(list, (entry.text as string).trim(), id);
    const waiting = waits ?? item?.waits;
    const other = waiting !== undefined || title !== undefined;
    if (id === undefined) say(out.notes, words.editId(at, entry.id));
    else if (!item?.text && (entry.text !== undefined || !other)) say(out.notes, words.editText(at, entry.text));
    else out.edits.push({ at, id, ...(item?.text ? { text: item.text } : {}), ...(waiting !== undefined ? { waits: waiting } : {}), ...(title !== undefined ? { title } : {}) });
  }
  for (const [i, entry] of entries('close', (v) => isObject(v)).entries()) {
    const at = `${list}.close[${i}]`;
    const id = isObject(entry) ? idOf(entry.id) : undefined;
    if (list !== 'goals') say(out.notes, words.noClose(at, list));
    else if (id === undefined) say(out.notes, words.badClose(at, entry));
    else out.closes.push({ at, id, ...(isObject(entry) && !blank(entry.result) ? { result: (entry.result as string).trim() } : {}) });
  }
  return out;
}

/** One thing a call did to a list: `old` the item as it was, `new` as it is; a close's `new` is the done item it left, `result` what it was closed with. */
export type Change = { list: ListName; op: 'add' | 'remove' | 'edit' | 'close'; id: number; old?: Item; new?: Item; result?: string };
/** `round`: the compactions the frontier has passed. `addedAt`: the call's time. `replaced`: the lists as they were, in a call that rewrites them. */
export type Stamp = { round?: number; addedAt?: string; words: Words; replaced?: Lists };
/** `skipped`: the held items an add sent again. */
export type Applied = { list: List; changes: Change[]; skipped: number[]; notes: string[] };

/**
 * One call's change to one list: removes and edits aim at the numbers the model saw, then the adds take the next free
 * numbers. A number both removed and edited is removed; an add that is a live item again (`sameItem`) is skipped. In
 * `remaining` an add may name a live step to stand before; one that is not live puts it last. An item added or edited
 * takes `round`; an edit of the title alone leaves it, the title naming the item for the person. An item a rewrite took
 * out and an add sends again (`sameItem`) keeps its title, and its text where it came back title and all. The list is
 * not touched.
 */
export function listApply(name: ListName, list: List, read: Read, { round = 0, addedAt, words, replaced }: Stamp): Applied {
  const stamp = (item: Item): Item => (round > 0 ? Object.assign(item, { round }) : item);
  const notes = [...read.notes], changes: Change[] = [], skipped: number[] = [];
  const held = new Set(list.items.map((item) => item.id)), removed = new Set<number>();
  for (const { at, id } of read.removes) {
    if (!held.has(id)) say(notes, words.notLive(at, id));
    else if (!removed.has(id)) {
      removed.add(id);
      changes.push({ list: name, op: 'remove', id, old: list.items.find((item) => item.id === id) });
    }
  }
  const items = list.items.map((item) => ({ ...item }));
  for (const e of read.edits) {
    const item = items.find((it) => it.id === e.id);
    if (item === undefined) {
      say(notes, words.notLive(e.at, e.id));
      continue;
    }
    if (removed.has(e.id)) {
      say(notes, words.alsoRemoved(e.at, e.id));
      continue;
    }
    const old = { ...item };
    const text = e.text ?? item.text, waits = e.waits ?? item.waits, title = e.title ?? item.title;
    item.text = text;
    if (waits) item.waits = waits;
    else delete item.waits;
    if (title) item.title = title;
    else delete item.title;
    if (item.text === old.text && item.waits === old.waits && item.title === old.title) {
      say(notes, words.same(e.at, e.id));
      continue;
    }
    if (item.text !== old.text || item.waits !== old.waits) stamp(item);
    changes.push({ list: name, op: 'edit', id: e.id, old, new: { ...item } });
  }
  const kept = items.filter((item) => !removed.has(item.id));
  let next = list.next_id;
  for (const a of read.adds) {
    const live = kept.find((item) => sameItem(item, a.text));
    if (live !== undefined) {
      skipped.push(live.id);
      continue;
    }
    const again = replaced?.[name].items.find((it) => sameItem(it, a.text)), title = a.title ?? again?.title;
    const item = stamp({ id: next++, text: again === undefined || plain(a.text) === plain(again.text) ? a.text : again.text });
    if (addedAt !== undefined) item.added = addedAt;
    if (a.waits !== undefined) item.waits = a.waits;
    if (title !== undefined) item.title = title;
    const index = a.before === undefined ? -1 : kept.findIndex((it) => it.id === a.before);
    if (a.before !== undefined && index < 0) say(notes, words.addedLast(a.at, a.before));
    kept.splice(index < 0 ? kept.length : index, 0, item);
    changes.push({ list: name, op: 'add', id: item.id, new: { ...item } });
  }
  return { list: { next_id: next, items: kept }, changes, skipped, notes };
}

/**
 * Closes each goal of `closes`: the goal leaves goals and one done item keeps its result, under the goal's title. A goal
 * that is not open, or closed twice, is one note. A goal a rewrite took out is still reached.
 */
export function closeGoals(lists: Lists, closes: readonly Close[], { round = 0, addedAt, words, replaced }: Stamp): { lists: Lists; changes: Change[]; notes: string[] } {
  const out = { lists: { ...lists }, changes: [] as Change[], notes: [] as string[] };
  const closed = new Set<number>();
  for (const close of closes) {
    const goal = closed.has(close.id) ? undefined : (out.lists.goals.items.find((g) => g.id === close.id) ?? replaced?.goals.items.find((g) => g.id === close.id));
    if (goal === undefined) {
      say(out.notes, words.notOpen(close.at, close.id));
      continue;
    }
    closed.add(goal.id);
    if (close.result === undefined) say(out.notes, words.noResult(close.at));
    const result = close.result ?? NO_RESULT;
    out.lists.goals = { ...out.lists.goals, items: out.lists.goals.items.filter((g) => g.id !== goal.id) };
    const title = goal.title ?? titleOf(goal.text);
    const done: Item = { id: out.lists.done.next_id, text: closedItem(goal.id, goal.text, result), ...(round > 0 ? { round } : {}), ...(addedAt !== undefined ? { added: addedAt } : {}), ...(title !== undefined ? { title } : {}) };
    out.lists.done = { next_id: out.lists.done.next_id + 1, items: [...out.lists.done.items, done] };
    out.changes.push({ list: 'goals', op: 'close', id: goal.id, old: goal, new: done, result });
  }
  return out;
}

export type PlaceChange = { list: 'places'; op: 'add' | 'remove' | 'edit'; key: string; old?: string; new?: string };
export type PlaceWords = {
  notPlaces(sent: unknown): string;
  emptyKey(): string;
  notHeld(key: string): string;
  notPlace(key: string, sent: unknown): string;
};

/** One call's `places` on the held map: a key (trimmed) sent with a text takes its place, sent with null leaves; anything else is one note. */
export function placesApply(held: Record<string, string>, sent: unknown, words: PlaceWords): { places: Record<string, string>; changes: PlaceChange[]; notes: string[] } {
  const map = new Map(Object.entries(held)), changes: PlaceChange[] = [], notes: string[] = [];
  if (sent === undefined || sent === null) return { places: held, changes, notes };
  if (!isObject(sent)) return { places: held, changes, notes: [words.notPlaces(sent)] };
  for (const [name, value] of Object.entries(sent)) {
    const key = name.trim(), old = map.get(key);
    if (key === '') say(notes, words.emptyKey());
    else if (value === null) {
      if (old === undefined) say(notes, words.notHeld(key));
      else changes.push({ list: 'places', op: 'remove', key, old });
      map.delete(key);
    } else if (typeof value !== 'string' || value.trim() === '') say(notes, words.notPlace(key, value));
    else if (value !== old) {
      map.set(key, value);
      changes.push({ list: 'places', op: old === undefined ? 'add' : 'edit', key, old, new: value });
    }
  }
  return { places: Object.fromEntries(map), changes, notes };
}

/** What the rules hold of a frontier. */
export type Frontier = { lists: Lists; places: Record<string, string>; next?: string };
/** What a call sends of it, as it came. `more`: changes the call holds outside their list's own field, applied after it. `named`: lists the call says it looked through and leaves as they are. */
export type Sent = { named?: readonly ListName[]; lists: Partial<Record<ListName, unknown>>; more?: readonly { list: ListName; change: unknown }[]; places?: unknown; next?: unknown };
/** `rewrite`: the call asks to replace the whole frontier. `cut`: it ended cut off, so what it does not hold was never reached. */
export type Rules = { round?: number; addedAt?: string; words: Words; placeWords: PlaceWords; rewrite?: boolean; cut?: boolean };
/** `frontier.next` is still the held one, or gone where a rewrite left it out: the text a call sends is its adapter's to take. */
export type CallApplied = { frontier: Frontier; changes: (Change | PlaceChange)[]; skipped: { list: ListName; id: number }[]; notes: string[]; rewrote: boolean };

const absent = (v: unknown): boolean => v === undefined || v === null;
/** Whether what was sent for a list holds nothing: left out, `[]`, or operations that are all empty. */
const empty = (v: unknown): boolean => absent(v) || (Array.isArray(v) ? v.length === 0 : isObject(v) && Object.values(v).every(empty));

/**
 * One call's change to the frontier, which is left as it was: each list in LISTS order, then the goals closed, then the
 * places. A rewrite first takes out what it replaces, each item a `remove`, numbers going on from where they were:
 * - a list it sends adds for, or nothing for; one sent as other changes alone, or as nothing that could be read, keeps
 *   its items and takes those changes, and so does one it names as looked through;
 * - `next`, when left out;
 * - the places it does not name, when it sends a place or `{}`; a map left out, or of removals alone, changes no other.
 * A rewrite that sends no item at all would only lose what is held: it is applied as any other call, and a note says so.
 */
export function frontierApply(held: Frontier, sent: Sent, { placeWords, rewrite = false, cut = false, ...given }: Rules): CallApplied {
  // A rewrite's lists are whole by themselves: an array or a text is what it was asked for.
  const words = rewrite ? { ...given.words, takenAsAdd: () => undefined } : given.words;
  const own = LISTS.map((list) => ({ list, sent: sent.lists[list], read: readChange(list, sent.lists[list], words) }));
  const rewrote = rewrite && own.some(({ read }) => read.adds.length > 0);
  const stamp: Stamp = { ...given, words, ...(rewrote ? { replaced: held.lists } : {}) };
  const out: CallApplied = { frontier: { ...held, lists: { ...held.lists } }, changes: [], skipped: [], notes: rewrite && !rewrote ? [REWRITE_EMPTY_NOTE] : [], rewrote };
  const { frontier } = out;
  if (rewrote) {
    for (const { list, sent: change, read } of own) {
      if (read.adds.length === 0 && (!empty(change) || (cut && absent(change)) || sent.named?.includes(list))) continue;
      out.changes.push(...held.lists[list].items.map((old): Change => ({ list, op: 'remove', id: old.id, old })));
      frontier.lists[list] = { next_id: held.lists[list].next_id, items: [] };
    }
    if (absent(sent.next) && !cut) delete frontier.next;
    if (isObject(sent.places) && !cut) {
      const named = Object.entries(sent.places);
      if (named.length === 0 || named.some(([, place]) => !blank(place))) {
        const keys = new Set(named.map(([key]) => key.trim()));
        const left = Object.entries(held.places).filter(([key]) => !keys.has(key));
        out.changes.push(...left.map(([key, old]): PlaceChange => ({ list: 'places', op: 'remove', key, old })));
        frontier.places = Object.fromEntries(Object.entries(held.places).filter(([key]) => keys.has(key)));
      }
    }
  }
  const closes: Close[] = [];
  for (const { list, sent: whole, read } of own)
    for (const change of [...(absent(whole) ? [] : [read]), ...(sent.more ?? []).flatMap((m) => (m.list === list ? [readChange(list, m.change, words)] : []))]) {
      const applied = listApply(list, frontier.lists[list], change, stamp);
      frontier.lists[list] = applied.list;
      out.changes.push(...applied.changes);
      out.skipped.push(...applied.skipped.map((id) => ({ list, id })));
      for (const note of applied.notes) say(out.notes, note);
      closes.push(...change.closes);
    }
  const closed = closeGoals(frontier.lists, closes, stamp);
  frontier.lists = closed.lists;
  const ended = new Set(closed.changes.map((c) => c.id));
  // The close says why a goal a rewrite took out is gone.
  if (rewrote) out.changes = out.changes.filter((c) => !(c.list === 'goals' && c.op === 'remove' && ended.has(c.id)));
  const placed = placesApply(frontier.places, sent.places, placeWords);
  frontier.places = placed.places;
  out.changes.push(...closed.changes, ...placed.changes);
  for (const note of [...closed.notes, ...placed.notes]) say(out.notes, note);
  return out;
}

/** The places as a wake shows them, one line each. */
export const placeLines = (places: Record<string, string>): string[] => Object.entries(places).map(([key, place]) => `- ${key}: ${place}`.replace(/\s*\n\s*/g, ' '));

/** The frontier's size: the characters of every live item, place and next; the live items, and each list's items and characters, the places as one list more when any is held. */
export type FrontierSize = { chars: number; items: number; lists: { name: ListName | 'places'; items: number; chars: number }[] };

export function frontierSize(lists: Lists, places: Record<string, string>, next: string | undefined): FrontierSize {
  const counted: FrontierSize['lists'] = LISTS.map((name) => ({ name, items: lists[name].items.length, chars: lists[name].items.reduce((sum, item) => sum + item.text.length, 0) }));
  const held = Object.entries(places);
  if (held.length > 0) counted.push({ name: 'places', items: held.length, chars: held.reduce((sum, [key, place]) => sum + key.length + place.length, 0) });
  return { chars: counted.reduce((sum, l) => sum + l.chars, 0) + (next?.length ?? 0), items: counted.reduce((sum, l) => sum + l.items, 0), lists: counted };
}

/** Characters per token of a frontier: measured on 9,256 frontier calls of 30 days (median 1.95, interquartile range 1.64 to 2.14). */
const FRONTIER_CHARS_PER_TOKEN = 2;
/** The tokens so many of a frontier's characters are, an estimate. */
export const frontierTokensOf = (chars: number): number => Math.ceil(chars / FRONTIER_CHARS_PER_TOKEN);
/** A frontier over this many tokens is to be rewritten. */
export const FRONTIER_MOST_TOKENS = 25_000;

/** Whether a frontier holds its agent's task by itself: an open goal and a next. */
export const holdsTask = (lists: Lists, next: string | undefined): boolean => lists.goals.items.length > 0 && next !== undefined;
