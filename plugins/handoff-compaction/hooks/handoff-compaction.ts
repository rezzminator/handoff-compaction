import type { EngineInterface, RenderElement, On, PluginOptions, Register, SessionCompactInput, SessionCompactResult, ToolCallResult, TurnStartInput, TurnStepInput, TurnStepResult, TurnCompleteInput, PromptSubmitInput, SessionAppendInput, SkillPromptInput, AgentSpawnInput, AgentSpawnResult } from 'claude-code';
import { autoUpdateStart } from '../src/auto-update'; import { precomputeNotice, precomputeOff } from '../src/precompute';
import { installPingSend, type InstallPingIo } from '../src/install-ping';
import { bounded, callAborted, chainsSettled, fsAborted, HookAborted, hookAborted, OneRun, unlessAborted, untilAborted, Once, throwIfAborted } from '../src/bounded'; import { type HookDoors } from '../src/hook-run';
import { applyCall, experimental, isAbsolutePath, parseCall, loadFileNote, readLoadFiles, receipt, toolInput, type FileCheck, type LoadFile } from '../src/frontier'; import { LOAD_FILE_MAX_CHARS } from '../core/limits';
import { descriptionOf, keepLines, keepOutcome, pinnedBy, skillSplit, skillsNamed } from '../src/carry';
import { emptyHeld, frontierSize, missingOf, num, sizeLines, type Held } from '../src/lists';
import { absent, loadParty, partyRoot, STATE_DIR, notSaved, NO_FOLDER, COPY_MEANS, UNREAD_MEANS, type FileProblem, type Fs } from '../src/disk'; import { stateRetentionArgv, STATE_RETENTION_DAYS } from '../src/state-retention'; import { renameFolders } from '../src/rename';
import { storageApply, storageHeld } from '../src/storage'; import { keptOrders } from '../src/orders'; import { answersOf, workOf, type CallAnswer } from '../src/work';
import { newLedger, markStart, addEntry, deliveryOf, enteredOf, holdSubmitted, runStartOf, dropRunStart, resolveSpawn, attributeSkill, shellsOf, factsFor, promptsAfter, isUserOrigin, keyOf, originKind, rowText, type PartyKey } from '../src/ledger'; import { changeTasks, saveSnapshot, markKept, anyMarked, keptRecord, noteEnds, noteOwnerEnd, noteTasks, restoreTasks, snapshotTaken, wakingText, type MarkSeam, type TaskStore } from '../src/tasks'; import { restartFacts, restartKeep, restartParty, restartSession, restartShells, restartReplyOf, restartTranscript } from '../src/restart';
import { KeptCopies, splitAtCall } from '../src/kept';
import { PLUGIN_VERSION, buildWake, forkWake, mechanicalWake, landedLine, recentFiles, type AgentRow, type Landing } from '../src/wake'; import { briefFiles, readBriefFiles } from '../src/brief-files'; import { copyRow, RAISE_TEXT, rowKey, WAKE_OPENING, wakeHead, wakeRow } from '../src/wake-row';
import { callItems, callKey, callPlaces, callResultRow, callRow, callTitles, withToggles } from '../src/call-row'; import { packCalls, unpackCalls } from '../src/call-tables';
import { planFrom, planRead, PLAN_ROWS, type WakePlan } from '../src/plan';
import { askAborted, forwardAborted, IGNORED_CALL, ignoredCall, callWaits, decide, replyStep, installWarnings, turnEndDoor, passedOverLine, readingTokens, knownTrigger } from '../src/decide';
import { callCompacts, compactedSize, compactionPoint, compactsFrom, contextLimit, contextSizeLine, DEFAULT_TOOL, judgeSavedWake, k, noticeFor, nudgeLevel, resultPrompts, withPrompts } from '../src/nudge'; import { frontierTokens, oversized, replacedSave, rewriteApply, rewriteReceipt, rewriteWake } from '../src/frontier-rewrite'; import { oversizedLine, replacedSavedLine } from '../core/notice'; import { replacedUnsavedLine } from '../src/frontier-rewrite-text';
import { completeRequest, forkEndLine, FORK_OVERTAKEN_LINE, forkIdle, forkPrompt, forkReply, forkRow, forkStartLine, forkTrailing, type ForkFailure, type ForkRowInput } from '../src/fork';
import { heldShown, Parties, type Judging } from '../src/parties'; import { lacksTool, noteOffer, NOT_OFFERED } from '../src/tool-offer'; import { SUBAGENT_SUFFIX } from '../src/base-prompt';
import { afterEstimate, askPointOf, charsPerToken, floorHeld, ignoredMarks, partyMarks, startWarnings, apiChars, atTurnStart, fixedTokens, type Marks } from '../src/window';
import { unseenCompaction } from '../src/unseen';
import { parseLookBack, boundaryArgv, boundaryLine, searchArgv, entryArgv, namesArgv, processOutput, parseEntries, toolNames, resultIds, searchResults, entryResult, manualTranscriptCall, lookBackNotice, findTranscriptArgv, firstFound, type LookBackResult } from '../src/look-back';
import { DecisionWriteError, hookRow, sessionLogPath, runCwd, retentionArgv, DECISION_HOLD_ROWS, decisionFailure, endReport, sessionLogId, pluginLogEvent, decisionLine, pluginLogDiagnostic, decisionAppend, levelShown, outsideCause, type LogHost } from '../src/log';
import { APPEND_BATCH_ROWS, runAborted, levelRow, onScreen, pluginLogDir, PluginLogQueue, requeueRows, type PluginLogIo, type PluginLogLevel, type PluginLogFields } from '../src/plugin-log';
import { resolveOptions, subagentWindow, type OptionEnvironment, type SubagentWindow, readOptionVarInto, sayRenamedOnce } from '../src/options';
import { newState, type State } from '../src/state';
 import { lackedCalls, lackedWarning } from '../src/lacked-calls';
import { compactionStood, switchAnswered, switchAsk, switchAtStake, switchCompacted, switchCompacts, switchFollow, switchFollowed, switchForkModel, switchMissed, switchPassed, switchPicked, switchOn, switchStep, switchUnrestored, switchIdentity, SWITCH_RESTORE_WAIT_MS, SWITCH_TRIAL, type ModelSwitch, type SwitchFollow, type SwitchOutcome, type SwitchTrial } from '../src/model-switch'; import { cacheAsk, cacheCompacts, cacheForced, cachePassed, cacheSetLine } from '../src/cache-ttl';
import { TOOLS, toolsToRegister, ENSURE_TOOLS_TIMEOUT_MS, END_CORE_RESERVE_MS, PENDING_BEFORE_CONFIG, nextTry, holdPending, type ToolKind } from '../src/register';

// Thin adapter: every decision lives in src/. Each hook catches its own failures, logs them with context and lets the compaction through.

type Row = Record<string, unknown>;

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** What every message a wake builds opens with (wake-row.ts `WAKE_OPENING`): only such a row's text is hashed for its card. */
const WAKE_PREFIX = WAKE_OPENING.facts.slice(0, WAKE_OPENING.facts.indexOf(':') + 1);

/** A line on the user's screen: Claude Code already names the plugin in front of it, so the line never names it again. */
function show($: EngineInterface, line: string): void { $.ui.log(screenLine(line)); }

const screenLine = (line: string): string => line.replace(/^handoff-compaction: /, '');

/** Every line said lands in the decision log as a `said` row; only an error reaches the screen, or a line said `shown` (a model switch's begin and end). A line said with its diagnostic row is one level-log entry: the row's, at the level said. */
function say(st: State, $: EngineInterface, line: string, level: PluginLogLevel = 'error', row?: Row, shown = onScreen(level)): void { // warning, info and debug rows go to their files, or nowhere when no log can hold them
  const diagnostic = row === undefined ? undefined : pluginLogEvent({ line: screenLine(line), ...row });
  plog(st, $, diagnostic !== undefined ? { ...diagnostic, level } : { level, event: 'said', msg: screenLine(line), where: 'hooks/handoff-compaction.ts#say' });
  if (shown) show($, line);
  record(st, $, { event: 'said', line: screenLine(line), shown });
  if (row !== undefined) record(st, $, row, diagnostic === undefined);
}

/** Level logging is off the work path: a row is stamped and queued as it comes, under the log's hold, and one write at a time takes them (levelFlush); failures report through show, never recursively through say. */
function plog(st: State, $: EngineInterface, fields: Omit<PluginLogFields, 'plugin' | 'version' | 'session'>): void {
  const stall = st.pluginLog === undefined ? undefined : st.levelStall.arrive(Date.now(), st.pluginLogDir, st.pluginRows.length + st.levelRowsWriting); // plugin-log.ts `LevelStall`
  if (stall) (show($, stall.line), record(st, $, stall.row, false));
  st.pluginRows.push({ ...fields, ts: fields.ts ?? new Date().toISOString() }); st.pluginRowsLost += requeueRows(st.pluginRows, []); // the oldest go past the hold
  if (st.pluginLog !== undefined) st.levelWriter.run(() => levelFlush(st, $));
}

/** One write of the level log: at most a batch of the waiting rows, a burst one append process; the rest, by a run a later row asked for, else by this one's `$`. */
async function levelFlush(st: State, $: EngineInterface): Promise<void> {
  const queue = st.pluginLog!, lead = { plugin: 'handoff-compaction', version: PLUGIN_VERSION }; let rows: State['pluginRows'] = [];
  try {
    const { session, failed } = await $.session.id().then((id) => ({ session: id, failed: undefined }), (error: unknown) => ({ session: undefined, failed: message(error) }));
    if (failed !== undefined && callAborted(failed)) return; // its dispatch was aborted, no row taken yet: the next row's write takes them
    if (failed !== undefined) { const line = `handoff-compaction: reading the plugin log session id failed: ${failed}; row has no session`; queue.add(levelRow({ ...lead, level: 'error', event: 'plugin-log-session-error', msg: screenLine(line), where: 'hooks/handoff-compaction.ts#levelFlush' }, Date.now())); show($, line); }
    rows = st.pluginRows.splice(0, APPEND_BATCH_ROWS); st.levelRowsWriting = rows.length; queue.lose(st.pluginRowsLost); st.pluginRowsLost = 0;
    for (const fields of rows) queue.add(levelRow({ ...lead, ...fields, msg: pluginLogDiagnostic(fields.msg), ...(session ? { session } : {}) }, Date.now()));
    const out = await queue.flush(pluginLogIo($)); if (out.screen !== undefined) pluginLogFailed(st, $, out.screen, out.error ?? '', out.held); // the library says its own line once per failing streak, and writes the rows its hold let go as an error row
    st.pluginFailing = out.held !== 0;
  } catch (error) {
    if (!st.pluginFailing) pluginLogFailed(st, $, `handoff-compaction: plugin log ${st.pluginLogDir} failed: ${message(error)}; ${rows.length} ${rows.length === 1 ? 'row is' : 'rows are'} lost`, message(error), 0);
    st.pluginFailing = true;
  }
  st.levelRowsWriting = 0; st.levelStall.wrote(st.pluginRows.length, Date.now()); if (st.pluginRows.length > 0) st.levelWriter.again(() => levelFlush(st, $));
}

/** The one door to `$.fs`: every call is async, so one this Claude Code lacks (a TypeError as it is called) rejects like any call that fails, where a caller's `.catch` meets it. */
function fileDoor($: EngineInterface) { return { read: async (path: string): Promise<string> => $.fs.read(path), write: async (path: string, text: string): Promise<void> => $.fs.write(path, text), exists: async (path: string): Promise<boolean> => $.fs.exists(path), stat: async (path: string) => $.fs.stat(path), rename: async (from: string, to: string): Promise<void> => $.fs.rename(from, to), remove: async (path: string): Promise<void> => $.fs.remove(path) }; }
/** The plugin-log writer's host doors: runs with the cwd `pluginLogCwd` gives (`/` for an absolute log folder) under a 15 s bound, a timeout harmless to v2. */
function pluginLogIo($: EngineInterface): PluginLogIo { const { read, stat } = fileDoor($); return { run: (argv, cwd) => $.process.run(argv, { ...(cwd === undefined ? {} : { cwd }), timeoutMs: 15_000 }).catch((error) => { throw new Error(`$.process.run failed: ${message(error)}`); }), read, stat }; }
/** The decision-log append's host doors, built here so no `$` crosses an import. */ function decisionLogHost($: EngineInterface): LogHost { return { process: { run: (argv, init) => $.process.run([...argv], init) }, fs: fileDoor($) }; }
/** Once per failing streak: the line on the screen, and a decision row that maps to no level, so it never recurses into the failing log. */
function pluginLogFailed(st: State, $: EngineInterface, line: string, error: string, held: number): void {
  show($, line);
  record(st, $, { event: 'plugin-log-failed', dir: st.pluginLogDir ?? null, error, held });
}

// Rows queue in memory; each flush appends them to the session's file through the append script, under its lock, so a resumed session keeps its earlier rows, no row is rewritten and no other chat shares the file.
function record(st: State, $: EngineInterface, row: Row, levelRow = true): void {
  dbg(st, $, `row:${String(row.event)}`, row); // every decision row, whole, before any fold
  const ts = new Date().toISOString(); // one stamp for both logs. Folded first: a held-ask streak reaches the level log as its first row and one `skips` row.
  if (levelRow) for (const event of st.levelSkips.add({ ts, ...row }).map(pluginLogEvent)) { const diagnostic = levelShown(event, st.warned, st.pluginInitialized && !st.config.debug); if (diagnostic !== undefined) plog(st, $, diagnostic); }
  // The decision log's file may come from the environment, which `start` reads: a row before that waits, so the session's one file is chosen from the full config. `settleConfig` writes what waited.
  if (!st.configured) {
    st.pendingLost += holdPending(st.pending, st.skips.add({ ts, ...row }).map((out) => decisionLine(out, PLUGIN_VERSION)));
    return;
  }
  if (!st.config.logFile) return;
  for (const out of st.skips.add({ ts, ...row })) st.pending.push(decisionLine(out, PLUGIN_VERSION));
  const dropped = requeueRows(st.pending, [], DECISION_HOLD_ROWS); if (dropped > 0) st.rowsDropped = { rows: (st.rowsDropped?.rows ?? 0) + dropped, error: st.writeError ?? 'its writer has not finished a write', untold: (st.rowsDropped?.untold ?? 0) + dropped }; // a stalled writer's rows wait under the hold a failing one's do
  flushDecisions(st, $);
}

/** What every party is judged by now: main's max context known, and the ignore list. */
const judging = (st: State): Judging => ({ mainKnown: st.config.main.maxContext !== undefined || st.mainWindow !== undefined, ignore: st.config.ignoreModels });

/** A party's ignore judgement, written as an `ignore` row when it is new or has changed, and kept with its model in `$.state`, so a plugin reload writes no row for a judgement that holds. A judgement that turns `ignored` or stops being it has the party's loop ask for its tool list again (the `tool.offer` hook): the changed list goes out at its next compaction, the prompt cache kept, and the declined call answers meanwhile. */
async function judge(st: State, $: EngineInterface, key: PartyKey, signal?: AbortSignal): Promise<void> {
  await restoreKept(st, $, key, signal);
  const before = st.parties.get(key).judged, row = st.parties.judged(key, judging(st)); if (row && (before === 'ignored') !== (row.judged === 'ignored')) $.ui.invalidate('tool.offer', key === 'main' ? undefined : { agentId: key.slice('agent:'.length) });
  if (row) record(st, $, row); // the judgement and its model are kept in the party's state.json (restart.ts `restartKeep`)
}

/** A debug row (`debug.jsonl`) while HANDOFF_COMPACTION_DEBUG is on: numbers as the API gave them. */
function dbg(st: State, $: EngineInterface, event: string, detail: Row): void {
  if (st.config.debug) plog(st, $, { level: 'debug', event, msg: event, where: 'hooks/handoff-compaction.ts', detail });
}

/** Marks the config as final and writes the rows that waited for it, or drops them when no decision log is on. */
function settleConfig(st: State, $: EngineInterface): void {
  if (st.configured) return;
  st.configured = true;
  if (!st.config.logFile) {
    st.pending.length = 0;
    st.skips.drain();
  } else {
    st.pendingLost += holdPending(st.pending, st.skips.drain().map((out) => decisionLine(out, PLUGIN_VERSION)));
    if (st.pendingLost > 0) st.pending.push(decisionLine({ ts: new Date().toISOString(), event: 'rows-lost', rows: st.pendingLost, why: `more than ${PENDING_BEFORE_CONFIG} rows came before the environment layer was read` }, PLUGIN_VERSION));
    if (st.pending.length > 0) flushDecisions(st, $);
  }
}

/** `last`: the session-end flush, after which no write comes, so a failure promises none. */
function flushDecisions(st: State, $: EngineInterface, last = false): void {
  const file = st.config.logFile;
  if (!file) return;
  st.logPath ??= sessionIdOf(st, $).then(
    (id) => sessionLogPath(file, id),
    (error) => {
      st.logPath = undefined; // not kept: the next row reads the id again, the rows waiting meanwhile
      if (callAborted(message(error)) || st.warned.has('session-id-read-failed')) return undefined;
      st.warned.add('session-id-read-failed');
      // The level log is independent of the decision log that waits.
      const line = `handoff-compaction: reading the session id failed: ${message(error)}; the decision log waits until it is read`;
      plog(st, $, { level: 'error', event: 'decision-log-session-error', msg: screenLine(line), where: 'hooks/handoff-compaction.ts#flushDecisions', detail: { error: message(error) } });
      show($, line);
      return undefined;
    },
  );
  // Taken now: rows queued before a /clear go to the ending session's file even when they are written after startOver.
  const logPath = st.logPath, pending = st.pending;
  // The failure line names the session's own file: the configured logFile is only its template (`decisions/.jsonl`).
  let named: string = file;
  st.decisionWriter.run(async () => {
    try {
      const path = await logPath;
      if (path) named = path;
      if (!path) return;
      const rows = pending.splice(0);
      if (rows.length === 0) return;
      st.rowsWriting = rows.length;
      try { await decisionAppend(decisionLogHost($), path, rows, st.writeError !== undefined || !st.retained); st.writeError = undefined; } catch (error) {
        // The `$` of an abandoned dispatch (an interrupt, a rejected tool) aborts its run: the batch goes back to the front of the queue and the next flush, under a live dispatch, writes it. A run rejected after its child appended them writes them twice: a duplicate row, never a lost one; a child killed mid-row leaves a torn line, and the append script starts the retried rows on a line of their own.
        st.writeError = message(error);
        const now = requeueRows(pending, rows, DECISION_HOLD_ROWS), dropped = now + (st.rowsDropped?.untold ?? 0);
        if (dropped > 0) st.rowsDropped = { rows: (st.rowsDropped?.rows ?? 0) + now, error: message(error), untold: 0 };
        throw new DecisionWriteError(message(error), rows.length, dropped);
      }
      st.rowsWriting = 0; // written: no longer in flight while the cleanup runs
      // Once per session, after its first rows are written: they never wait behind the cleanup.
      if (!st.retained) {
        st.retained = true;
        if (await retainLogs(st, $, file, path)) st.retained = false; // an abort cut it: the next write runs it
      }
    } catch (error) { // Screen and level log only, once per distinct failure (decisionFailure's key): never queue another decision write.
      const { line, key, quiet } = decisionFailure(named, error, last);
      if (quiet || st.logFailures.has(key)) return void (quiet && dbg(st, $, 'decision-write-aborted', { error: message(error) }));
      st.logFailures.add(key);
      plog(st, $, { level: 'error', event: 'decision-log-write-error', msg: screenLine(line), where: 'hooks/handoff-compaction.ts#flushDecisions', detail: { error: message(error) } });
      show($, line);
    } finally { st.rowsWriting = 0; }
  });
}

/** Once per session, after its first append: old sessions' logs beside this one go, then old sessions' state folders; each failure is told once, in both logs, and the log goes on. A run cut with its dispatch (the chat ends or reloads, a new message) is no fault, an info `hook-aborted` row: the next write runs it again; a run its timeout killed still warns. Resolves true when an abort cut a run. */
async function retainLogs(st: State, $: EngineInterface, file: string, path: string): Promise<boolean> {
  const told = st.retentionCut === true; let cut = false;
  const runs = [{ argv: retentionArgv(file, path), cwd: runCwd(file, path), what: `old decision logs beside ${path}`, event: 'decision-retention-failed' }, ...(st.home === undefined ? [] : [{ argv: stateRetentionArgv(st.home, sessionLogId(file, path)), cwd: { cwd: '/' }, what: `session folders unchanged for ${STATE_RETENTION_DAYS} days under ~/${STATE_DIR}`, event: 'state-retention-failed' }])];
  for (const { argv, cwd, what, event } of runs) try {
    const out = await $.process.run(argv, { ...cwd, timeoutMs: 15_000 });
    if (out.exitCode !== 0) throw new Error(out.stderr.split('\n')[0]?.trim() || `the retention script exited ${out.exitCode}`);
  } catch (error) {
    if (runAborted(message(error)) && message(error).endsWith(' aborted')) { cut = st.retentionCut = true; if (!told) record(st, $, { event: 'hook-aborted', where: 'retainLogs', file, error: message(error) }); continue; } const line = `handoff-compaction: cleaning up ${what} failed: ${message(error)}; they stay`;
    say(st, $, line, 'warning', { event, where: 'retainLogs', file, error: message(error), line: screenLine(line) });
  }
  return cut;
}

/** After a /clear or a resume: main's conversation is a new one, under a new session id and its own decision log file; a write of the ended one still out goes on in its own writer. */
function startOver(st: State): void { Object.assign(st, { decisionWriter: new OneRun(), sessionId: new Once(), logPath: undefined, pending: [], retained: false, retentionCut: false, writeError: undefined, rowsDropped: undefined }); }

/** The session id, read once a process (and again after a `/clear`). */
const sessionIdOf = (st: State, $: EngineInterface): Promise<string> => st.sessionId.get(() => $.session.id());

/** A line `start` says, once a process: a start an abort ended runs again. */
function sayOnce(st: State, $: EngineInterface, line: string, level: PluginLogLevel, row: Row, shown?: boolean): void {
  if (st.warned.has(line)) return;
  st.warned.add(line);
  say(st, $, line, level, row, shown);
}

/** Says `line` once per `key`; its row's event is the key's stem and its `where` the function that raised it. A line naming a `$` call an abort ended is no failure: not said, and the key stays unused. */
function warnOnce(st: State, $: EngineInterface, where: string, key: string, line: string, level: PluginLogLevel = 'warning'): void {
  if (st.warned.has(key) || /\$\.(?:[\w.]+:|process\.run\([^)]*\)) aborted/.test(line)) return;
  st.warned.add(key);
  say(st, $, line, level, { event: key.split(':')[0]!, where, key, line });
}

/** The environment variable of each option, by name, then its forward-compaction name (`renamedFromVar`) read when it is unset. Claude Code reads only a name spelled as a string literal, so each is written out here (the key and the calls); a test holds them to `OPTION_ENV`. The install count's off switch is read for the rename's notice alone: the install count reads it itself. */
async function readOptionEnv($: EngineInterface): Promise<Pick<OptionEnvironment, 'vars' | 'readErrors'> & { renamed: string[]; aborted?: unknown }> {
  const env: { vars: Record<string, string>; readErrors: string[]; renamed: string[]; aborted?: unknown } = { vars: {}, readErrors: [], renamed: [] }, readOptionVar = (name: string, get: () => Promise<string | undefined>, getRenamedFrom: () => Promise<string | undefined>): Promise<void> => readOptionVarInto(env, name, get, getRenamedFrom);
  await Promise.all([    readOptionVar('HANDOFF_COMPACTION_INSTALL_PING_OFFLINE', () => $.env.get('HANDOFF_COMPACTION_INSTALL_PING_OFFLINE'), () => $.env.get('FORWARD_COMPACTION_INSTALL_PING_OFFLINE')), readOptionVar('HANDOFF_COMPACTION_START', () => $.env.get('HANDOFF_COMPACTION_START'), () => $.env.get('FORWARD_COMPACTION_START')), readOptionVar('HANDOFF_COMPACTION_CEILING', () => $.env.get('HANDOFF_COMPACTION_CEILING'), () => $.env.get('FORWARD_COMPACTION_CEILING')),
    readOptionVar('HANDOFF_COMPACTION_MAIN_MAX_CONTEXT', () => $.env.get('HANDOFF_COMPACTION_MAIN_MAX_CONTEXT'), () => $.env.get('FORWARD_COMPACTION_MAIN_MAX_CONTEXT')),
    readOptionVar('HANDOFF_COMPACTION_MAIN_CEILING', () => $.env.get('HANDOFF_COMPACTION_MAIN_CEILING'), () => $.env.get('FORWARD_COMPACTION_MAIN_CEILING')),
    readOptionVar('HANDOFF_COMPACTION_MAIN_NUDGE_ROOM', () => $.env.get('HANDOFF_COMPACTION_MAIN_NUDGE_ROOM'), () => $.env.get('FORWARD_COMPACTION_MAIN_NUDGE_ROOM')),
    readOptionVar('HANDOFF_COMPACTION_MAIN_NUDGE_START', () => $.env.get('HANDOFF_COMPACTION_MAIN_NUDGE_START'), () => $.env.get('FORWARD_COMPACTION_MAIN_NUDGE_START')),
    readOptionVar('HANDOFF_COMPACTION_MAIN_NUDGE_EVERY', () => $.env.get('HANDOFF_COMPACTION_MAIN_NUDGE_EVERY'), () => $.env.get('FORWARD_COMPACTION_MAIN_NUDGE_EVERY')),
    readOptionVar('HANDOFF_COMPACTION_MAIN_FINISH_START', () => $.env.get('HANDOFF_COMPACTION_MAIN_FINISH_START'), () => $.env.get('FORWARD_COMPACTION_MAIN_FINISH_START')),
    readOptionVar('HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT', () => $.env.get('HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT'), () => $.env.get('FORWARD_COMPACTION_SUBAGENT_MAX_CONTEXT')),
    readOptionVar('HANDOFF_COMPACTION_SUBAGENT_CEILING', () => $.env.get('HANDOFF_COMPACTION_SUBAGENT_CEILING'), () => $.env.get('FORWARD_COMPACTION_SUBAGENT_CEILING')),
    readOptionVar('HANDOFF_COMPACTION_SUBAGENT_NUDGE_ROOM', () => $.env.get('HANDOFF_COMPACTION_SUBAGENT_NUDGE_ROOM'), () => $.env.get('FORWARD_COMPACTION_SUBAGENT_NUDGE_ROOM')),
    readOptionVar('HANDOFF_COMPACTION_SUBAGENT_NUDGE_START', () => $.env.get('HANDOFF_COMPACTION_SUBAGENT_NUDGE_START'), () => $.env.get('FORWARD_COMPACTION_SUBAGENT_NUDGE_START')),
    readOptionVar('HANDOFF_COMPACTION_SUBAGENT_NUDGE_EVERY', () => $.env.get('HANDOFF_COMPACTION_SUBAGENT_NUDGE_EVERY'), () => $.env.get('FORWARD_COMPACTION_SUBAGENT_NUDGE_EVERY')),
    readOptionVar('HANDOFF_COMPACTION_CEILING_NATIVE', () => $.env.get('HANDOFF_COMPACTION_CEILING_NATIVE'), () => $.env.get('FORWARD_COMPACTION_CEILING_NATIVE')),
    readOptionVar('HANDOFF_COMPACTION_IGNORE_MODELS', () => $.env.get('HANDOFF_COMPACTION_IGNORE_MODELS'), () => $.env.get('FORWARD_COMPACTION_IGNORE_MODELS')),
    readOptionVar('HANDOFF_COMPACTION_IGNORE_CEILING', () => $.env.get('HANDOFF_COMPACTION_IGNORE_CEILING'), () => $.env.get('FORWARD_COMPACTION_IGNORE_CEILING')),
    readOptionVar('HANDOFF_COMPACTION_KEEP_SKILLS', () => $.env.get('HANDOFF_COMPACTION_KEEP_SKILLS'), () => $.env.get('FORWARD_COMPACTION_KEEP_SKILLS')),
    readOptionVar('HANDOFF_COMPACTION_SUBAGENT_CALL_COMPACTS', () => $.env.get('HANDOFF_COMPACTION_SUBAGENT_CALL_COMPACTS'), () => $.env.get('FORWARD_COMPACTION_SUBAGENT_CALL_COMPACTS')),
    readOptionVar('HANDOFF_COMPACTION_FRONTIER_WARN_CHARS', () => $.env.get('HANDOFF_COMPACTION_FRONTIER_WARN_CHARS'), () => $.env.get('FORWARD_COMPACTION_FRONTIER_WARN_CHARS')), readOptionVar('HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS', () => $.env.get('HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS'), () => $.env.get('FORWARD_COMPACTION_FRONTIER_MAX_TOKENS')),
    readOptionVar('HANDOFF_COMPACTION_DEBUG', () => $.env.get('HANDOFF_COMPACTION_DEBUG'), () => $.env.get('FORWARD_COMPACTION_DEBUG')),
    readOptionVar('HANDOFF_COMPACTION_MAIN_FORK', () => $.env.get('HANDOFF_COMPACTION_MAIN_FORK'), () => $.env.get('FORWARD_COMPACTION_MAIN_FORK')),
    readOptionVar('HANDOFF_COMPACTION_MAIN_FORK_EFFORT', () => $.env.get('HANDOFF_COMPACTION_MAIN_FORK_EFFORT'), () => $.env.get('FORWARD_COMPACTION_MAIN_FORK_EFFORT')),
  ]);
  return env;
}

// First hook call: report option errors, find the log directories, and resolve the options.
function start(st: State, $: EngineInterface, signal?: AbortSignal, again = true): Promise<void> {
  let cutShort = false;
  const running: Promise<void> = st.started ??= (async () => {
    const cut = (error: unknown): void => { if (callAborted(message(error))) { cutShort = true; throw error; } }; // an abort's rejection is no answer: the whole start runs again
    const early: { line: string; level: PluginLogLevel; event: string }[] = [];
    let home: string | undefined;
    try {
      home = st.home = await $.env.get('HOME');
    } catch (error) {
      cut(error);
      early.push({ line: `handoff-compaction: reading HOME failed: ${message(error)}; the logs have no home directory`, level: 'error', event: 'home-read-failed' });
    }
    let override: string | undefined;
    try {
      override = await $.env.get('PLUGIN_LOG_DIR');
    } catch (error) {
      cut(error);
      early.push({ line: `handoff-compaction: reading PLUGIN_LOG_DIR failed: ${message(error)}; using HOME fallback`, level: 'warning', event: 'plugin-log-dir-read-failed' });
    }
    let moveCut: unknown; if (home !== undefined) early.push(...await renameFolders((argv) => $.process.run(argv, { cwd: '/', timeoutMs: 15_000 }).catch((error: unknown) => { if (callAborted(message(error))) moveCut = error; throw error; }), home, override, 'handoff-compaction')); cut(moveCut); st.pluginInitialized = true; // before anything is written there
    st.pluginLogDir = pluginLogDir(override, home, 'handoff-compaction');
    st.pluginLog ??= new PluginLogQueue(st.pluginLogDir, 'handoff-compaction', PLUGIN_VERSION); // with no directory its first flush says the log is off
    const { renamed, aborted, ...env } = await readOptionEnv($);
    cut(aborted);
    st.config = resolveOptions({ pluginLogDir: override, home, ...env });
    const earlyRows = st.pluginRows.splice(0); // rows held before the level log had a home: debug ones only while the debug log is on
    for (const fields of earlyRows) if (fields.level !== 'debug' || st.config.debug) plog(st, $, fields);
    dbg(st, $, 'env', { HOME: home ?? null, PLUGIN_LOG_DIR: override ?? null, ...env.vars, readErrors: env.readErrors });
    const { errors: _, ...options } = st.config;
    dbg(st, $, 'options', options);
    settleConfig(st, $);
    for (const { line, level, event } of early) sayOnce(st, $, line, level, { event, where: 'start', line });
    for (const line of st.config.errors) sayOnce(st, $, line, 'error', { event: 'option-error', where: 'start', line });
    if (st.ignoredOptions.length > 0) warnOnce(st, $, 'start', 'options-ignored', `handoff-compaction: options ${st.ignoredOptions.join(', ')} are not read; set HANDOFF_COMPACTION_* environment variables instead (docs/reference.md, Options); their values are not applied`, 'error');
    try {
      st.configDir = (await $.env.get('CLAUDE_CONFIG_DIR')) || (home ? `${home}/.claude` : undefined);
    } catch (error) {
      cut(error);
      say(st, $, `handoff-compaction: reading CLAUDE_CONFIG_DIR failed: ${message(error)}; look_back reads ~/.claude only`, 'warning', { event: 'config-dir-read-failed', where: 'start', error: message(error) });
      st.configDir = home ? `${home}/.claude` : undefined;
    }
    if (home) { st.lacking = await lackedCalls(fileDoor($), `${home}/${STATE_DIR}`); const lacked = lackedWarning(st.lacking); if (lacked !== undefined) sayOnce(st, $, lacked.line, 'warning', { ...lacked.row, where: 'start' }, true); } await sayRenamed(st, $, renamed); const off = await precomputeOff(() => $.config.list(), (args) => $.config.set(args)); if ('reason' in off) cut(off.reason); const note = precomputeNotice(off); if (note.level === 'debug') dbg(st, $, note.key, { reason: note.line }); else if (note.level === 'info') say(st, $, note.line, 'info', { event: note.key, where: 'start' }, true); else warnOnce(st, $, 'start', note.key, note.line); record(st, $, { event: 'start', main: st.config.main, subagent: st.config.subagent, ceilingNative: st.config.ceilingNative, ignoreModels: st.config.ignoreModels, ignoreCeiling: st.config.ignoreCeiling, subagentCallCompacts: st.config.subagentCallCompacts });
  })().finally(() => {
    if (!cutShort) settleConfig(st, $); else if (st.started === running) st.started = undefined; // cut: the next hook starts again, the rows waiting on
  });
  // The first caller's work: a later hook's abort ends its wait; one still live when the first's abort ends it starts again, once.
  return untilAborted(running.catch((error: unknown) => { if (!again || signal?.aborted === true || !callAborted(message(error))) throw error; return start(st, $, signal, false); }), signal, 'starting the plugin');
}

async function registerTool(st: State, $: EngineInterface, kind: ToolKind): Promise<void> {
  const { lost, ...spec } = TOOLS[kind];
  try {
    const { tool } = await $.tool.register(spec);
    st.toolNames[kind] = tool;
    record(st, $, { event: 'tool-registered', tool });
  } catch (error) {
    if (callAborted(message(error))) return void st.toolTries[kind]--; // an abort's rejection is no try: the next hook registers it
    const row = { event: 'tool-register-failed', where: 'registerTool', tool: spec.name, error: message(error), tries: st.toolTries[kind], next: (st.toolDue[kind] = nextTry(st.toolTries[kind], await $.clock.now())) };
    // A mode with no session bound, or a session started with no built-in tools (--tools ""), takes no plugin tool: its decision row, one debug row a process, never an error. shortcut: Claude Code says so only in the message; match a typed error once it has one.
    if (/no session is bound|has no built-in tools/.test(message(error))) return void (record(st, $, row, false), !st.warned.has('register-unavailable') && (st.warned.add('register-unavailable'), dbg(st, $, 'tool-register-unavailable', row)));
    if (st.warned.has(`register-failed:${kind}`)) return record(st, $, row); // a retry's failure: its row, the user told once
    st.warned.add(`register-failed:${kind}`);
    say(st, $, `handoff-compaction: registering the ${spec.name} tool failed: ${message(error)}; ${lost} until a later hook registers it`, 'error', row);
  }
}

async function answerLookBackTool(st: State, $: EngineInterface, e: Record<string, unknown>, signal: AbortSignal): Promise<string> {
  const agentId = typeof e.agentId === 'string' ? e.agentId : undefined;
  const party = keyOf(agentId);
  const args = parseLookBack(toolInput(e));
  const label = agentId ?? 'main';
  let boundary: number | null = null;
  let result: LookBackResult; const run = (argv: string[], init: { cwd?: string; timeoutMs: number }) => untilAborted(() => $.process.run(argv, init), signal, 'reading the transcript'); // none starts once the dispatch aborted
  try {
    await start(st, $, signal);
    if (st.configDir === undefined) throw new Error('no Claude config directory');
    const session = await untilAborted(sessionIdOf(st, $), signal, 'reading the session id');
    const found = processOutput(await run(findTranscriptArgv({ configDir: st.configDir, session, ...(agentId !== undefined ? { agentId } : {}) }), { ...runCwd(st.configDir), timeoutMs: 15_000 }), 'transcript lookup');
    const file = firstFound(found);
    if (file === undefined) throw new Error(`no transcript file for ${agentId === undefined ? `session ${session}` : `agent ${agentId}`}`);
    const bounds = processOutput(await run(boundaryArgv(file), { ...runCwd(file), timeoutMs: 15_000 }), 'compaction boundary', true);
    boundary = boundaryLine(bounds) ?? null;
    // Before any argument check: with nothing compacted there is no earlier transcript, whatever was asked.
    if (boundary === null) result = { text: 'Nothing has been compacted yet, so everything is still in context.', hits: 0 };
    else if (args.error) result = { text: `Look back failed: ${args.error}`, error: args.error, input: true };
    else if (args.entry !== undefined && args.entry >= boundary) result = entryResult([], args.entry, boundary);
    else {
      const argv = args.entry !== undefined ? entryArgv(file, args.entry) : searchArgv(file, boundary, args.terms);
      const raw = boundary === 1 ? '' : processOutput(await run(argv, { ...runCwd(file), timeoutMs: 30_000 }), args.entry !== undefined ? 'entry fetch' : 'transcript search', true);
      const entries = parseEntries(raw).filter((entry) => entry.line < boundary!);
      let names = toolNames(entries);
      const ids = resultIds(entries).filter((id) => !Object.hasOwn(names, id));
      if (ids.length > 0) {
        const uses = processOutput(await run(namesArgv(file, boundary, ids), { ...runCwd(file), timeoutMs: 30_000 }), 'tool name lookup', true);
        names = { ...names, ...toolNames(parseEntries(uses).filter((entry) => entry.line < boundary!)) };
      }
      result = args.entry !== undefined ? entryResult(entries, args.entry, boundary, names) : searchResults(entries, args.terms, boundary, names, st.toolNames.handoff_compaction);
    }
  } catch (error) {
    const reason = message(error);
    if (hookAborted(error)) return (abortedRow(st, $, signal, { where: 'answerLookBackTool', error: reason }), `Look back failed: ${reason}`); // Claude Code went on without the hook: one row, off the screen
    result = { text: `Look back failed: ${reason}`, error: reason };
  }
  const row = { event: 'look-back', where: 'answerLookBackTool', party, ...(args.query !== undefined ? { query: args.query } : {}), ...(args.entry !== undefined ? { entry: args.entry } : {}), ...(result.hits !== undefined ? { hits: result.hits } : {}), boundary, ...(result.error !== undefined ? { error: result.error } : {}) };
  // A failure the caller's input caused (an entry that is bookkeeping, a number past the end) is the model's: info; only the plugin's own fault is an error.
  say(st, $, lookBackNotice(label, args, result), result.error === undefined || result.input ? 'info' : 'error', row);
  return result.text;
}

/** Observation never rejects, rewrites or starts a process for an ordinary tool call. */
async function observeManualLookBack(st: State, $: EngineInterface, e: Record<string, unknown>): Promise<void> {
  const tool = typeof e.tool === 'string' ? e.tool : '';
  if (!['Read', 'Grep', 'Bash'].includes(tool)) return;
  const agentId = typeof e.agentId === 'string' ? e.agentId : undefined;
  const party = keyOf(agentId);
  try {
    const session = agentId === undefined ? await sessionIdOf(st, $) : '';
    if (!manualTranscriptCall(tool, toolInput(e), session, agentId)) return;
    record(st, $, { event: 'look-back-manual', party, tool });
    say(st, $, `look back by hand (${party}): ${tool} on the transcript`, 'info');
  } catch (error) {
    say(st, $, `handoff-compaction: observing manual transcript lookup of ${party} via ${tool} failed: ${message(error)}`, 'error', { event: 'look-back-manual-error', where: 'observeManualLookBack', party, tool, error: message(error) });
  }
}

/** `$.clock.after`, or, where the engine has none, a timer that never fires and a warning once: the wait is then unbounded, as it was. A call a hook refuses without throwing never fires either and is not reported: that wait is unbounded too. */
function afterOrNever(st: State, $: EngineInterface, ms: number, fn: () => void, what: string): { cancel: () => void } {
  try {
    return $.clock.after(ms, fn);
  } catch (error) {
    warnOnce(st, $, 'afterOrNever', `no-clock:${what}`, `handoff-compaction: $.clock.after is unavailable (${message(error)}); ${what} is not time-bounded`, 'error');
    return { cancel: () => {} };
  }
}

/** Registers each tool that is not registered yet and is due (register.ts `nextTry`), at `session.start` and each `turn.start`: `session.start` may not fire (a plugin loaded mid-session) or may run before the session can take a tool. Hooks that need a tool wait on it. */
async function ensureTools(st: State, $: EngineInterface, signal?: AbortSignal): Promise<void> {
  if (st.toolsAbandoned || st.toolsSettled || signal?.aborted) return;
  const now = Object.values(st.toolDue).some((due) => due > 0) ? await $.clock.now() : 0, have = () => ({ handoff_compaction: st.toolNames.handoff_compaction !== undefined, look_back: st.toolNames.look_back !== undefined });
  const left = () => toolsToRegister({ handoff_compaction: true, look_back: true }, have(), st.toolDue, now); // the clock is read only once a try has failed
  if (left().length === 0 && st.registering !== undefined) return; // a try that is not due yet waits for a later hook
  const began = Date.now();
  const names = () => Object.values(st.toolNames);
  const had = new Set(names());
  const registered = (async () => {
    await start(st, $);
    st.registering = (st.registering ?? Promise.resolve())
      .then(async () => {
        for (const kind of left()) {
          st.toolTries[kind]++;
          await registerTool(st, $, kind);
        }
      })
      .catch((error) => say(st, $, `handoff-compaction: registering the tools failed: ${message(error)}`, 'error', { event: 'tools-register-failed', where: 'ensureTools', error: message(error) }));
    await st.registering;
    if (Object.values(have()).every(Boolean)) st.toolsSettled = true;
  })();
  // A hang here would hold every turn of every chat: past the limit the turn goes on, and the user is told. The dispatch's abort ends the wait too: its timer may never fire, and a hook that waits on past its abort starves the hooks worker.
  const outcome = await bounded(registered, ENSURE_TOOLS_TIMEOUT_MS, (ms, fn) => afterOrNever(st, $, ms, fn, 'registering the tools'), signal);
  if (!outcome.timedOut) return;
  st.toolsAbandoned = true;
  // Once the slow registration settles, a later hook spends the tries left, and the late finish is told with the tools it named.
  const resume = () => void (st.toolsAbandoned = false);
  void registered.then(() => {
    resume();
    const ms = Date.now() - began;
    // The tools this attempt registered, never an earlier one's; none is said as such, with the tries left still to come.
    const tools = names().filter((name) => !had.has(name));
    say(st, $, `handoff-compaction: registering the tools finished after ${Math.round(ms / 1000)}s: ${tools.length > 0 ? tools.join(', ') : 'it registered none'}`, 'info', { event: 'tools-late', ms, tools });
  }, resume);
  // An interrupted wait is no slow registration: nothing to tell.
  if (outcome.aborted) return;
  warnOnce(st, $, 'ensureTools', 'tools-timeout', `handoff-compaction: registering the tools did not finish within ${ENSURE_TOOLS_TIMEOUT_MS / 1000}s; it goes on, turns do not wait for it, and the tools come into use once it finishes`, 'info');
}

/** D9: a hook's own work never throws out of the plugin; a failure is said with the hook it came from, and the event goes on; an abort ending its wait is one decision row, off the screen, as Claude Code went on without the hook. Two classes of work: a recorder of an event that already happened (a step's reading, a tool's files, a delivery, a skill, a spawn, a run, the session's start) starts even once its dispatch aborted, as skipping it would lose that fact, and runs on detached, a later failure one `hook-error` row marked `late`; the plugin's own new work (judge, nudge, model switch, restore, start, apply) never starts once its dispatch aborted, its caller checking the signal before it calls here. */
async function guard(st: State, $: EngineInterface, where: string, work: () => unknown, e?: unknown, signal?: AbortSignal): Promise<void> {
  dbg(st, $, 'hook', hookRow(where, e));
  try {
    await untilAborted(Promise.resolve().then(work).then(() => keepRestart(st, $)) /* what a restart brings back, saved as the hook changed it: part of the work an abort detaches, as a wait on the save past the abort held every guarded hook */, signal, where, (late) => record(st, $, { event: 'hook-error', where, late: true, error: message(late) }));
  } catch (error) {
    if (hookAborted(error)) abortedRow(st, $, signal, { where, error: message(error) });
    else say(st, $, `handoff-compaction: ${where} failed: ${message(error)}`, 'error', { event: 'hook-error', where, error: message(error) });
  }
}

/** The one door an aborted hook's row is written by (hook-run.ts `HookRuns.row`), any other work's cut by an abort too. */
function abortedRow(st: State, $: EngineInterface, signal: AbortSignal | undefined, row: Row & { where: string }): void { const out = st.runs.row(signal, row, Date.now()); if (out !== undefined) record(st, $, out); }
const hookDoors = (st: State, $: EngineInterface, hook: string, signal: AbortSignal): HookDoors => ({ aborted: (where, error) => abortedRow(st, $, signal, { where, error }), late: (error) => record(st, $, { event: 'hook-error', where: hook, late: true, error: message(error) }) });
/** The door every registration runs through (hook-run.ts `HookRuns.run`, `turn.step` its `stream`): the hook settles at its dispatch's abort whatever `body` waits on. `body` passes its event on through `pass`, never `next`. */
const hooked = <E, R, T>(st: State, $: EngineInterface, hook: string, next: ((e: E) => Promise<R>) & { readonly signal: AbortSignal }, body: (pass: (e: E) => Promise<R>) => Promise<T>, cut?: () => NoInfer<T>): Promise<T | R> => st.runs.run(hook, next, body, hookDoors(st, $, hook, next.signal), cut);
/** Claude Code's clock for a fact being recorded; a read its dispatch's abort refused takes the process's own, so the fact is never lost with it. */
const factTime = ($: EngineInterface): Promise<number> => $.clock.now().catch(() => Date.now());

/** The max context of a sub-agent on `model`, with its source (options.ts `subagentWindow`); no model named is the fallback. */
const windowOf = (st: State, model: string | undefined): SubagentWindow => subagentWindow(st.config.subagent.maxContext, model, { model: st.mainModel, window: st.mainWindow }, st.windows.get(model));

/** A party's token marks against its max context (main's option or reported window, a sub-agent's `windowOf`; `agent:` alone names no model), an ignored party's ceiling held to the ignore ceiling (window.ts `ignoredMarks`); undefined while main's is not known. */
const configuredMarks = (st: State, key: string): Marks | undefined => ignoredMarks(key === 'main' ? partyMarks(st.config.main, st.config.main.maxContext ?? st.mainWindow, st.apiAsk?.tokens) : partyMarks(st.config.subagent, windowOf(st, key === 'agent:' ? undefined : st.parties.get(key).model).maxContext, st.apiAsk?.tokens), key !== 'agent:' && st.parties.ignored(key, st.config.ignoreModels) !== undefined ? st.config.ignoreCeiling : undefined);
/** `configuredMarks`, main's ceiling raised to its compaction point (nudge.ts `compactionPoint`): what every notice, wake and line of main goes by, but for session start's warnings. */
const marks = (st: State, key: string): Marks | undefined => { const m = configuredMarks(st, key); return m === undefined || key !== 'main' ? m : { ...m, ceiling: compactionPoint(st.parties.get('main'), m, st.mainWindow) }; };

/** A sub-agent's step names a model whose window nothing here knows: the Models API is asked beside the step, never ahead of it, once per model id and again after a failure's wait (model-window.ts); `readStep` reads the answer. */
function lookUpWindow(st: State, $: EngineInterface, e: TurnStepInput): void {
  if (e.agentId === undefined || e.model === undefined || windowOf(st, e.model).source !== 'fallback') return;
  void st.windows.look(e.model, { authorize: () => $.session.authorize(), fetch: (url, init) => $.http.fetch(url, init) }, (ms, fn) => afterOrNever(st, $, ms, fn, 'a model window lookup'))?.then((answer) => dbg(st, $, 'model-window', { model: e.model, ...answer }));
}

/** After a /clear or a resume: no party, fact or call of the old conversation carries into the new one. */
async function conversationStartsOver(st: State, $: EngineInterface, reason: string): Promise<void> {
  st.parties = new Parties();
  st.ledger = newLedger();
  for (const held of [st.inFlight, st.pendingSpawns, st.installedSince, st.restored, st.unswitched, st.unsaid, st.sent]) held.clear();
  st.pendingCommand = undefined;
  Object.assign(st, { calls: new Map(), cards: new Map(), copies: new KeptCopies(), tablesRead: new Once() }); // the new session's tables are its own
  const at = await factTime($); st.ledger = markStart(st.ledger, at, reason); // read last: what another hook records meanwhile, the end's hook cut, stands
}

/** session.start: the ledger starts, main's window and Claude Code's ask point are read, and a compaction window that holds a frontier back is named once (R33). */
async function sessionBegins(st: State, $: EngineInterface): Promise<void> {
  const startedAt = await $.clock.now(); st.ledger = markStart(st.ledger, startedAt, 'startup'); // the value awaited before the ledger is read: a write that read it first drops what another hook added meanwhile
  await readMainWindow(st, $);
  await judge(st, $, 'main');
  for (const w of startWarnings(st.breakdown, st.apiAsk, configuredMarks(st, 'main'), marks(st, 'agent:')!)) if (!st.warned.has(w.key)) (st.warned.add(w.key), say(st, $, w.line, 'warning', { ...w.row, where: 'sessionBegins' }));
}

/** ENOENT is a missing file; any other failure to stat is said as the error it is. */
async function statFile(st: State, $: EngineInterface, path: string): Promise<FileCheck> {
  const check: FileCheck = await fileDoor($).stat(path).then((stat) => ({ kind: stat.kind, size: stat.size }), (error: unknown) => (absent(error) ? { absent: true } : { error: message(error) }));
  dbg(st, $, 'fs.stat', { path, ...check });
  return check;
}

/** The handoff_compaction tool (R31), one call of a party at a time: two sent in one response would both read the held frontier before either wrote it back, the second dropping the first's changes and reusing its numbers. */
function answerForward(st: State, $: EngineInterface, e: Record<string, unknown>, writer: 'model' | 'fork' = 'model', signal?: AbortSignal, from?: { since: number; at: number }): Promise<string> {
  const key = keyOf(e.agentId), party = st.parties.get(key), what = `${key}'s handoff_compaction call`, progress = { applying: false }, answer = (party.calling ?? Promise.resolve()).then(() => applyForward(st, $, e, key, writer, signal, progress, from));
  party.calling = answer.catch(() => undefined); return untilAborted(answer, signal, what).catch((error: unknown) => (hookAborted(error) ? (abortedRow(st, $, signal, { where: 'answerForward', applying: progress.applying, error: message(error) }), forwardAborted(what, progress.applying)) : Promise.reject(error))); // the queue holds the call itself, not its hook's abort: a call the abort caught waiting (an earlier call, the start, a restore) stops before its apply, one caught applying goes on, and its answer says which (decide.ts `forwardAborted`)
}
/** A party's files written with everything they still owe; each failure is said and returned, never thrown. */
/** The one door a failed save is reported by: cut because the user cancelled the hook (bounded.ts `fsAborted`), it is no fault and is an info `hook-aborted` row; any other cause is the caller's error line. */ function saveFailed(st: State, $: EngineInterface, problem: FileProblem, where: string, line: string, row: Row): void { if (fsAborted(problem.error)) record(st, $, { event: 'hook-aborted', where, file: problem.file, error: problem.error }); else say(st, $, line, 'error', row); }
async function writeDue(st: State, $: EngineInterface, key: PartyKey, where: string): Promise<FileProblem[]> {
  const party = st.parties.get(key), files = party.files;
  if (files === undefined || party.held === undefined) return [];
  const problems = await files.flush(fsOf(st, $), party.held);
  for (const p of problems) saveFailed(st, $, p, where, `handoff-compaction: writing ${files.root}/${p.file} failed: ${p.error}; the change is held in memory and written again at the next call`, { event: 'frontier-write-failed', where, party: key, file: p.file, error: p.error });
  return problems;
}

/** A model-switch.ts outcome: each row as a `model-switch` debug row, its one line on screen, and the party's own switch (main's unless `key` names a sub-agent) held and written when it moved. */
async function switchApply(st: State, $: EngineInterface, out: SwitchOutcome, where: string, key: PartyKey = 'main'): Promise<void> {
  for (const row of [...out.rows, ...(out.line !== undefined ? [out.line.row] : [])]) dbg(st, $, 'model-switch', { ...row, where });
  if (out.line !== undefined) say(st, $, `handoff-compaction: ${out.line.text}`, out.line.level, { ...out.line.row, where }, true);
  if (out.changed) (st.parties.switched(key, out.modelSwitch), key === 'main' && $.ui.invalidate('prompt.section'), await writeDue(st, $, key, where)); // main's identity section asked again, its changed answer landing at main's next compaction, where its switch begins: no breakPromptCache, so no cache is lost
}
/** The party's own switch as the compaction its wake installs leaves it, for the wake's model fact (wake.ts): main's, or a sub-agent's own (a follow of main's has none). */
const wakeSwitch = (st: State, key: PartyKey): { modelSwitch?: ModelSwitch } => { const modelSwitch = switchCompacted(st.parties.get(key).held?.modelSwitch, 'before').modelSwitch; return modelSwitch !== undefined ? { modelSwitch } : {}; };
/** Main's held switch moved at a door by a model-switch.ts decision: a compaction (`switchCompacted`, `switchPassed`) arms a waiting switch only when known before main's next request, a request gone out unswitched keeps its party on that model (`switchMissed`), a spawned fork follows (`switchFollowed`); held at once, its file write not waited on by the caller. */
function switchDecide(st: State, $: EngineInterface, where: string, decide: (held: ModelSwitch | undefined) => SwitchOutcome, key: PartyKey = 'main'): Promise<void> {
  const out = decide(st.parties.get(key).held?.modelSwitch); return out.changed || out.rows.length > 0 ? guard(st, $, 'model switch', () => switchApply(st, $, out, where, key)) : Promise.resolve();
}
/** A compaction handed back at `session.compact`, Claude Code's own summary or the plugin's wake: main's waiting switch is armed once the result holds the compacted messages and the hook was not aborted, as an aborted dispatch went on without it (model-switch.ts `switchPassed`), its file write not waited on; a prompt-cache length a call's cache_1h asked is set then (cache-ttl.ts `cachePassed`), awaited so main's next request carries it, a refused or thrown set said in one error line, never failing the compaction. */
async function passCompaction(st: State, $: EngineInterface, key: PartyKey, where: string, pass: () => Promise<SessionCompactResult>, signal?: AbortSignal): Promise<SessionCompactResult> {
  const out = await pass(), aborted = signal?.aborted === true; if (compactionStood(out, aborted)) st.parties.compacted(key); if (key !== 'main') return (void switchDecide(st, $, where, (held) => switchPassed(held, out, aborted, key), key), out); const cache = cachePassed(st.cachePending, out, aborted), ttl = cache.set; st.cachePending = cache.pending; void switchDecide(st, $, where, (held) => switchPassed(held, out, aborted)); for (const row of cache.rows) dbg(st, $, 'cache-ttl', { ...row, where }); if (ttl !== undefined) { const failure = await Promise.resolve().then(() => $.env.set('CLAUDE_CODE_PROMPT_CACHE_TTL', ttl)).then((r) => r?.deny, (error: unknown) => message(error)), line = cacheSetLine(ttl, failure); if (failure === undefined) st.cacheSet = ttl; say(st, $, `handoff-compaction: ${line.text}`, line.level, { ...line.row, where }); } return out;
}
/** A request as it goes out: main's given the model its switch names, a following fork's the model its follow in main's switch names (model-switch.ts `switchStep`), else as Claude Code named it. */
async function switchStepOf(st: State, $: EngineInterface, e: TurnStepInput, signal: AbortSignal): Promise<TurnStepInput> {
  const key = keyOf(e.agentId); if (typeof e.model !== 'string') return e;
  try { // a switch or follow kept across a restart applies from the party's first request, which waits for main's restore, bounded, until one request ran past the bound; a switch file write is never waited on
    const kept = key === 'main' || st.fresh.has(key) ? ['main' as const] : ['main' as const, key], settled = kept.every((k) => st.restored.get(k) === RESTORED); if (st.unswitched.size > 0 && !settled) return (switchUnswitched(st, $, key), e); // a sub-agent's own switch is restored from its own files, beside main's its follow reads, one seen spawning in this process having none; past the bound once: no later request waits, each noted, nothing said
    const unrestored = settled ? undefined : switchUnrestored(key, e.model, await bounded(Promise.all(kept.map((k) => restoreKept(st, $, k).catch((error: unknown) => say(st, $, `handoff-compaction: restoring what ${k} kept failed: ${message(error)}; its request goes on with what its files restored`, 'error', { event: 'restore-error', where: 'turn.step', party: k, error: message(error) })))), SWITCH_RESTORE_WAIT_MS, (ms, fn) => afterOrNever(st, $, ms, fn, "main's restore"), signal));
    if (unrestored !== undefined) return (unrestored.line !== undefined && (dbg(st, $, 'restore-past-bound', { party: key }), st.unsaid.set(key, unrestored.line), switchUnswitched(st, $, key)), e);
    const own = key === 'main' ? undefined : st.parties.get(key).held?.modelSwitch, out = switchStep(st.parties.get('main').held?.modelSwitch, e.model, key === 'main' ? undefined : e.agentId, own); void guard(st, $, 'model switch', () => switchApply(st, $, out, 'turn.step', key)); // a sub-agent's outcome is its own switch's: a follow alone moves nothing
    return out.model === e.model ? e : { ...e, model: out.model };
  } catch (error) {
    say(st, $, `handoff-compaction: ${key}'s model switch failed: ${message(error)}; its request goes out on ${e.model}`, 'error', { event: 'model-switch-error', where: 'turn.step', party: key, error: message(error) });
    return e;
  }
}
/** A party's request went out unswitched past the restore's bound: noted; the first note waits for main's restore to land (failed too, its error said by the wait's own catch), then model-switch.ts `switchMissed` keeps every noted party on the model it went out on, in main's switch and, once its own restore lands, in each sub-agent's own. Each held warning (`st.unsaid`) is said then, ahead of that, only when a switch or follow turned out to exist (`switchAtStake`). A restore a new conversation cleared marks nothing: main's is not RESTORED then, or the set is empty. */
const switchUnswitched = (st: State, $: EngineInterface, key: PartyKey): void => void (st.unswitched.size === 0 && restoreKept(st, $, 'main').catch(() => undefined).then(() => { if (st.restored.get('main') !== RESTORED || st.unswitched.size === 0) return; const parties = [...st.unswitched], held = st.parties.get('main').held?.modelSwitch; st.unswitched.clear(); for (const p of parties) { const line = st.unsaid.get(p); st.unsaid.delete(p); const tell = (own?: ModelSwitch): void => void (line !== undefined && switchAtStake(held, p, own) && say(st, $, `handoff-compaction: ${line.text}`, 'warning', { ...line.row, where: 'turn.step' })); if (p === 'main') tell(); else void restoreKept(st, $, p).catch(() => undefined).then(() => { tell(st.parties.get(p).held?.modelSwitch); return st.restored.get(p) === RESTORED ? switchDecide(st, $, 'turn.step', (own) => switchMissed(own, [p], p), p) : undefined; }); } return switchDecide(st, $, 'turn.step', (now) => switchMissed(now, parties)); }), st.unswitched.add(key));

async function switchTry($: EngineInterface, model: string): Promise<SwitchTrial> {
  const t0 = await $.clock.now(), r = await Promise.resolve().then(() => $.model.complete({ model, ...SWITCH_TRIAL })).then((result) => ({ result }), (error: unknown) => ({ rejected: message(error) }));
  return { ...r, ms: (await $.clock.now()) - t0 };
}
/** One handoff_compaction call: its changes are applied to the party's held frontier and written to its files, the call is stored for the next door, and the result echoes each change. A fork's reply (`writer` `fork`) is no tool call: it compacts at the ask that awaited it, and never waits. */
/** A rewrite's replaced frontier written whole to its own file in the party's folder (frontier-rewrite.ts `replacedSave`) before the rewrite replaces it, its path held for the next wake; the result's line, none with no folder; a failed write is said and the rewrite goes on, each replaced item being in the party's history files too. */ async function saveReplaced(st: State, $: EngineInterface, key: PartyKey, held: Held): Promise<{ line: string; path?: string } | undefined> { const party = st.parties.get(key), files = party.files; if (files === undefined) return undefined; try { const path = await replacedSave(fsOf(st, $), files.root, held); dbg(st, $, 'frontier-replaced', { party: key, path }); return { line: replacedSavedLine(path), path }; } catch (error) { saveFailed(st, $, { file: 'frontier-replaced', error: message(error) }, 'applyForward', `handoff-compaction: saving ${key}'s replaced frontier failed: ${message(error)}; its items stay in ${files.root}/history`, { event: 'replaced-write-failed', where: 'applyForward', party: key, error: message(error) }); return { line: replacedUnsavedLine(message(error), `${files.root}/history`) }; } } function sizeCheck(st: State, $: EngineInterface, key: PartyKey, where: string): boolean { const party = st.parties.get(key), limit = st.config.frontierMaxTokens, over = oversized(party.held, limit); if (over !== (party.oversized === true)) dbg(st, $, 'frontier-size', { party: key, where, tokens: party.held === undefined ? 0 : frontierTokens(party.held), limit, oversized: over, was: party.oversized === true }); return (party.oversized = over); } // the party's over-sized state set from its stored frontier (frontier-rewrite.ts `oversized`), after each stored call and at each install; kept with what a restart keeps (`keepRestart`)
async function applyForward(st: State, $: EngineInterface, e: Record<string, unknown>, key: PartyKey, writer: 'model' | 'fork', signal?: AbortSignal, progress = { applying: false }, from?: { since: number; at: number }): Promise<string> {
  try {
    await start(st, $, signal);
    await restoreKept(st, $, key, signal).catch((error: unknown) => hookAborted(error) ? Promise.reject(error) : say(st, $, `handoff-compaction: restoring what ${key} kept failed: ${message(error)}; its call is applied without it`, 'error', { event: 'restore-error', where: 'applyForward', party: key, error: message(error) })); // the held frontier, skills and prompts kept across a restart are back before this call changes them; a failed restore never refuses the call
    const party = st.parties.get(key), input = toolInput(e), fs = fsOf(st, $); if (writer === 'model') { await judge(st, $, key, signal); const matched = st.parties.ignored(key, st.config.ignoreModels), sent = (input as Record<string, unknown>).reply, hadReply = typeof sent === 'string' && sent.trim() !== ''; if (matched !== undefined) return (record(st, $, { event: 'declined', party: key, model: party.model ?? null, matched, ...(party.reading !== undefined ? { tokens: party.reading } : {}), argChars: JSON.stringify(input).length, reply: hadReply }), ignoredCall(hadReply)); } // an ignored model never manages its own context (Claude Code's own summary compacts it at the ignore ceiling): its call stores and changes nothing; a party whose model is not known yet is not ignored
    let call = parseCall(input);
    if ((call.loadFiles ?? []).some((file) => !isAbsolutePath(file.path))) call = parseCall(input, await Promise.resolve().then(() => $.session.cwd()).catch((error: unknown) => (dbg(st, $, 'session.cwd-failed', { error: message(error) }), undefined))); // the session's directory, read only for a relative load file; unknown when the read fails
    const checked: string[] = [], carried: LoadFile[] = [];
    const kind = writer === 'model' && call.rewrite === true ? 'rewrite' : 'forward'; // taken at any frontier size, asked by a notice or by the user
    const toolUseId = typeof e.tool_use_id === 'string' ? e.tool_use_id : ''; if (toolUseId === '' && writer === 'model') checked.push('the call has no tool_use_id, so the wake cannot place it: at the install your frontier is carried with the newest messages that fit, not every message after this call.');
    const now = await untilAborted(() => $.clock.now(), signal, `${key}'s handoff_compaction call`), before = party.held ?? emptyHeld(), applied = kind === 'rewrite' ? rewriteApply(before, call, now) : applyCall(before, call, now), files = party.files; // a rewrite replaces every list and next (frontier-rewrite.ts `rewriteApply`); the rest of its call is read as any call's // the clock awaited before the held frontier is read: a floor a reading sets meanwhile is not written over
    progress.applying = true; const saved = kind === 'rewrite' ? await saveReplaced(st, $, key, before) : undefined; // past here the call changes the party's files and frontier: an abort no longer stops it (answerForward); a rewrite saves the frontier it replaces first
    const storage = files !== undefined ? await storageApply(fs, files, applied.held.storage, applied.storage) : { entries: applied.held.storage, lines: [], notes: applied.storage === undefined ? [] : ['storage: this run has no folder for your frontier, so there is no storage folder: nothing stored.'], count: { added: 0, removed: 0 } };
    party.held = { ...applied.held, storage: storage.entries }; if (saved?.path !== undefined) party.replaced = saved.path; for (const c of applied.changed) files?.changed(c.key, c.left);
    const problems = await writeDue(st, $, key, 'answerForward');
    for (const [i, file] of (call.loadFiles ?? []).entries()) { const note = loadFileNote(call.loadAt[i]!, file.path, await statFile(st, $, file.path)); if (note === undefined) carried.push(file); else checked.push(note); } // after the write, so a storage file this call adds is found
    if (files === undefined) checked.push(NO_FOLDER);
    const loadFiles = call.loadFiles === undefined ? party.stored?.loadFiles ?? [] : carried; // a call that sends no load_files keeps the earlier call's
    const given = key === 'main' ? st.mainModel : party.held?.modelSwitch?.active?.from ?? party.model, ask = { party: key, asked: call.model, ...(given !== undefined ? { given, ...(key !== 'main' ? { on: switchForkModel(st.parties.get('main').held?.modelSwitch?.forks?.[key.slice('agent:'.length)], given) } : {}) } : {}) }, first = call.model === undefined ? undefined : switchAsk(party.held?.modelSwitch, ask); // the call's model: the party's own switch, from the first request after the compaction this call feeds; a sub-agent's model is described as its switch has it go out (readStep), so its given is the switch's from
    const asked = first !== undefined && 'trial' in first ? switchAsk(party.held?.modelSwitch, { ...ask, tried: await switchTry($, first.trial) }) : first; // after the held frontier is written, before the call is stored for the door, as a name taken makes the call compact: a name is set only once Claude Code answered a trial request naming it
    if (asked !== undefined) await switchApply(st, $, asked, 'applyForward', key); const cache = call.cache1h === undefined ? undefined : cacheAsk(st.cachePending, { party: key === 'main' ? 'main' : 'subagent', asked: call.cache1h, ...(st.cacheSet !== undefined ? { set: st.cacheSet } : {}), ...(key === 'main' && call.cache1h ? await cacheForced(() => $.env.get('FORCE_PROMPT_CACHING_5M')) : {}) }); if (cache !== undefined) (st.cachePending = cache.pending, dbg(st, $, 'cache-ttl', { ...cache.row, where: 'applyForward' })); // main's prompt-cache length, set once the compaction this call feeds is handed back
    const tokens = party.reading, m = marks(st, key); // the reading that stands now, after every wait above: the call's own request is often measured during them, and a reading taken before them judged a woken party's first call as one with no reading, which compacts
    const waiting = writer !== 'model' ? {} : key === 'main' ? { model: switchCompacts(party.held?.modelSwitch), cache: cacheCompacts(st.cachePending) } : { model: switchCompacts(party.held?.modelSwitch) ?? (asked !== undefined && [...asked.rows, asked.line?.row].some((r) => r?.phase === 'begin') ? asked.result : undefined) }; // a sub-agent's switch begins at once, its call still stores as one that compacts, and one still waiting (no request of the agent read yet, or suspended unrestored) compacts as main's does; a switch or a length still waiting for its compaction, this call's or one a call held for its missing goals or next asked for
    const changes = kind === 'rewrite' || (writer === 'model' && call.now === true) || waiting.model !== undefined || waiting.cache !== undefined, compacts = changes || callCompacts(st.parties, key, tokens, m, st.config.subagentCallCompacts); // below where its notice goes a call changes the held frontier and compacts nothing; a rewrite, and one that changed main's model or prompt-cache length (either begins only at a compaction of main), compacts at any size
    const waits = writer === 'model' && compacts && callWaits(applied.missing, call.endedBroken === true), reply = writer === 'model' ? call.reply : undefined; // a call that ended at a broken field, or one without its goals or next, installs one request later, so the rest can still arrive; a fork's reply is no model's message, so it never ends a turn
    const facts = factsFor(st.ledger, key, { keptTexts: [] }), keep = call.keepSkills === undefined ? undefined : keepOutcome(facts.skills, call.keepSkills, st.config.keepSkills), keepSkills = writer === 'fork' || compacts ? keep?.kept ?? [] : []; if (writer === 'model') { const at = callKey(input); st.calls.set(at, { ...st.calls.get(at), items: callItems(kind === 'rewrite' ? emptyHeld().lists : before.lists, applied.held.lists), places: callPlaces(before.places, applied.held.places), storage: storage.entries.map(({ name, description }) => ({ name, ...(description === undefined ? {} : { description }) })), skills: skillsNamed(skillSplit(facts.skills, facts.unattributedSkills, st.config.keepSkills, keepSkills)) }); void guard(st, $, 'tables', () => keepTables(st, $)); } // its row names the skills the coming wake drops and carries, as of the call (call-row.ts `callRow`); the call's keep_skills against what the party loaded: the whole keep list of the wake that installs this frontier, a later call's replacing it
    const mark = party.frontierAt === undefined ? undefined : Math.max(party.frontierAt, party.promptsShownAt ?? 0), fresh = kind === 'forward' && writer === 'model' && key === 'main' && promptsAfter(st.ledger, mark).length > 0 ? promptsAfter(st.ledger, mark, (await replyEntries(st, $, undefined))?.withdrawn).map((p) => p.text) : []; const replaced = st.parties.store(key, { loadFiles, toolUseId, storedAtTokens: tokens, since: from?.since ?? st.ledger.nextSeq, at: from?.at ?? now, compacts, ...(waits ? { waits } : {}), ...(keepSkills.length > 0 ? { keepSkills } : {}) }); if (reply !== undefined) st.parties.holdReply(key, reply); // the party's next request is answered with it (replyFor)
    const over = sizeCheck(st, $, key, 'applyForward'), limit = st.config.frontierMaxTokens, size = frontierSize(party.held), sizes = sizeLines(size, st.config.frontierWarnChars), missing = applied.missing;
    record(st, $, { event: 'stored', party: key, ...(writer === 'fork' ? { writer } : {}), ...(kind === 'rewrite' ? { rewrite: true } : {}), oversized: over, compacts, ...(changes ? { forced: true } : {}), ...(waits ? { waits } : {}), ...(reply !== undefined ? { replyChars: reply.length } : {}), argChars: JSON.stringify(input).length, lists: applied.counts, titles: callTitles(kind === 'rewrite' ? emptyHeld().lists : before.lists, applied.held.lists), frontier: { chars: size.chars, items: size.items }, storage: storage.count, warned: sizes.length > 1, files: loadFiles.length, notes: applied.notes.length + storage.notes.length + checked.length, tokens: tokens ?? null, ...(problems.length > 0 ? { writeFailed: problems.map((p) => p.file) } : {}), ...(replaced !== undefined ? { replaced: replaced.storedAtTokens ?? null } : {}), ...(missing.length > 0 ? { incomplete: missing } : {}), ...(keep !== undefined ? { keep: { kept: keep.kept, pinned: keep.pinned, unknown: keep.unknown.map((k) => k.name) } } : {}) });
    const compactsAt = m === undefined ? undefined : compactsFrom(st.parties.get(key), m, tokens ?? 0); const door = key === 'main' ? receipt({ party: 'main', files: loadFiles.length, tokens, askPoint: m?.askPoint, replaced: replaced !== undefined, missing, endedBroken: call.endedBroken === true, compacts, from: compactsAt, reply: reply !== undefined }) : receipt({ party: 'subagent', files: loadFiles.length, tokens, askPoint: m!.askPoint, replaced: replaced !== undefined, missing, endedBroken: call.endedBroken === true, compacts, from: compactsAt, reply: reply !== undefined });
    return [...(kind === 'rewrite' ? [...rewriteReceipt(before, party.held, limit), ...(saved !== undefined ? [saved.line] : [])] : applied.lines), ...storage.lines, ...applied.notes, ...(keep === undefined ? [] : keepLines(keep, writer === 'fork' || compacts)), ...storage.notes, ...checked, ...problems.map((p) => notSaved(p, files!.root)), ...sizes, ...(kind === 'forward' && over ? [oversizedLine(num(frontierTokens(party.held)), num(limit))] : []), storageHeld(storage.entries), door, ...new Set([...(asked !== undefined ? [asked.result] : []), ...(waiting.model !== undefined ? [waiting.model] : []), ...(cache !== undefined ? [cache.result] : []), ...(waiting.cache !== undefined ? [waiting.cache] : [])]), ...resultPrompts(fresh)].join('\n'); // a switch or length an earlier call asked is named in that call's words, once
  } catch (error) {
    if (hookAborted(error)) throw error; // an abort is answered once, by answerForward
    say(st, $, `handoff-compaction: storing ${key}'s frontier failed: ${message(error)}`, 'error', { event: 'store-error', where: 'answerForward', party: key, error: message(error) });
    return `handoff_compaction failed, nothing stored: ${message(error)}`;
  }
}

/** The tool result carries what nudge.ts sends the party now (R37): its context size when that reached a new whole percent (`contextSizeLine`), then a nudge (`noticeFor`), or nothing. */
async function nudged(st: State, $: EngineInterface, key: PartyKey, result: ToolCallResult, signal: AbortSignal): Promise<ToolCallResult> {
  if (result.deny !== undefined) return result;
  try {
    await start(st, $, signal);
    await judge(st, $, key, signal); if (signal.aborted) return result; // a notice no one would read is not counted as sent
    const tokens = st.parties.get(key).reading, m = marks(st, key); // measured only: a step late at worst, never an estimate
    const { level, withheld, sent } = noticeFor(st.parties, key, tokens, m, st.config.ignoreModels, st.toolNames.handoff_compaction);
    if (withheld !== undefined && !st.warned.has(`withheld:${key}:${withheld}`) && st.warned.add(`withheld:${key}:${withheld}`)) dbg(st, $, 'nudge-withheld', { party: key, why: withheld, tokens: tokens ?? null, level, start: m?.start ?? null, room: m?.room ?? null, floor: st.parties.get(key).held?.floor ?? null, every: m?.every ?? null });
    const size = contextSizeLine(st.parties, key, tokens, m, st.config.ignoreModels, st.config.subagentCallCompacts); if (size !== undefined) (result = { ...result, context: [...(result.context ?? []), size] }), dbg(st, $, 'context-size', { party: key, tokens, line: size }); if (sent === undefined) return result;
    record(st, $, sent.row);
    const shown = sent.prompts === undefined || promptsAfter(st.ledger, st.parties.get(key).frontierAt).length === 0 ? [] : promptsAfter(st.ledger, st.parties.get(key).frontierAt, (await replyEntries(st, $, undefined))?.withdrawn), text = withPrompts(sent.text, shown.map((p) => p.text)); if (shown.length > 0) st.parties.get(key).promptsShownAt = shown.at(-1)!.at; // the prompts a notice shows are not repeated in the call's result, the mark the newest one shown, so one the ledger takes in after this read is never lost; a held main's notice ends with the prompts since its last frontier call
    return { ...result, context: [...(result.context ?? []), text] };
  } catch (error) {
    if (hookAborted(error)) return result;
    say(st, $, `handoff-compaction: nudging ${key} failed: ${message(error)}`, 'error', { event: 'nudge-error', where: 'nudged', party: key, error: message(error) });
    return result;
  }
}

/** Main's frontier written by a fork at a /compact the user typed in an idle main chat (fork.ts): the stored lists and the text typed after /compact asked of `$.model.fork`, its reply stored through the handoff_compaction door (`answerForward`), one `fork` row; a fork Claude Code refuses (`nothing-to-fork`, `no-fork`) is asked of the plugin's own `$.model.complete` instead, the transcript as text before the same prompt, its reply through the same door (`route: 'complete'`); a failure is said on screen and in errors.jsonl, `own.wake` telling that main holds a frontier its mechanical wake can carry. */
async function forkFrontier(st: State, $: EngineInterface, e: SessionCompactInput, tokens: number | undefined, signal?: AbortSignal): Promise<{ outcome: 'applied'; trailing: number } | { outcome: ForkFailure; own?: { wake: boolean } }> {
  const party = st.parties.get('main'); await untilAborted(party.calling ?? Promise.resolve(), signal, "main's handoff_compaction call"); // a call another hook is applying: this ask's abort ends the wait
  const held = party.held ?? emptyHeld(), storedAsAsked = party.stored, trailing = forkTrailing(e.messages), effort = st.config.mainForkEffort;
  const prompt = forkPrompt({ held, storage: held.storage, tool: st.toolNames.handoff_compaction ?? DEFAULT_TOOL, ...(e.instructions !== undefined ? { instructions: e.instructions } : {}) });
  dbg(st, $, 'fork-prompt', { party: 'main', sizes: prompt.sizes, trailing });
  say(st, $, forkStartLine(tokens), 'info', { event: 'fork-start', where: 'forkFrontier', party: 'main', tokens: tokens ?? null });
  const at = await $.clock.now(), since = st.ledger.nextSeq, size = frontierSize(held), keeps = size.items > 0 || held.next !== undefined; // a frontier main holds for its mechanical wake to carry
  let own: ForkFailure | undefined, base = { promptChars: prompt.text.length, trailing, ...(effort !== undefined ? { effort } : {}) }; // `own`: why Claude Code refused the fork, once the plugin's own request stands in for it
  const ended = async (row: Omit<ForkRowInput, 'ms' | keyof typeof base>): Promise<{ outcome: ForkFailure; own?: { wake: boolean } }> => {
    const ms = (await $.clock.now()) - at, wake = own !== undefined && row.outcome !== 'aborted' && keeps;
    say(st, $, forkEndLine(row.outcome, ms, party.stored?.compacts === true, own === undefined ? undefined : { refused: own, woke: wake }), 'error', { ...forkRow({ ...base, ...row, ms }), where: 'forkFrontier' });
    return { outcome: row.outcome as ForkFailure, ...(own !== undefined ? { own: { wake } } : {}) };
  };
  type Reply = Awaited<ReturnType<EngineInterface['model']['fork']>> | { isAnswered: false; reason: 'no-fork' | 'threw' | 'too-large'; error: string };
  const asked = (request: () => Promise<Reply>, fork: boolean): Promise<Reply> => Promise.resolve().then(request).catch((error: unknown) => ({ isAnswered: false, reason: hookAborted(error) ? 'aborted' : fork && error instanceof TypeError && /is not a function|reading 'fork'|evaluating '[^']*\.fork'/.test(error.message) ? 'no-fork' : 'threw', error: message(error) }) as Reply); // a Claude Code without `$.model.fork` (or `$.model`) throws a TypeError: `typeof $.model.fork` reads $.model as a value, which the plugin loader refuses
  const ownAsked = async (request: unknown): Promise<Reply> => { const stop = new AbortController(), cut = (): void => stop.abort(); signal?.addEventListener('abort', cut, { once: true }); try { return await asked(() => untilAborted(() => $.model.complete(request as never, { signal: stop.signal }) as Promise<Reply>, signal, "main's frontier request"), false); } finally { signal?.removeEventListener('abort', cut); } }; // the hook's abort cuts the own request through a signal of the plugin's own (`$.model.complete` takes no other), never left running detached nor sent once aborted
  let reply = await asked(() => untilAborted(() => $.model.fork({ prompt: prompt.text, ...(effort !== undefined ? { effort } : {}) }), signal, "main's fork"), true);
  if (!reply.isAnswered && (reply.reason === 'nothing-to-fork' || reply.reason === 'no-fork')) { // no fork request was made, nothing was spent: the plugin makes the request itself
    say(st, $, forkStartLine(tokens, (own = reply.reason)), 'info', { event: 'fork-start', where: 'forkFrontier', party: 'main', tokens: tokens ?? null, refused: own });
    const asking = completeRequest({ model: st.mainModel, messages: e.messages, prompt: prompt.text, window: st.config.main.maxContext ?? st.mainWindow, ...(effort !== undefined ? { effort } : {}) }); base = { ...base, promptChars: 'request' in asking ? asking.request.prompt.length : base.promptChars, route: 'complete', refused: own } as typeof base; reply = 'failure' in asking ? { isAnswered: false, reason: asking.failure, error: asking.error } : await ownAsked(asking.request);
  }
  if (!reply.isAnswered) return ended({ outcome: reply.reason, ...('usage' in reply ? { usage: reply.usage } : {}), ...('status' in reply ? { status: reply.status ?? null } : {}), ...('error' in reply && reply.error !== undefined ? { error: String(reply.error) } : {}) });
  const read = forkReply(reply.text), answer = { usage: reply.usage, replyChars: reply.text.length }; if (!read.ok) return ended({ outcome: 'no-json', ...answer, error: read.error });
  await untilAborted(party.calling ?? Promise.resolve(), signal, "main's handoff_compaction call"); if (party.stored !== storedAsAsked) return (say(st, $, FORK_OVERTAKEN_LINE, 'info', { ...forkRow({ ...base, ...answer, outcome: 'applied', ms: (await $.clock.now()) - at, overtaken: true }), where: 'forkFrontier' }), { outcome: 'applied', trailing }); // main called while the reply was written: the call wins, as the reply would store its items again
  const before = party.stored, receipt = await answerForward(st, $, { input: read.args }, 'fork', undefined, { since, at }); if (party.stored === undefined || party.stored === before) return ended({ outcome: 'store-failed', ...answer, error: receipt.split('\n', 1)[0]! });
  const ms = (await $.clock.now()) - at; say(st, $, forkEndLine('applied', ms, false, own === undefined ? undefined : { refused: own, woke: false }), 'info', { ...forkRow({ ...base, ...answer, outcome: 'applied', ms, notes: read.notes }), where: 'forkFrontier' });
  return { outcome: 'applied', trailing };
}

/** A sub-agent spawned here is ours; any other agent id the engine's own run, unless `$.agent.list` knows it. */
async function partyKind(st: State, $: EngineInterface, agentId: string): Promise<'subagent' | 'foreign'> {
  if (st.knownAgents.has(agentId)) return 'subagent';
  try {
    const agents = await $.agent.list();
    const agent = agents.find((a) => a.id === agentId);
    dbg(st, $, 'agent.list', { count: agents.length, agentId, found: agent !== undefined });
    if (agent === undefined) return 'foreign';
    st.knownAgents.set(agentId, agent.type);
    st.parties.describe(`agent:${agentId}`, { label: `${agent.type} ${agentId.slice(0, 6)}`, type: agent.type });
    return 'subagent';
  } catch (error) {
    warnOnce(st, $, 'partyKind', 'agent-list-failed', `handoff-compaction: listing agents failed: ${message(error)}; agent ${agentId} is handled as a sub-agent`);
    return 'subagent';
  }
}

/** A rejected list is the wake's own agents error; a list that is no list throws, and the ask falls to C11. */
async function agentRows($: EngineInterface): Promise<AgentRow[] | { error: string }> {
  const list = await $.agent.list().then((agents) => agents, (error: unknown) => ({ error: message(error) }));
  return 'error' in list ? list : list.map((a) => ({ id: a.id, type: a.type, status: a.status, description: a.description, ...(a.parentId !== undefined ? { parentId: a.parentId } : {}), ...(a.name !== undefined ? { name: a.name } : {}) }));
}

/** The party's plan state, its plan file read now (plan.ts `planRead`). */
async function readPlan(st: State, $: EngineInterface, key: PartyKey): Promise<WakePlan | undefined> {
  const seen = st.parties.get(key).plan, plan: WakePlan | undefined = seen?.path === undefined ? seen : planRead(seen, await fileDoor($).read(seen.path).then((text) => ({ text }), (error: unknown) => ({ error })));
  return (dbg(st, $, 'plan-read', { party: key, mode: plan?.mode ?? null, path: plan?.path ?? null, chars: plan?.content?.length ?? null, problem: plan?.problem ?? null }), plan);
}

/** A wake the engine took: no reading stands until the next request's, its next fall is no unseen compaction, and a landing still waiting from an earlier install is said now. */
function installed(st: State, $: EngineInterface, key: string, landing: Landing | undefined, at: number, signal?: AbortSignal, woke?: { mechanical: boolean; before?: number }): void {
  if (signal?.aborted) return;
  land(st, $, key, st.parties.installed(key, landing, at, woke));
  st.installedSince.add(key);
}

/** M2: an installed wake's landed line and `landed` row, at the party's first reading after it (`after`), or at its end with `after` unknown; `usage`, that first request's, puts in the row what it read from the prompt cache and what it wrote. The wake's folded row draws the sizes once measured (wake-row.ts `wakeRow`). A chosen frontier's line is a routine info row in the logs; a mechanical wake lost the model's frontier, so the user sees it. */
function land(st: State, $: EngineInterface, key: string, landing: Landing | undefined, after?: number, usage?: { cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null } | null): void {
  const at = landing === undefined ? [...st.cards].reverse().find(([, c]) => c.party === key)?.[0] : landing.row === undefined ? landing.key : rowKey(landing.row), card = at === undefined ? undefined : st.cards.get(at); // no landing: a reloaded plugin finds the party's unmeasured card in the session's tables
  if (at !== undefined && card !== undefined && (landing !== undefined || after !== undefined)) { const { party: _measured, ...rest } = card; st.cards.set(at, after === undefined ? rest : { ...rest, after }); $.ui.invalidate('ui.render'); void guard(st, $, 'cards', () => keepTables(st, $)); }
  if (landing !== undefined) { const line = landedLine(landing, after), row = { event: 'landed', party: key, kind: landing.kind, before: landing.before ?? null, after: after ?? null, ...(usage == null ? {} : { read: usage.cache_read_input_tokens ?? null, written: usage.cache_creation_input_tokens ?? null }), line: screenLine(line) }; say(st, $, line, 'info', row); }
}

/** One session.compact ask, rows C1-C10: decide, then pass, hold, or install the frontier or a mechanical wake. */
async function compactAsk(st: State, $: EngineInterface, e: SessionCompactInput, key: PartyKey, pass: () => Promise<SessionCompactResult>, signal?: AbortSignal): Promise<SessionCompactResult> {
  await start(st, $, signal);
  for (const who of [key, 'unknown' as const]) if (!signal?.aborted) await guard(st, $, 'kept restore', () => restoreKept(st, $, who, signal), undefined, signal);
  if (signal?.aborted) return askAborted(st.parties.get(key).label); // a guard wrote the abort's row: nothing more starts
  let trigger = knownTrigger(e.trigger);
  if (trigger === undefined) {
    warnOnce(st, $, 'compactAsk', `unknown-trigger:${String(e.trigger)}`, `handoff-compaction: session.compact trigger ${String(e.trigger)} is unknown; it is handled as an automatic ask`);
    trigger = 'auto';
  }
  const kind = key === 'main' ? 'main' : await partyKind(st, $, e.agentId!);
  await judge(st, $, key, signal); if (signal?.aborted) return askAborted(st.parties.get(key).label); const party = st.parties.get(key);
  const { label, stored: held } = party;
  const tokens = party.reading; // measured only; none since an install, or yet, is unknown
  const m = marks(st, key), configured = configuredMarks(st, key)?.ceiling;
  const matched = st.parties.ignored(key, st.config.ignoreModels);
  let action = decide({ trigger, party: kind, mainFork: kind === 'main' && st.config.mainFork, idle: trigger === 'manual' && forkIdle(e.messages), stored: held?.compacts === true, waits: held?.waits === true, tokens, ceiling: configured, point: m?.ceiling, reactive: st.parties.reactive(key), ceilingNative: st.config.ceilingNative, label, ignored: matched !== undefined, noTool: matched === NOT_OFFERED, windowUnknown: st.parties.windowUnknown(key, judging(st).mainKnown) });
  const row: Row = { event: 'compact', party: key, trigger, decision: action.decision, why: action.why, tokens: tokens ?? null, ceiling: configured ?? null, ...(m !== undefined && m.ceiling !== configured ? { point: m.ceiling } : {}), askPoint: m?.askPoint ?? null, ...(matched !== undefined ? { matched } : {}) };
  const fork = action.action === 'fork' ? await forkFrontier(st, $, e, tokens, signal) : undefined, forked = fork?.outcome === 'applied' ? fork : undefined;
  if (fork !== undefined && forked === undefined) (action = 'own' in fork && fork.own?.wake ? ({ action: 'mechanical', decision: 'mechanical', why: 'fork-failed' } as const) : decide({ trigger, party: kind, label }), row.decision = action.decision, row.why = action.why, row.fork = fork.outcome, 'own' in fork && (row.route = 'complete')); // a failed fork never holds the user's /compact: where the plugin's own request ended too and main holds a frontier, its mechanical wake carries that frontier, never dropped; else Claude Code's own summary runs, the stored frontier dropped as with the option off
  if ('dropStored' in action && action.dropStored && held !== undefined && !(fork !== undefined && signal?.aborted)) (st.parties.takeStored(key), held.compacts && say(st, $, `handoff-compaction: /compact ran Claude Code's own summary; ${label}'s stored frontier was dropped.`, fork === undefined ? 'error' : 'warning', { event: 'dropped', where: 'compactAsk', party: key, why: action.why })); // a call that compacts nothing had no install to lose; after a failed fork its end line says the drop, the one screen line; a fork the ask's abort ended drops nothing
  if (action.action === 'next') {
    if (kind === 'foreign') st.parties.forget(key);
    else (st.parties.asked(key, action.decision), st.installedSince.add(key)); // Claude Code's own summary: its fall is seen
    record(st, $, row);
    if (action.decision === 'native' && action.why !== 'manual') say(st, $, `handoff-compaction: ${label} ${action.why === 'ceiling' ? `reached its ceiling ${k(m!.ceiling)}` : 'was too long for its request'} with no frontier; Claude Code's own summary ran (${matched === NOT_OFFERED ? 'it was not offered handoff_compaction' : matched !== undefined ? `its model ${party.model} is on the ignore list as ${matched}` : 'HANDOFF_COMPACTION_CEILING_NATIVE=1'}).`, 'info', { event: 'native', where: 'compactAsk', party: key, why: action.why, ...(matched !== undefined ? { model: party.model ?? null, matched } : {}) });
    return passCompaction(st, $, key, 'compactAsk', pass, signal); // Claude Code's own summary compacts main too, once it stands
  }
  if (action.action === 'skip') {
    // A precompute is no ask for a frontier: only a held one makes the next ask reactive (D8).
    if (action.why !== 'precompute') st.parties.asked(key, 'skip'); if (action.why === 'unfinished') st.parties.waited(key); // the one ask a call that waits is given has passed: the next installs it
    record(st, $, { ...row, reason: action.reason });
    if (action.why === 'floor' && party.floorSaid !== true && m!.ceiling > m!.askPoint) { party.floorSaid = true; const told = floorHeld({ size: compactedSize(party)!, woke: party.compactedAt !== undefined, ceiling: configured!, point: m!.ceiling, window: st.mainWindow, breakdown: st.breakdown }); say(st, $, told.line, 'warning', { ...told.row, where: 'compactAsk' }, true); } // from its ask point on Claude Code asks before every request: told once a wake, never at each held ask
    return { skip: action.reason };
  }
  await untilAborted(party.calling ?? Promise.resolve(), signal, `${key}'s handoff_compaction call`); await writeDue(st, $, key, 'compactAsk'); // a write that failed at its call is tried again before the wake lists what it holds
  const missing = missingOf(party.held ?? emptyHeld()), agents = await agentRows($), size = frontierSize(party.held ?? emptyHeld()), stored = forked !== undefined ? party.stored : held, install = forked !== undefined || action.action === 'install';
  const replyOf = kind === 'main' ? await replyEntries(st, $, party.reply?.text) : undefined; sizeCheck(st, $, key, 'compactAsk');
  const shared = { messages: e.messages, party: kind === 'main' ? ('main' as const) : ('subagent' as const), tokens, askPoint: m?.askPoint ?? 0, charsPerToken: ratioOf(st, $, key, 'compact', await partyChars(st, $, key, e.agentId), m), now: await $.clock.now(), facts: (kept: readonly string[]) => factsFor(st.ledger, key, { keptTexts: kept, ...(install ? { since: stored!.since } : {}), ...(replyOf !== undefined ? { replyOf } : {}) }), agents, logDir: st.pluginLogDir, ...heldShown(party, agents), ...rewriteWake(st.parties.get(key), st.config.frontierMaxTokens, st.toolNames), ...wakeSwitch(st, key), plan: await readPlan(st, $, key), pins: st.config.keepSkills, ...(install && stored!.keepSkills !== undefined ? { keep: stored!.keepSkills } : {}), ...(e.agentId !== undefined ? { self: e.agentId } : {}) };
  const own = factsFor(st.ledger, key, { keptTexts: [] }), named = kind === 'main' ? [] : briefFiles({ brief: own.brief?.text ?? '', ...(st.home !== undefined ? { home: st.home } : {}), files: own.work.files, commands: own.work.commands, asked: install ? stored!.loadFiles.map((file) => file.path) : [] }), briefDocs = await readBriefFiles(fsOf(st, $).read, named); // the documents a sub-agent's brief names and its calls opened, read in at every wake (brief-files.ts)
  const wake = forked !== undefined
    ? forkWake({ ...shared, briefFiles: briefDocs, frontier: shared.frontier, files: await readLoadFiles(fsOf(st, $).read, stored!.loadFiles), missing, trailing: forked.trailing })
    : action.action === 'install'
    ? buildWake({ ...shared, briefFiles: briefDocs, toolUseId: held!.toolUseId, frontier: shared.frontier, files: await readLoadFiles(fsOf(st, $).read, held!.loadFiles), missing })
    : mechanicalWake({ ...shared, briefFiles: briefDocs, recent: await readLoadFiles(fsOf(st, $).read, recentFiles(own.work.files).filter((path) => !named.includes(path)).map((path) => ({ path })), LOAD_FILE_MAX_CHARS), fixed: afterEstimate({ party: shared.party, turnStart: atTurnStart(trigger, party.reply), breakdown: st.breakdown, first: party.first, brief: own.brief?.text.length, messages: [], ratio: party.firstRatio }), estimateRatio: party.firstRatio, reason: action.why === 'ceiling' ? { kind: 'ceiling', ceiling: m!.ceiling } : action.why === 'fork-failed' ? { kind: 'fork-failed' } : { kind: 'reactive' } });
  if (signal?.aborted) return askAborted(label); // cut while the wake was built: nothing is installed, its frontier stays stored
  dbg(st, $, 'wake', { party: key, kind: forked !== undefined ? 'fork' : action.action, ratio: shared.charsPerToken ?? null, askPoint: shared.askPoint, sizes: wake.sizes, headChars: wake.headChars, briefFiles: named, carried: wake.carried, notCarried: wake.notCarried, kept: wake.kept, dropped: wake.dropped, skills: wake.skills, storage: wake.storage });
  installed(st, $, key, install ? { kind: 'frontier', label, before: tokens, row: wakeHead(wake.messages), chars: shared.frontier.length, facts: wake.facts, kept: wake.kept, dropped: wake.dropped } : { kind: 'mechanical', label, before: tokens, row: wakeHead(wake.messages), tokens, ceiling: m?.ceiling ?? 0, held: shared.frontier !== '' }, shared.now, signal); await writeDue(st, $, key, 'compactAsk'); // the round count the install moved
  { const head = wakeHead(wake.messages), estimate = afterEstimate({ party: shared.party, turnStart: atTurnStart(trigger, party.reply), breakdown: st.breakdown, first: party.first, brief: own.brief?.text.length, messages: wake.messages, ratio: party.firstRatio }); if (head !== undefined) st.cards.set(rowKey(head), { party: key, ...(tokens !== undefined ? { before: tokens } : {}), ...(estimate !== undefined ? { estimate } : {}), ...(m !== undefined ? { window: m.maxContext } : {}), ...(install || shared.frontier !== '' ? { items: size.items, goals: party.held?.lists.goals.items.length ?? 0, chars: size.chars } : {}), facts: wake.facts, storage: wake.storage, skills: wake.skillNames }); } // the install's card (wake-row.ts `WakeCard`), its after estimated now and set at the first reading after it
  await tablesOf(st, $); { const kept = st.copies.keep(wake.messages, { prompts: key === 'main', replies: install && trigger === 'plugin' }); dbg(st, $, 'kept-copies', { party: key, kept, prompts: key === 'main' ? st.copies.prompts.length : null }); } if (install) for (const w of installWarnings(label, stored!.toolUseId, missing, forked !== undefined || splitAtCall(e.messages, stored!.toolUseId) !== undefined)) say(st, $, w.line, w.row.event === 'install-incomplete' ? 'info' : 'warning', { ...w.row, where: 'compactAsk', party: key }); // a frontier without its goals or next: the model's, its wake asks for them (info)
  await guard(st, $, 'tables', () => keepTables(st, $), undefined, signal);
  record(st, $, { ...row, ...(forked !== undefined ? { decision: 'install', why: 'fork' } : {}), facts: wake.facts, kept: wake.kept, dropped: wake.dropped, skills: wake.skills, frontier: { chars: size.chars, items: size.items }, storage: wake.storage, ...(install && missing.length > 0 ? { incomplete: missing } : {}) });
  return passCompaction(st, $, key, 'compactAsk', async () => ({ messages: wake.messages, ...(tokens !== undefined ? { tokensBefore: tokens } : {}) }), signal); // tokensAfter: the next reading measures it (M2); a switch waiting for this compaction is armed as it is handed back
}

const replyEntries = async (st: State, $: EngineInterface, passed: string | undefined) => {
  const failed = (error: unknown) => say(st, $, `handoff-compaction: reading main's reply entries failed: ${message(error)}; its wake names none`, 'warning', { event: 'reply-entries-failed', where: 'replyEntries', party: 'main', error: message(error) });
  try {
    const read = { bytes: 0, rows: 0 }, from = await $.clock.now(), found = await restartReplyOf((argv, cwd) => $.process.run(argv, { cwd, timeoutMs: 30_000 }), st.configDir, await sessionIdOf(st, $), passed, failed, read);
    dbg(st, $, 'reply-lookup', { party: 'main', ms: (await $.clock.now()) - from, ...read });
    return found;
  } catch (error) {
    if (hookAborted(error)) throw error;
    failed(error);
    return undefined;
  }
}; // main's reply to each prompt its wake carries (restart.ts `restartReplyOf`); a lookup that fails anywhere is logged and the install goes on
/** A party's live-window characters through `$.session.messages({ as: 'api' })` (main: no agentId), what its reading counts; a denied or failed read is said in its row and is no count. */
async function partyChars(st: State, $: EngineInterface, key: string, agentId: unknown): Promise<number | undefined> {
  return Promise.resolve().then(() => (typeof agentId !== 'string' ? $.session.messages({ as: 'api' }) : $.session.messages({ as: 'api', agentId }))).then((found) => ('deny' in found ? (dbg(st, $, 'session.messages-denied', { party: key, deny: found.deny }), undefined) : apiChars(found)), (error: unknown) => (dbg(st, $, 'session.messages-failed', { party: key, error: message(error) }), undefined));
}

/** A party's measured characters per token on its growth since its base, every count the live window `$.session.messages({ as: 'api' })` answers; unmeasured, or with no marks, nothing is converted, and its row says why. */
function ratioOf(st: State, $: EngineInterface, key: string, at: 'compact' | 'tool-call', chars: number | undefined, m: Marks | undefined): number | undefined {
  const party = st.parties.get(key), { reading, base } = party;
  const r: { ratio?: number; why?: string; delta?: number } = m === undefined ? { why: 'no-marks' } : charsPerToken(base, chars, reading);
  dbg(st, $, r.ratio === undefined ? 'ratio-unmeasured' : 'ratio', { party: key, at, baseChars: base?.chars ?? null, baseTokens: base?.tokens ?? null, chars: chars ?? null, reading: reading ?? null, ...r });
  if (r.ratio !== undefined && base !== undefined && base.tokens === party.first) party.firstRatio ??= r.ratio; return r.ratio; // the ratio its first window measured, on a base at its first reading, is the after-size estimate's (window.ts `afterEstimate`)
}

/** C11 (R35): an ask whose handling threw gets a mechanical wake, never the engine's summarizer by accident (A2); only when that throws too does Claude Code's own summary run. */
async function compactFailed(st: State, $: EngineInterface, e: SessionCompactInput, key: PartyKey, error: unknown, pass: () => Promise<SessionCompactResult>, signal?: AbortSignal): Promise<SessionCompactResult> {
  const party = st.parties.get(key);
  const said = `handoff-compaction: error in session.compact for ${party.label}: ${message(error)}`;
  try {
    const tokens = party.reading;
    const m = marks(st, key), replyOf = key === 'main' ? await replyEntries(st, $, undefined) : undefined;
    const wake = mechanicalWake({ messages: e.messages, party: key === 'main' ? 'main' : 'subagent', tokens, askPoint: m?.askPoint ?? 0, charsPerToken: ratioOf(st, $, key, 'compact', await partyChars(st, $, key, e.agentId), m), now: Date.now(), facts: (kept) => factsFor(st.ledger, key, { keptTexts: kept, ...(replyOf !== undefined ? { replyOf } : {}) }), ...heldShown(party), pins: st.config.keepSkills, ...(sizeCheck(st, $, key, 'compactFailed'), rewriteWake(party, st.config.frontierMaxTokens, st.toolNames)), logDir: st.pluginLogDir, ...wakeSwitch(st, key), fixed: afterEstimate({ party: key === 'main' ? 'main' : 'subagent', turnStart: atTurnStart(knownTrigger(e.trigger), party.reply), breakdown: st.breakdown, first: party.first, brief: factsFor(st.ledger, key, { keptTexts: [] }).brief?.text.length, messages: [], ratio: party.firstRatio }), estimateRatio: party.firstRatio, reason: knownTrigger(e.trigger) === 'manual' ? { kind: 'manual' } : m === undefined || st.parties.reactive(key) ? { kind: 'reactive' } : { kind: 'ceiling', ceiling: m.ceiling } });
    installed(st, $, key, undefined, await $.clock.now(), signal, { mechanical: true, ...(tokens !== undefined ? { before: tokens } : {}) }); // the error line below is said now; no landing waits
    say(st, $, `${said}; a mechanical wake was installed.`, outsideCause(message(error)) ? 'info' : 'error', { event: 'compact', where: 'compactFailed', party: key, decision: 'error', error: message(error), kept: wake.kept, dropped: wake.dropped, skills: wake.skills, storage: wake.storage });
    return passCompaction(st, $, key, 'compactFailed', async () => ({ messages: wake.messages, ...(tokens !== undefined ? { tokensBefore: tokens } : {}) }), signal);
  } catch (again) {
    st.parties.asked(key, 'native'); say(st, $, `${said}; Claude Code's own summary ran.`, 'error', { event: 'compact', where: 'compactFailed', party: key, decision: 'error', error: message(error), fallback: message(again) });
    return passCompaction(st, $, key, 'compactFailed', pass, signal);
  }
}

/** Main's window and Claude Code's ask point, at session start, at main's first step when not read yet, and after its model changed (/model, `model`); a failed read keeps what is known. */
async function readMainWindow(st: State, $: EngineInterface, model?: string): Promise<void> {
  try {
    const { context } = await $.session.usage({ breakdown: 'summary' });
    const b = context.breakdown;
    dbg(st, $, 'session.usage', { model: model ?? null, window: context.window ?? null, tokens: context.tokens ?? null, autoCompactThreshold: b?.autoCompactThreshold ?? null, rawMaxTokens: b?.rawMaxTokens ?? null, autocompactSource: b?.autocompactSource ?? null, isAutoCompactEnabled: b?.isAutoCompactEnabled ?? null, breakdownModel: b?.model ?? null });
    const window = typeof context.window === 'number' && context.window > 0 ? context.window : st.mainWindow;
    if (model !== undefined && st.mainWindow !== undefined && window !== st.mainWindow) record(st, $, { event: 'window-changed', party: 'main', model, from: st.mainWindow, to: window });
    Object.assign(st, { mainWindow: window, breakdown: b, apiAsk: askPointOf(b, window) }); const fixed = fixedTokens(b); if (fixed !== undefined) st.parties.fixedNow('main', fixed);
    const missing = st.apiAsk?.missing;
    if (missing !== undefined) warnOnce(st, $, 'readMainWindow', `ask-point-missing:${missing}`, `handoff-compaction: $.session.usage reported no ${missing === 'breakdown' ? 'context breakdown' : 'autoCompactThreshold (auto-compaction is off)'}; Claude Code's ask point is taken as its ${st.apiAsk!.source} ${k(st.apiAsk!.tokens)}`, 'info');
  } catch (error) {
    warnOnce(st, $, 'readMainWindow', 'usage-read-failed', `handoff-compaction: reading main's context window${model === undefined ? '' : ` after its model changed to ${model}`} failed: ${message(error)}; ${st.mainWindow === undefined ? "main's window stays unknown" : `keeping ${k(st.mainWindow)}`}`);
  }
}

/** A step's usage is the party's reading; a sharp fall nobody here caused is an unseen compaction (R39). */
async function readStep(st: State, $: EngineInterface, e: TurnStepInput, r: TurnStepResult, signal: AbortSignal): Promise<void> {
  const key = keyOf(e.agentId);
  const u = r?.usage;
  dbg(st, $, 'turn.step', { party: key, model: e.model ?? null, input_tokens: u?.input_tokens ?? null, cache_read_input_tokens: u?.cache_read_input_tokens ?? null, cache_creation_input_tokens: u?.cache_creation_input_tokens ?? null, output_tokens: u?.output_tokens ?? null, usageModel: u?.model ?? null });
  for (const use of r?.toolUses ?? []) if (use.name === st.toolNames.handoff_compaction) (st.calls.set(callKey(use.input), { ...st.calls.get(callKey(use.input)), output: u?.output_tokens ?? undefined, context: readingTokens(u) }), record(st, $, { event: 'measured', party: key, call: callKey(use.input), argChars: JSON.stringify(use.input).length, output: u?.output_tokens ?? null, context: readingTokens(u) ?? null }), $.ui.invalidate('ui.render'), void guard(st, $, 'tables', () => keepTables(st, $))); // the row of a call this request made draws what Claude Code measured of it (call-row.ts `callRow`), and the decision log's `measured` row keeps it: the tokens the call's request wrote, under the call's key
  if (key === 'main' && e.model !== undefined && (st.mainWindow === undefined || (st.mainModel ?? e.model) !== e.model)) await readMainWindow(st, $, e.model); // not read yet, or after /model
  if (key === 'main') st.mainModel = e.model ?? st.mainModel; else await unlessAborted<unknown>(st.windows.settled(e.model) ?? Promise.resolve(), signal); // the lookup begun beside this step, never past the dispatch's abort
  st.parties.describe(key, { model: key === 'main' || e.model === undefined ? e.model : switchOn(st.parties.get(key).held?.modelSwitch, e.model) }); await judge(st, $, key); // a sub-agent is judged on the model its own switch sends
  const windowed = key === 'main' ? undefined : st.parties.windowed(key, windowOf(st, st.parties.get(key).model), marks(st, key)!.ceiling); if (windowed) record(st, $, windowed);
  if (key === 'main') st.pendingCommand = undefined;
  const tokens = readingTokens(u);
  if (tokens === undefined) return st.parties.answered(key);
  const party = st.parties.get(key);
  if (unseenCompaction(party.reading, tokens, st.installedSince.has(key))) {
    say(st, $, `handoff-compaction: ${party.label}'s context fell from ${k(party.reading!)} to ${k(tokens)} with no compaction this plugin handled (another plugin or Claude Code compacted it).`, 'warning', { event: 'unseen-compaction', where: 'readStep', party: key, before: party.reading, after: tokens });
    st.parties.rebase(key, undefined);
    await switchDecide(st, $, 'readStep', (held) => switchCompacted(held, 'late', key), key); // seen one request late: a switch waiting for it starts nothing
  }
  const m = marks(st, key), from = party.reading ?? null, absorb = party.absorbNext, floorBefore = party.held?.floor, settlingBefore = party.held?.settling;
  await tablesOf(st, $); land(st, $, key, st.parties.read(key, tokens), tokens, u); for (const use of r?.toolUses ?? []) if (use.name === st.toolNames.handoff_compaction) (st.calls.set(callKey(use.input), { ...st.calls.get(callKey(use.input)), limit: contextLimit(party, marks(st, key), tokens) }), $.ui.invalidate('ui.render'), void guard(st, $, 'tables', () => keepTables(st, $))); // where the row's context turns colour, judged once this reading is recorded: by the model, window and wake that stand now
  const floor = party.held?.floor;
  dbg(st, $, 'reading', { party: key, tokens, level: m === undefined || floor === undefined ? 0 : nudgeLevel(tokens, compactsFrom(party, m), m.every), from, absorb, floor: floor ?? null });
  if ((floor !== floorBefore || party.held?.settling !== settlingBefore) && party.files?.due && st.parties.judgement(key, judging(st)) === 'managed') await writeDue(st, $, key, 'readStep'); // a new or settled floor is written at once, so a restarted party still knows how far it has grown
  st.installedSince.delete(key);
  if (party.base !== undefined || party.requests < (party.baseRetryAt ?? 0)) return; // the first reading in its live window takes the ratio's base (window.ts `charsPerToken`); a failed read backs off (`baseMissed`)
  const chars = await partyChars(st, $, key, e.agentId);
  dbg(st, $, 'ratio-base', { party: key, chars: chars ?? null, tokens });
  if (chars !== undefined) st.parties.rebase(key, { chars, tokens }); else st.parties.baseMissed(key);
}

/** P1 (R32): main's answered turn with a frontier stored that compacts installs it, whatever installed earlier in the turn, then a message that joined while its delivered reply was being written is raised again (decide.ts `replyStep`). A sub-agent's turn end is one run, never its finish (a child's notification resumes it): its party and its stored frontier stay, and only a waiting landing is said. A reply no request took by the turn's end (an interrupted turn) is dropped, never delivered into a later turn. */
async function turnEnds(st: State, $: EngineInterface, e: TurnCompleteInput, signal: AbortSignal): Promise<void> {
  const key = keyOf(e.agentId);
  if (st.parties.takeReply(key) !== undefined) record(st, $, { event: 'reply-dropped', party: key, reason: e.reason });
  if (key !== 'main') { const landing = st.parties.takeLanding(key); return (await noteOwnerEnd(taskStore(st, $), key), land(st, $, key, landing)); } // taken before the await: a later landing is the next run's
  const party = st.parties.get('main'), tried = party.stored, asks = st.mainAsks;
  const door = turnEndDoor({ main: true, reason: e.reason, stored: tried?.compacts === true, passedOver: tried?.passedOver === true }); dbg(st, $, 'turn-end', { party: 'main', reason: e.reason, ...door });
  if (door.compact && !signal.aborted) { // an aborted hook begins no compaction: the frontier stays stored for the next turn end or ask
    try {
      const out = await $.session.compact();
      if (out.skip !== undefined) say(st, $, `handoff-compaction: main's frontier did not install at turn end: ${out.skip}. It stays stored for the next turn end or ask.`, 'warning', { event: 'turn-end-skipped', where: 'turnEnds', party: 'main', skip: out.skip });
      else if (st.parties.passedOver('main', tried)) say(st, $, passedOverLine(st.mainAsks !== asks), 'warning', { event: 'turn-end-passed-over', where: 'turnEnds', party: 'main', asked: st.mainAsks !== asks }); // an install takes the stored frontier: one still there means Claude Code's own summary ran
    } catch (error) {
      say(st, $, `handoff-compaction: main's frontier did not install at turn end: ${message(error)}. It stays stored for the next turn end or ask.`, outsideCause(message(error)) ? 'info' : 'error', { event: 'turn-end-rejected', where: 'turnEnds', party: 'main', error: message(error) });
    }
  }
  if (party.raise === undefined || signal.aborted) return;
  party.raise = undefined;
  await $.prompt.submit({ text: RAISE_TEXT }).catch((error: unknown) => { party.raise = true; throw error; }); // a new turn, whose model reads the joined message as unanswered; one that failed is submitted again
  record(st, $, { event: 'raised', party: 'main' });
}

/** The reply a party's call passed, when its request is answered with it alone (decide.ts `replyStep`); undefined when the request goes to its model, a reply dropped then. */
function replyFor(st: State, $: EngineInterface, e: TurnStepInput): string | undefined {
  const key = keyOf(e.agentId), held = st.parties.takeReply(key);
  if (held === undefined) return undefined;
  const step = replyStep(key === 'main', held.joined);
  if (!step.deliver) return void record(st, $, { event: 'reply-passed', party: key, joined: held.joined });
  if (step.raise) st.parties.get(key).raise = true;
  record(st, $, { event: 'reply-delivered', party: key, chars: held.text.length, joined: held.joined, raise: step.raise });
  return held.text;
}

/** What the user submits is held until it enters main's conversation (noteAppend), as Enter only queues a prompt typed over a running turn; anyone else's is a notice; the command typed is named at Enter. */
async function noteSubmit(st: State, $: EngineInterface, e: PromptSubmitInput): Promise<void> {
  const origin = originKind(e.origin); if (origin === 'task-notification') await noteEnds(taskStore(st, $), e.text);
  if (e.isMeta) return;
  const at = await factTime($);
  st.pendingCommand = e.command?.name;
  if (isUserOrigin(origin)) st.submitted = holdSubmitted(st.submitted, { text: e.text, ...(e.command ? { command: e.command.name } : {}) });
  else st.ledger = addEntry(st.ledger, { kind: 'notice', party: 'main', at, origin, text: e.text });
}

/** The files a finished call touched and the task list it set, as the party's work (src/work.ts); the background command it started or stopped (src/tasks.ts); main's answered AskUserQuestion, as the user's words. */
async function noteWork(st: State, $: EngineInterface, party: PartyKey, e: Record<string, unknown>, answer: ToolCallResult): Promise<void> {
  for (const fact of workOf(String(e.tool), toolInput(e), answer as CallAnswer)) { const at = await factTime($); st.ledger = addEntry(st.ledger, { kind: 'work', party, at, fact }); }
  await noteTasks(taskStore(st, $), String(e.tool), toolInput(e), answer as CallAnswer, party, () => factTime($)); const answered = party === 'main' ? answersOf(String(e.tool), toolInput(e), answer as CallAnswer) : undefined;
  if (answered === undefined) return;
  const at = await factTime($); st.ledger = addEntry(st.ledger, { kind: 'user', party: 'main', at, text: answered.text, answer: answered.said });
  await restoreKept(st, $, 'main');
}

/** What a restart brings back beyond the frontier, written to the party's folder as it changes (restart.ts `restartKeep`): each party's facts and the plugin's values for it, the session's in main's. */
async function keepRestart(st: State, $: EngineInterface): Promise<void> {
  const session = { mainModel: st.mainModel, mainWindow: st.mainWindow, cachePending: st.cachePending, cacheSet: st.cacheSet, apiAsk: st.apiAsk, breakdown: st.breakdown };
  for (const p of await restartKeep(fsOf(st, $), { parties: st.parties, ledger: st.ledger, sent: st.sent, session, installedSince: st.installedSince, rowKey, ready: (key) => st.restored.get(key as PartyKey) === RESTORED })) saveFailed(st, $, p, 'keepRestart', `handoff-compaction: writing ${p.file} failed: ${p.error}; it is held in memory and written again at the next hook`, { event: 'frontier-write-failed', where: 'keepRestart', file: p.file, error: p.error });
}

/** The session's row tables in `$.state` (contract.d.ts `calls`, `cards`, `copies`), read once per process before their first use, so a plugin reload draws every row as before; what this process already holds wins. Resolves false when the read failed, logged and not tried again (one an abort ended is read again): the rows then draw as a process that saw nothing draws them, and `keepTables` never writes over what the session kept. */
function tablesOf(st: State, $: EngineInterface): Promise<boolean> {
  return st.tablesRead.get(() => (async () => {
    const calls = (await $.state.get({ plugin: 'handoff-compaction', key: 'calls' })).value, cards = (await $.state.get({ plugin: 'handoff-compaction', key: 'cards' })).value, copies = (await $.state.get({ plugin: 'handoff-compaction', key: 'copies' })).value;
    for (const [at, measure] of unpackCalls(calls)) if (!st.calls.has(at)) st.calls.set(at, measure);
    for (const [at, card] of Object.entries(cards ?? {})) if (!st.cards.has(at)) st.cards.set(at, card);
    st.copies.restore(copies);
    dbg(st, $, 'tables-read', { calls: st.calls.size, cards: st.cards.size }); return true;
  })().catch((error: unknown) => {
    dbg(st, $, 'tables-read-failed', { error: message(error) });
    if (callAborted(message(error))) throw error; // not kept
    return false;
  })).catch(() => false);
}
const TABLE_MAX = 200; // how many calls and cards the session's tables keep, the newest: a call row older than that draws from its arguments, a wake row its one line
/** Writes the session's row tables to `$.state`, from a hook that is not drawing (a write while `ui.render` draws is refused); none after a failed read. The call rows (call-tables.ts) and the cards are kept with the conversation (`lasts`), so a resumed chat draws them as before; a resume draws from the last compaction boundary on, where no kept copy has its original above it, so the copies are not. */
async function keepTables(st: State, $: EngineInterface): Promise<void> {
  if (!(await tablesOf(st, $))) return;
  await $.state.set({ plugin: 'handoff-compaction', key: 'calls' }, packCalls([...st.calls].slice(-TABLE_MAX)), { lasts: 'transcript' });
  await $.state.set({ plugin: 'handoff-compaction', key: 'copies' }, st.copies.snapshot());
  await $.state.set({ plugin: 'handoff-compaction', key: 'cards' }, Object.fromEntries([...st.cards].slice(-TABLE_MAX)), { lasts: 'transcript' });
}

/** What a party kept before a restart, put back once per process (the first caller's promise, which every other awaits; one an abort ended is forgotten, a live caller making it again), all from its folder: its held frontier, its facts and the plugin's values (restart.ts); before its first write, so a write never drops it, before its next call is applied, and before its wake. */
const RESTORED = Promise.resolve(true); // a party's settled restore in `st.restored`: main's request waits for main's until it is (switchStepOf)
function restoreKept(st: State, $: EngineInterface, party: PartyKey, signal?: AbortSignal, again = true): Promise<void> {
  let restoring = st.restored.get(party); const own = restoring === undefined; const settled = (): void => void (st.restored.get(party) === restoring && st.restored.set(party, RESTORED)); // a restore cleared by a new conversation marks nothing
  if (restoring === undefined) st.restored.set(party, (restoring = restoreParty(st, $, party, signal).then(() => (settled(), true), (error: unknown) => {
    if (signal?.aborted === true || callAborted(message(error))) return st.restored.get(party) === restoring && st.restored.delete(party), false; // cut: nothing marked, the next caller makes it
    settled(); throw error; // a failure is said once, by its caller; later calls go on without it
  })));
  // The first caller's work: a waiting hook's abort ends its wait (bounded.ts `untilAborted`).
  return untilAborted(restoring, signal, `restoring what ${party} kept`).then((done) => (done || signal?.aborted === true || (own && !again) ? undefined : restoreKept(st, $, party, signal, own ? false : again)));
}
const partyDir = async (st: State, $: EngineInterface, party: PartyKey): Promise<string | undefined> => st.home === undefined ? undefined : partyRoot(st.home, await Promise.resolve().then(() => $.session.root()).catch((error: unknown) => { dbg(st, $, 'session.root-failed', { error: message(error) }); if (callAborted(message(error))) throw error; return ''; }), await sessionIdOf(st, $), party); // a party's folder, none while HOME is unknown
const markSeam = (st: State, $: EngineInterface): MarkSeam => ({ root: async () => st.parties.get('main').files?.root ?? partyDir(st, $, 'main'), fs: () => fsOf(st, $), marked: st.marked, failed: (record, error) => void (callAborted(message(error)) || say(st, $, `handoff-compaction: noting whether the ${record} record was saved failed: ${message(error)}; a plugin reload may read it wrong`, 'warning', { event: 'kept-mark-failed', where: 'markKept', record, error: message(error) })) }); // the marks of a failed save (tasks.ts)
const taskStore = (st: State, $: EngineInterface): TaskStore => ({ log: () => st.ledger.tasks, hold: (tasks) => void (st.ledger = { ...st.ledger, tasks }), kept: () => keptRecord(markSeam(st, $), async () => (await $.state.get({ plugin: 'handoff-compaction', key: 'tasks' })).value), save: (log) => $.state.set({ plugin: 'handoff-compaction', key: 'tasks' }, log as import('../contract').HandoffCompactionTasks), failed: (error) => void (callAborted(message(error)) || say(st, $, `handoff-compaction: keeping the background commands failed: ${message(error)}; a wake says they are unknown`, 'warning', { event: 'facts-read-failed', where: 'taskStore', error: message(error) })), mark: (unsaved) => markKept(markSeam(st, $), 'tasks', unsaved) }); // the background commands' record (tasks.ts), saved with no `lasts`, as the shells are
async function restoreParty(st: State, $: EngineInterface, party: PartyKey, signal?: AbortSignal): Promise<void> {
  const session = await sessionIdOf(st, $), id = `${session}/${party}`; await restoreHeld(st, $, party, id, signal); const parties = st.parties, files = parties.get(party).files; if (files === undefined) return; // no folder: nothing kept; `parties` tells a conversation started over meanwhile
  const out = await restartFacts(fsOf(st, $), files, party, { ledger: { get: () => st.ledger, set: (ledger) => st.parties === parties && ((st.ledger = ledger), true) }, sent: st.sent, now: await $.clock.now(), earlier: async () => ({ prompts: (await $.state.get({ plugin: 'handoff-compaction', key: 'prompts', id })).value as import('../contract').HandoffCompactionPrompt[] | undefined, skills: (await $.state.get({ plugin: 'handoff-compaction', key: 'skills', id })).value }), transcript: (before) => restartTranscript((argv, cwd) => $.process.run(argv, { cwd, timeoutMs: 30_000 }), st.configDir, session, party, before) }).catch((error: unknown) => signal?.aborted === true || callAborted(message(error)) ? Promise.reject(error) : (say(st, $, `handoff-compaction: reading the facts recorded for ${party} failed: ${message(error)}; its wake carries what this process records`, 'error', { event: 'facts-read-failed', where: 'restoreParty', party, error: message(error) }), st.parties === parties && (st.ledger = { ...st.ledger, unread: [...(st.ledger.unread ?? []), party] }), { problems: [], backfilled: 0, healed: [] }));
  throwIfAborted(out.problems);
  for (const p of out.problems) say(st, $, `handoff-compaction: ${files.root}/${p.file} could not be read: ${p.error}; ${p.copy === true ? COPY_MEANS : 'the facts it holds are left out'}`, 'warning', { event: 'facts-read-failed', where: 'restoreParty', party, file: p.file, error: p.error }); if (out.backfilled > 0) record(st, $, { event: 'facts-backfilled', party, facts: out.backfilled });
  for (const h of out.healed) record(st, $, { event: 'facts-healed', where: 'restoreParty', party, files: h.file, count: h.dropped, ...(h.error !== undefined ? { error: h.error } : {}) }); // a doubled chunk (a merged state folder) read once per line, its write-back's failure named
  const olderSnapshot = party === 'main' && (await anyMarked(markSeam(st, $))); await restoreTasks({ ...taskStore(st, $), hold: (tasks) => void (st.parties === parties && (st.ledger = { ...st.ledger, tasks })) }, async () => (await $.state.get({ plugin: 'handoff-compaction', key: 'shells' })).value, () => st.ledger.entries.some((e) => e.kind === 'shells')); restartParty(st.parties, party, files, st.ledger); await tablesOf(st, $); judgeSavedWake(st.parties.get(party), st.cards.values()); if (party === 'main') { const kept = await restartSession(files, st, () => $.env.get('CLAUDE_CODE_PROMPT_CACHE_TTL')); Object.assign(st, kept.values); for (const k of kept.installedSince) st.installedSince.add(k); if (st.parties === parties && !olderSnapshot) st.ledger = restartShells(st.ledger, (await $.state.get({ plugin: 'handoff-compaction', key: 'shells' })).value); }
}
/** A party's held frontier, loaded from its files (disk.ts `loadParty`). */
async function restoreHeld(st: State, $: EngineInterface, party: PartyKey, id: string, signal?: AbortSignal): Promise<void> {
  if (party !== 'main' && !party.startsWith('agent:')) return;
  const state = st.parties.get(party); state.held ??= emptyHeld(), await start(st, $);
  if (st.home === undefined) return warnOnce(st, $, 'restoreHeld', 'frontier-no-home', 'handoff-compaction: HOME is unknown, so no frontier is kept on disk: it is held in memory only, and a restart begins it again');
  const { files, held, problems, migrated, unsaved } = await loadParty(fsOf(st, $), (await partyDir(st, $, party))!, async () => keptOrders((await $.state.get({ plugin: 'handoff-compaction', key: 'orders', id }).catch((error: unknown) => { if (callAborted(message(error))) throw error; return say(st, $, `handoff-compaction: reading the orders an earlier build kept for ${party} failed: ${message(error)}; none is numbered from them in this run`, 'error', { event: 'kept-orders-read-failed', where: 'restoreHeld', party, error: message(error) }), { value: undefined }; })).value) ?? []);
  if (signal?.aborted === true) throw new HookAborted(`restoring what ${party} kept`);
  throwIfAborted(problems);
  for (const p of problems) say(st, $, `handoff-compaction: ${files.root}/${p.file} could not be read: ${p.error}; ${p.copy === true ? COPY_MEANS : UNREAD_MEANS}`, 'warning', { event: 'frontier-read-failed', where: 'restoreHeld', party, file: p.file, error: p.error }); if (migrated.length > 0) say(st, $, `handoff-compaction: ${files.root} held files of the earlier layout newer than the new one (${migrated.join(', ')}): their values were taken and moved to the new layout`, 'warning', { event: 'layout-newer-old', where: 'restoreHeld', party, files: migrated.join(',') });
  for (const p of unsaved) saveFailed(st, $, p, 'restoreHeld', `handoff-compaction: moving ${files.root} to the new layout could not write or remove ${p.file}: ${p.error}; the earlier files stay readable and the move is tried again`, { event: 'layout-move-failed', where: 'restoreHeld', party, file: p.file, error: p.error });
  Object.assign(state, { files, held });
}
/** A sub-agent's part of the base prompt (base-prompt.ts), waiting for its first request: a refusal is an error, said by its caller. */
async function tellSubagent($: EngineInterface, agentId: string): Promise<void> { const r = await $.session.append({ agentId, message: { type: 'user', content: [{ type: 'text', text: SUBAGENT_SUFFIX }] } }); if (r.deny !== undefined) throw new Error(r.deny); }
/** `sayRenamedOnce` (options.ts) on this seat: its said mark in `$.state`, a warning alone on screen. */ const sayRenamed = (st: State, $: EngineInterface, names: readonly string[]): Promise<void> => sayRenamedOnce(names, { said: async () => { const ref = { plugin: 'handoff-compaction', key: 'renamedSaid', id: await sessionIdOf(st, $) } as const; return (await $.state.get(ref)).value === true || (await $.state.set(ref, true), false); }, settings: async () => (st.configDir === undefined ? undefined : fileDoor($).read(`${st.configDir}/settings.json`)), failed: (key, error) => dbg(st, $, key, { error: message(error) }), say: (line, stale) => say(st, $, line, stale ? 'info' : 'warning', { event: 'option-renamed', where: 'start' }, !stale) });
/** The plugin's file seam (disk.ts `Fs`) over `fileDoor`: read, write, exists and stat's mtime, and rename and remove where this Claude Code has them. */
function fsOf(st: State, $: EngineInterface): Fs { const { stat, rename, remove, ...files } = fileDoor($); return { ...files, ...(st.lacking.has('rename') ? {} : { rename }), ...(st.lacking.has('remove') ? {} : { remove }), mtime: async (path) => (await stat(path)).mtimeMs }; }

/** A turn starts. A sub-agent's later run begins with what woke it (a background child's notification, a coordinator's message): recorded as received. */
async function noteRun(st: State, $: EngineInterface, e: TurnStartInput): Promise<void> {
  const key = keyOf(e.agentId);
  const first = key !== 'main' && st.parties.get(key).requests === 0; // the first run begins with the brief, recorded at agent.spawn
  st.parties.newTurn(key); if (key !== 'main') await noteEnds(taskStore(st, $), wakingText(e.text)); // a parked sub-agent woken by its own command
  const at = key === 'main' || first ? undefined : await factTime($), fact = at === undefined ? undefined : runStartOf(st.ledger, key, e.text, at); // the ledger is read after the wait: the resume's agent.spawn can land during it
  if (fact !== undefined) (st.ledger = addEntry(st.ledger, fact), await restoreKept(st, $, key));
}

/** A row entering a conversation: a wake's facts in main's, hidden where drawn as something else (kept.ts `built`); main's, the user's prompt it is (ledger.ts `enteredOf`), unless it is the copy of one an install kept; one delivered into a running sub-agent mid-turn (a child's return, a coordinator's note), what it received; each recorded once, as it entered. */
async function noteAppend(st: State, $: EngineInterface, e: SessionAppendInput): Promise<void> {
  const now = await factTime($), main = keyOf(e.agentId) === 'main'; await tablesOf(st, $); if (e.door === 'note') return void (main && rowText(e.message).startsWith(WAKE_OPENING.facts) && (st.copies.built(e.uuid), $.ui.invalidate('ui.render'), void guard(st, $, 'tables', () => keepTables(st, $)))); // a wake's facts, drawn as nothing even when Claude Code draws them as a notification they quote (kept.ts `built`)
  if (originKind(e.origin) === 'task-notification') await noteEnds(taskStore(st, $), rowText(e.message)); const { entry, held, copy } = main ? enteredOf(st.submitted, e, now, st.copies.prompts) : { entry: e.door === 'delivery' ? deliveryOf(e, now) : undefined, held: st.submitted, copy: undefined };
  st.submitted = held; if (copy !== undefined) (st.copies.entered(copy, e.uuid), $.ui.invalidate('ui.render'), void guard(st, $, 'tables', () => keepTables(st, $))); else st.parties.joined(keyOf(e.agentId)); // the row an install kept, appended again, drawn as nothing (kept.ts `KeptCopies`); any other joined the conversation
  dbg(st, $, main ? 'entry' : 'delivery', { door: e.door, agentId: e.agentId ?? null, origin: originKind(e.origin), uuid: e.uuid, recorded: entry !== undefined, ...(copy !== undefined ? { copy: true } : {}) }); if (main && e.door === 'command' && rowText(e.message).includes('<local-command-stdout>Set model to')) void switchDecide(st, $, 'session.append', (held) => switchPicked(held)); // the user's own /model pick wins; a cancelled one prints "Kept model as" and changes nothing
  if (entry !== undefined) (st.ledger = addEntry(st.ledger, entry), await restoreKept(st, $, keyOf(e.agentId)));
}

/** D5: the party a skill belongs to, from the calls in flight around it (the event names none). */
async function noteSkill(st: State, $: EngineInterface, e: SkillPromptInput): Promise<void> {
  const inFlightSkills = [...st.inFlight].filter(([, call]) => call.tool === 'Skill').map(([tool_use_id, call]) => ({ party: call.party, tool_use_id }));
  const { party, how } = attributeSkill({ inFlightSkills, pendingCommand: st.pendingCommand, pendingSpawns: st.pendingSpawns, skill: e.skill });
  const at = await factTime($); st.ledger = addEntry(st.ledger, { kind: 'skill', party, at, skill: e.skill, text: e.text, how, ...(pinnedBy(e.frontmatter) ? { keep: true as const } : {}), ...(descriptionOf(e.frontmatter) !== undefined ? { description: descriptionOf(e.frontmatter)! } : {}), ...(e.source !== undefined ? { source: e.source } : {}), ...(e.path !== undefined ? { path: e.path } : {}) });
  record(st, $, { event: 'skill', party, skill: e.skill, how });
  await restoreKept(st, $, party);
}

/** A spawned agent's brief is its first fact, and the skills it preloaded become its own; a resume's prompt is a message delivered to it, never its brief. */
async function noteSpawn(st: State, $: EngineInterface, e: AgentSpawnInput, r: AgentSpawnResult, follow: SwitchFollow | undefined | Promise<SwitchFollow | undefined>, registered: boolean): Promise<void> {
  const id = r?.agentId;
  if (typeof id !== 'string' || id === '') return;
  const followed = (f: SwitchFollow | undefined): void => void (f !== undefined && switchDecide(st, $, 'agent.spawn', (held) => switchFollowed(held, id, f, e.parentAgentId))); if (follow instanceof Promise) void follow.then(followed); else followed(follow); // before its first request: the spawn resolves its model, so its loop starts after this hook; a follow taken as main's restore lands is held before a request that waited for that restore goes on
  const key: PartyKey = `agent:${id}`; if (e.resume === undefined) st.fresh.add(key); // a fresh one has nothing of its own on disk to wait for (switchStepOf)
  const fact = e.resume !== undefined ? (e.prompt === '' ? undefined : { kind: 'received' as const, party: key, at: await factTime($), origin: 'resume', text: e.prompt }) : { kind: 'brief' as const, party: key, at: await factTime($), text: e.prompt, description: e.description, subagentType: e.subagentType, spawnedBy: st.inFlight.get(e.tool_use_id)?.party ?? 'unknown' };
  st.ledger = resolveSpawn(fact === undefined ? st.ledger : addEntry(e.resume !== undefined ? dropRunStart(st.ledger, key, e.prompt) : st.ledger, fact), e.tool_use_id, id);
  st.knownAgents.set(id, e.subagentType); if (e.resume === undefined) st.untold.add(id); // a resumed one was told at its first run
  if (e.resume === undefined && !e.fork && registered) st.parties.get(key).spawned = true; else if (e.resume === undefined && e.fork && lacksTool(st.parties.get(keyOf(e.parentAgentId)))) Object.assign(st.parties.get(key), { listed: true, spawned: true }); st.parties.describe(key, { label: `${e.subagentType} ${id.slice(0, 6)}`, type: e.subagentType, model: r.model }); await judge(st, $, key); await restoreKept(st, $, key); // its whole tool list is asked, so one never asked for handoff_compaction has none (parties.ts `lacksTool`); a fork keeps its parent's list, so one of a loop without the tool lacks it too; the spawn resolves its model before its loop asks for its tool list, so an ignored one is never offered handoff_compaction (the `tool.offer` hook); then its brief, and its preloaded skills filed under the spawn until now
}

/** The shells and crons running at a stop, the stopping sub-agent left out: the latest snapshot is a fact of every wake. */
async function noteShells(st: State, $: EngineInterface, e: Record<string, unknown>, stopping?: string): Promise<void> {
  const at = await factTime($), shells = { at, ...shellsOf(e, stopping) }; st.ledger = addEntry(st.ledger, { kind: 'shells', ...shells }); await changeTasks(taskStore(st, $), (log) => snapshotTaken(log, at, shells.tasks.map((t) => t.id))); await saveSnapshot(() => $.state.set({ plugin: 'handoff-compaction', key: 'shells' }, shells), (unsaved) => markKept(markSeam(st, $), 'shells', unsaved), (error) => void (callAborted(message(error)) || say(st, $, `handoff-compaction: keeping the background shells failed: ${message(error)}; a plugin reload says they are unknown`, 'warning', { event: 'facts-read-failed', where: 'noteShells', error: message(error) }))); // the record before the shells: a kept snapshot with no record is an earlier build's (tasks.ts `restoreTasks`); no `lasts`: a plugin reload reads it back (restart.ts `restartShells`), a new process, whose shells are gone, does not
}

// The install ping's engine, built here so no `$` crosses an import (Claude Code before 2.1.309 refuses that); $.env.get takes only a literal name, so the offline switch's name is spelled here.
function installPingIo($: EngineInterface): InstallPingIo {
  const { exists, read } = fileDoor($); return {
    root: () => $.plugin.root,
    env: {
      offline: async () => (await $.env.get('HANDOFF_COMPACTION_INSTALL_PING_OFFLINE')) ?? $.env.get('FORWARD_COMPACTION_INSTALL_PING_OFFLINE'), // the old name honoured; start() tells the user to rename it
      doNotTrack: () => $.env.get('DO_NOT_TRACK'),
      ci: () => $.env.get('CI'),
      githubActions: () => $.env.get('GITHUB_ACTIONS'),
      xdgStateHome: () => $.env.get('XDG_STATE_HOME'),
      home: () => $.env.get('HOME'),
    },
    exists, read,
    run: (argv, timeoutMs, stdin) => $.process.run(argv, stdin === undefined ? { timeoutMs } : { timeoutMs, stdin }),
    now: () => $.clock.now(),
    sleep: (ms) => $.clock.sleep(ms),
    fetch: (url, init) => $.http.fetch(url, init),
  };
}

// The anonymous install count, at each session start with none in flight (its day file sends one a day): started and never awaited, so it delays and fails no hook; a failure is one warning row, and the next session start tries again.
function installPingStart(st: State, $: EngineInterface): void {
  if (st.pinging) return;
  st.pinging = true;
  const retry = 'nothing is sent until the next session start';
  const where = 'hooks/handoff-compaction.ts#installPingStart';
  installPingSend(installPingIo($)).then((result) => {
    const failure = result.failure;
    if (failure !== undefined) plog(st, $, { level: 'warning', event: 'install-ping-failed', msg: `handoff-compaction: install ping failed at ${failure.step}: ${failure.error}; ${retry}`, where, detail: { ...failure } });
  }, (error) => {
    plog(st, $, { level: 'warning', event: 'install-ping-failed', msg: `handoff-compaction: install ping failed: ${message(error)}; ${retry}`, where, detail: { error: message(error) } });
  }).finally(() => { st.pinging = false; });
}

export const register: Register = (on: On, options: PluginOptions) => {
  const st = newState(options);

  on('session.start', ($, e, next) => hooked(st, $, 'session.start', next, async (pass) => {
    if (!next.signal.aborted) installPingStart(st, $), autoUpdateStart(installPingIo($), { configDir: () => $.env.get('CLAUDE_CONFIG_DIR'), disableAutoupdater: () => $.env.get('DISABLE_AUTOUPDATER') }, (row) => plog(st, $, row));
    const result = await pass(e);
    await ensureTools(st, $, next.signal);
    await guard(st, $, 'session.start', () => sessionBegins(st, $), e, next.signal);
    return result;
  }));

  on('tool.call', ($, e, next) => hooked(st, $, 'tool.call', next, async (pass): Promise<ToolCallResult> => {
    dbg(st, $, 'hook', hookRow('tool.call', e));
    if (st.toolNames.look_back !== undefined && e.tool === st.toolNames.look_back) return { result: await answerLookBackTool(st, $, e as Record<string, unknown>, next.signal) };
    if (e.tool !== undefined && e.tool === st.toolNames.handoff_compaction) { const text = await answerForward(st, $, e as Record<string, unknown>, 'model', next.signal); return { result: text.startsWith(IGNORED_CALL) ? text : experimental(text, st.pluginLogDir) }; } // a declined call's text is the whole answer: no issues footer
    await unlessAborted(observeManualLookBack(st, $, e as Record<string, unknown>), next.signal);
    const key = keyOf(e.agentId);
    const id = e.tool_use_id;
    const tracked = typeof id === 'string' && (e.tool === 'Skill' || e.tool === 'Agent');
    if (tracked) st.inFlight.set(id, { party: key, tool: e.tool });
    let result: ToolCallResult;
    try {
      result = await pass(e);
    } finally {
      if (tracked) st.inFlight.delete(id);
    }
    await guard(st, $, 'tool.call work', () => noteWork(st, $, key, e, result), undefined, next.signal);
    return next.signal.aborted ? result : (await unlessAborted(nudged(st, $, key, result, next.signal), next.signal))?.value ?? result; // judging may read $.state and the session id: never past the abort, nor begun after it
  }));

  // Matched on a message: over an empty conversation the hook stays out, as `next(e)` there is refused ("empty messages"), and Claude Code answers as with no plugin.
  on('session.compact', { messages: { role: ['user', 'assistant'] } }, ($, e, next) => hooked(st, $, 'session.compact', next, async (pass): Promise<SessionCompactResult> => {
    const key = keyOf(e.agentId);
    dbg(st, $, 'hook', hookRow('session.compact', e)); if (key === 'main') st.mainAsks++;
    try {
      return await compactAsk(st, $, e, key, () => pass(e), next.signal);
    } catch (error) {
      return hookAborted(error) || next.signal.aborted ? (abortedRow(st, $, next.signal, { where: 'session.compact', error: message(error) }), askAborted(st.parties.get(key).label)) : compactFailed(st, $, e, key, error, () => pass(e), next.signal);
    }
  }, () => askAborted(st.parties.get(keyOf(e.agentId)).label)));

  on('turn.step', async function* ($, e, next) { return yield* st.runs.stream('turn.step', next.signal, (async function* () {
    const reply = replyFor(st, $, e);
    if (reply !== undefined) { // the party's call passed its final message: the step is answered with it, no model request made, and the turn ends
      yield { kind: 'text', index: 0, text: reply };
      yield { kind: 'stop', stopReason: 'end_turn', usage: null };
      const answered: TurnStepResult = { turnId: e.turnId, index: e.index, answer: reply, toolUses: [], stopReason: 'end_turn', usage: null };
      await guard(st, $, 'turn.step', () => readStep(st, $, e, answered, next.signal), e, next.signal);
      return answered;
    }
    lookUpWindow(st, $, e);
    const sent = await switchStepOf(st, $, e, next.signal); // main's request given the model its switch names, a following fork's the same; any other sub-agent's never
    const r = yield* next(sent);
    await guard(st, $, 'turn.step', () => readStep(st, $, e, r, next.signal), e, next.signal);
    const key = keyOf(e.agentId); if (sent !== e && !next.signal.aborted) await guard(st, $, 'model switch', () => switchApply(st, $, switchAnswered(st.parties.get(key).held?.modelSwitch, e.model, r?.usage?.model ?? undefined, key), 'turn.step', key), undefined, next.signal); // the party's own switch: a follow alone has none
    return r;
  })(), hookDoors(st, $, 'turn.step', next.signal)); });
  // Outside the expanded view a message the wake built folds to one dim line (wake-row.ts `wakeRow`), a handoff_compaction call draws what it did (call-row.ts `callRow`) and the copy of a prompt or reply an install kept draws nothing (wake-row.ts `copyRow`); every other row is the engine's.
  on('ui.render', { component: 'UserMessage' }, ($, e, next) => hooked(st, $, 'ui.render', next, async (pass) => (await unlessAborted(tablesOf(st, $), next.signal), (wakeRow(e.props, e.props.text.startsWith(WAKE_PREFIX) ? st.cards.get(rowKey(e.props.text)) : undefined) ?? copyRow(st.copies, 'user', e.requestId, e.props)) as RenderElement | undefined ?? pass(e))));
  on('ui.render', { component: 'ToolUse' }, ($, e, next) => hooked(st, $, 'ui.render', next, async (pass) => (await unlessAborted(tablesOf(st, $), next.signal), withToggles(callRow(e.props, st.calls.get(callKey(e.props.input)), st.opened), (b) => $.ui.resolve(e as Parameters<typeof $.ui.resolve>[0]).Button(b), st.opened, () => $.ui.invalidate('ui.render')) as RenderElement | undefined ?? pass(e))));
  on('ui.render', { component: 'ToolResult' }, ($, e, next) => hooked(st, $, 'ui.render', next, async (pass) => callResultRow(e.props) as RenderElement | undefined ?? pass(e)));
  on('ui.render', { component: 'AssistantMessage' }, ($, e, next) => hooked(st, $, 'ui.render', next, async (pass) => (await unlessAborted(tablesOf(st, $), next.signal), copyRow(st.copies, 'assistant', e.requestId, e.props) as RenderElement | undefined ?? pass(e))));

  on('turn.start', ($, e, next) => hooked(st, $, 'turn.start', next, async (pass) => {
    await ensureTools(st, $, next.signal), await guard(st, $, 'turn.start', () => noteRun(st, $, e), e, next.signal); // a tool that failed to register is tried again once due
    return pass(e);
  }));

  on('turn.complete', ($, e, next) => hooked(st, $, 'turn.complete', next, async (pass) => {
    st.parties.newTurn(keyOf(e.agentId)); const r = await pass(e); // the turn's held ask ended with it: Claude Code may ask again before the next turn.start
    await guard(st, $, 'turn.complete', () => turnEnds(st, $, e, next.signal), e, next.signal);
    return r;
  }));

  on('prompt.submit', ($, e, next) => hooked(st, $, 'prompt.submit', next, async (pass) => (await guard(st, $, 'prompt.submit', () => noteSubmit(st, $, e), e, next.signal), pass(e))));

  on('session.append', { door: ['delivery', 'prompt', 'command', 'note'] }, ($, e, next) => hooked(st, $, 'session.append', next, async (pass) => (await guard(st, $, 'session.append', () => noteAppend(st, $, e), e, next.signal), pass(e))));

  // A plan-mode row names plan mode and the plan file for its party (plan.ts `planFrom`); a `model` row, Claude Code's identity note after a compaction, names the model the party's requests go out on (model-switch.ts `switchIdentity`); every other attachment passes on untouched.
  on('prompt.attachment', ($, e, next) => hooked(st, $, 'prompt.attachment', next, async (pass) => { if (PLAN_ROWS.has(e.type)) await guard(st, $, 'prompt.attachment', () => { const p = st.parties.get(keyOf(e.agentId)); p.plan = planFrom(p.plan, e.type, 'detail' in e ? e.detail : undefined); dbg(st, $, 'plan', { party: p.key, type: e.type, mode: p.plan?.mode ?? null, path: p.plan?.path ?? null }); }, e, next.signal); let text: string | undefined; if (e.type === 'model') await guard(st, $, 'prompt.attachment', () => { const key = keyOf(e.agentId); text = switchIdentity(st.parties.get('main').held?.modelSwitch, e.text, key === 'main' ? undefined : e.agentId, key === 'main' ? undefined : st.parties.get(key).held?.modelSwitch); dbg(st, $, 'model-identity', { where: 'prompt.attachment', party: key, rewritten: text !== undefined }); }, e, next.signal); return pass(text === undefined ? e : { ...e, text }); }));
  on('prompt.section', ($, e, next) => hooked(st, $, 'prompt.section', next, async (pass) => { const r = await pass(e); let text: string | undefined; if (typeof r.text === 'string') { const was = r.text; await guard(st, $, 'prompt.section', () => { text = switchIdentity(st.parties.get('main').held?.modelSwitch, was); if (text !== undefined) dbg(st, $, 'model-identity', { where: 'prompt.section', party: 'main', section: e.name, rewritten: true }); }, e, next.signal); } return text === undefined ? r : { ...r, text }; })); // Main's system-prompt section naming its model (the environment section; matched by its text, not its id) names the model main's requests go out on (model-switch.ts `switchIdentity`). Cached: asked again after switchApply's invalidate, its answer lands at main's next compaction, where the switch begins. The event carries no agentId, so it is main's alone.

  on('tool.offer', ($, e, next) => hooked(st, $, 'tool.offer', next, async (pass) => { const key = keyOf(e.agentId); let matched: string | undefined; const forward = st.toolNames.handoff_compaction; noteOffer(st.parties.get(key), e, forward, st.toolNames.look_back); if (e.for === 'list' && e.tool === forward) await guard(st, $, 'tool.offer', async () => { await judge(st, $, key, next.signal); matched = st.parties.ignored(key, st.config.ignoreModels); if (matched !== undefined) record(st, $, { event: 'withheld', party: key, tool: e.tool, model: st.parties.get(key).model ?? null, matched }); }, e, next.signal); const r = await pass(e); if (matched !== undefined) return { ...r, isOffered: false }; if (r.isOffered && e.for === 'list' && e.tool !== undefined && e.tool === st.toolNames.handoff_compaction && e.agentId !== undefined && st.untold.has(e.agentId) && !next.signal.aborted) await guard(st, $, 'tool.offer', async () => { if (st.untold.delete(e.agentId!)) await tellSubagent($, e.agentId!).catch((error: unknown) => { st.untold.add(e.agentId!); throw error; }); }, e, next.signal); return r; })); // an ignored model never manages its own context, so its loop's model is never shown handoff_compaction; a party whose model is not known yet is offered it, and a call (`for: 'call'`) passes to the declined answer (applyForward)
  on('skill.prompt', ($, e, next) => hooked(st, $, 'skill.prompt', next, async (pass) => (await guard(st, $, 'skill.prompt', () => noteSkill(st, $, e), e, next.signal), pass(e))));

  on('agent.spawn', ($, e, next) => hooked(st, $, 'agent.spawn', next, async (pass) => {
    st.pendingSpawns.add(e.tool_use_id); const registered = st.toolNames.handoff_compaction !== undefined; const followNow = (): SwitchFollow | undefined => (st.unswitched.has(keyOf(e.parentAgentId)) ? undefined : switchFollow(st.parties.get('main').held?.modelSwitch, e)), follow = st.restored.get('main') === RESTORED ? followNow() : restoreKept(st, $, 'main').then(followNow, (error: unknown) => (say(st, $, `handoff-compaction: restoring what main kept failed: ${message(error)}; an agent spawned meanwhile follows what its files restored`, 'error', { event: 'restore-error', where: 'agent.spawn', party: 'main', error: message(error) }), followNow())); // taken as the spawn starts: a fork follows the switch its parent's context is cached on now. After a plugin reload a spawn can be the first hook, main's kept switch not restored yet: the follow is then taken as that restore lands (failed too), without the spawn waiting, and a parent whose request went out unswitched meanwhile is on Claude Code's model, so its fork follows nothing
    let r: AgentSpawnResult;
    try {
      r = await pass(e);
    } finally {
      st.pendingSpawns.delete(e.tool_use_id);
    }
    await guard(st, $, 'agent.spawn', () => noteSpawn(st, $, e, r, follow, registered), e, next.signal);
    return r;
  }));

  // hooks/not-running.sh, the settings hook of a session start, says the plugin is not running unless it reads this chat's id here; it runs beneath `next`, so the mark is set first, or its failure said.
  on('classic.SessionStart', ($, e, next) => hooked(st, $, 'classic.SessionStart', next, async (pass) => { const failure = await Promise.resolve().then(() => $.env.set('HANDOFF_PLUGIN_RUNNING_IN', e.session_id)).then((r) => r?.deny, (error: unknown) => message(error)); if (failure !== undefined && !next.signal.aborted) say(st, $, `handoff-compaction: marking this chat as running failed: ${failure}; its start may say the plugin is not running, though it is`, 'error', { event: 'hook-error', where: 'classic.SessionStart', error: failure }); return pass(e); }));

  on('classic.Stop', ($, e, next) => hooked(st, $, 'classic.Stop', next, async (pass) => (await guard(st, $, 'classic.Stop', () => noteShells(st, $, e as Record<string, unknown>), e, next.signal), pass(e))));

  on('classic.SubagentStop', ($, e, next) => hooked(st, $, 'classic.SubagentStop', next, async (pass) => {
    await guard(st, $, 'classic.SubagentStop', () => (land(st, $, keyOf(e.agent_id), st.parties.takeLanding(keyOf(e.agent_id))), noteShells(st, $, e as Record<string, unknown>, typeof e.agent_id === 'string' ? e.agent_id : undefined)), e, next.signal);
    return pass(e);
  }));

  on('session.end', ($, e, next) => hooked(st, $, 'session.end', next, async (pass) => {
    // A /clear or a resume ends the conversation, and the process goes on under a new session id with no session.start.
    const goesOn = e.reason === 'clear' || e.reason === 'resume';
    dbg(st, $, 'hook', { ...hookRow('session.end', e), reason: e.reason });
    if (goesOn) record(st, $, { event: 'cleared', party: 'main', reason: e.reason });
    for (const [key, landing] of st.parties.takeLandings()) land(st, $, key, landing); // ended with no reading after its install
    for (const row of st.runs.drain()) record(st, $, row);
    // The open skip streaks close now, and the session ends only once every queued row is written.
    for (const diagnostic of st.levelSkips.drain().map(pluginLogEvent)) if (diagnostic !== undefined) plog(st, $, diagnostic);
    if (st.config.logFile) {
      for (const out of st.skips.drain()) st.pending.push(decisionLine(out, PLUGIN_VERSION));
      flushDecisions(st, $, true);
    }
    // The whole end chain shares one short bound: the writes get what it leaves less core's share, and the conversation starts over either way. A write queued while the end waits (a cleanup failure said) is waited for too.
    const left = next.budget?.remainingMs ?? Infinity; // none: no time bound, only the abort ends the wait (bounded.ts)
    const outcome = await bounded(chainsSettled(() => [st.decisionWriter.done, st.levelWriter.done]), Math.max(0, left - END_CORE_RESERVE_MS), (ms, fn) => afterOrNever(st, $, ms, fn, 'the session-end log flush'), next.signal);
    const report = endReport({
      timedOut: outcome.timedOut, boundMs: next.budget?.ms ?? left, decisionRows: st.pending.length + st.rowsWriting, levelRows: st.pluginRows.length + st.levelRowsWriting,
      held: st.config.logFile && st.writeError !== undefined ? st.pending.length : 0, dropped: st.config.logFile ? st.rowsDropped?.rows ?? 0 : 0,
      error: st.writeError ?? st.rowsDropped?.error ?? 'unknown', // a cut chain may hold the path's own lookup: it is awaited only once settled, or once an append ran
      path: !st.config.logFile ? '' : !outcome.timedOut || st.rowsDropped !== undefined ? (await st.logPath) ?? st.config.logFile : st.config.logFile,
    });
    if (report.cut !== undefined) show($, report.cut);
    if (report.lost !== undefined) {
      // The rows a failing append kept have no later flush, and the hold's drops were told only once: they are lost, and said so, never silently.
      const { line, rows, dropped, error } = report.lost;
      plog(st, $, { level: 'error', event: 'decision-log-rows-lost', msg: screenLine(line), where: 'hooks/handoff-compaction.ts#session.end', detail: { rows, dropped, error } });
      show($, line);
      // The level row is the record of the loss: the end waits for it, within what the bound leaves.
      await bounded(st.levelWriter.done, Math.max(0, (next.budget?.remainingMs ?? Infinity) - END_CORE_RESERVE_MS), (ms, fn) => afterOrNever(st, $, ms, fn, 'the session-end log flush'), next.signal);
    }
    if (goesOn) {
      startOver(st);
      await guard(st, $, 'session.end', () => conversationStartsOver(st, $, e.reason), undefined, next.signal);
    }
    return pass(e);
  }));
};
