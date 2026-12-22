// Every model-facing word of the goals frontier (goals.ts, lists.ts): the goals field and the list fields' operation
// descriptions of both tools, the result lines a call's goals give, the wake's headings, the waits
// state, the orders heading and the notice's words on a first frontier. Wording only, no logic: a lab tunes the goals
// frontier by swapping this one file whole (scripts/bench/wording.mjs).

import type { ListName } from './lists';

/** The handoff_compaction goals field. */
export const GOALS_DESCRIPTION =
  'The separate pieces of work the user asked for, each a short name. A new ask is a new goal, added, never written over another. What a goal needs done, its values and how far along it is live in remaining, decisions and done alone, each such item naming its goal in its own words while more than one is open. Work the user calls finished or dropped is closed with its result that moment, and every item only it needed is removed or edited in the same call.';
export const GOALS_ADD = 'New goals, a short name each: ["Handbook headings", "Price increase"]; the result numbers each.';
export const GOALS_CLOSE = 'Finished or dropped goals: [{"id": 2, "result": "merged as 4f2c, 41 tests pass, report in out/r.md"}]. The goal leaves and one done line keeps its result: put in it every value, name and path the user may ask for again.';

/** A list's add, as each list's field says it: an item with its title and text, in remaining with its place and waits too. A plain text is read as an item with no title (lists.ts `readChange`). */
const ADD_ITEMS = 'New items: [{"title": "two or three words", "text": "..."}].';
export const ADD_DESCRIPTION: Record<Exclude<ListName, 'goals'>, string> = {
  orders: ADD_ITEMS,
  decisions: ADD_ITEMS,
  done: ADD_ITEMS,
  remaining: 'New steps: [{"title": "two or three words", "text": "..."}]; a step may add "before": 4 and "waits": "agent id or name, or user".',
  blocked: ADD_ITEMS,
  findings: ADD_ITEMS,
};
export const REMOVE_DESCRIPTION = 'Numbers of items to drop: [2, 5].';
export const EDIT_DESCRIPTION = 'Replaces an item\'s text, title or waits: [{"id": 4, "text": "..."}].';

/** The orders field: what an order binds and who lifts it. */
export const ORDERS_DESCRIPTION =
  "Every rule of the user's that binds the rest of the work (a prohibition, a limit, a rule), in the user's words; several may share one item. An instruction for one part of the work is no order: it goes to remaining. A rule the user changes is edited. You lift a rule given only for a goal now closed; every other rule only the user lifts. A lifted rule leaves entirely, never kept as a LIFTED note: remove its item, or edit the item down to its other rules. Example: [2] reads 'Never push. Tests go in tests/. One CHANGELOG line per fix.' and the user drops the CHANGELOG rule. Wrong: {\"edit\": [{\"id\": 2, \"text\": \"Never push. Tests go in tests/. LIFTED: one CHANGELOG line per fix.\"}]}. Right: {\"edit\": [{\"id\": 2, \"text\": \"Never push. Tests go in tests/.\"}]}.";

/** The frontier_rewrite goals field, and its lists' items. */
export const REWRITE_GOALS_DESCRIPTION = 'The whole list, as plain texts: every open goal you hold, whole. Leave out only a finished or dropped one, its result in done.';
export const REWRITE_WAITS = ' A step may add "waits": an agent or user.';
export const REWRITE_TITLE = ' An item may be {"title": "two or three words naming it", "text": "..."}; one sent with the text it had keeps its title.';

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

/** A mechanical wake's words when no frontier was written. */
export const NO_FRONTIER_WRITTEN = 'No goal or next step was written.';

/** The result's line over the size threshold with no list item but goals. */
export const shorterLine = (chars: string, warnAt: string): string => `Frontier is ${chars} characters, over ${warnAt}: in your next handoff_compaction call send shorter goals and next.`;

/** The notice's block of the user's prompts since the party's last frontier call: the heading with their count, one line a prompt, the line saying older ones are not shown, the closing line. */
export const promptsHeading = (n: number): string => `The user's messages since your last frontier call (${n}):`;
export const promptLine = (text: string): string => `- "${text}"`;
export const promptsOlder = (n: number): string => `(${n} older not shown)`;
export const PROMPTS_CLOSING = "Each one's outcome lands in this call: a new goal, an edited item, a done line with its result, or a goal closed.";

export const promptsResultHeading = (n: number): string => `The user's messages since your previous frontier call (${n}):`;
export const PROMPTS_RESULT_CLOSING = 'Is each one\'s outcome in the frontier you just sent? One that is missing goes in your next frontier call.';
