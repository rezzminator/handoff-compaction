// Claude Code's own words of the frontier: the waits state, what a notice adds for a sub-agent and the prompts block of
// a call's result. The words omp says too are core/'s (words.ts, tool.ts, notice.ts). Wording only, no logic.

import { waitsOn } from '../core/items';

/** A step's waits as the wake prints it: the state of the agent it names, or the user. */
export const waitsShown = (waits: string, state?: string): string =>
  waits.trim().toLowerCase() === 'user' ? ' (waiting on the user)' : waitsOn(waits, state);
/** The state of an agent the agent list no longer holds, and of one when the list could not be read. */
export const WAITS_GONE = 'gone, not in the agent list';
export const WAITS_UNKNOWN = 'state unknown, the agent list could not be read';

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
