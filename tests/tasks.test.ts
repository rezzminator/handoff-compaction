import { describe, expect, it } from 'vitest';
import { addEnded, addStarted, changeTasks, notifiedEnds, ownerEnded, restoreTasks, snapshotTaken, startedCommand, stoppedTask, wakingText, type TaskLog, type TaskStore } from '../plugins/handoff-compaction/src/tasks.ts';

const note = (id: string, body: string) => `<task-notification>\n<task-id>${id}</task-id>\n${body}\n</task-notification>`;

describe('the tasks a notification reports ended', () => {
  it.each([
    ['completed, failed and killed, several in one row', `${note('b1', '<status>completed</status>')}\n${note('b2', '<status>failed</status>')}\n${note('b3', '<status>killed</status>')}`, ['b1', 'b2', 'b3']],
    ['still running', note('b1', '<status>running</status>'), []],
    ['still pending', note('b1', '<status>pending</status>'), []],
    ['a monitor event, with no status', note('b1', '<event>line</event>'), []],
    ['a status only inside the result', note('b1', '<result><status>completed</status></result>'), []],
    ['no task id', '<task-notification>\n<status>completed</status>\n</task-notification>', []],
    ['an unclosed element', '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>', []],
    ['no notification', 'done', []],
    ['nothing', '', []],
  ])('%s', (_name, text, ids) => expect(notifiedEnds(text)).toEqual(ids));
});

describe('the background command a finished call started', () => {
  const base = { type: 'shell', party: 'main', at: 7, command: 'make' };
  it.each([
    ['moved to the background', 'Bash', { command: 'make' }, { result: { backgroundTaskId: 'b1' } }, { id: 'b1', ...base }],
    ['asked for, its id not reported', 'Bash', { command: 'make', run_in_background: true }, { result: 'ran' }, base],
    ['a Monitor', 'Monitor', { command: 'make' }, { result: { taskId: 'm1' } }, { id: 'm1', ...base, type: 'monitor' }],
    ['one dying with its caller', 'Bash', { command: 'make' }, { result: { backgroundTaskId: 'b1', backgroundEndsWithFinalResponse: true } }, { id: 'b1', ...base, endsWithOwner: true }],
    ['a description alone', 'Monitor', { description: 'make' }, { result: { taskId: 'm1' } }, { id: 'm1', ...base, type: 'monitor' }],
    ['a foreground command', 'Bash', { command: 'make' }, { result: { stdout: '' } }, undefined],
    ['a denied call', 'Bash', { command: 'make', run_in_background: true }, { deny: 'no' }, undefined],
    ['an errored call', 'Bash', { command: 'make', run_in_background: true }, { isError: true }, undefined],
    ['another tool', 'Read', {}, { result: { taskId: 't1' } }, undefined],
    ['another tool asked to run in the background', 'Agent', { command: 'make', run_in_background: true }, { result: 'launched' }, undefined],
  ])('%s', (_name, tool, input, answer, expected) => expect(startedCommand(tool, input, answer, 'main', 7)).toEqual(expected));

  it.each([
    ['a TaskStop', 'TaskStop', { result: { task_id: 'b1' } }, 'b1'],
    ['a KillShell', 'KillShell', { result: { task_id: 'b1' } }, 'b1'],
    ['a denied one', 'TaskStop', { deny: 'no', result: { task_id: 'b1' } }, undefined],
    ['an errored one', 'TaskStop', { isError: true, result: { task_id: 'b1' } }, undefined],
    ['one with no id', 'TaskStop', { result: 'ok' }, undefined],
    ['another tool', 'Bash', { result: { task_id: 'b1' } }, undefined],
  ])('is ended by %s', (_name, tool, answer, expected) => expect(stoppedTask(tool, answer)).toBe(expected));
});

describe('the text a parked sub-agent is woken with', () => {
  const notification = note('b1', '<status>completed</status>');
  it.each([
    ['a notification', notification, notification],
    ['one inside a system reminder', `<system-reminder>\n${notification}`, `<system-reminder>\n${notification}`],
    ['a message quoting one', `see this: ${notification}`, ''],
  ])('%s', (_name, text, expected) => expect(wakingText(text)).toBe(expected));
});

it("ends with a party's final response its commands that die with it, no other party's", () => {
  const command = (id: string, party: 'main' | 'agent:a1', endsWithOwner?: true) => ({ id, type: 'shell' as const, party, at: 1, command: id, ...(endsWithOwner ? { endsWithOwner } : {}) });
  const kept = [command('other', 'main', true), command('lives', 'agent:a1')];
  expect(ownerEnded({ open: [command('dies', 'agent:a1', true), ...kept], ended: [] }, 'agent:a1')).toEqual({ open: kept, ended: ['dies'] });
});

describe('the kept record of background commands', () => {
  const command = (id: string) => ({ id, type: 'shell' as const, party: 'main' as const, at: 1, command: `run ${id}` });
  /** A process's log and what `$.state` keeps. */
  const process = (kept?: unknown, held?: TaskLog) => {
    const box = { kept, held, failures: 0 };
    const store: TaskStore = { log: () => box.held, hold: (log) => void (box.held = log), kept: async () => box.kept, save: async (log) => void (box.kept = log), failed: () => void (box.failures += 1), mark: async () => {} };
    return { box, store };
  };

  it.each<[string, unknown, (log: TaskLog) => TaskLog, TaskLog]>([
    ['keeps an ended command out', undefined, (log) => addEnded(log, ['b1']), { open: [], ended: ['b1'] }],
    ['keeps a command a snapshot dropped out', undefined, (log) => snapshotTaken(log, 2, []), { open: [], ended: [] }],
    ['clears unread at a snapshot', { open: [], ended: [], unread: true }, (log) => snapshotTaken(log, 2, []), { open: [], ended: [] }],
  ])('%s, in the process and in what it keeps', async (_name, kept, change, expected) => {
    const { box, store } = process(kept);
    if (kept === undefined) await changeTasks(store, (log) => addStarted(log, command('b1')));
    await changeTasks(store, change);
    expect([box.held, box.kept, box.failures]).toEqual([expected, expected, 0]);
  });

  it.each<[string, unknown, TaskLog]>([
    ['a kept record', { open: [command('b0')], ended: [] }, { open: [command('b0'), command('b1')], ended: [] }],
    ['a value of another shape, unread', 'x', { open: [command('b1')], ended: [], unread: true }],
  ])('starts a reloaded process from %s', async (_name, kept, expected) => {
    const { box, store } = process(kept);
    await changeTasks(store, (log) => addStarted(log, command('b1')));
    expect([box.held, box.kept]).toEqual([expected, expected]);
  });

  it('lifts the mark once a later save succeeds, one already out when the earlier save failed', async () => {
    let refuse!: (error: Error) => void, land!: () => void;
    const saves = [new Promise<void>((_, reject) => { refuse = reject; }), new Promise<void>((resolve) => { land = resolve; })];
    const marks: boolean[] = [], { box, store } = process();
    store.save = () => saves.shift()!;
    store.mark = async (unsaved) => void marks.push(unsaved);
    const first = changeTasks(store, (log) => addStarted(log, command('b1')));
    const second = changeTasks(store, (log) => addStarted(log, command('b2')));
    refuse(new Error('refused'));
    await first;
    land();
    await second;
    expect([marks, box.held]).toEqual([[true, false], { open: [command('b1'), command('b2')], ended: [] }]);
  });

  it('holds a command started while the kept snapshot is read, the earlier ones unknown', async () => {
    const { box, store } = process();
    await restoreTasks(store, async () => { await changeTasks(store, (log) => addStarted(log, command('b1'))); return {}; }, () => false);
    expect(box.held).toEqual({ open: [command('b1')], ended: [], unread: true });
  });
});
