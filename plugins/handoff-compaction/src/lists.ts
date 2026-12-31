// The Claude Code adapter's side of the frontier: what the plugin holds of one party, and how it words what the shared
// rules (core/frontier.ts) did: result lines, notes and the values that left a list. goals.ts closes goals and renders
// the frontier. Pure: the files that keep a party's lists are disk.ts's.
import { frontierSize as coreFrontierSize, holdsTask as coreHoldsTask, emptyLists, isObject, kind, LISTS, listApply as coreListApply, placesApply as corePlacesApply, readChange, type Close, type FrontierSize, type Item, type List, type ListName, type Lists, type PlaceWords, type Words } from '../core/frontier';
import { titled, UNCHANGED_TAG, unchangedTag } from '../core/items';
import { addedLine, editedLine, leftShown, nextKeptLine, placedLine, removedLine, skippedLine, UNCHANGED_NOTE } from '../core/words';
import type { ModelSwitch } from './model-switch';
import { goalNotes, shorterLine } from './goals-text';

/** The one text, replaced whole. */
export const TEXTS = ['next'] as const;
export type TextName = (typeof TEXTS)[number];

/** A value that left a list: removed, or replaced by an edit. */
export type Left = { id: number; text: string; left: 'removed' | 'edited' | 'closed'; added?: string };
/** One storage entry as the wake lists it (storage.ts). */
export type StorageEntry = { name: string; description: string };

/** Everything the plugin holds of one party's frontier. `rounds`: the compactions installed for the party while it held an item, absent is 0; each item's rounds unchanged are counted against it. `floor`: the party's context, in tokens as Claude Code reported it, at its first reading ever, or after its last compaction the larger of its first two readings, `settling` while only the first is in; a compaction that frees next to nothing is told by it (nudge.ts `compactsFrom`), and with a working room set the party's nudges start that room above it (nudge.ts `nudgeStart`). An item's `added` lives only in the files on disk: no text the plugin hands a model or draws on the user's card carries it. */
export type Held = { next?: string; lists: Lists; storage: StorageEntry[]; /** Where things are, by the key the model looked them up under; absent holds none. */ places?: Record<string, string>; rounds?: number; floor?: number; settling?: true; modelSwitch?: ModelSwitch };

export const emptyHeld = (): Held => ({ lists: emptyLists(), storage: [] });

/** What a wake says once, after lists that show a tag; '' when none of `shown` does. */
export const unchangedNote = (...shown: (string | undefined)[]): string =>
  shown.some((text) => text !== undefined && UNCHANGED_TAG.test(text)) ? ` ${UNCHANGED_NOTE}` : '';

/** How the plugin words what a change could not be read as, or had nothing to act on. */
export const WORDS: Words = {
  blankList: (list) => `${list} was blank: nothing changed.`,
  onlyOperation: (list, word) => `${list} was only the word "${word}", an operation with no item: nothing changed.`,
  takenAsAdd: (list, as) =>
    as === 'array' ? `${list} was an array, not {add, remove, edit}: taken as its adds.` : `${list} was ${as === 'text' ? 'a text' : 'one item'}, not {add, remove, edit}: taken as one added item.`,
  notList: (list, sent) => `${list} must be {add, remove, edit}; got ${kind(sent)}: nothing changed.`,
  notOperation: (list, key) => `${list}.${key} is not ${list === 'goals' ? 'add, edit or close' : 'add, remove or edit'}: ignored.`,
  notArray: (list, key, sent) => `${list}.${key} must be an array; got ${kind(sent)}: skipped.`,
  notField: (at, key, edit) => goalNotes.notField(at, key, edit ? 'id, title, text or waits' : 'title, text, before or waits'),
  addOnly: goalNotes.addOnly,
  onlyFor: goalNotes.onlyFor,
  badTitle: (at, sent) => goalNotes.badTitle(at, kind(sent)),
  badWaits: (at, sent) => goalNotes.badWaits(at, kind(sent)),
  addText: (at, sent) => `${at} ${typeof sent === 'string' ? 'is blank' : `must be a text; got ${kind(sent)}`}: skipped.`,
  beforeElsewhere: (at) => `${at}.before is for remaining only: added last.`,
  badBefore: (at, sent) => `${at}.before must be a step number; got ${kind(sent)}: added last.`,
  removeId: (at, sent) => `${at} must be an item number; got ${kind(sent)}: skipped.`,
  goalsRemove: goalNotes.goalsRemove,
  editShape: (at, sent) => `${at} must be {id, text}; got ${kind(sent)}: skipped.`,
  editId: (at, sent) => `${at}.id must be an item number; got ${kind(sent)}: skipped.`,
  editText: (at, sent) => `${at}.text ${typeof sent === 'string' ? 'is blank' : `must be a text; got ${kind(sent)}`}: skipped.`,
  noClose: goalNotes.noClose,
  badClose: (at, sent) => goalNotes.badClose(at, isObject(sent) ? `id ${kind(sent.id)}` : kind(sent)),
  notLive: (at, id) => `${at}: [${id}] is not a live item: skipped.`,
  alsoRemoved: (at, id) => `${at}: [${id}] is also removed: removed.`,
  same: (at, id) => `${at}: [${id}] already reads so: unchanged.`,
  addedLast: (at, id) => `${at}.before: [${id}] is not a live step: added last.`,
  notOpen: goalNotes.notOpen,
  noResult: goalNotes.noResult,
};

/** An item's value as it leaves, its `added` carried into its history line. */
export const leaving = (item: Item, left: Left['left']): Left => ({ id: item.id, text: item.text, left, ...(item.added !== undefined ? { added: item.added } : {}) });

export type ListCount = { added: number; removed: number; edited: number; skipped: number };
/** `closes`: the goals list's closes (goals.ts `closeGoals`). */
export type ListOutcome = { list: List; lines: string[]; notes: string[]; left: Left[]; count: ListCount; closes: Close[] };

/**
 * One call's change to one list (core/frontier.ts `readChange`, `listApply`), with the result's lines: what was added,
 * removed, edited (the old text shown where the text changed) and skipped; `left` holds each value replaced or removed.
 */
export function listApply(name: ListName, list: List, change: unknown, round = 0, addedAt?: string): ListOutcome {
  const read = readChange(name, change, WORDS);
  const applied = coreListApply(name, list, read, { round, addedAt, words: WORDS });
  const added: number[] = [], removed: string[] = [], edited: string[] = [], left: Left[] = [], gone: Left[] = [];
  for (const { op, id, old, new: now } of applied.changes) {
    if (op === 'add') added.push(id);
    else if (op === 'remove') gone.push(leaving(old!, 'removed')), removed.push(removedLine(name, id, leftShown(old!.text)));
    else if (old!.text === now!.text) edited.push(editedLine(name, id));
    else left.push(leaving(old!, 'edited')), edited.push(editedLine(name, id, leftShown(old!.text)));
  }
  const skipped = applied.skipped.map((id) => skippedLine(name, id));
  const lines = [...(added.length > 0 ? [addedLine(name, added)] : []), ...removed, ...edited, ...skipped];
  return { list: applied.list, lines, notes: applied.notes, left: [...left, ...gone], count: { added: added.length, removed: removed.length, edited: edited.length, skipped: skipped.length }, closes: read.closes };
}

export type TextOutcome = { text?: string; lines: string[]; notes: string[]; left?: string };

/** One call's `next`: a text replaces the stored one whole, the one replaced leaving; a text left out keeps it (`next` says so); anything but a non-blank text is one note and keeps it. */
export function textApply(name: TextName, held: string | undefined, sent: unknown): TextOutcome {
  const keep = held === undefined ? 'nothing stored' : 'kept';
  if (sent === undefined) return { ...(held !== undefined ? { text: held } : {}), lines: name === 'next' && held !== undefined ? [nextKeptLine(held)] : [], notes: [] };
  if (typeof sent !== 'string') return { ...(held !== undefined ? { text: held } : {}), lines: [], notes: [`${name} must be a text; got ${kind(sent)}: ${keep}.`] };
  if (sent.trim() === '') return { ...(held !== undefined ? { text: held } : {}), lines: [], notes: [`${name} was blank: ${keep}.`] };
  if (held === undefined) return { text: sent, lines: [`${name} set`], notes: [] };
  if (held === sent) return { text: sent, lines: [`${name} unchanged`], notes: [] };
  return { text: sent, lines: [`${name} replaced`], notes: [], left: held };
}

/** A list's live items as the wake shows them: each its title and text (`titled`), ending with the rounds it has passed unchanged of the party's `rounds` (`unchangedTag`). */
export const itemLines = (list: List, rounds = 0, waits?: (item: Item) => string): string[] => list.items.map((item) => `[${item.id}] ${titled(item.text, item.title)}${waits?.(item) ?? ''}${unchangedTag(rounds - (item.round ?? 0))}`);

/** `held` after one more installed compaction: a frontier holding any item has passed one more round; one holding no item counts nothing and is returned as it is. */
export function roundPassed(held: Held): Held {
  if (!LISTS.some((name) => held.lists[name].items.length > 0)) return held;
  return { ...held, rounds: (held.rounds ?? 0) + 1 };
}

/** What a held frontier lacks for a whole wake: a goal, never held yet (one closed is finished work, nothing missing), and next. */
export const missingOf = (held: Held): string[] => [...(held.lists.goals.items.length === 0 && held.lists.goals.next_id === 1 ? ['goals'] : []), ...(held.next === undefined ? ['next'] : [])];

/** Whether a party's frontier holds its task by itself (core `holdsTask`): a sub-agent's wake then leaves its brief out (wake.ts `renderFacts`); without either, nothing else holds the task. */
export const holdsTask = (held: Held | undefined): boolean => held !== undefined && coreHoldsTask(held.lists, held.next);

/** What one call's `places` did: the map after it (absent: empty), its result lines and notes, and whether it changed. */
export type PlacesOutcome = { places?: Record<string, string>; lines: string[]; notes: string[]; changed: boolean };

const PLACE_WORDS: PlaceWords = {
  notPlaces: (sent) => `places must be an object of {key: place}; got ${kind(sent)}: nothing changed.`,
  emptyKey: () => 'places holds an empty key: skipped.',
  notHeld: (key) => `places["${key}"] is not held: nothing removed.`,
  notPlace: (key, sent) => `places["${key}"] ${typeof sent !== 'string' ? `must be a text or null; got ${kind(sent)}` : 'is blank'}: skipped.`,
};

/** One call's `places` on the held map (core `placesApply`), with its result line. */
export function placesApply(held: Record<string, string> | undefined, sent: unknown): PlacesOutcome {
  const { places, changes, notes } = corePlacesApply(held ?? {}, sent, PLACE_WORDS);
  const removed = changes.filter((c) => c.op === 'remove').length, set = changes.length - removed;
  return { ...(Object.keys(places).length > 0 ? { places } : {}), lines: changes.length === 0 ? [] : [placedLine(set, removed)], notes, changed: changes.length > 0 };
}

/** The size of what a party holds (core `frontierSize`). */
export const frontierSize = (held: Held): FrontierSize => coreFrontierSize(held.lists, held.places ?? {}, held.next);

/** A count as text, thousands grouped: `9,321`. */
export const num = (n: number): string => n.toLocaleString('en-US');

/** The result's size line, lists with items only, and over `warnAt` characters with no list item but goals, the line asking for shorter goals and next. A frontier whose lists hold items is asked nothing: an item folded into another loses what told it apart (which row, which test), and the model then reports from the fold. No automatic cut. */
export function sizeLines(size: FrontierSize, warnAt: number): string[] {
  const filled = size.lists.filter((l) => l.items > 0);
  const lines = [`Frontier: ${num(size.chars)} characters in ${size.items} items${filled.length === 0 ? '' : ` (${filled.map((l) => `${l.name} ${l.items}`).join(', ')})`}`];
  if (size.chars > warnAt && filled.every((l) => l.name === 'goals')) lines.push(shorterLine(num(size.chars), num(warnAt)));
  return lines;
}
