// The frontier as the plugin holds it: numbered lists the model changes by item number, and one text. goals.ts closes
// goals and renders the frontier. An item's number is per list, starts at 1, never shifts and is never reused; the model sends only changes, and a list or text
// it leaves out stays as it is. Pure: the files that keep a party's lists are disk.ts's.
import type { ModelSwitch } from './model-switch';
import { goalNotes, shorterLine } from './goals-text';

/** The lists, in the order a call's changes are applied and its result lines read. */
export const LISTS = ['orders', 'goals', 'decisions', 'done', 'remaining', 'blocked', 'findings'] as const;
export type ListName = (typeof LISTS)[number];
/** The one text, replaced whole. */
export const TEXTS = ['next'] as const;
export type TextName = (typeof TEXTS)[number];

/** `round`: the party's count of installed compactions (`Held.rounds`) when the item was added or last edited; absent is 0. `added`: when the item was added, ISO 8601 UTC from the adapter's clock, kept through an edit; absent on an item stored before it was kept, and none is invented. It lives only in the files on disk: no text the plugin hands a model or draws on the user's card carries it.  `waits`: on a remaining step, the agent id or name, or `user`, it waits on. */
export type Item = { id: number; text: string; round?: number; added?: string; waits?: string; title?: string };
/** The most characters of an item's `title`: two or three words fit, and a row's title column stays narrow. */
export const TITLE_MAX_CHARS = 32;
/** An item's `title` as kept: the two or three words its writer named it by, for the person reading the call's row (call-row.ts); no text the plugin hands a model carries it. On one line, without a closing colon or period, cut at TITLE_MAX_CHARS; undefined for anything that leaves no word. */
export function titleOf(v: unknown): string | undefined {
  const t = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().replace(/\s*[:.]+$/, '') : '';
  return t === '' ? undefined : t.length > TITLE_MAX_CHARS ? `${t.slice(0, TITLE_MAX_CHARS - 1).trimEnd()}…` : t;
}
/** A list as it is held and kept on disk: its live items in shown order, and the next free number. */
export type List = { next_id: number; items: Item[] };
/** A value that left a list: removed, or replaced by an edit. */
export type Left = { id: number; text: string; left: 'removed' | 'edited' | 'closed'; added?: string };
/** One storage entry as the wake lists it (storage.ts). */
export type StorageEntry = { name: string; description: string };

/** Everything the plugin holds of one party's frontier. `rounds`: the compactions installed for the party while it held an item, absent is 0; each item's rounds unchanged are counted against it. `floor`: the party's context, in tokens as Claude Code reported it, at its first reading ever, or after its last compaction the larger of its first two readings, `settling` while only the first is in; a compaction that frees next to nothing is told by it (nudge.ts `compactsFrom`), and with a working room set the party's nudges start that room above it (nudge.ts `nudgeStart`). */
export type Held = { next?: string; lists: Record<ListName, List>; storage: StorageEntry[]; /** Where things are, by the key the model looked them up under; absent holds none. */ places?: Record<string, string>; rounds?: number; floor?: number; settling?: true; modelSwitch?: ModelSwitch };

export const emptyList = (): List => ({ next_id: 1, items: [] });
export const emptyHeld = (): Held => ({ lists: Object.fromEntries(LISTS.map((name) => [name, emptyList()])) as Record<ListName, List>, storage: [] });

/** Text as a match reads it: one space for every run of whitespace, lower case. A model sending an item again rejoins lines and re-cases words; the words stay its own. */
export const plain = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase();

/** What a wake ends an item with once it has passed `n` compactions with no change; nothing before its first. */
export const unchangedTag = (n: number): string => (n < 1 ? '' : ` [${n} round${n === 1 ? '' : 's'} unchanged]`);
const TAG = /\s*\[\d+ rounds? unchanged\]/;
/** An item's text as sent, without a tag the model copied back from a wake. */
const untagged = (text: string): string => text.replace(new RegExp(`${TAG.source}\\s*$`), '');
/** An item's text without the number the model wrote before it (`[9] Parser merged`): the list numbers its items itself. An edit's text loses only its own number. */
const unnumbered = (text: string, id?: number): string => text.replace(/^\s*\[(\d+)\]\s+(?=\S)/, (whole, n: string) => (id === undefined || Number(n) === id ? '' : whole));
/** What a wake says once, after lists that show a tag; '' when none of `shown` does. */
export const unchangedNote = (...shown: (string | undefined)[]): string =>
  shown.some((text) => text !== undefined && TAG.test(text)) ? ' An item tagged [N rounds unchanged] has passed N compactions with no change: keep it only while it is still true and still needed, and a standing order while it binds.' : '';

export const kind = (v: unknown): string => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const blank = (v: unknown): boolean => typeof v !== 'string' || v.trim() === '';

/** An item number as sent: a whole number, or a string of one (`"3"`, `"[3]"`); undefined for anything else. */
function idOf(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\[?\d+\]?\s*$/.test(v) ? Number(v.replace(/[^\d]/g, '')) : NaN;
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/** The most characters of an item that left a result line shows: enough to recognise it. Its whole text is in the list's history file (disk.ts) and in the transcript, where look_back finds it. */
export const LEFT_SHOWN_CHARS = 80;
/** An item that left, as a result line shows it: whole up to LEFT_SHOWN_CHARS, else its first LEFT_SHOWN_CHARS on one line and `…`, so a wake that repeats the result carries no text the call replaced. */
const leftShown = (text: string): string => (text.length <= LEFT_SHOWN_CHARS ? text : `${text.slice(0, LEFT_SHOWN_CHARS).replace(/\s+/g, ' ')}…`);
/** An item's value as it leaves, its `added` carried into its history line. */
const leaving = (item: Item, left: Left['left']): Left => ({ id: item.id, text: item.text, left, ...(item.added !== undefined ? { added: item.added } : {}) });

export type ListCount = { added: number; removed: number; edited: number; skipped: number };
/** A goal to close as sent: its number, its result when one came (goals.ts `closeGoals`). */
export type Close = { id: number; result?: string; at: string };
/** `closes`: the goals list's closes. */
export type ListOutcome = { list: List; lines: string[]; notes: string[]; left: Left[]; count: ListCount; closes: Close[] };

type Add = { text: string; before?: number; at: string; waits?: string; title?: string };
/** `title`: '' clears it. */
type Edit = { id: number; text?: string; at: string; waits?: string; title?: string };

/** The keys an item may carry, and the one list each list-bound key is for. */
const ITEM_KEYS: Record<string, ListName | undefined> = { text: undefined, title: undefined, before: 'remaining', waits: 'remaining' };

/** A list's change as the call sent it, read leniently: `{ add, remove, edit }` (goals: `{ add, edit, close }`), a plain text as one added item (an operation's name alone as nothing), an array as its adds; each entry that cannot be read is one note naming its place. */
function readChange(name: ListName, change: unknown): { adds: Add[]; removes: { id: number; at: string }[]; edits: Edit[]; closes: Close[]; notes: string[] } {
  const out = { adds: [] as Add[], removes: [] as { id: number; at: string }[], edits: [] as Edit[], closes: [] as Close[], notes: [] as string[] };
  if (change === undefined) return out;
  let ops: Record<string, unknown>;
  if (typeof change === 'string') {
    if (change.trim() === '') return (out.notes.push(`${name} was blank: nothing changed.`), out);
    const word = change.trim().toLowerCase();
    if (['add', 'remove', 'edit'].includes(word)) return (out.notes.push(`${name} was only the word "${word}", an operation with no item: nothing changed.`), out);
    out.notes.push(`${name} was a text, not {add, remove, edit}: taken as one added item.`);
    ops = { add: [change] };
  } else if (Array.isArray(change)) {
    out.notes.push(`${name} was an array, not {add, remove, edit}: taken as its adds.`);
    ops = { add: change };
  } else if (isObject(change)) ops = change;
  else return (out.notes.push(`${name} must be {add, remove, edit}; got ${kind(change)}: nothing changed.`), out);
  for (const key of Object.keys(ops)) if (!['add', 'remove', 'edit', 'close'].includes(key)) out.notes.push(`${name}.${key} is not ${name === 'goals' ? 'add, edit or close' : 'add, remove or edit'}: ignored.`);
  const entries = (key: string, one: (v: unknown) => boolean): unknown[] => {
    const v = ops[key];
    if (v === undefined) return [];
    if (Array.isArray(v)) return v;
    if (one(v)) return [v];
    out.notes.push(`${name}.${key} must be an array; got ${kind(v)}: skipped.`);
    return [];
  };
  /** An entry's waits and title and the keys it may not carry, each fault one note. */
  const extras = (at: string, entry: Record<string, unknown>, allowed: readonly string[]): { waits?: string; title?: string } => {
    for (const key of Object.keys(entry)) {
      if (!allowed.includes(key) && !(key in ITEM_KEYS)) out.notes.push(goalNotes.notField(at, key, allowed.includes('id') ? 'id, title, text or waits' : 'title, text, before or waits'));
      else if (key === 'before' && allowed.includes('id')) out.notes.push(goalNotes.addOnly(at, key));
      else if (key !== 'before' && ITEM_KEYS[key] !== undefined && ITEM_KEYS[key] !== name) out.notes.push(goalNotes.onlyFor(at, key, ITEM_KEYS[key]!));
    }
    const waits = name === 'remaining' ? entry.waits : undefined;
    if (waits !== undefined && typeof waits !== 'string') out.notes.push(goalNotes.badWaits(at, kind(waits)));
    if (entry.title !== undefined && typeof entry.title !== 'string') out.notes.push(goalNotes.badTitle(at, kind(entry.title)));
    return { ...(typeof waits === 'string' ? { waits: waits.trim() } : {}), ...(typeof entry.title === 'string' ? { title: titleOf(entry.title) ?? '' } : {}) };
  };
  for (const [i, entry] of entries('add', (v) => typeof v === 'string' || isObject(v)).entries()) {
    const at = `${name}.add[${i}]`;
    const { text, before } = isObject(entry) ? entry : { text: entry, before: undefined };
    if (blank(text)) {
      out.notes.push(`${at} ${typeof text === 'string' ? 'is blank' : `must be a text; got ${kind(text)}`}: skipped.`);
      continue;
    }
    const { waits, title } = isObject(entry) ? extras(at, entry, ['text']) : { waits: undefined, title: undefined };
    if (before !== undefined && name !== 'remaining') out.notes.push(`${at}.before is for remaining only: added last.`);
    const step = name === 'remaining' && before !== undefined ? idOf(before) : undefined;
    if (name === 'remaining' && before !== undefined && step === undefined) out.notes.push(`${at}.before must be a step number; got ${kind(before)}: added last.`);
    out.adds.push({ text: unnumbered(untagged(text as string)), at, ...(step !== undefined ? { before: step } : {}), ...(waits !== undefined && waits !== '' ? { waits } : {}), ...(title !== undefined && title !== '' ? { title } : {}) });
  }
  for (const [i, entry] of entries('remove', (v) => idOf(v) !== undefined).entries()) {
    const id = idOf(entry);
    if (name === 'goals') out.notes.push(goalNotes.goalsRemove(`${name}.remove[${i}]`));
    else if (id === undefined) out.notes.push(`${name}.remove[${i}] must be an item number; got ${kind(entry)}: skipped.`);
    else out.removes.push({ id, at: `${name}.remove[${i}]` });
  }
  for (const [i, entry] of entries('edit', isObject).entries()) {
    const at = `${name}.edit[${i}]`;
    if (!isObject(entry)) {
      out.notes.push(`${at} must be {id, text}; got ${kind(entry)}: skipped.`);
      continue;
    }
    const { id: sent, text } = entry;
    const id = idOf(sent);
    const { waits, title } = extras(at, entry, ['id', 'text']);
    const other = waits !== undefined || title !== undefined;
    if (id === undefined) out.notes.push(`${at}.id must be an item number; got ${kind(sent)}: skipped.`);
    else if (blank(text) && (text !== undefined || !other)) out.notes.push(`${at}.text ${typeof text === 'string' ? 'is blank' : `must be a text; got ${kind(text)}`}: skipped.`);
    else out.edits.push({ id, at, ...(typeof text === 'string' ? { text: unnumbered(untagged(text), id) } : {}), ...(waits !== undefined ? { waits } : {}), ...(title !== undefined ? { title } : {}) });
  }
  for (const [i, entry] of entries('close', isObject).entries()) {
    const at = `${name}.close[${i}]`;
    const id = isObject(entry) ? idOf(entry.id) : undefined;
    if (name !== 'goals') out.notes.push(goalNotes.noClose(at));
    else if (id === undefined) out.notes.push(goalNotes.badClose(at, isObject(entry) ? `id ${kind(entry.id)}` : kind(entry)));
    else out.closes.push({ id, at, ...(isObject(entry) && !blank(entry.result) ? { result: (entry.result as string).trim() } : {}) });
  }
  return out;
}

/**
 * One call's change to one list: removes and edits aim at the numbers the model saw, then the adds take the next free
 * numbers. A number both removed and edited is removed; a number that is not live, a blank text or a malformed entry is
 * skipped; an added text equal to a live item (`plain`) is skipped as `already [n]`; each with one note or line. In
 * `remaining` an add may name a live step to stand `before`; one that is not live puts it last. An item added or edited
 * takes `round`, the party's count of installed compactions, from which its rounds unchanged are counted; an added one
 * takes `addedAt`, the call's time, as its `added`, which an edit keeps. An item keeps its `title` through an edit that
 * sends none; an edit of the title alone is an edit and leaves the item's `round` as it was. Never throws.
 */
export function listApply(name: ListName, list: List, change: unknown, round = 0, addedAt?: string): ListOutcome {
  const stamp = (item: Item): Item => (round > 0 ? Object.assign(item, { round }) : item);
  const read = readChange(name, change);
  const notes = [...read.notes];
  const seen = new Map(list.items.map((item) => [item.id, item]));
  const removed = new Set<number>();
  for (const r of read.removes) {
    if (!seen.has(r.id)) notes.push(`${r.at}: [${r.id}] is not a live item: skipped.`);
    else removed.add(r.id);
  }
  const items = list.items.map((item) => ({ ...item }));
  const left: Left[] = [];
  const lines: string[] = [];
  const edited: string[] = [];
  for (const e of read.edits) {
    const item = items.find((it) => it.id === e.id);
    const waits = e.waits === undefined ? item?.waits : e.waits === '' ? undefined : e.waits, title = e.title === undefined ? item?.title : e.title === '' ? undefined : e.title;
    if (item === undefined) notes.push(`${e.at}: [${e.id}] is not a live item: skipped.`);
    else if (removed.has(e.id)) notes.push(`${e.at}: [${e.id}] is also removed: removed.`);
    else if ((e.text === undefined || item.text === e.text) && waits === item.waits && title === item.title) notes.push(`${e.at}: [${e.id}] already reads so: unchanged.`);
    else {
      const told = (e.text !== undefined && e.text !== item.text) || waits !== item.waits; // a title names the item for the person: changing it alone leaves the item's round
      if (e.text !== undefined && e.text !== item.text) left.push(leaving(item, 'edited')), edited.push(`Edited in ${name}: [${item.id}], was: ${leftShown(item.text)}`), (item.text = e.text);
      else edited.push(`Edited in ${name}: [${item.id}]`);
      if (waits === undefined) delete item.waits;
      else item.waits = waits;
      if (title === undefined) delete item.title;
      else item.title = title;
      if (told) stamp(item);
    }
  }
  const removedLines: string[] = [];
  const kept = items.filter((item) => {
    if (!removed.has(item.id)) return true;
    left.push(leaving(item, 'removed')), removedLines.push(`Removed from ${name}: [${item.id}] ${leftShown(item.text)}`);
    return false;
  });
  let next = list.next_id;
  const added: number[] = [];
  const skipped: string[] = [];
  for (const a of read.adds) {
    const same = kept.find((item) => plain(item.text) === plain(a.text));
    if (same !== undefined) {
      skipped.push(`Skipped in ${name}: already [${same.id}]`);
      continue;
    }
    const item = stamp({ id: next++, text: a.text });
    if (addedAt !== undefined) item.added = addedAt;
    if (a.waits !== undefined) item.waits = a.waits;
    if (a.title !== undefined) item.title = a.title;
    const at = a.before === undefined ? -1 : kept.findIndex((it) => it.id === a.before);
    if (a.before !== undefined && at < 0) notes.push(`${a.at}.before: [${a.before}] is not a live step: added last.`);
    if (at < 0) kept.push(item);
    else kept.splice(at, 0, item);
    added.push(item.id);
  }
  if (added.length > 0) lines.push(`Added to ${name}: ${added.map((id) => `[${id}]`).join(', ')}`);
  lines.push(...removedLines, ...edited, ...skipped);
  return { list: { next_id: next, items: kept }, lines, notes, left, count: { added: added.length, removed: removedLines.length, edited: edited.length, skipped: skipped.length }, closes: read.closes };
}

export type TextOutcome = { text?: string; lines: string[]; notes: string[]; left?: string };

/** One call's `next`: a text replaces the stored one whole, the one replaced leaving; a text left out keeps it (`next` says so); anything but a non-blank text is one note and keeps it. */
export function textApply(name: TextName, held: string | undefined, sent: unknown): TextOutcome {
  const keep = held === undefined ? 'nothing stored' : 'kept';
  if (sent === undefined) return { ...(held !== undefined ? { text: held } : {}), lines: name === 'next' && held !== undefined ? [`next kept: ${held}`] : [], notes: [] };
  if (typeof sent !== 'string') return { ...(held !== undefined ? { text: held } : {}), lines: [], notes: [`${name} must be a text; got ${kind(sent)}: ${keep}.`] };
  if (sent.trim() === '') return { ...(held !== undefined ? { text: held } : {}), lines: [], notes: [`${name} was blank: ${keep}.`] };
  if (held === undefined) return { text: sent, lines: [`${name} set`], notes: [] };
  if (held === sent) return { text: sent, lines: [`${name} unchanged`], notes: [] };
  return { text: sent, lines: [`${name} replaced`], notes: [], left: held };
}

/** A list's live items as the wake shows them, each ending with the rounds it has passed unchanged of the party's `rounds` (`unchangedTag`). */
export const itemLines = (list: List, rounds = 0, waits?: (item: Item) => string): string[] => list.items.map((item) => `[${item.id}] ${item.text}${waits?.(item) ?? ''}${unchangedTag(rounds - (item.round ?? 0))}`);

/** `held` after one more installed compaction: a frontier holding any item has passed one more round; one holding no item counts nothing and is returned as it is. */
export function roundPassed(held: Held): Held {
  if (!LISTS.some((name) => held.lists[name].items.length > 0)) return held;
  return { ...held, rounds: (held.rounds ?? 0) + 1 };
}

/** What a held frontier lacks for a whole wake: a goal, never held yet (one closed is finished work, nothing missing), and next. */
export const missingOf = (held: Held): string[] => [...(held.lists.goals.items.length === 0 && held.lists.goals.next_id === 1 ? ['goals'] : []), ...(held.next === undefined ? ['next'] : [])];

/** Whether a frontier holds its party's task by itself: an open goal and a next. A sub-agent's wake then leaves its brief out (wake.ts `renderFacts`); without either, nothing else holds the task. */
export const holdsTask = (held: Held | undefined): boolean => held !== undefined && held.lists.goals.items.length > 0 && held.next !== undefined;

/** What one call's `places` did: the map after it (absent: empty), its result lines and notes, and whether it changed. */
export type PlacesOutcome = { places?: Record<string, string>; lines: string[]; notes: string[]; changed: boolean };

/** One call's `places` on the held map: a key (trimmed) sent with a text takes its place, sent with null leaves; an empty key, a blank text or any other value is one note and skipped, as is removing a key not held. */
export function placesApply(held: Record<string, string> | undefined, sent: unknown): PlacesOutcome {
  const map = new Map(Object.entries(held ?? {})), notes: string[] = [];
  let set = 0, removed = 0;
  if (!isObject(sent)) notes.push(`places must be an object of {key: place}; got ${kind(sent)}: nothing changed.`);
  else for (const [name, value] of Object.entries(sent)) {
    const key = name.trim();
    if (key === '') notes.push('places holds an empty key: skipped.');
    else if (value === null) {
      if (map.delete(key)) removed++;
      else notes.push(`places["${key}"] is not held: nothing removed.`);
    } else if (typeof value !== 'string') notes.push(`places["${key}"] must be a text or null; got ${kind(value)}: skipped.`);
    else if (value.trim() === '') notes.push(`places["${key}"] is blank: skipped.`);
    else if (map.get(key) !== value) map.set(key, value), set++;
  }
  const said = [...(set > 0 ? [`${set} set`] : []), ...(removed > 0 ? [`${removed} removed`] : [])].join(', ');
  return { ...(map.size > 0 ? { places: Object.fromEntries(map) } : {}), lines: said === '' ? [] : [`Places: ${said}`], notes, changed: said !== '' };
}

/** The places as a wake shows them, one line each. */
export const placeLines = (places: Record<string, string> | undefined): string[] => Object.entries(places ?? {}).map(([key, place]) => `- ${key}: ${place}`.replace(/\s*\n\s*/g, ' '));

/** The frontier's size: the characters of every live item, place and next; the live items, and each list's items and characters, the places as one list more when any is held. */
export type FrontierSize = { chars: number; items: number; lists: { name: ListName | 'places'; items: number; chars: number }[] };

export function frontierSize(held: Held): FrontierSize {
  const lists: FrontierSize['lists'] = LISTS.map((name) => ({ name, items: held.lists[name].items.length, chars: held.lists[name].items.reduce((sum, item) => sum + item.text.length, 0) }));
  const places = Object.entries(held.places ?? {});
  if (places.length > 0) lists.push({ name: 'places', items: places.length, chars: places.reduce((sum, [key, place]) => sum + key.length + place.length, 0) });
  const chars = lists.reduce((sum, l) => sum + l.chars, 0) + (held.next?.length ?? 0);
  return { chars, items: lists.reduce((sum, l) => sum + l.items, 0), lists };
}

/** A count as text, thousands grouped: `9,321`. */
export const num = (n: number): string => n.toLocaleString('en-US');

/** The result's size line, lists with items only, and over `warnAt` characters with no list item but goals, the line asking for shorter goals and next. A frontier whose lists hold items is asked nothing: an item folded into another loses what told it apart (which row, which test), and the model then reports from the fold. No automatic cut. */
export function sizeLines(size: FrontierSize, warnAt: number): string[] {
  const filled = size.lists.filter((l) => l.items > 0);
  const lines = [`Frontier: ${num(size.chars)} characters in ${size.items} items${filled.length === 0 ? '' : ` (${filled.map((l) => `${l.name} ${l.items}`).join(', ')})`}`];
  if (size.chars > warnAt && filled.every((l) => l.name === 'goals')) lines.push(shorterLine(num(size.chars), num(warnAt)));
  return lines;
}
