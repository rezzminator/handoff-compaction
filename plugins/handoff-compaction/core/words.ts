// The sentences a model reads that are the same in both engines: a call's result lines, the wake's headings and the
// note on unchanged items. A sentence only one engine says stays in that engine's adapter.

/** The most characters of an item that left a result line shows: enough to recognise it. */
export const LEFT_SHOWN_CHARS = 80;

/** An item that left, as a result line shows it: on one line, cut at LEFT_SHOWN_CHARS with `…`. */
export const leftShown = (text: string): string => (text.length <= LEFT_SHOWN_CHARS ? text : `${text.slice(0, LEFT_SHOWN_CHARS).trimEnd()}…`).replace(/\s+/g, ' ');

/** `at`: where in the frontier, `orders`, `T1 todo`. */
export const addedLine = (at: string, ids: readonly number[]): string => `Added to ${at}: ${ids.map((id) => `[${id}]`).join(', ')}`;
export const removedLine = (at: string, id: number, text: string): string => `Removed from ${at}: [${id}] ${text}`;
export const removedManyLine = (at: string, ids: readonly number[]): string => `Removed from ${at}: ${ids.map((id) => `[${id}]`).join(', ')}`;
export const editedLine = (at: string, id: number, was?: string): string => `Edited in ${at}: [${id}]${was === undefined ? '' : `, was: ${was}`}`;
export const tickedLine = (at: string, ids: readonly number[]): string => `Ticked off in ${at}: ${ids.map((id) => `[${id}]`).join(', ')}`;
export const movedLine = (at: string, ids: readonly number[]): string => `Moved to ${at}: ${ids.map((id) => `[${id}]`).join(', ')}`;
export const openedLine = (at: string, name: string): string => `Opened ${at} ${name}`;
export const closedLine = (at: string, name: string, text: string): string => `Closed ${at} ${name}: ${text.replace(/\.$/, '')}. Remove or edit each order given only for it.`;
export const droppedLine = (at: string, name: string): string => `Removed from closed: ${at} ${name}`;
export const NEXT_LINES = { add: 'next set', edit: 'next replaced', remove: 'next removed' } as const;
export const nextKeptLine = (next: string): string => `next kept: ${next}`;

export const NO_RESULT = '(no result given)';
/** What a finished thread leaves, folded by code: each goal with what came of it, then the rulings that hold beyond it. */
export const foldedText = (goals: readonly string[], rulings: readonly string[]): string => [goals.join('; '), ...(rulings.length === 0 ? [] : [`Rulings: ${rulings.join('; ')}`])].join('. ').replace(/\s*\n\s*/g, ' ');

/** Notes on a change that had nothing to act on, or could not be read. */
export const notLiveNote = (ref: number | string): string => `[${ref}] is not a live item: skipped.`;
export const alreadyNote = (id: number): string => `Skipped: already [${id}].`;
export const notStepNote = (id: number): string => `[${id}] is not a live step: added last.`;
/** On a rewrite that would only have lost what is held. */
export const REWRITE_EMPTY_NOTE = 'rewrite held no item: your frontier stays, changed only as the lines here say.';
export const underNoListNote = (line: string): string => `"${leftShown(line)}" is not under a list: skipped.`;
export const notChangeNote = (at: string, line: string): string => `${at} "${leftShown(line)}" is not a change: skipped.`;
export const noKindNote = (line: string): string => `"${leftShown(line)}" is not under a list of its thread: added to known.`;

/** The orders' wake heading. */
export const ORDERS_HEADING = '## Standing orders — each binds until the user lifts it or the goal it was given for is closed';
/** The wake's sections of recorded facts and carried texts. */
export const FILES_HEADING = '## Files touched, newest first (R read, E edited, W written)';
export const CARRIED_HEADING = '## Files you asked to carry';
export const NOT_CARRIED_HEADING = '## Files not carried';
export const SKILLS_HEADING = '## Skills in force, as loaded';
/** What a wake says once, after lists that show a tag. */
export const UNCHANGED_NOTE = 'An item tagged [N rounds unchanged] has passed N compactions with no change: keep it only while it is still true and still needed, and a standing order while it binds.';
/** What a wake says once, while it shows a finished step a compaction cut. */
export const restNote = (path: string): string => `The rest of a done item that ends in … is in ${path}.`;
