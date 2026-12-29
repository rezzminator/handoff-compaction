// The background commands of this process: what each call started, what is known to have ended, so a wake can name those
// its Stop snapshot (ledger.ts `ShellsEntry`) is too old to hold. Kept in `$.state` with no `lasts`, never in a party's
// journal: a new process's commands are gone, as its snapshot is.
// A save `$.state` refuses is marked in a file, so a plugin reload never reads the older record as current.

import type { Fs } from './disk';
import type { PartyKey } from './ledger';

/** A command a call left running in the background; `id` absent when the answer named no task. */
export type BackgroundCommand = { id?: string; type: 'shell' | 'monitor'; at: number; party: PartyKey; command: string; /** It dies with its caller's final response, so no notification follows. */ endsWithOwner?: true };
/** `unread`: commands started before this plugin loaded may be missing from `open`. `unsaved`: the last save failed, so `$.state` holds an older record; never saved itself. */
export type TaskLog = { open: readonly BackgroundCommand[]; ended: readonly string[]; unread?: true; unsaved?: true };

export const NO_TASKS: TaskLog = { open: [], ended: [] };
/** The most ended ids held, a design budget: each only has to outlive the snapshot that still lists its task. */
const ENDED_KEPT = 500;
/** What stands for a kept record older than the process that kept it: nothing of it is current. */
const LOST_LOG: TaskLog = { open: [], ended: [], unread: true };

type Answer = { deny?: string; isError?: boolean; result?: unknown };

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const str = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);
const answered = (answer: Answer): boolean => answer.deny === undefined && answer.isError !== true;

/**
 * The command a finished call left running in the background: a Monitor, or a command Claude Code answered with a
 * `backgroundTaskId`, asked for (`run_in_background`) or moved there by its timeout, the user or a plugin.
 */
export function startedCommand(tool: string, input: Record<string, unknown>, answer: Answer, party: PartyKey, at: number): BackgroundCommand | undefined {
  if (!answered(answer)) return undefined;
  const result = record(answer.result), monitor = tool === 'Monitor';
  const id = str(monitor ? result.taskId : result.backgroundTaskId);
  if (id === undefined && !(tool === 'Bash' && input.run_in_background === true)) return undefined;
  return { ...(id !== undefined ? { id } : {}), type: monitor ? 'monitor' : 'shell', party, at, command: str(input.command) ?? str(input.description) ?? '(no command recorded)', ...(result.backgroundEndsWithFinalResponse === true ? { endsWithOwner: true as const } : {}) };
}

/** The task a finished TaskStop or KillShell stopped. */
export function stoppedTask(tool: string, answer: Answer): string | undefined {
  return (tool === 'TaskStop' || tool === 'KillShell') && answered(answer) ? str(record(answer.result).task_id) : undefined;
}

/** The tasks the task notifications in a delivered text report ended: those with a status other than `running` or `pending`; a monitor's event carries none. */
export function notifiedEnds(text: string): string[] {
  return [...text.matchAll(/<task-notification>([\s\S]*?)<\/task-notification>/g)].flatMap((block) => {
    const head = block[1]!.replace(/<result>[\s\S]*<\/result>/, '');
    const id = /<task-id>([^<]+)<\/task-id>/.exec(head)?.[1], status = /<status>([^<]+)<\/status>/.exec(head)?.[1];
    return id !== undefined && status !== undefined && status !== 'running' && status !== 'pending' ? [id] : [];
  });
}

export function addStarted(log: TaskLog, command: BackgroundCommand): TaskLog {
  return { ...log, open: [...log.open.filter((c) => command.id === undefined || c.id !== command.id), command] };
}

export function addEnded(log: TaskLog, ids: readonly string[]): TaskLog {
  const ended = [...new Set([...log.ended, ...ids])].slice(-ENDED_KEPT);
  return { ...log, ended, open: log.open.filter((c) => c.id === undefined || !ids.includes(c.id)) };
}

/** A party's final response ends the commands that die with it. */
export function ownerEnded(log: TaskLog, party: PartyKey): TaskLog {
  const dies = (c: BackgroundCommand): boolean => c.endsWithOwner === true && c.party === party;
  const ids = log.open.flatMap((c) => (dies(c) && c.id !== undefined ? [c.id] : []));
  return addEnded({ ...log, open: log.open.filter((c) => !dies(c)) }, ids);
}

/** A Stop snapshot taken at `at` lists all that runs: an older command it lacks has ended, and nothing from before it is unknown any more. */
export function snapshotTaken(log: TaskLog, at: number, ids: readonly string[]): TaskLog {
  return { open: log.open.filter((c) => c.at >= at || (c.id !== undefined && ids.includes(c.id))), ended: log.ended };
}

const isLog = (value: unknown): value is TaskLog => Array.isArray(record(value).open) && Array.isArray(record(value).ended);

/** The log `$.state` kept before a plugin reload; a value of another shape leaves what ran unknown. */
export function keptLog(kept: unknown): TaskLog {
  if (kept === undefined) return NO_TASKS;
  return isLog(kept) ? kept : { ...NO_TASKS, unread: true };
}

/** The report a parked sub-agent's next run begins with, when a notification woke it; any other text ends nothing, quoted notifications and all. */
export const wakingText = (text: string): string => (/^\s*(<system-reminder>\s*)?(\[SYSTEM NOTIFICATION|<task-notification>)/.test(text) ? text : '');

/** What keeping the log takes, the adapter's `$.state` and ledger: `log` and `hold` the process's own, `kept` and `save` the one a plugin reload reads back. */
export type TaskStore = {
  log: () => TaskLog | undefined;
  hold: (log: TaskLog) => void;
  kept: () => Promise<unknown>;
  save: (log: TaskLog) => Promise<unknown>;
  /** Says why the record could not be read or written. */
  failed: (error: unknown) => void;
  /** Notes outside `$.state`, which may be what fails, that the kept record is older than the held one (`true`), or current again. */
  mark: (unsaved: boolean) => Promise<void>;
};

const saveable = ({ unsaved: _, ...log }: TaskLog): TaskLog => log;

/** A change to the log, held and saved. The kept record is read only by a process that holds no log yet: the one held is newer, and what it dropped must not come back. A failed read marks the log unread; a failed save marks it unsaved until a later one succeeds; a wake says either. */
export async function changeTasks(store: TaskStore, change: (log: TaskLog) => TaskLog): Promise<void> {
  let kept: unknown;
  try {
    if (store.log() === undefined) kept = await store.kept();
  } catch (error) {
    store.hold({ ...(store.log() ?? NO_TASKS), unread: true });
    store.failed(error);
  }
  const next = change(store.log() ?? keptLog(kept));
  store.hold(next);
  try {
    await store.save(saveable(next));
  } catch (error) {
    store.hold({ ...(store.log() ?? next), unsaved: true });
    store.failed(error);
    return store.mark(true);
  }
  const held = store.log();
  if (held?.open !== next.open) return; // a later change is held: its own save says what `$.state` holds
  if (held.unsaved) store.hold(saveable(held)); // also this change held as unsaved, an earlier save having failed while this one was out
  await store.mark(false);
}

/** The Stop snapshot's save, marked as the log's is: a failed one leaves `$.state` an older snapshot, which no reload may bring back. */
export async function saveSnapshot(save: () => Promise<unknown>, mark: TaskStore['mark'], failed: TaskStore['failed']): Promise<void> {
  try {
    await save();
  } catch (error) {
    failed(error);
    return mark(true);
  }
  await mark(false);
}

/** Which `$.state` record of the background work a mark speaks for. */
export type Marked = 'tasks' | 'shells';
/** Where the marks stand: a file each in main's folder, as `$.state` may be what fails; `marked` holds the paths of those standing. */
export type MarkSeam = { root: () => Promise<string | undefined>; fs: () => Pick<Fs, 'read' | 'write' | 'exists'>; marked: Set<string>; failed: (name: Marked, error: unknown) => void };

const markPath = async (seam: MarkSeam, name: Marked): Promise<string | undefined> => {
  const root = await seam.root();
  return root === undefined ? undefined : `${root}/unsaved-${name}`;
};

/** Writes or lifts the mark that `$.state` holds an older record than this process. */
export async function markKept(seam: MarkSeam, name: Marked, unsaved: boolean): Promise<void> {
  try {
    const path = await markPath(seam, name);
    if (path === undefined || (!unsaved && !seam.marked.has(path))) return;
    await seam.fs().write(path, unsaved ? '1' : '');
    if (unsaved) seam.marked.add(path);
    else seam.marked.delete(path);
  } catch (error) {
    seam.failed(name, error);
  }
}

async function isMarked(seam: MarkSeam, name: Marked): Promise<boolean> {
  const path = await markPath(seam, name), fs = seam.fs();
  if (path === undefined || !(await fs.exists(path)) || (await fs.read(path)) === '') return false;
  seam.marked.add(path);
  return true;
}

/** Whether a reload may not bring back the kept snapshot; a mark that cannot be read counts. */
export const anyMarked = (seam: MarkSeam): Promise<boolean> => Promise.all([isMarked(seam, 'tasks'), isMarked(seam, 'shells')]).then((marks) => marks.includes(true), () => true);

/** The record a plugin reload reads back, nothing of one marked older. Both marks are read, so that a later save lifts either. A record marked older leaves the snapshot marked too: its ended ids are lost, and the next save lifts the record's own mark. */
export async function keptRecord(seam: MarkSeam, kept: () => Promise<unknown>): Promise<unknown> {
  const older = await isMarked(seam, 'tasks');
  const snapshotMarked = await isMarked(seam, 'shells');
  if (older && !snapshotMarked) await markKept(seam, 'shells', true);
  return older ? LOST_LOG : kept();
}

/** The log a plugin reload kept, put back unless one is held. A kept snapshot with no log is an earlier build's: the commands it saw start are unknown. */
export async function restoreTasks(store: TaskStore, snapshotKept: () => Promise<unknown>, hasSnapshot: () => boolean): Promise<void> {
  try {
    const kept = await store.kept();
    if (kept !== undefined) {
      if (store.log() === undefined) store.hold(keptLog(kept));
      return;
    }
    // A command started while the snapshot is read is held by then, and stays.
    if (!hasSnapshot() && (await snapshotKept()) !== undefined) store.hold({ ...(store.log() ?? NO_TASKS), unread: true });
  } catch (error) {
    store.hold({ ...(store.log() ?? NO_TASKS), unread: true });
    store.failed(error);
  }
}

/** A finished call's start of a background command, or its stop of one; `at` is asked only for a start. */
export async function noteTasks(store: TaskStore, tool: string, input: Record<string, unknown>, answer: Answer, party: PartyKey, at: () => Promise<number>): Promise<void> {
  const started = startedCommand(tool, input, answer, party, 0), stopped = stoppedTask(tool, answer);
  if (started !== undefined) { const now = await at(); await changeTasks(store, (log) => addStarted(log, { ...started, at: now })); }
  if (stopped !== undefined) await changeTasks(store, (log) => addEnded(log, [stopped]));
}

/** The tasks a delivered text's notifications report ended. */
export async function noteEnds(store: TaskStore, text: string): Promise<void> {
  const ids = notifiedEnds(text);
  if (ids.length > 0) await changeTasks(store, (log) => addEnded(log, ids));
}

/** A sub-agent's turn ended: the commands that die with its final response, if it has any. */
export async function noteOwnerEnd(store: TaskStore, party: PartyKey): Promise<void> {
  if (store.log()?.open.some((c) => c.endsWithOwner === true && c.party === party) === true) await changeTasks(store, (log) => ownerEnded(log, party));
}

/** A started command's length in a wake, as Claude Code cuts a Stop event's. */
const COMMAND_MAX_CHARS = 1_000;

type SectionFacts = {
  shells?: { at: number; tasks: readonly { id: string; type: string; status: string; description: string; command?: string }[]; crons: readonly { id: string; schedule: string; recurring: boolean; prompt: string }[] };
  otherTasks?: number;
  started?: readonly { id?: string; type: string; command: string }[];
  tasksUnread?: true;
};

/** The wake's section on background work: the snapshot's rows, then what started since; `(none running)` only when nothing is left and nothing is unknown. */
export function backgroundSection(facts: SectionFacts, self: string | undefined, age: (at: number) => string): { text: string; content: boolean } {
  const { shells, otherTasks: others, started = [] } = facts;
  const cut = (command: string): string => (command.length > COMMAND_MAX_CHARS ? `${command.slice(0, COMMAND_MAX_CHARS)}... [+${command.length - COMMAND_MAX_CHARS} chars]` : command);
  const rows = [
    ...(shells?.tasks.filter((t) => t.id !== self).map((t) => `- ${t.type} ${t.id} ${t.status}: ${t.command ?? t.description}`) ?? []),
    ...started.map((c) => `- ${c.type} ${c.id ?? '(task id not reported)'} started${shells === undefined ? ', not seen to end' : ' since the snapshot'}: ${cut(c.command)}`),
    ...(shells?.crons.map((c) => `- cron ${c.id} ${c.schedule}${c.recurring ? ' recurring' : ''}: ${c.prompt}`) ?? []),
  ];
  const header = shells === undefined ? '## Background shells and crons\n(unknown: no Stop event yet in this process)' : `## Background shells and ${others === undefined ? 'crons (session-wide, ' : 'agents you started ('}from the Stop event ${age(shells.at)} before install)`;
  const unread = facts.tasksUnread === true ? ['(unknown: the record of background commands started before this plugin loaded could not be read back, so some may be running)'] : [];
  const none = shells === undefined || rows.length > 0 || unread.length > 0 ? [] : ['(none running)'];
  // What another party started is counted with no id or command: nothing there for the woken sub-agent to wait on, stop or look up.
  const rest = others === undefined || others === 0 ? [] : [`(not listed: ${others} other background task${others === 1 ? '' : 's'} or cron${others === 1 ? '' : 's'} of this session, not recorded as yours)`];
  return { text: [header, ...rows, ...none, ...unread, ...rest].join('\n'), content: rows.length > 0 };
}
