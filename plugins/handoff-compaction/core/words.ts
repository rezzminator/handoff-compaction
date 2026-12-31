// The sentences a model reads that are the same in both engines: a call's result lines, the wake's headings and the
// note on unchanged items. A sentence only one engine says stays in that engine's adapter.

/** The most characters of an item that left a result line shows: enough to recognise it. */
export const LEFT_SHOWN_CHARS = 80;

/** An item that left, as a result line shows it: on one line, cut at LEFT_SHOWN_CHARS with `…`. */
export const leftShown = (text: string): string => (text.length <= LEFT_SHOWN_CHARS ? text : `${text.slice(0, LEFT_SHOWN_CHARS).trimEnd()}…`).replace(/\s+/g, ' ');

export const addedLine = (list: string, ids: readonly number[]): string => `Added to ${list}: ${ids.map((id) => `[${id}]`).join(', ')}`;
export const removedLine = (list: string, id: number, text: string): string => `Removed from ${list}: [${id}] ${text}`;
export const editedLine = (list: string, id: number, was?: string): string => `Edited in ${list}: [${id}]${was === undefined ? '' : `, was: ${was}`}`;
export const skippedLine = (list: string, id: number): string => `Skipped in ${list}: already [${id}]`;
export const closedLine = (id: number, text: string, result: string): string =>
  `Closed goal [${id}]: ${text} — ${result}. Remove or edit every item only it needed, and each order given only for it.`;
/** The done item a closed goal leaves. */
export const closedItem = (id: number, text: string, result: string): string => `Goal ${id} closed: ${text} — ${result}`;
export const NO_RESULT = '(no result given)';
export const placedLine = (set: number, removed: number): string => `Places: ${[...(set > 0 ? [`${set} set`] : []), ...(removed > 0 ? [`${removed} removed`] : [])].join(', ')}`;
export const nextKeptLine = (next: string): string => `next kept: ${next}`;

/** Notes on a change that had nothing to act on; `at` is its place in the call. */
export const notLiveNote = (at: string, id: number | string): string => `${at}: [${id}] is not a live item: skipped.`;
export const alsoRemovedNote = (at: string, id: number): string => `${at}: [${id}] is also removed: removed.`;
export const sameNote = (at: string, id: number): string => `${at}: [${id}] already reads so: unchanged.`;
export const addedLastNote = (at: string, id: number): string => `${at}.before: [${id}] is not a live step: added last.`;
/** On a rewrite that would only have lost what is held. */
export const REWRITE_EMPTY_NOTE = 'rewrite held no item: your frontier stays, changed only as the lines here say.';
export const placeNotHeldNote = (key: string): string => `places["${key}"] is not held: nothing removed.`;

/** Notes on a line of a call's `changes` that could not be read. */
export const underNoListNote = (line: string): string => `"${leftShown(line)}" is not under a list: skipped.`;
export const notPlaceLineNote = (line: string): string => `places "${leftShown(line)}" is not "key: place": skipped.`;
export const notChangeNote = (list: string, line: string): string => `${list} "${leftShown(line)}" is not a change: skipped.`;

/** The orders' wake heading. */
export const ORDERS_HEADING = '## Standing orders — each binds until the user lifts it or the goal it was given for is closed';
export const GOALS_HEADING = '## Goals';
/** The wake's sections of recorded facts and carried texts. */
export const FILES_HEADING = '## Files touched, newest first (R read, E edited, W written)';
export const CARRIED_HEADING = '## Files you asked to carry';
export const NOT_CARRIED_HEADING = '## Files not carried';
export const SKILLS_HEADING = '## Skills in force, as loaded';
/** What a wake says once, after lists that show a tag. */
export const UNCHANGED_NOTE = 'An item tagged [N rounds unchanged] has passed N compactions with no change: keep it only while it is still true and still needed, and a standing order while it binds.';
