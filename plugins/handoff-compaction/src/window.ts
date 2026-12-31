import { everyOf, sizesFor, startBelow } from '../core/sizes';
import { tokensOf, type WakeMessage } from './kept';
import { compactionRoom, k } from './nudge';
import { sizeTokens, type PartySizes, type Size } from './options';

/** `$.session.usage({ breakdown: 'summary' })`'s breakdown, the fields the ask point is read from. */
export type UsageBreakdown = { autoCompactThreshold?: number; rawMaxTokens?: number; autocompactSource?: string; /** /context's rows; the after-size estimate reads them (`afterEstimate`). */ categories?: readonly { id?: string; kind?: string; tokens?: number }[] };

/** Where the ask point came from, and what Claude Code left out when it is not its auto-compact threshold. */
export type AskPoint = { tokens: number; source: 'autoCompactThreshold' | 'rawMaxTokens' | 'window'; missing?: 'breakdown' | 'autoCompactThreshold' };

const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

/**
 * The context at which Claude Code asks to compact a loop: the breakdown's `autoCompactThreshold`. Absent (auto-compaction
 * off) or with no breakdown at all, the compaction window `rawMaxTokens`, else main's `context.window`; `missing` names what was absent.
 * Undefined while not even a window was reported.
 */
export function askPointOf(breakdown: UsageBreakdown | undefined, window: number | undefined): AskPoint | undefined {
  if (breakdown !== undefined && positive(breakdown.autoCompactThreshold)) return { tokens: breakdown.autoCompactThreshold, source: 'autoCompactThreshold' };
  const missing = breakdown === undefined ? 'breakdown' : 'autoCompactThreshold';
  if (breakdown !== undefined && positive(breakdown.rawMaxTokens)) return { tokens: breakdown.rawMaxTokens, source: 'rawMaxTokens', missing };
  return positive(window) ? { tokens: window, source: 'window', missing } : undefined;
}

/** The ignore-list entry a model id matches, case-insensitive substring; undefined when none does or the model is not known. */
export function ignoredBy(model: string | undefined, list: readonly string[]): string | undefined {
  if (model === undefined) return undefined;
  const id = model.toLowerCase();
  return list.find((entry) => entry !== '' && id.includes(entry.toLowerCase()));
}

/**
 * The context at which a party with no frontier stored is compacted mechanically: the size against the party's max context.
 * A party past it is still asked to compact before every request, so the ceiling is where the plugin gives up waiting for a frontier.
 */
export function ceilingTokens(size: Size, maxContext: number): number {
  return sizeTokens(size, maxContext);
}

/** A party's token marks: its max context, Claude Code's ask point (held at or below the max context), the ceiling, the nudge start and step, a working room when the user set one, and for main its finish start. */
export type Marks = { maxContext: number; askPoint: number; ceiling: number; start: number; every: number; room?: number; finish?: number };

/**
 * The marks of a party with these sizes against its max context; undefined while that is not known (main's, before
 * Claude Code reports its window). Each size the party did not set follows from the shared rule (core/sizes.ts), from
 * the ceiling it goes by; the step follows the shared start, so that a set
 * nudge start is not held lower by a step grown with it; main's finish start, unset, is the shared start where the
 * user set a nudge start or room of main's own, and no bound otherwise.
 */
export function partyMarks(sizes: PartySizes & { finishStart?: Size }, maxContext: number | undefined, apiAsk: number | undefined): Marks | undefined {
  if (maxContext === undefined) return undefined;
  const { sub, settings } = sizes;
  const ceiling = sizes.ceiling === undefined ? sizesFor(maxContext, sub, settings).ceiling : ceilingTokens(sizes.ceiling, maxContext);
  const ruled = startBelow(ceiling, settings.start, maxContext);
  const start = sizes.nudgeStart === undefined ? ruled : sizeTokens(sizes.nudgeStart, maxContext);
  // Without a finish start, nudge start or room of its own main's nudge start is the shared start: no second bound is needed, and after a wake it waits half that start.
  const finish = sizes.finishStart !== undefined ? sizeTokens(sizes.finishStart, maxContext) : sub || (sizes.nudgeStart === undefined && sizes.nudgeRoom === undefined) ? undefined : ruled;
  return { maxContext, askPoint: Math.min(apiAsk ?? maxContext, maxContext), ceiling, start, every: sizes.nudgeEvery === undefined ? everyOf(ruled) : sizeTokens(sizes.nudgeEvery, maxContext), ...(sizes.nudgeRoom === undefined ? {} : { room: sizeTokens(sizes.nudgeRoom, maxContext) }), ...(finish === undefined ? {} : { finish }) };
}

/** An ignored party's marks: its ceiling the ignore ceiling against its max context, or its own when that is lower; a party not ignored (no ignore ceiling) keeps its marks; undefined while its max context is not known. */
export function ignoredMarks(m: Marks | undefined, ignoreCeiling: Size | undefined): Marks | undefined {
  return m === undefined || ignoreCeiling === undefined ? m : { ...m, ceiling: Math.min(m.ceiling, ceilingTokens(ignoreCeiling, m.maxContext)) };
}

/** A live window as `$.session.messages({ as: 'api' })` answers it: each message's content blocks. */
export type ApiWindow = readonly { role?: string; content: readonly { type: string; [field: string]: unknown }[] }[];

/** One block's characters: its text and thinking, a tool_use's input as JSON, a tool_result's content text; media counts none (its tokens are no characters). */
function blockChars(block: { type: string; [field: string]: unknown }): number {
  const str = (value: unknown): number => (typeof value === 'string' ? value.length : 0);
  if (block.type === 'tool_use') return JSON.stringify(block.input ?? {}).length;
  if (block.type === 'tool_result') return typeof block.content === 'string' ? block.content.length : Array.isArray(block.content) ? block.content.reduce((n: number, inner) => n + (inner !== null && typeof inner === 'object' ? blockChars(inner) : 0), 0) : 0;
  return str(block.text) + str(block.thinking);
}

/** A live window's characters: every block's text, thinking, tool inputs and tool results, the text whose tokens the reading counts. */
export function apiChars(window: ApiWindow): number {
  return window.reduce((n, message) => n + message.content.reduce((m, block) => m + blockChars(block), 0), 0);
}

/** A party's ratio base: its live window's characters (`apiChars`) and its reading at its first reading in its live window (first ever, or first after a compaction). */
export type RatioBase = { chars: number; tokens: number };

/** The token growth past the base a ratio is measured over, a design budget: below it one tool result's tokenization dominates the ratio. */
export const RATIO_MIN_GROWTH = 5_000;
/** The characters per token a measured ratio must fall in, a design budget: text tokenizes inside it, so a ratio outside is a stale base or a cut transcript, never text. */
export const RATIO_RANGE = { min: 1, max: 8 } as const;

/** Why a party's ratio is unmeasured; `delta` is the growth ratio that fell outside RATIO_RANGE. */
export type Unmeasured = { ratio?: undefined; why: 'no-base' | 'no-reading' | 'no-chars' | 'below-min-growth' | 'out-of-range'; delta?: number };

/**
 * A party's measured characters per token, on its growth since its base: `(chars - base.chars) / (reading - base.tokens)`,
 * so the system prompt, tools and skills in every reading, never in the transcript, cancel. Unmeasured with no base, no
 * reading, no characters, growth under RATIO_MIN_GROWTH or a ratio outside RATIO_RANGE: then nothing is converted.
 */
export function charsPerToken(base: RatioBase | undefined, chars: number | undefined, reading: number | undefined): { ratio: number } | Unmeasured {
  if (base === undefined) return { why: 'no-base' };
  if (reading === undefined) return { why: 'no-reading' };
  if (chars === undefined) return { why: 'no-chars' };
  if (reading - base.tokens < RATIO_MIN_GROWTH) return { why: 'below-min-growth' };
  const delta = (chars - base.chars) / (reading - base.tokens);
  return delta >= RATIO_RANGE.min && delta <= RATIO_RANGE.max ? { ratio: delta } : { why: 'out-of-range', delta };
}

/**
 * The breakdown rows (`ContextCategoryId`) Claude Code sends again in the first request after a compaction that goes on
 * within a turn: the system prompt, the tool schemas and the memory files, never its listings (skills, agent types,
 * MCP instructions). As recorded on Claude Code 2.1.336: that request held the memory files' reminder and none of the
 * listings; a turn's first request carries them all again, as the session's first request did.
 */
const RESENT_ROWS: ReadonlySet<string> = new Set(['system_prompt', 'system_tools', 'mcp_tools', 'memory_files']);
/** Characters per token for an estimate while the party's ratio is unmeasured, a design budget: prose and code tokenize near it. shortcut: one figure for every text; a party with a measured ratio (`charsPerToken`) uses its own. */
export const ESTIMATE_RATIO = 3.5;

/** The tokens of the breakdown's used rows whose id `keep` takes; undefined with no such row. */
function usedTokens(breakdown: UsageBreakdown | undefined, keep: (id: string) => boolean): number | undefined {
  const rows = breakdown?.categories?.filter((row) => row.kind === 'used' && keep(row.id ?? ''));
  return rows === undefined || rows.length === 0 ? undefined : rows.reduce((n, row) => n + (row.tokens ?? 0), 0);
}

/** Every used row but the messages: at a turn's first request, what no compaction removes. */
const FIXED = (id: string): boolean => id !== 'messages';

/** The tokens of what no compaction removes, by the breakdown's rows; undefined with no such row. */
export const fixedTokens = (breakdown: UsageBreakdown | undefined): number | undefined => usedTokens(breakdown, FIXED);

/** A wake's characters, counted as `apiChars` counts a live window: text, tool inputs as JSON, tool results' text. */
const wakeChars = (messages: readonly WakeMessage[]): number =>
  messages.reduce((n, m) => n + m.text.length + m.toolUses.reduce((u, use) => u + (use.input === undefined ? 0 : JSON.stringify(use.input).length) + (use.text?.length ?? 0), 0) + (m.toolResults ?? []).reduce((r, result) => r + (result.text?.length ?? 0), 0), 0);

/** Whether a compaction ask stands at a turn's start (`afterEstimate`'s `turnStart`): any but an automatic one, or one before a call's reply is delivered. */
export const atTurnStart = (trigger: string | undefined, reply: unknown): boolean => (trigger ?? 'auto') !== 'auto' || reply !== undefined;

/**
 * A wake's first reading, estimated at its install with no request: what the compaction leaves in place plus the
 * wake's characters at the ratio its first window measured (parties.ts `firstRatio`), ESTIMATE_RATIO without one. For
 * main what stays is its breakdown's rows: every used row but its messages when a turn's first request measures the
 * wake (`turnStart`: a turn-end install, one before a call's reply is delivered, /compact), which sends again all the
 * session's first request did, the wake in its conversation's place; within its turn, RESENT_ROWS. The breakdown, never
 * main's first reading, as after a resume that reading holds the whole resumed conversation. For a sub-agent it is
 * its first reading of the session (`first`) less its brief's characters (`brief`), which that reading held and the wake
 * carries in its own messages or leaves out. Undefined when that part is not known: main with no breakdown rows, a
 * sub-agent with no first reading (a plugin reloaded since it, a party not judged managed).
 */
export function afterEstimate(given: { party: 'main' | 'subagent'; turnStart: boolean; breakdown?: UsageBreakdown; first?: number; brief?: number; messages: readonly WakeMessage[]; ratio?: number }): number | undefined {
  const left = given.party === 'subagent' ? given.first : usedTokens(given.breakdown, given.turnStart ? FIXED : (id) => RESENT_ROWS.has(id));
  if (left === undefined) return undefined;
  return left + tokensOf(wakeChars(given.messages) - (given.party === 'main' ? 0 : given.brief ?? 0), given.ratio ?? ESTIMATE_RATIO);
}

/**
 * The `CLAUDE_CODE_AUTO_COMPACT_WINDOW` the reference offers as an option: Claude Code then asks about every request from about 63k, early
 * enough for a stored frontier to install (CLAUDE.md, Spine). A recommendation named to the owner, never a measured size.
 */
export const RECOMMENDED_COMPACT_WINDOW = 100_000;

/** What a user does about a fixed context that is too large. */
const LOAD_FEWER = 'Load fewer tools, skills and MCP servers (a gateway without tool search is sent every tool whole).';

export type StartWarning = { key: string; line: string; row: Record<string, unknown> };

/**
 * What session.start names once, from Claude Code's own numbers: a compaction window (`rawMaxTokens`) past
 * RECOMMENDED_COMPACT_WINDOW, which holds every frontier back to Claude Code's late ask, a party whose ceiling is below
 * its ask point, and main's fixed context at or above where main with no frontier is compacted (the higher of its ceiling
 * and its ask point), as every wake then starts past that point and main is held from there (nudge.ts `compactionPoint`). Nothing it cannot read is named.
 */
export function startWarnings(breakdown: UsageBreakdown | undefined, apiAsk: AskPoint | undefined, main: Marks | undefined, subagent: Marks): StartWarning[] {
  const out: StartWarning[] = [];
  const raw = breakdown?.rawMaxTokens;
  if (raw !== undefined && raw > RECOMMENDED_COMPACT_WINDOW && apiAsk !== undefined) {
    const source = breakdown?.autocompactSource ?? 'unknown';
    out.push({
      key: 'compact-window',
      line: `handoff-compaction: Claude Code compacts against a ${k(raw)} window (${source}) and asks to compact from about ${k(apiAsk.tokens)}, so a sub-agent's frontier installs no earlier. To have sub-agents compact sooner, set CLAUDE_CODE_AUTO_COMPACT_WINDOW to ${RECOMMENDED_COMPACT_WINDOW} in your settings env.`,
      row: { event: 'compact-window', key: 'compact-window', rawMaxTokens: raw, autocompactSource: source, askPoint: apiAsk.tokens },
    });
  }
  for (const [kind, key, m] of [['main', 'ceiling-below-ask', main], ['sub-agent', 'ceiling-below-ask:subagent', subagent]] as const) {
    if (m === undefined || m.ceiling >= m.askPoint) continue;
    out.push({
      key,
      line: `handoff-compaction: the ${kind} ceiling ${k(m.ceiling)} is below Claude Code's ask point ${k(m.askPoint)}; a ${kind} with no frontier is compacted at its first ask, past its ceiling.`,
      row: { event: 'ceiling-below-ask', key, ceiling: m.ceiling, askPoint: m.askPoint },
    });
  }
  const fixed = usedTokens(breakdown, FIXED), point = main === undefined ? undefined : Math.max(main.ceiling, main.askPoint);
  if (main !== undefined && fixed !== undefined && point !== undefined && fixed >= point) {
    out.push({
      key: 'floor-above-compact',
      line: `handoff-compaction: main's fixed context is ${k(fixed)} (its system prompt, tools, memory files and listings), at or above ${k(point)}, where main with no frontier is compacted: no compaction goes below it, so after each compaction main is held until it has grown ${k(compactionRoom(main))} past the size it woke at. ${LOAD_FEWER}`,
      row: { event: 'floor-above-compact', key: 'floor-above-compact', fixed, compactPoint: point },
    });
  }
  return out;
}

/** What a fixed breakdown row (`ContextCategoryId`) is to the user; an id not here is named as it is. */
const ROW_NAMES: Readonly<Record<string, string>> = { system_prompt: 'its system prompt', system_tools: "Claude Code's own tools", mcp_tools: 'its MCP tools', mcp_instructions: "its MCP servers' instructions", custom_agents: 'its agent types', memory_files: 'its memory files', skills: 'its skill listing' };

/**
 * What the user is told when main is held past its ceiling (decide.ts `floor`), once after each compaction: until when
 * (`point`, or its `window` when that comes first), the size its last compaction left (`woke`) or it began at, and the
 * largest part of its fixed context, as Claude Code's breakdown measures it.
 */
export function floorHeld({ size, woke, ceiling, point, window, breakdown }: { size: number; woke: boolean; ceiling: number; point: number; window?: number; breakdown?: UsageBreakdown }): StartWarning {
  const fixed = usedTokens(breakdown, FIXED), rows = (breakdown?.categories ?? []).filter((row) => row.kind === 'used' && FIXED(row.id ?? ''));
  const largest = rows.reduce<(typeof rows)[number] | undefined>((most, row) => ((row.tokens ?? 0) > (most?.tokens ?? 0) ? row : most), undefined);
  const until = window !== undefined && point >= window ? `a request no longer fits its ${k(window)} window` : `it reaches ${k(point)}`;
  const cause = fixed === undefined || largest === undefined ? 'What no compaction removes (its system prompt, tools, memory files and listings), or what its wake carries, is that large.'
    : `Its fixed context, which no compaction removes, is ${k(fixed)}, most of it ${ROW_NAMES[largest.id ?? ''] ?? largest.id} (${k(largest.tokens ?? 0)}).`;
  return {
    key: 'floor-held',
    line: `handoff-compaction: main is held past its ceiling ${k(ceiling)} until ${until}: it was ${k(size)} ${woke ? 'after its last compaction' : 'at its start'}, and compacted now it would wake there again. ${cause} ${LOAD_FEWER}`,
    row: { event: 'floor-held', party: 'main', size, ceiling, point, fixed: fixed ?? null, largest: largest?.id ?? null },
  };
}

/** The most of the context it replaces a mechanical wake may be estimated at with what stays beside it (`fixed`); a design budget. */
const CLEARLY_BELOW = 0.9;
/** A wake adding under this share of what it replaces, and not taking it past that context, stays whole: leaving parts out of it buys nothing. */
const SMALL_ENOUGH = 0.1;
/** Unmeasured, a wake's characters are counted this densely: notifications, JSON and code run near 2.5 a token, and counting them at more let a wake outgrow the context it replaced. */
export const DENSE_RATIO = 2.5;
/** `build(0)`, else its first of `trims` smaller builds estimated clearly below the context it replaces (`tokens`), at `ratio`, else the smallest; `tokens` unknown leaves nothing out. */
export function trimmedBelow<W extends { messages: readonly WakeMessage[] }>(build: (trim: number) => W, trims: number, { tokens, fixed = 0, ratio = DENSE_RATIO }: { tokens?: number | undefined; fixed?: number | undefined; ratio?: number | undefined }): W {
  const small = (tokens ?? Number.POSITIVE_INFINITY) * SMALL_ENOUGH;
  const limit = tokens === undefined ? Number.POSITIVE_INFINITY : Math.max(tokens * CLEARLY_BELOW - fixed, Math.min(small, tokens - fixed));
  const over = (built: W): boolean => tokensOf(wakeChars(built.messages), ratio) > limit, whole = build(0);
  let built = whole;
  for (let trim = 1; trim <= trims && over(built); trim += 1) built = build(trim);
  return over(built) && tokensOf(wakeChars(whole.messages), ratio) <= small ? whole : built; // a small wake no trim fits under the old size loses parts for nothing
}
