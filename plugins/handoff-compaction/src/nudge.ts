import { FIRST_FRONTIER_ARGS, FIRST_FRONTIER_BRIEF, PROMPTS_CLOSING, PROMPTS_RESULT_CLOSING, promptLine, promptsHeading, promptsOlder, promptsResultHeading } from './goals-text';
import type { Parties, PartyState } from './parties';
import { DEFAULT_SUBAGENT, sizeTokens, type PartySizes } from './options';
import { storageDir } from './storage';
import { type Held, LISTS } from './lists';
import { REWRITE_NOTICE_ARGS } from './frontier-rewrite-text';

/** The tool's name as the installed copy registered it; a `-dev` copy's differs. */
export const DEFAULT_TOOL = 'mcp__handoff-compaction__handoff_compaction';

/** A token size for model-facing and screen text: thousands as `51k`, a million or more as `1M` or `1.5M`. */
export function k(tokens: number): string {
  const thousands = Math.round(tokens / 1000);
  return thousands < 1000 ? `${thousands}k` : `${Math.round(tokens / 100_000) / 10}M`;
}

/** Names as prose: `a`, `a and b`, `a, b and c`. */
export function andList(names: readonly string[]): string {
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** 0 below `start`, 1 at it, and one more per `every` tokens past it. */
export function nudgeLevel(tokens: number, start: number, every: number): number {
  if (tokens < start) return 0;
  return 1 + Math.floor((tokens - start) / Math.max(1, every));
}

/** What a nudge is timed by above a floor, in tokens: the room (the party's working room, else as much as its nudge start), the growth between nudges and the ceiling. */
export type NudgeMarks = { room: number; every: number; ceiling: number };

/**
 * The growth a party gets above a floor (its first reading ever, or its first after a compaction) before its next
 * nudge: its room, held to two `every` below its ceiling so a nudge still comes before the mechanical wake, and
 * never under one `every`.
 */
export function roomAbove(floor: number, { room, every, ceiling }: NudgeMarks): number {
  return Math.max(every, Math.min(room, ceiling - 2 * every - floor));
}

/** Whether a nudge at `tokens` is the party's last: the next one waits one `every` of growth, and that reaches the ceiling. */
export function lastNudge(tokens: number, every: number, ceiling: number): boolean {
  return tokens + every >= ceiling;
}

export type NudgeInput = {
  /** The party's last measured reading. */
  tokens: number;
  /** The registered `handoff_compaction` name; DEFAULT_TOOL when absent. */
  tool?: string;
  /** Main's first notices carry the finish rule, a sub-agent's when it may skip; main when absent. */
  party?: 'main' | 'subagent';
  /** The count of nudges the party has received since its last compaction, this one included; 1 when absent. */
  notice?: number;
  /** No later nudge comes before the ceiling (`lastNudge`). */
  last?: boolean;
  /** The party's storage folder, absolute; absent when the run keeps no files. */
  storage?: string;
  /** The party holds a frontier already (`holds`): the notice asks for what changed, else for a first frontier; false when absent. */
  held?: boolean;
  /** The party's ceiling in tokens; the last notice names it, others never. */
  ceiling?: number;
  /** The size the party's notices say its context stays under (`mostContext`); the shipped one when absent. */
  most?: number;
  /** The party's frontier is over-sized (frontier-rewrite.ts `oversized`): the call is asked for whole (`REWRITE_NOTICE_ARGS`); false when absent. */
  rewrite?: boolean;
};

/** What a frontier call sends, the same words in every notice of a cycle: a party holding a frontier its changes, one holding none its first, a sub-agent's with its brief's rules; then the party's storage folder when it has one. What goes where is the base prompt's (base-prompt.ts). */
const args = (party: 'main' | 'subagent', held: boolean, storage?: string, rewrite = false): string =>
  `${rewrite ? REWRITE_NOTICE_ARGS : held ? 'with only what changed since your last frontier' : `${FIRST_FRONTIER_ARGS}${party === 'main' ? '' : FIRST_FRONTIER_BRIEF}`}${storage === undefined ? '' : `; your storage folder is ${storage}/`}`;

/** The first two notices close on the only case a party may answer otherwise: its very next message ends the work. Later notices carry none. */
const FINISH_RULE = { main: 'If your very next message is the final reply, pass it in the call as reply.', subagent: 'Only if your very next message is the final report, send that instead.' };

/** A notice's words by its count, each firmer than the one before: the first lets the party pick the moment within the step in hand, and says how small a step is; each later one is the order itself. `most` is the size the notices say the context stays under. Every sentence was tried live: change none unmeasured. */
function nudgeBody(notice: number, size: string, most: string, call: string): string {
  const open = 'what is unfinished goes in remaining, and you go on from it right after';
  switch (notice) {
    case 1: return `context ${size}. A context here stays under ${most}. Compact at the end of the step in hand, which is the one edit or check you are in the middle of, never the whole piece of work: then, before you read or start anything else, call ${call}. The work need not be finished: ${open}.`;
    case 2: return `context ${size}, of ${most} at most, and one notice unanswered. Your next call is ${call}. Finish nothing first: ${open}.`;
    case 3: return `context ${size}, of ${most} at most, and 2 notices unanswered. Before any other call or text, call ${call}. That only a few calls are left, or that there is still room, is no reason to wait: ${open}.`;
    default: return `context ${size}, of ${most} at most, and ${notice - 1} notices unanswered. Stop where you are, finished or not, and call ${call}, and nothing else: all other work waits for the wake.`;
  }
}

/** How many nudge steps past the nudge start the size every notice names lies. */
const MOST_STEPS = 5;
/** The nudge start and the steps past it that reach the size notices name, from the shipped sizes: 250k. */
const DEFAULT_MOST = configuredMost([DEFAULT_SUBAGENT]);

/**
 * The most a party's context may reach, as its notices, its context-size line and, in its configured form, the base prompt
 * name it: MOST_STEPS steps past its nudge start, never above its ceiling, and no wake moves it. A party whose first
 * line or notice since its last compaction comes past that (a wake that landed high) is told one step past that reading,
 * so no notice opens on a limit already passed; that step stops at the ceiling while the reading is under it.
 */
export function mostContext(party: Pick<PartyState, 'limitFrom'>, { start, every, ceiling }: Pick<NoticeMarks, 'start' | 'every' | 'ceiling'>, tokens: number): number {
  party.limitFrom ??= tokens;
  const most = Math.min(start + MOST_STEPS * every, ceiling);
  return party.limitFrom <= most ? most : party.limitFrom < ceiling ? Math.min(party.limitFrom + every, ceiling) : party.limitFrom + every;
}

/** Where a call card's context number turns colour (call-row.ts): `warn` where a call compacts, `alarm` once no nudge is left before `most`. */
export type ContextLimit = { warn: number; alarm: number; most: number };
/** `party`'s limit at a reading of `tokens`, undefined with no reading or no marks; unlike `mostContext` it records nothing on the party. */
export function contextLimit(party: Parameters<typeof compactsFrom>[0] & Pick<PartyState, 'limitFrom'>, marks: NoticeMarks | undefined, tokens: number | undefined): ContextLimit | undefined {
  if (marks === undefined || tokens === undefined) return undefined;
  const most = mostContext({ limitFrom: party.limitFrom }, marks, tokens);
  return { warn: compactsFrom(party, marks, tokens), alarm: most - marks.every, most };
}

/**
 * `mostContext` as the options alone give it, for the base prompt, the same bytes for every party: the smallest of the
 * parties'. A percentage with no configured max context says nothing before a window is known and is left out; with none
 * left, the shipped one.
 */
export function configuredMost(parties: readonly (PartySizes & { maxContext?: number })[]): number {
  const known = parties.flatMap(({ nudgeStart, nudgeEvery, ceiling, maxContext }) => {
    if (maxContext === undefined && !('tokens' in nudgeStart && 'tokens' in nudgeEvery)) return [];
    const of = maxContext ?? 0, top = 'tokens' in ceiling || maxContext !== undefined ? sizeTokens(ceiling, of) : Number.POSITIVE_INFINITY;
    return [Math.min(sizeTokens(nudgeStart, of) + MOST_STEPS * sizeTokens(nudgeEvery, of), top)];
  });
  return known.length === 0 ? DEFAULT_MOST : Math.min(...known);
}

/** The suffix of every notice: the only case the call may be skipped. */
const missingTool = (tool: string): string => `Only if ${tool} is missing from your tools, carry on without it.`;

/**
 * What the model reads after a tool result once its context passes a nudge point: its size and a call for a frontier,
 * worded by how many notices the party has had since its last compaction, so no two read alike and each is firmer
 * than the one before. The last one before the ceiling says what the plugin does next and alone names the
 * ceiling; none names the window or shows a list: a party holding a frontier still has its wake's numbered lists in its context.
 */
export function nudgeText({ tokens, tool = DEFAULT_TOOL, party = 'main', notice = 1, last = false, storage, held = false, ceiling, rewrite = false, most = DEFAULT_MOST }: NudgeInput): string {
  const size = k(tokens), call = `${tool} ${args(party, held, storage, rewrite)}`, count = Math.max(1, Math.floor(notice));
  const said = last
    ? `context ${size}${ceiling === undefined ? '' : `, the plugin's limit ${k(ceiling)}`}. Last notice: call ${tool} now, before your next reply or tool call; a reply you have ready goes in it as reply. Without it the plugin compacts this context itself${ceiling === undefined ? '' : ` at ${k(ceiling)}`}, with no frontier from you: you wake on its recorded facts alone, and every finding, edit and open question you have not stored is gone. Send it ${args(party, held, storage, rewrite)}.`
    : [nudgeBody(count, size, k(most), call), ...(count > 2 ? [] : [FINISH_RULE[party]])].join(' ');
  return `handoff-compaction: ${said} ${missingTool(tool)}`;
}

/** The most prompts a notice lists, and the longest one it shows whole. */
export const PROMPTS_LISTED = 12, PROMPT_CHARS = 300;

/** The lines of a prompts block, none with no prompt: the heading, "older not shown" when more than PROMPTS_LISTED, the newest PROMPTS_LISTED oldest first each cut to PROMPT_CHARS, the closing. */
function promptsBlock(prompts: readonly string[], heading: (n: number) => string, closing: string): string[] {
  if (prompts.length === 0) return [];
  const shown = prompts.slice(-PROMPTS_LISTED), older = prompts.length - shown.length;
  const cut = (p: string): string => (p.length > PROMPT_CHARS ? `${p.slice(0, PROMPT_CHARS - 1)}…` : p);
  return [heading(prompts.length), ...(older > 0 ? [promptsOlder(older)] : []), ...shown.map((p) => promptLine(cut(p))), closing];
}

/** The block that ends a held party's notice: its prompts since its last frontier call; the text alone when there are none. */
export function withPrompts(text: string, prompts: readonly string[]): string {
  const block = promptsBlock(prompts, promptsHeading, PROMPTS_CLOSING);
  return block.length === 0 ? text : [text, '', ...block].join('\n');
}

/** The lines (a blank one first) that end main's frontier call result: its prompts since the previous call no notice showed; none with no prompt. */
export const resultPrompts = (prompts: readonly string[]): string[] => (prompts.length === 0 ? [] : ['', ...promptsBlock(prompts, promptsResultHeading, PROMPTS_RESULT_CLOSING)]);

/** Whether a party holds a frontier: any live item or a next. */
export const holds = (held: Held | undefined): boolean => held !== undefined && (held.next !== undefined || LISTS.some((name) => held.lists[name].items.length > 0));

/**
 * The marks a notice is decided by, in tokens (window.ts `Marks`): the context at which the party's nudges start,
 * the room after each wake as large; `room`, only when the user set one, the working room above the party's floor
 * at which they start instead, after a wake too. Only main has a finish start.
 */
export type NoticeMarks = { start: number; every: number; ceiling: number; room?: number; finish?: number };

/**
 * A configured start (a nudge start, main's finish start) as a party goes by it: itself, unless it lies above two
 * `every` below the ceiling (a start sized for a larger window); then it is held there as a working room is
 * (`roomAbove`), never under one `every` past the floor, so nudges still come before the mechanical wake, a floor within one `every` of the ceiling excepted.
 */
function heldStart(start: number, floor: number, { every, ceiling }: NoticeMarks): number {
  return start <= ceiling - 2 * every ? start : floor + roomAbove(floor, { room: start - floor, every, ceiling });
}

/** The context at which a party's nudges start: its nudge start (`heldStart`); with a working room set, that room (`roomAbove`) above its floor instead. */
export function nudgeStart(floor: number, marks: NoticeMarks): number {
  return marks.room === undefined ? heldStart(marks.start, floor, marks) : floor + roomAbove(floor, { room: marks.room, every: marks.every, ceiling: marks.ceiling });
}

/**
 * The context from which a party's call compacts, and where its nudges and its context-size line start: its nudge start
 * (both starts as `heldStart` holds them under a low ceiling),
 * or after a wake one `every` past the size the wake landed at when that is larger; with a working room set, its room
 * (`roomAbove`) above its floor instead, and again above the size a wake settled at. For main its finish start when that
 * is lower, never under one `every` past its floor, as a compaction sooner frees next to nothing. A party with no floor
 * yet is at its floor (`tokens`). After a mechanical wake, or one that landed above the context it replaced (`inflated`),
 * the wake's size says nothing of what a compaction frees: the floor is then the smallest a lean wake measured
 * (`leanFloor`), and with none the plain nudge start. A mechanical wake that landed below what it replaced is lean too
 * (`settleWake`), so its size may be `leanFloor`; one that landed above it never is.
 */
export function compactsFrom({ held, wokeAt, inflated, leanFloor }: Pick<PartyState, 'held' | 'wokeAt' | 'inflated' | 'leanFloor'>, marks: NoticeMarks, tokens = 0): number {
  const { start, every, ceiling, room, finish } = marks, floor = inflated ? leanFloor : held?.floor, woke = inflated ? leanFloor : wokeAt;
  const after = woke === undefined ? 0 : room === undefined ? woke + every : woke + roomAbove(woke, { room, every, ceiling });
  const nudge = inflated && leanFloor === undefined ? heldStart(start, 0, marks) : Math.max(nudgeStart(floor ?? tokens, marks), after);
  return finish === undefined ? nudge : Math.min(nudge, Math.max(heldStart(finish, 0, marks), floor === undefined ? 0 : floor + every));
}

/** The size main's last compaction left, a wake's or Claude Code's own summary's, else its floor; undefined before a reading measures it. */
export const compactedSize = ({ held, compactedAt }: Pick<PartyState, 'held' | 'compactedAt'>): number | undefined => (compactedAt === undefined ? held?.floor : compactedAt === 'next' ? undefined : compactedAt);

/** The most of its ceiling main's nudge start counts for as room past its last compaction: a quarter, so a ceiling set low on a large window, under a start sized by that window, still holds. */
const ROOM_OF_CEILING = 1 / 4;

/**
 * The context at which main with no frontier is compacted: its ceiling, or its room (a set working room, else as much as
 * its nudge start, held to ROOM_OF_CEILING) past the size its last compaction left when that is higher, so each
 * compaction frees at least that room and a chat whose fixed context reaches the ceiling is not compacted at every ask.
 * Never past its `window`: a context that fills it fits no further request, so holding the ask would only fail one.
 */
export function compactionPoint(party: Pick<PartyState, 'held' | 'compactedAt'>, marks: NoticeMarks, window = Number.POSITIVE_INFINITY): number {
  const size = compactedSize(party);
  return size === undefined ? marks.ceiling : Math.max(marks.ceiling, Math.min(size + compactionRoom(marks), window));
}
/** The growth past its last compaction `compactionPoint` gives main. */
export const compactionRoom = (marks: Pick<NoticeMarks, 'room' | 'start' | 'ceiling'>): number => marks.room ?? Math.min(marks.start, Math.round(marks.ceiling * ROOM_OF_CEILING));

/**
 * Whether a handoff_compaction call from the party compacts at its reading (`tokens`), by the marks its notices go
 * by (`Parties.compacts`). A party with no marks is sent no notice and is not judged; an ignored model's call never gets here (`ignoredCall`). A sub-agent spawned as one of `always` (`HANDOFF_COMPACTION_SUBAGENT_CALL_COMPACTS`: agent types
 * whose definition picks the moment to shed) compacts at any size.
 */
export function callCompacts(parties: Parties, key: string, tokens: number | undefined, marks: NoticeMarks | undefined, always: readonly string[]): boolean {
  return parties.compacts(key, tokens, marks === undefined ? undefined : compactsFrom(parties.get(key), marks, tokens), parties.typed(key, always));
}

/**
 * The line that ends a tool result, before any nudge, from where a call compacts on (`callCompacts`): the party's
 * context and the most it may reach (`mostContext`), each time it reached a new whole percent of its max context,
 * recorded as shown; it starts over with a compaction. Undefined when none is due, and always for an ignored party.
 */
export function contextSizeLine(parties: Parties, key: string, tokens: number | undefined, marks: (NoticeMarks & { maxContext: number }) | undefined, ignore: readonly string[], always: readonly string[]): string | undefined {
  if (tokens === undefined || marks === undefined || parties.ignored(key, ignore) !== undefined || !callCompacts(parties, key, tokens, marks, always)) return undefined;
  const party = parties.get(key), percent = Math.floor((tokens / marks.maxContext) * 100);
  if (percent <= (party.percentShown ?? -1)) return undefined;
  party.percentShown = percent;
  return `[Context-size: ${k(tokens)} of ${k(mostContext(party, marks, tokens))}]`;
}

export type Notice = {
  /** The party's nudge level at its reading; 0 with no reading or no marks. */
  level: number;
  /** Why no nudge goes out; absent when one does. */
  withheld?: 'no-reading' | 'window-unknown' | 'below-start' | 'ignored-model' | 'not-due';
  /** The nudge that goes out: its decision row and the text the tool result carries. Absent when nothing does. */
  sent?: { row: Record<string, unknown>; text: string; /** The nudge goes to main holding a frontier outside the rewrite case: the caller ends `text` with its prompts since the last frontier call (`withPrompts`). */ prompts?: true };
};

/**
 * What a tool result carries for the party at its reading (`tokens`), recorded on the party as sent. From where a
 * call compacts on (`compactsFrom`) with nothing stored, the nudge, then one each `every` past the last, worded by its
 * count since the party's last compaction, the last one before the ceiling as the last notice; none to an ignored model.
 */
export function noticeFor(parties: Parties, key: string, tokens: number | undefined, marks: NoticeMarks | undefined, ignore: readonly string[], tool?: string): Notice {
  const rewrite = parties.get(key).oversized === true;
  if (tokens === undefined || marks === undefined) return { level: 0, withheld: tokens === undefined ? 'no-reading' : 'window-unknown' };
  const start = compactsFrom(parties.get(key), marks, tokens);
  const level = nudgeLevel(tokens, start, marks.every), ignored = parties.ignored(key, ignore) !== undefined;
  const withheld = !parties.compacts(key, tokens, start) ? 'below-start' : ignored ? 'ignored-model' : !parties.nudgeDue(key, tokens, marks.every) ? 'not-due' : undefined;
  if (withheld !== undefined) return { level, withheld };
  const { nudges: notice, files, held } = parties.get(key), last = lastNudge(tokens, marks.every, marks.ceiling);
  return { level, sent: { row: { event: 'nudge', party: key, level, notice, last, tokens, start, every: marks.every }, ...(key === 'main' && holds(held) && !rewrite ? { prompts: true as const } : {}), text: nudgeText({ tokens, tool, party: key === 'main' ? 'main' : 'subagent', notice, last, held: holds(held), ceiling: marks.ceiling, most: mostContext(parties.get(key), marks, tokens), ...(rewrite ? { rewrite } : {}), ...(files !== undefined ? { storage: storageDir(files) } : {}) }) } };
}

/** A reading settles what the last wake's size says (`first` two readings after its install): mechanical, or above the context it replaced, it is `inflated`; a lean one's settled size is the floor later ones are judged by (`leanFloor`, the smallest). */
export function settleWake(state: PartyState, size: number, second: boolean): void {
  const woke = state.woke;
  if (woke === undefined) return;
  woke.above ||= woke.before !== undefined && size > woke.before;
  state.inflated = woke.above || (second && woke.mechanical);
  if (!second) return;
  if (!woke.above) state.leanFloor = Math.min(state.leanFloor ?? size, size);
  state.woke = undefined;
}

/** A state saved before wakes were judged: the party's last compaction left more than it replaced, by its card, so its size is not added to. */
export function judgeSavedWake(state: PartyState, cards: Iterable<{ before?: number; after?: number }>): void {
  const size = state.compactedAt;
  if (state.inflated === undefined && typeof size === 'number' && [...cards].some((c) => c.after === size && c.before !== undefined && c.before < size)) state.inflated = true;
}
