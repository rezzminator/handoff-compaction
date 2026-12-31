// Claude Code's own words of the goals frontier (goals.ts, lists.ts): the notes a call's goals give, the wake's goal
// line, the waits state, what a notice adds for a sub-agent and the prompts block of a call's result. The words omp
// says too are core/'s (words.ts, tool.ts, notice.ts). Wording only, no logic.

import { waitsOn } from '../core/items';

/** A goal's wake line. */
export const goalHeading = (id: number, text: string): string => `[${id}] ${text}`;
/** A step's waits as the wake prints it: the state of the agent it names, or the user. */
export const waitsShown = (waits: string, state?: string): string =>
  waits.trim().toLowerCase() === 'user' ? ' (waiting on the user)' : waitsOn(waits, state);
/** The state of an agent the agent list no longer holds, and of one when the list could not be read. */
export const WAITS_GONE = 'gone, not in the agent list';
export const WAITS_UNKNOWN = 'state unknown, the agent list could not be read';

/** The notes a call's goals can give; none refuses the call. */
export const goalNotes = {
  notField: (at: string, key: string, fields: string): string => `${at}.${key} is not ${fields}: ignored.`,
  addOnly: (at: string, key: string): string => `${at}.${key} is for add only: ignored.`,
  onlyFor: (at: string, key: string, list: string): string => `${at}.${key} is for ${list} only: ignored.`,
  badTitle: (at: string, kind: string): string => `${at}.title must be a text; got ${kind}: ignored.`,
  badWaits: (at: string, kind: string): string => `${at}.waits must be a text; got ${kind}: ignored.`,
  noClose: (at: string): string => `${at}: only goals close: ignored.`,
  goalsRemove: (at: string): string => `${at}: a goal leaves only by close, with its result: nothing removed.`,
  badClose: (at: string, kind: string): string => `${at} must be {id, result}; got ${kind}: skipped.`,
  notOpen: (at: string, id: number): string => `${at}: [${id}] is not an open goal: skipped.`,
  noResult: (at: string): string => `${at}.result is missing: closed with no result.`,
  objective: (taken: string): string => `objective is no field now: ${taken}. Send goals.`,
};
/** How an objective a call still sent was taken. */
export const OBJECTIVE_TAKEN = { edited: (id: number): string => `taken as an edit of goal [${id}]`, added: 'taken as a new goal' } as const;

/** What a sub-agent's notice adds to a first frontier's words: its next wake carries the frontier in its brief's place. */
export const FIRST_FRONTIER_BRIEF = ', the rules of your brief that still bind in orders, in its words';

/** A mechanical wake's words when no frontier was written. */
export const NO_FRONTIER_WRITTEN = 'No goal or next step was written.';

/** The result's line over the size threshold with no list item but goals. */
export const shorterLine = (chars: string, warnAt: string): string => `Frontier is ${chars} characters, over ${warnAt}: in your next handoff_compaction call send shorter goals and next.`;

/** A prompts block's line saying older ones are not shown, and the heading and closing of the one a call's result ends on. */
export const promptsOlder = (n: number): string => `(${n} older not shown)`;
export const promptsResultHeading = (n: number): string => `The user's messages since your previous frontier call (${n}):`;
export const PROMPTS_RESULT_CLOSING = 'Is each one\'s outcome in the frontier you just sent? One that is missing goes in your next frontier call.';
