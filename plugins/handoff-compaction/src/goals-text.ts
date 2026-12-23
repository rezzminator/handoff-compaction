// The model-facing words of the goals frontier, its field descriptions excepted (frontier-schema.ts), (goals.ts, lists.ts): the result lines a call's goals give, the wake's headings, the waits
// state, the orders heading and the notice's words on a first frontier. Wording only, no logic: a lab tunes the goals
// frontier by swapping this one file whole (scripts/bench/wording.mjs).

/** A goal's wake line, and the goals' heading. */
export const goalHeading = (id: number, text: string): string => `[${id}] ${text}`;
export const GOALS_HEADING = '## Goals';
/** A step's waits as the wake prints it: the state of the agent it names, or the user. */
export const waitsShown = (waits: string, state?: string): string =>
  waits.trim().toLowerCase() === 'user' ? ' (waiting on the user)' : ` (waits on ${waits}${state === undefined ? '' : `: ${state}`})`;
/** The state of an agent the agent list no longer holds, and of one when the list could not be read. */
export const WAITS_GONE = 'gone, not in the agent list';
export const WAITS_UNKNOWN = 'state unknown, the agent list could not be read';

/** The result's line for one goal closed. */
export const closedLine = (id: number, text: string, result: string): string =>
  `Closed goal [${id}]: ${text} — ${result}. Remove or edit every item only it needed, and each order given only for it.`;
/** The done item a closed goal leaves. */
export const closedDone = (id: number, text: string, result: string): string => `Goal ${id} closed: ${text} — ${result}`;
export const NO_RESULT = '(no result given)';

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

/** The orders' wake heading. */
export const ORDERS_HEADING = '## Standing orders — each binds until the user lifts it or the goal it was given for is closed';

/** The notice's words on a first frontier. */
export const FIRST_FRONTIER_ARGS = 'with goals, next and what the rest of the work needs added to orders, decisions, done, remaining and findings';

/** What a sub-agent's notice adds to them: its next wake carries the frontier in its brief's place. */
export const FIRST_FRONTIER_BRIEF = ', the rules of your brief that still bind in orders, in its words';

/** A mechanical wake's words when no frontier was written. */
export const NO_FRONTIER_WRITTEN = 'No goal or next step was written.';

/** The result's line over the size threshold with no list item but goals. */
export const shorterLine = (chars: string, warnAt: string): string => `Frontier is ${chars} characters, over ${warnAt}: in your next handoff_compaction call send shorter goals and next.`;

/** The notice's block of the user's prompts since the party's last frontier call: the heading with their count, one line a prompt, the line saying older ones are not shown, the closing line. */
export const promptsHeading = (n: number): string => `The user's messages since your last frontier call (${n}):`;
export const promptLine = (text: string): string => `- "${text}"`;
export const promptsOlder = (n: number): string => `(${n} older not shown)`;
export const PROMPTS_CLOSING = "Each one's outcome goes in this call.";

export const promptsResultHeading = (n: number): string => `The user's messages since your previous frontier call (${n}):`;
export const PROMPTS_RESULT_CLOSING = 'Is each one\'s outcome in the frontier you just sent? One that is missing goes in your next frontier call.';
