import type { AgentRow, Landing } from './wake';
import { ignoredBy, type RatioBase } from './window';
import type { PlanSeen } from './plan';
import type { LoadFile } from './frontier'; import type { Item } from '../core/frontier';
import { holdsCut, installedOf } from '../core/installed';
import { leftOf } from '../core/left';
import { emptyHeld, holdsTask, renderFrontier, roundPassed, waitsOf, type Held, type StorageEntry } from './lists';
import { HISTORY_FILE, type PartyFiles } from './disk';
import type { ModelSwitch } from './model-switch';
import { storageDir } from './storage';
import { settleWake } from './nudge';
import { lacksTool, NOT_OFFERED, type ToolFacts } from './tool-offer';
import type { SubagentWindow } from './options';

/** A `handoff_compaction` call since the party's last wake, held until a door installs the frontier: the frontier itself is the party's held lists (`PartyState.held`), rendered at the wake. */
export type StoredFrontier = {
  loadFiles: LoadFile[];
  /** The `handoff_compaction` call that stored it: the anchor `splitAtCall` finds in the messages. */
  toolUseId: string;
  /** The party's last reading when it stored the frontier; absent when it had none (none since an install). */
  storedAtTokens?: number;
  /** The ledger's next seq when it was stored: what the ledger records for the party from it, the model never saw (ledger.ts `factsFor` `since`). */
  since: number;
  /** Store order across all parties. */
  seq: number;
  /** When it was stored ($.clock ms): a restart re-derives `since` from it (ledger-rebuild.ts `seqAfter`), as a new process numbers its ledger again. */
  at?: number;
  /** Whether a door installs it (`Parties.compacts`): a call made before the party's context reached where its nudges start only changes its held frontier, and nothing compacts. */
  compacts: boolean;
  /** The call ended at a broken field or left the frontier without its goals or next (decide.ts `callWaits`): one automatic ask is held before it installs (decide.ts `decide`), and `waited` ends the wait. */
  waits?: boolean;
  /** Main's turn end compacted for it and Claude Code's own summary ran without this plugin (`Parties.passedOver`): no later turn end tries it again (decide.ts `turnEndDoor`), an ask still installs it. */
  passedOver?: true;
  /** The loaded, unpinned skills and commands the call's keep_skills named (carry.ts `keepOutcome`): the wake that installs this frontier carries them whole; absent when it named none, and a later call's store replaces it. */
  keepSkills?: string[];
};

/** What the party's last `session.compact` ask ended in (the decision row's `decision`). */
export type AskDecision = 'skip' | 'install' | 'mechanical' | 'native' | 'pass' | 'foreign' | 'dropped' | 'error';

/** What the plugin does with a party: manage it, leave it to Claude Code (its model is on the ignore list), or not yet know. */
export type Judgement = 'managed' | 'ignored' | 'unknown';

/** What a party is judged by: whether main's max context is known (set, or its window read), and the ignore list (`HANDOFF_COMPACTION_IGNORE_MODELS`). */
export type Judging = { mainKnown: boolean; ignore: readonly string[] };

/** The decision row `ignore`: a party's ignore judgement, written when first made and each time it changes, with the list entry its model matched. */
export type IgnoreRow = { event: 'ignore'; party: string; label: string; model: string | null; judged: Judgement; matched: string | null };

/** The decision row `window`: the max context a sub-agent is measured against, where it came from and the ceiling it gives, written when first known and each time it changes; `unknown` says why its model's window is not known, and the max context is then the fallback. */
export type WindowRow = { event: 'window'; party: string; label: string; model: string; ceiling: number } & SubagentWindow;

export type PartyState = ToolFacts & {
  /** "main" or "agent:{id}". */
  key: string;
  /** What screen lines call the party: "main", or "{subagentType} {agentId first 6}". */
  label: string;
  model?: string;
  /** The agent type a sub-agent was spawned as (`$.agent.list()`'s `type`, `agent.spawn`'s `subagentType`); main has none. */
  type?: string;
  /** The measured context of the party's last completed request; none from an install until its next reading. */
  reading?: number;
  /** The party's first reading of the session, kept through its installs (window.ts `afterEstimate`): taken only while it has no floor and is judged `managed`, whose floor is written to its file at once, so a plugin reloaded since, whose party reads its floor from that file, holds none. */
  first?: number;
  /** The characters per token its first window measured (window.ts `charsPerToken` on a base at `first`): a later window's growth mixes in the listings Claude Code sends again after a compaction. */
  firstRatio?: number;
  /** The ratio base (window.ts `charsPerToken`), taken at the party's first reading in its live window; none from any compaction of it until its next reading. */
  base?: RatioBase;
  /** Failed or denied reads of the window for the base since one last succeeded; the next is tried at request `baseRetryAt`, the gap doubling each miss. */
  baseMisses?: number;
  baseRetryAt?: number;
  /** An installed wake whose landed line waits for the party's first reading after it. */
  landing?: Landing;
  stored?: StoredFrontier;
  /** The party's frontier as the plugin holds it, loaded from its files at first touch in this process (disk.ts); absent until then. */
  held?: Held;
  /** The party's files, and what waits to be written to them. */
  files?: PartyFiles;
  /** The party's `handoff_compaction` call being applied: the next one waits for it, so each applies on the one before. */
  calling?: Promise<unknown>;
  lastDecision?: AskDecision;
  /** False from a skip until a request completes: the next ask is then a prompt too long (D8). */
  answeredSinceSkip: boolean;
  /** True from an install until the party's next reading: no size is measured between them. */
  absorbNext: boolean;
  /** The party's floor after its last install (`Held.floor`): its next nudge waits until the context has grown by its room past it (nudge.ts `roomAbove`). */
  wokeAt?: number;
  /** The party's first reading after its last compaction, a wake's or Claude Code's own summary's, `next` until that reading (nudge.ts `compactedSize`): the size the compaction left, before what the next request reads joins it, as it does in `wokeAt`. */
  compactedAt?: number | 'next';
  /** The last install's wake until its size settles (nudge.ts `settleWake`): `before` the context it replaced, `above` once a reading passed that. */
  woke?: { mechanical: boolean; before?: number; above?: boolean };
  inflated?: boolean; // the last wake's size says nothing of what a compaction frees (nudge.ts `compactsFrom`)
  /** The smallest size a lean wake settled at since the model or fixed context (`leanFixed`) last changed. */
  leanFloor?: number; leanFixed?: number;
  /** Since its last compaction the user was told main is held past its ceiling (window.ts `floorHeld`). */
  floorSaid?: boolean;
  /** The reading the party's last nudge went out at, since its last install: the next one waits until the context has grown by `every` past it. */
  nudgedAt?: number;
  /** The nudges delivered since the last install: the count a nudge's wording goes by (nudge.ts `nudgeText`). */
  nudges: number;
  limitFrom?: number; // the reading of the party's first context-size line or notice since its last install (nudge.ts `mostContext`)
  /** The whole percent of its max context the party was last shown since its last install, or since its reading fell below its floor (nudge.ts `contextSizeLine`). */
  percentShown?: number;
  /** The party's completed requests. */
  requests: number;
  installs: number;
  /** The judgement last returned by `judged`. */
  judged?: Judgement;
  /** The max context, source and unknown reason of the last window row returned for the party (`windowed`). */
  windowed?: string;
  /** Plan mode and the plan file, as the party's last plan-mode attachment named them (plan.ts `planFrom`). */
  plan?: PlanSeen;
  /** The user-side rows that have joined the party's conversation (`session.append` doors delivery, prompt and command), counted, a kept copy excepted. */
  joins: number;
  /** The reply the party's last call passed (frontier.ts `ParsedCall.reply`), until its next request takes it (`takeReply`), and `joins` as it stood at the call. */
  reply?: { text: string; joinsAt: number };
  /** The party's stored frontier is over HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS (frontier-rewrite.ts `oversized`), evaluated after each stored call and at each install. */
  oversized?: boolean;
  /** The file the party's last rewrite call saved the frontier it replaced to, absolute, until the wake that names it installs. */
  replaced?: string;
  /** When the party's last frontier call stored its frontier, or its last wake installed ($.clock ms), whichever is later: the user's prompts after it are the notice's (nudge.ts `withPrompts`); kept across a restart. */
  frontierAt?: number;
  /** When the newest prompt the last prompts block of a notice showed came ($.clock ms): the call's result leaves out the prompts at or before it; cleared when a frontier call or wake sets `frontierAt`; kept across a restart. */
  promptsShownAt?: number;
  raise?: true; // main's delivered reply left a joined message unanswered: it is raised again once the turn completed (decide.ts `replyStep`)
};

/** A party never seen: what `Parties.get` creates, and what a restart's restore fills (`Parties.restoreKept`). */
const freshParty = (key: string): PartyState => ({ key, label: key, answeredSinceSkip: true, absorbNext: false, nudges: 0, requests: 0, installs: 0, joins: 0 });

const isNum = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): boolean => typeof v === 'string';
const isBool = (v: unknown): boolean => typeof v === 'boolean';
const isObj = (v: unknown, check: (o: Record<string, unknown>) => boolean): boolean => typeof v === 'object' && v !== null && !Array.isArray(v) && check(v as Record<string, unknown>);
/**
 * What a restart keeps of a party beyond its files, each field with the check a kept value passes before it is put back.
 * `lasting` is kept with the conversation (`$.state` `lasts: 'transcript'`), so a resume brings it back too: what the party
 * was told and when (its nudges, context size, wake floor, what it was told of being held), how it is described and judged, the frontier stored for the
 * next install, the landing still waiting for its measure, its ratio base. `live` holds for the session's processes alone:
 * the reading and its ask bookkeeping, which a resumed process measures again at its first request.
 */
const KEPT = {
  lasting: {
    label: isStr, type: isStr, model: isStr, judged: (v: unknown) => v === 'managed' || v === 'ignored' || v === 'unknown', first: isNum, firstRatio: isNum, nudgedAt: isNum, nudges: isNum, percentShown: isNum, limitFrom: isNum, listed: isBool, offered: isBool, spawned: isBool, absorbNext: isBool, wokeAt: isNum, compactedAt: (v: unknown) => isNum(v) || v === 'next', woke: (v: unknown) => isObj(v, (o) => isBool(o.mechanical)), inflated: isBool, leanFloor: isNum, leanFixed: isNum, floorSaid: isBool, frontierAt: isNum, promptsShownAt: isNum, installs: isNum, windowed: isStr, oversized: isBool, replaced: isStr,
    base: (v: unknown) => isObj(v, (o) => isNum(o.chars) && isNum(o.tokens)),
    plan: (v: unknown) => isObj(v, (o) => isBool(o.mode)),
    landing: (v: unknown) => isObj(v, (o) => (o.kind === 'frontier' || o.kind === 'mechanical') && isStr(o.label)),
    stored: (v: unknown) => isObj(v, (o) => isStr(o.toolUseId) && Array.isArray(o.loadFiles) && isNum(o.seq) && isBool(o.compacts) && isNum(o.at)),
  },
  live: { reading: isNum, baseMisses: isNum, baseRetryAt: isNum, lastDecision: isStr, requests: isNum },
} as const;
export type PartyKept = { lasting: Record<string, unknown>; live: Record<string, unknown> };

/** Per-party state, kept on disk by `kept` and read back by `restoreKept` (restart.ts), keyed "main" or "agent:{id}". A party is created on first touch. */
export class Parties {
  private readonly states = new Map<string, PartyState>();
  private seq = 0;

  /** The party's state, created with defaults when new. */
  get(key: string): PartyState {
    let state = this.states.get(key);
    if (!state) {
      state = freshParty(key);
      this.states.set(key, state);
    }
    return state;
  }

  /** Every party seen. */
  keys(): string[] {
    return [...this.states.keys()];
  }

  /** What a restart keeps of the party (`KEPT`), its landing named by its row's key (`keyOf`, wake-row.ts `rowKey`) rather than the row; undefined for a party never seen. */
  kept(key: string, keyOf: (row: string) => string): PartyKept | undefined {
    const state = this.states.get(key) as Record<string, unknown> | undefined;
    if (state === undefined) return undefined;
    const pick = (fields: object): Record<string, unknown> => Object.fromEntries(Object.keys(fields).flatMap((f) => (state[f] === undefined ? [] : [[f, state[f]]])));
    const lasting = pick(KEPT.lasting), landing = this.states.get(key)!.landing;
    if (landing?.row !== undefined) lasting.landing = { ...landing, row: undefined, key: keyOf(landing.row) };
    return { lasting, live: pick(KEPT.live) };
  }

  /**
   * What a restart kept of the party put back: each field that passes its check (`KEPT`), only where the party still holds
   * its fresh value, so what this process set since wins; a stored frontier's `since` from its store time (`sinceAt`), and the store order past it. Anything else is left out.
   */
  restoreKept(key: string, kept: Partial<Record<keyof PartyKept, unknown>>, sinceAt: (at: number) => number): void {
    const state = this.get(key) as unknown as Record<string, unknown>, fresh = freshParty(key) as unknown as Record<string, unknown>;
    for (const part of ['lasting', 'live'] as const) {
      const value = kept[part];
      if (typeof value !== 'object' || value === null) continue;
      for (const [field, check] of Object.entries(KEPT[part])) {
        const v = (value as Record<string, unknown>)[field];
        if (v !== undefined && state[field] === fresh[field] && (check as (v: unknown) => boolean)(v)) state[field] = v;
      }
    }
    const stored = this.get(key).stored;
    if (stored !== undefined && stored.at !== undefined && state.stored === (kept.lasting as Record<string, unknown> | undefined)?.stored) {
      this.get(key).stored = { ...stored, since: sinceAt(stored.at) };
      this.seq = Math.max(this.seq, stored.seq);
    }
  }

  /** Sets what is named; a step that names no model keeps the one known, so its judgement never falls back to unknown. */
  describe(key: string, patch: { label?: string; model?: string; type?: string }): void {
    const state = this.get(key);
    if (state.model !== undefined && patch.model !== undefined && patch.model !== state.model) state.leanFloor = undefined;
    Object.assign(state, Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)));
  }

  /** The party's fixed context as last read: a lean floor measured over another says nothing now. */
  fixedNow(key: string, tokens: number): void {
    const state = this.get(key);
    if (state.leanFixed !== undefined && state.leanFixed !== tokens) state.leanFloor = undefined;
    state.leanFixed = tokens;
  }

  /** Whether the party is a sub-agent spawned as one of `types`. */
  typed(key: string, types: readonly string[]): boolean {
    const type = this.get(key).type;
    return type !== undefined && types.includes(type);
  }

  /** Why the plugin leaves the party to Claude Code: the ignore-list entry its model matches, or NOT_OFFERED for a loop with no `handoff_compaction` (tool-offer.ts `lacksTool`). Undefined while neither is known. */
  ignored(key: string, ignore: readonly string[]): string | undefined {
    return ignoredBy(this.get(key).model, ignore) ?? (lacksTool(this.get(key)) ? NOT_OFFERED : undefined);
  }

  /**
   * Main's max context is not known: `HANDOFF_COMPACTION_MAIN_MAX_CONTEXT` is unset and Claude Code has not reported its
   * window yet. Main then gets no nudge and no ceiling. A sub-agent always has one: `HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT`, else its model's, else the fallback (options.ts `subagentWindow`).
   */
  windowUnknown(key: string, mainKnown: boolean): boolean {
    return key === 'main' && !mainKnown;
  }

  /** The party's judgement as known now: `ignored`, a party whose model no step has named, and `windowUnknown`, in one word. */
  judgement(key: string, { mainKnown, ignore }: Judging): Judgement {
    if (this.ignored(key, ignore) !== undefined) return 'ignored';
    if (this.get(key).model === undefined) return 'unknown'; // no spawn or step has named its model: the list cannot judge it yet
    return this.windowUnknown(key, mainKnown) ? 'unknown' : 'managed';
  }

  /** The ignore row when the judgement is new or has changed since the last row returned for the party; undefined while it holds. */
  judged(key: string, judging: Judging): IgnoreRow | undefined {
    const state = this.get(key);
    const judged = this.judgement(key, judging);
    if (state.judged === judged) return undefined;
    state.judged = judged;
    return { event: 'ignore', party: key, label: state.label, model: state.model ?? null, judged, matched: this.ignored(key, judging.ignore) ?? null };
  }

  /** The window row when the party's max context, its source or the reason it is unknown is new or has changed since the last row returned for the party; undefined while it holds, and before a step has named the party's model. */
  windowed(key: string, window: SubagentWindow, ceiling: number): WindowRow | undefined {
    const state = this.get(key);
    const windowed = `${window.maxContext} ${window.source} ${window.unknown ?? ''}`;
    if (state.model === undefined || state.windowed === windowed) return undefined;
    state.windowed = windowed;
    return { event: 'window', party: key, label: state.label, model: state.model, ...window, ceiling };
  }

  /** Records the party's call, the latest winning; returns the one it follows. */
  store(key: string, frontier: Omit<StoredFrontier, 'seq'>): StoredFrontier | undefined {
    const state = this.get(key);
    const replaced = state.stored;
    state.stored = { ...frontier, seq: ++this.seq };
    if (frontier.at !== undefined) (state.frontierAt = frontier.at), (state.promptsShownAt = undefined);
    return replaced;
  }

  /** Whether a compaction that ran for `tried`, the frontier stored for the party before it, left it stored: marked then, so no turn end compacts for it again. */
  passedOver(key: string, tried: StoredFrontier | undefined): boolean {
    const state = this.states.get(key);
    if (state?.stored === undefined || state.stored !== tried) return false;
    state.stored = { ...tried, passedOver: true }; // a new object: `state.json` is written when the one last kept differs (disk.ts `keep`)
    return true;
  }

  /** The one ask held for the party's stored call that waits (`StoredFrontier.waits`) has passed: the next ask installs it. A party never seen gains no state. */
  waited(key: string): void {
    const stored = this.states.get(key)?.stored;
    if (stored !== undefined) stored.waits = false;
  }

  /** A user-side row joined the party's conversation. */
  joined(key: string): void {
    this.get(key).joins += 1;
  }

  /** The party's call passed `text` as its reply: its next request takes it, the latest call winning. */
  holdReply(key: string, text: string): void {
    const state = this.get(key);
    state.reply = { text, joinsAt: state.joins };
  }

  /** The reply waiting for the party's request, taken, with the rows that joined its conversation since the call; undefined when none waits. A party never seen gains no state. */
  takeReply(key: string): { text: string; joined: number } | undefined {
    const state = this.states.get(key), reply = state?.reply;
    if (state === undefined || reply === undefined) return undefined;
    state.reply = undefined;
    return { text: reply.text, joined: state.joins - reply.joinsAt };
  }

  /** Removes the party's stored frontier and returns it; a party never seen gains no state. */
  takeStored(key: string): StoredFrontier | undefined {
    const state = this.states.get(key);
    const stored = state?.stored;
    if (state) state.stored = undefined;
    return stored;
  }

  /**
   * A completed request's reading; that request also answers a held ask.
   * The party's first reading ever, its first after an install and any reading below its floor (a compaction this
   * plugin did not make) is its new floor (`Held.floor`), due in its file. After an install the floor settles at the
   * second reading, as the larger of the two: only the second request carries what Claude Code sends back after a
   * compaction (its skill, tool and agent listings). A reading below a settled floor also starts the notices over, as
   * an install does: the next nudge is the first again, and a woken party's room is measured from it.
   * Returns the landing that reading measures, taken: its line is due now.
   */
  read(key: string, tokens: number): Landing | undefined {
    const state = this.get(key);
    const landing = state.landing;
    state.reading = tokens;
    state.landing = undefined;
    const first = state.absorbNext, floor = state.held?.floor;
    if (floor === undefined && state.first === undefined && state.judged === 'managed') state.first = tokens; // an unmanaged party's floor is never written, so after a reload its first reading here would be a mid-run one
    const second = !first && state.held?.settling === true;
    const fell = !first && !second && floor !== undefined && tokens < floor;
    if (first || second || floor === undefined || fell) {
      const held: Held = { ...(state.held ?? emptyHeld()), floor: second ? Math.max(floor ?? 0, tokens) : tokens };
      if (first) held.settling = true;
      else delete held.settling;
      state.held = held;
      state.files?.changed('floor');
    }
    // A reading under that size is a compaction nothing here saw: it left no more than this.
    if (state.compactedAt === 'next' || (state.compactedAt !== undefined && (fell || tokens < state.compactedAt))) state.compactedAt = tokens;
    if (first || second) settleWake(state, second ? state.held!.floor! : tokens, second);
    if (fell) Object.assign(state, { inflated: false, woke: undefined, floorSaid: undefined, nudges: 0, nudgedAt: undefined, percentShown: undefined, limitFrom: undefined, ...(state.wokeAt === undefined ? {} : { wokeAt: tokens }) });
    if (second && state.wokeAt !== undefined) state.wokeAt = state.held!.floor;
    if (first) {
      state.absorbNext = false;
      state.wokeAt = tokens;
    }
    this.answered(key);
    return landing;
  }

  /** Takes the landing still waiting for a reading (the party ends), or undefined; a party never seen gains no state. */
  takeLanding(key: string): Landing | undefined {
    const state = this.states.get(key);
    const landing = state?.landing;
    if (state) state.landing = undefined;
    return landing;
  }

  /** Every party's waiting landing, taken (the session ends). */
  takeLandings(): [string, Landing][] {
    return [...this.states.keys()].flatMap((key) => {
      const landing = this.takeLanding(key);
      return landing === undefined ? [] : [[key, landing] as [string, Landing]];
    });
  }

  /** Claude Code's own summary of the party stood: its next reading is the size it left. */
  compacted(key: string): void {
    const state = this.states.get(key); // a foreign party forgotten at its ask gains none
    if (state) Object.assign(state, { compactedAt: 'next', floorSaid: undefined });
  }

  /** What the party's ask ended in. A skip makes the next ask reactive until a request completes; a compaction left to Claude Code (native, pass) ends the ratio base. */
  asked(key: string, decision: AskDecision): void {
    const state = this.get(key);
    state.lastDecision = decision;
    if (decision === 'native' || decision === 'pass') Object.assign(state, { inflated: false, woke: undefined }); // Claude Code's own summary: its size is a lean one
    if (decision === 'skip') state.answeredSinceSkip = false;
    if (decision === 'native' || decision === 'pass') state.base = undefined;
  }

  /** Sets the party's ratio base, or ends it (an unseen compaction): the next reading takes a new one. A party forgotten meanwhile gains no state. */
  rebase(key: string, base: RatioBase | undefined): void {
    const state = this.states.get(key);
    if (state) Object.assign(state, { base, baseMisses: undefined, baseRetryAt: undefined });
  }
  /** A read of the window for the base was denied or failed: the next is tried only after a gap that doubles each miss. */
  baseMissed(key: string): void {
    const state = this.get(key);
    state.baseMisses = (state.baseMisses ?? 0) + 1;
    state.baseRetryAt = state.requests + 2 ** state.baseMisses;
  }

  /** A new turn of the party: an ask held before it ended with the old turn, so the next ask is a fresh one, never a request too long. */
  newTurn(key: string): void {
    const state = this.states.get(key);
    if (state) state.answeredSinceSkip = true;
  }

  /** A request completed (with or without a usage reading). */
  answered(key: string): void {
    const state = this.get(key);
    state.answeredSinceSkip = true;
    state.requests += 1;
  }

  /** The ask follows a skip with no completed request between: Claude Code reports the request too long, not a fresh ask (D8). */
  reactive(key: string): boolean {
    const state = this.states.get(key);
    return state?.lastDecision === 'skip' && !state.answeredSinceSkip;
  }

  /**
   * Whether a nudge goes out at this reading, one a call would compact at (`compacts`), recorded as sent: the party's
   * first since its last install, then one each time its context has grown by `every` past the last. None goes while a
   * call waits to install, nor between an install and the party's next reading: until then no size is measured.
   */
  nudgeDue(key: string, tokens: number, every: number): boolean {
    const state = this.get(key);
    if (state.stored?.compacts === true || state.absorbNext || (state.nudgedAt !== undefined && tokens < state.nudgedAt + every)) return false;
    state.nudgedAt = tokens;
    state.nudges += 1;
    return true;
  }

  /**
   * Whether a call from the party compacts: only once its context (`tokens`, its last reading) has reached `from`, where
   * its nudges start (nudge.ts `compactsFrom`). Before that a call only changes the party's held frontier: a compaction
   * writes the whole context again, which costs more than a small context saves, and a party that keeps its frontier
   * current would compact at every step. A woken party with no reading since has grown nothing. Not judged, so its call
   * compacts: a party no notice can reach (no `from`: its window unknown, or its model on the ignore list) and one with
   * no reading yet (a process just started). `always`: a sub-agent whose definition picks the moment (its type is on
   * the host's list) compacts at any size once it has a reading since its last wake.
   */
  compacts(key: string, tokens: number | undefined, from?: number, always = false): boolean {
    if (from === undefined) return true;
    if (this.get(key).absorbNext) return false;
    return tokens === undefined || always || tokens >= from;
  }

  /**
   * A compaction installed: the frontier goes, the nudges and the context size start over, and no reading
   * stands until the next request measures one, whose landing line then goes out. A party holding any item has passed one more round: its count
   * moves, due in its file. Returns a landing still waiting from an earlier install.
   */
  installed(key: string, landing?: Landing, at?: number, woke: PartyState['woke'] = landing && { mechanical: landing.kind === 'mechanical', ...(landing.before === undefined ? {} : { before: landing.before }) }): Landing | undefined {
    const earlier = this.get(key).landing;
    Object.assign(this.get(key), {
      stored: undefined,
      lastDecision: 'install',
      answeredSinceSkip: true,
      nudges: 0,
      percentShown: undefined, limitFrom: undefined,
      absorbNext: true,
      wokeAt: undefined,
      woke,
      inflated: false,
      compactedAt: 'next',
      floorSaid: undefined,
      nudgedAt: undefined,
      reading: undefined,
      base: undefined,
      replaced: undefined,
      landing,
      ...(at !== undefined ? { frontierAt: at, promptsShownAt: undefined } : {}),
    });
    const state = this.get(key), before = state.held ?? emptyHeld(), passed = roundPassed(before, state.files !== undefined), left = leftOf(before, passed, true);
    state.installs += 1;
    if (passed === before) return earlier;
    if (left.length > 0 || before.was !== undefined) state.files?.changed('frontier', left);
    state.files?.changed('rounds');
    state.held = passed;
    return earlier;
  }

  /** The party's model switch moved (model-switch.ts): held, and due in its file; none left is no switch. */
  switched(key: string, modelSwitch: ModelSwitch | undefined): void {
    const state = this.get(key), held: Held = { ...(state.held ?? emptyHeld()) };
    if (modelSwitch === undefined) delete held.modelSwitch;
    else held.modelSwitch = modelSwitch;
    state.held = held;
    state.files?.changed('modelSwitch');
  }

  /** The party starts over as if never seen: its agent finished, or the conversation was cleared. */
  forget(key: string): void {
    this.states.delete(key);
  }
}

/** The party is shown its frontier under the numbers it has now: a call's numbers are no longer read as those from before threads (core/frontier.ts `Frontier.was`). */
export function numbersShown({ held, files }: PartyState): void {
  if (held?.was !== undefined) (delete held.was, files?.changed('frontier'));
}

/** What a wake shows of a party's held frontier: its live orders, its storage listing and the file of what left it (with no files, none), whether it holds the task (`holdsTask`) and the frontier rendered, each finished thread folded and long finished step cut as the install then keeps it (lists.ts `roundPassed`), `rest` the file of what was cut, and each step's waits read against `agents`. */
export function heldShown(party: { held?: Held; files?: PartyFiles }, agents?: readonly AgentRow[] | { error: string }): { orders: Item[]; rounds: number; storage?: { dir: string; entries: StorageEntry[]; left?: string }; holdsTask: boolean; frontier: string; rest?: string } {
  const held = installedOf(party.held ?? emptyHeld(), party.files !== undefined), frontier = renderFrontier(held, waitsOf(agents));
  return { orders: held.orders, rounds: held.rounds, ...(party.files !== undefined ? { storage: { dir: storageDir(party.files), entries: held.storage, ...(party.files.holdsLeft ? { left: `${party.files.root}/${HISTORY_FILE}` } : {}) } } : {}), holdsTask: holdsTask(held), frontier, ...(party.files !== undefined && holdsCut(held) ? { rest: `${party.files.root}/${HISTORY_FILE}` } : {}) };
}
