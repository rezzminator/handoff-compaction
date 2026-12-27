// The adapter's state: what one process holds between its hooks (hooks/handoff-compaction.ts).
import { OneRun, Once } from './bounded';
import { HookRuns } from './hook-run';
import { newLedger, type Ledger, type PartyKey, type Submitted } from './ledger';
import { KeptCopies } from './kept';
import { type WakeCard } from './wake-row';
import { type CallMeasure } from './call-row';
import { Parties } from './parties';
import { type AskPoint, type UsageBreakdown } from './window';
import { SkipFold } from './log';
import { LevelStall, PluginLogQueue, type PluginLogFields } from './plugin-log';
import { resolveOptions, type ResolvedOptions } from './options';
import { ModelWindows } from './model-window';
import { type LaterCall } from './lacked-calls';
import { type CacheTtl } from './cache-ttl';
import { type ToolKind } from './register';

type Row = Record<string, unknown>;

export type State = {
  pinging: boolean; lacking: ReadonlySet<LaterCall>; marked: Set<string>; // marked: the mark files standing, by path (tasks.ts `TaskStore.mark`). pinging: a session start's install ping is in flight, a start meanwhile begins none; lacking: the `$.fs` calls this Claude Code lacks (lacked-calls.ts)
  config: ResolvedOptions;
  ignoredOptions: string[]; // The names of the options handed to `register`: none is read, the environment is the only home of an option.
  pluginLog?: PluginLogQueue; pluginLogDir?: string; pluginInitialized: boolean;
  pluginRows: Omit<PluginLogFields, 'plugin' | 'version' | 'session'>[]; pluginRowsLost: number; pluginFailing: boolean; // pluginRows: rows waiting for the level log, stamped as they came, at most its hold; pluginRowsLost: those the hold let go
  started?: Promise<void>; // `start`'s one run; unset again when an abort ended it
  configured?: boolean; // True once `start` has applied the environment layer to `config`: before it, `config` holds the defaults alone.
  home?: string; // The home directory, for the log directories.
  toolNames: Partial<Record<ToolKind, string>>; // Each tool's full name once registered.
  configDir?: string; // The Claude config directory, where transcripts are found.
  sessionId: Once<string>; // Cached session id for the transcript lookup; no process runs.
  restored: Map<PartyKey, Promise<boolean>>; fresh: Set<PartyKey>; unsaid: Map<PartyKey, { text: string; row: Row }>; // `fresh`: sub-agents seen spawning, none resumed. `unsaid`: warnings held for switchUnswitched. `restored`: parties whose kept prompts, skills and held frontier are put back this process, or being put back (restoreKept).
  toolTries: Record<ToolKind, number>; toolDue: Record<ToolKind, number>; // How many times registering each tool was tried, and when ($.clock ms) each unregistered one is next tried (register.ts `nextTry`; 0 before any try).
  registering?: Promise<void>; // The registration in progress: hooks that need a tool wait on it, so none registers twice.
  toolsAbandoned?: boolean; // Registering the tools has not finished within ENSURE_TOOLS_TIMEOUT_MS: no hook waits on it until it settles, and a late finish still names the tools.
  toolsSettled?: boolean; // Every tool is registered: no hook registers or sets a timer again.
  warned: Set<string>; pending: string[]; pendingLost: number; // pendingLost: rows that found no room while the environment layer was read (register.ts `holdPending`), counted in one row once it is.
  logFailures: Set<string>; // The log-write failures already shown: a log that cannot be written fails every flush the same way, and the user hears each failure once.
  rowsWriting: number; // Rows the decision append in flight carries; 0 when none is.
  levelRowsWriting: number; levelStall: LevelStall; // Level-log rows the write in flight carries, and the level log's stall clock.
  decisionWriter: OneRun; levelWriter: OneRun; // Each log's one write at a time: rows arriving meanwhile wait in its queue, so a stalled writer holds rows, never work.
  runs: HookRuns; // The hooks running and the rows their aborts leave (hook-run.ts).
  skips: SkipFold; // Routine skips fold into one `skips` row per streak.
  levelSkips: SkipFold; // The same fold for the level log, which writes whether or not the decision log is on.
  retained?: boolean; retentionCut?: boolean; // retained: old sessions' logs were cleaned up once this session (or tried); retentionCut: an abort cut that cleanup, its rows written once.
  writeError?: string; // Why the last decision append failed, while its rows wait in `pending`; cleared by the next append that succeeds.
  rowsDropped?: { rows: number; error: string; untold: number }; // Rows the hold let go this session, and the failure that dropped the last of them: counted at session end; `untold`, those let go as a row arrived, which the next failed write's line counts.
  logPath?: Promise<string | undefined>;
  mainAsks: number; parties: Parties; ledger: Ledger; sent: Set<number>; // mainAsks: how many times main's `session.compact` hook was called: unmoved by a compaction of main, Claude Code never asked this plugin; sent: the ledger seqs a facts journal holds, written or read back (restart.ts)
  inFlight: Map<string, { party: PartyKey; tool: string }>; // Skill and Agent calls running now, by tool_use_id: the party that made each, for skill attribution and a spawn's parent.
  pendingCommand?: string; submitted: Submitted[]; // The command main typed, until its first step: a skill it expands is main's; what the user submitted that has not entered main's conversation yet, oldest first (ledger.ts `enteredOf`), in memory alone.
  pendingSpawns: Set<string>; // agent.spawn calls running now: a skill loaded meanwhile is a preload of the one spawn.
  knownAgents: Map<string, string>; untold: Set<string>; unswitched: Set<PartyKey>; // Sub-agents spawned here, id to type: an ask for any other agent id is the engine's own (C6); those not sent SUBAGENT_SUFFIX yet (tellSubagent); parties whose request went out unswitched past main's restore's bound, until it lands (switchUnswitched).
  mainModel?: string; mainWindow?: number; cachePending?: CacheTtl; cacheSet?: CacheTtl; // Main's prompt-cache length a call's cache_1h asked, set at main's next compaction (cache-ttl.ts), and the length last set so, kept in main's state.json (restart.ts `SessionKept`, the length set only while this process's variable says it); Main's model as its last step named it (a sub-agent on that model id is measured against main's window), and its window as `$.session.usage()` last reported it: main's max context unless HANDOFF_COMPACTION_MAIN_MAX_CONTEXT is set.
  windows: ModelWindows; // Every other sub-agent model's window, as the Models API stated it this session.
  apiAsk?: AskPoint; breakdown?: UsageBreakdown; // Claude Code's ask point and the breakdown it was read from, at session start and each main-window read.
  calls: Map<string, CallMeasure>; cards: Map<string, WakeCard>; copies: KeptCopies; tablesRead: Once<boolean>; // What Claude Code measured of each handoff_compaction call's request, by `callKey`, and each install's card, by its row's key (wake-row.ts `rowKey`): what their rows draw; the messages an install kept, so a kept prompt is recorded once and a kept prompt or reply draws once (kept.ts `KeptCopies`). Each is the session's table in `$.state` (tablesOf, keepTables), held here once read.
  opened: Set<string>; installedSince: Set<string>; // opened: the list folds the person opened this process, by `foldKey` (a call row's list line draws its items once a click opens it, call-row.ts `withToggles`); installedSince: Parties this plugin compacted since their last reading: a fall in that reading is no unseen compaction.
};

/** A process's state as `register` begins it. */
export function newState(options: unknown): State {
  return {
    pinging: false, lacking: new Set(), marked: new Set(),
    config: resolveOptions(),
    ignoredOptions: options !== null && typeof options === 'object' ? Object.keys(options) : [],
    pluginRows: [], pluginRowsLost: 0, pluginInitialized: false, pluginFailing: false, runs: new HookRuns(),
    toolNames: {}, toolTries: { handoff_compaction: 0, look_back: 0 }, toolDue: { handoff_compaction: 0, look_back: 0 }, pendingLost: 0, mainAsks: 0,
    warned: new Set(), logFailures: new Set(), sessionId: new Once(), tablesRead: new Once(),
    pending: [], rowsWriting: 0, levelRowsWriting: 0, levelStall: new LevelStall(), decisionWriter: new OneRun(), levelWriter: new OneRun(), skips: new SkipFold(), levelSkips: new SkipFold(),
    parties: new Parties(), ledger: newLedger(), sent: new Set(), restored: new Map(),
    inFlight: new Map(), submitted: [], pendingSpawns: new Set(), knownAgents: new Map(), untold: new Set(), fresh: new Set(), unsaid: new Map(), unswitched: new Set(), installedSince: new Set(), opened: new Set(), calls: new Map(), cards: new Map(), copies: new KeptCopies(), windows: new ModelWindows(),
  };
}
