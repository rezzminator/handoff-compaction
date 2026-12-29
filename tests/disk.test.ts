import { describe, expect, it } from 'vitest';
import { FRONTIER_FILE, LEGACY_DIR, loadParty, notSaved, PartyFiles, partyRoot, projectName, readLines, STATE_FILE, WHOLE_COPY, writeWhole } from '../plugins/handoff-compaction/src/disk.ts';
import type { FileProblem, Fs } from '../plugins/handoff-compaction/src/disk.ts';
import { memFs } from './fakes/fs.ts';
import { emptyHeld, listApply, type Held } from '../plugins/handoff-compaction/src/lists.ts';
import { until } from './fakes/until.ts';

const R = '/h/.local/state/handoff-compaction/proj/s1';
const EMPTY = { next_id: 1, items: [] };
/** A party's `frontier.json` and `state.json` as parsed, `{}` for one not written. */
const frontierOf = (fs: { files: Record<string, string> }): Record<string, unknown> => JSON.parse(fs.files[`${R}/${FRONTIER_FILE}`] ?? '{}');
const stateOf = (fs: { files: Record<string, string> }): Record<string, unknown> => JSON.parse(fs.files[`${R}/${STATE_FILE}`] ?? '{}');

describe('where a party\'s files live', () => {
  it.each([
    ['/work/proj', 'main', R],
    ['/work/.professor/', 'main', '/h/.local/state/handoff-compaction/professor/s1'],
    ['/work/proj', 'agent:a1b2', `${R}/agents/a1b2`],
  ])('%s, %s → %s', (dir, party, root) => {
    expect(partyRoot('/h/', dir, 's1', party)).toBe(root);
  });
  it('names the project by the last name of the directory, without a leading dot', () => {
    expect([projectName('/a/.hidden'), projectName('/a/b c'), projectName('/')]).toEqual(['hidden', 'b-c', 'unknown']);
  });
});

describe('PartyFiles: write, history and load', () => {
  it('writes each changed list and text and appends what left to its history, then loads it all back with every number', async () => {
    const fs = memFs();
    const files = new PartyFiles(R);
    const held = emptyHeld();
    held.lists.decisions = listApply('decisions', held.lists.decisions, { add: ['a', 'b', 'c'] }).list;
    held.lists.goals = listApply('goals', held.lists.goals, { add: ['goal'] }).list;
    files.changed('decisions'), files.changed('goals');
    expect(await files.flush(fs, held)).toEqual([]);
    const second = listApply('decisions', held.lists.decisions, { remove: [2], edit: [{ id: 3, text: 'C' }] });
    held.lists.decisions = second.list;
    const goal = listApply('goals', held.lists.goals, { edit: [{ id: 1, text: 'goal 2' }] });
    held.lists.goals = goal.list;
    files.changed('decisions', second.left), files.changed('goals', goal.left);
    expect(await files.flush(fs, held)).toEqual([]);
    expect(fs.files[`${R}/${FRONTIER_FILE}`]).toBe(`${JSON.stringify({ orders: EMPTY, goals: { next_id: 2, items: [{ id: 1, text: 'goal 2' }] }, decisions: { next_id: 4, items: [{ id: 1, text: 'a' }, { id: 3, text: 'C' }] }, done: EMPTY, remaining: EMPTY, blocked: EMPTY, findings: EMPTY, next: null }, null, 2)}\n`);
    expect(fs.files[`${R}/history/decisions.jsonl`]).toBe('{"id":3,"text":"c","left":"edited"}\n{"id":2,"text":"b","left":"removed"}\n');
    expect(fs.files[`${R}/history/goals.jsonl`]).toBe('{"id":1,"text":"goal","left":"edited"}\n');
    expect([files.dirty.size, files.history.size]).toEqual([0, 0]);
    const loaded = await new PartyFiles(R).load(fs);
    expect([loaded.held.lists.decisions, loaded.held.lists.goals, loaded.problems]).toEqual([{ next_id: 4, items: [{ id: 1, text: 'a' }, { id: 3, text: 'C' }] }, { next_id: 2, items: [{ id: 1, text: 'goal 2' }] }, []]);
  });

  it('keeps the round count and each item\'s round and title, never loads a count behind an item\'s own, and names a count it cannot read', async () => {
    const fs = memFs();
    const files = new PartyFiles(R);
    const held = { ...emptyHeld(), rounds: 2 };
    held.lists.done = listApply('done', held.lists.done, { add: [{ title: 'First piece', text: 'a' }] }, 2).list;
    files.changed('done'), files.changed('rounds');
    expect(await files.flush(fs, held)).toEqual([]);
    expect([stateOf(fs), frontierOf(fs).done]).toEqual([{ floor: null, settled: true, rounds: 2, modelSwitch: {}, kept: {} }, { next_id: 2, items: [{ id: 1, text: 'a', round: 2, title: 'First piece' }] }]);
    const loaded = await new PartyFiles(R).load(fs);
    expect([loaded.held.rounds, loaded.held.lists.done.items, loaded.problems]).toEqual([2, [{ id: 1, text: 'a', round: 2, title: 'First piece' }], []]);
    const behind = await new PartyFiles(R).load(memFs({ ...fs.files, [`${R}/${STATE_FILE}`]: '{"rounds": 1}' }));
    expect([behind.held.rounds, behind.problems]).toEqual([2, []]);
    const unread = await new PartyFiles(R).load(memFs({ ...fs.files, [`${R}/${STATE_FILE}`]: '{"rounds": "x"}' }));
    expect([unread.held.rounds, unread.problems]).toEqual([2, [{ file: STATE_FILE, error: 'rounds is not a round count' }]]);
  });
  it('keeps the party\'s floor in state.json with whether it has settled, loads a settled one back, and names a file that holds none', async () => {
    const fs = memFs(), files = new PartyFiles(R);
    files.changed('floor');
    expect(await files.flush(fs, { ...emptyHeld(), floor: 42_000 })).toEqual([]);
    expect([stateOf(fs), files.dirty.size]).toEqual([{ floor: 42_000, settled: true, rounds: 0, modelSwitch: {}, kept: {} }, 0]);
    const loaded = await new PartyFiles(R).load(fs);
    expect([loaded.held.floor, loaded.problems]).toEqual([42_000, []]);
    files.changed('floor');
    expect(await files.flush(fs, { ...emptyHeld(), floor: 58_000, settling: true })).toEqual([]);
    expect([stateOf(fs).floor, stateOf(fs).settled]).toEqual([58_000, false]);
    // a floor not settled, an install's first reading alone and every floor an earlier version kept, is not loaded: the party's next reading is its floor
    const unsettled = await Promise.all([[STATE_FILE, fs.files[`${R}/${STATE_FILE}`]!], ['floor.json', '{"floor": 58000}']].map(([file, text]) => new PartyFiles(R).load(memFs({ [`${R}/${file}`]: text! }))));
    expect(unsettled.map((u) => [u.held.floor, u.problems])).toEqual([[undefined, []], [undefined, []]]);
    const unread = await new PartyFiles(R).load(memFs({ [`${R}/${STATE_FILE}`]: '{"floor": "x", "settled": true}' }));
    expect([unread.held.floor, unread.problems]).toEqual([undefined, [{ file: STATE_FILE, error: 'floor is not a floor' }]]);
  });
  it("keeps main's model switch in state.json, loads it back, writes {} once it ends, and names a file that holds none", async () => {
    const fs = memFs(), files = new PartyFiles(R), modelSwitch = { active: { model: 'opus', from: 'claude-sonnet-5-5', took: true as const } };
    files.changed('modelSwitch');
    expect(await files.flush(fs, { ...emptyHeld(), modelSwitch })).toEqual([]);
    expect([stateOf(fs).modelSwitch, files.dirty.size]).toEqual([modelSwitch, 0]);
    const loaded = await new PartyFiles(R).load(fs);
    expect([loaded.held.modelSwitch, loaded.problems]).toEqual([modelSwitch, []]);
    files.changed('modelSwitch');
    expect(await files.flush(fs, emptyHeld())).toEqual([]);
    expect(stateOf(fs).modelSwitch).toEqual({});
    const ended = await new PartyFiles(R).load(fs);
    expect([ended.held.modelSwitch, ended.problems]).toEqual([undefined, []]);
    const unread = await new PartyFiles(R).load(memFs({ [`${R}/${STATE_FILE}`]: '{"modelSwitch": {"active": {"model": "opus"}}}' }));
    expect([unread.held.modelSwitch, unread.problems]).toEqual([undefined, [{ file: STATE_FILE, error: 'modelSwitch is not a model switch' }]]);
  });

  it('writes state.json for two flushes at once one after the other, the later value standing and a change made meanwhile written', async () => {
    const fs = memFs(), files = new PartyFiles(R), modelSwitch = { active: { model: 'opus', from: 'claude-sonnet-5-5', took: true as const } };
    let release = (): void => undefined, holding = false;
    const slow = { ...fs, rename: async (from: string, to: string) => { if (to === `${R}/${STATE_FILE}` && !holding) (holding = true), await new Promise<void>((resolve) => { release = resolve; }); return fs.rename(from, to); } };
    files.changed('floor');
    const first = files.flush(slow, { ...emptyHeld(), floor: 1 }, STATE_FILE);
    await until(() => holding); // the first flush reached its rename
    files.changed('modelSwitch');
    const second = files.flush(slow, { ...emptyHeld(), floor: 1, modelSwitch }, STATE_FILE);
    release();
    expect([await first, await second, stateOf(fs).floor, stateOf(fs).modelSwitch, files.dirty.size]).toEqual([[], [], 1, modelSwitch, 0]);
  });

  it('keeps each item\'s added time in its file and its history line, loads it back, loads an item stored without one as before, and drops one that is no ISO time, and drops silently a goal, from or stepless an earlier build stored on an item', async () => {
    const fs = memFs(), files = new PartyFiles(R), held = emptyHeld(), at = '2026-10-27T14:53:00.000Z';
    held.lists.findings = listApply('findings', held.lists.findings, { add: ['a', 'b'] }, 0, at).list;
    files.changed('findings');
    expect(await files.flush(fs, held)).toEqual([]);
    const out = listApply('findings', held.lists.findings, { remove: [1] }, 0, '2026-10-28T00:00:00.000Z');
    held.lists.findings = out.list, files.changed('findings', out.left);
    expect(await files.flush(fs, held)).toEqual([]);
    expect([frontierOf(fs).findings, fs.files[`${R}/history/findings.jsonl`]]).toEqual([{ next_id: 3, items: [{ id: 2, text: 'b', added: at }] }, '{"id":1,"text":"a","left":"removed","added":"2026-10-27T14:53:00.000Z"}\n']);
    const done = { next_id: 5, items: [{ id: 1, text: 'old' }, { id: 2, text: 'x', added: 'yesterday' }, { id: 3, text: 'y', added: '2026-10-27T14:53:00Z' }, { id: 4, text: 'z', goal: 2, from: 1, stepless: 3 }] };
    const loaded = await new PartyFiles(R).load(memFs({ ...fs.files, [`${R}/${FRONTIER_FILE}`]: JSON.stringify({ ...frontierOf(fs), done }) }));
    expect([loaded.held.lists.findings.items, loaded.held.lists.done.items, loaded.problems]).toEqual([[{ id: 2, text: 'b', added: at }], [{ id: 1, text: 'old' }, { id: 2, text: 'x' }, { id: 3, text: 'y', added: '2026-10-27T14:53:00Z' }, { id: 4, text: 'z' }], []]);
  });

  it('keeps a change it could not write due, and writes it at the next flush', async () => {
    const fs = memFs({}, { write: { [`${R}/${FRONTIER_FILE}`]: 'EACCES: permission denied' } });
    const files = new PartyFiles(R);
    const held = emptyHeld();
    held.lists.orders = listApply('orders', held.lists.orders, { add: ['never push'] }).list;
    files.changed('orders');
    expect(await files.flush(fs, held)).toEqual([{ file: FRONTIER_FILE, error: 'EACCES: permission denied' }]);
    expect([...files.dirty]).toEqual(['orders']);
    const ok = memFs(fs.files);
    expect(await files.flush(ok, held)).toEqual([]);
    expect(frontierOf(ok).orders).toEqual({ next_id: 2, items: [{ id: 1, text: 'never push' }] });
  });

  it('keeps history lines it could not append, never losing the file\'s own lines', async () => {
    const fs = memFs({ [`${R}/history/done.jsonl`]: '{"id":1,"text":"x","left":"removed"}' }, { read: { [`${R}/history/done.jsonl`]: 'EIO: i/o error' } });
    const files = new PartyFiles(R);
    files.changed('done', [{ id: 2, text: 'y', left: 'removed' }]);
    expect(await files.flush(fs, emptyHeld())).toEqual([{ file: 'history/done.jsonl', error: 'EIO: i/o error' }]);
    expect(await files.flush(memFs(fs.files), emptyHeld())).toEqual([]);
    expect(fs.files[`${R}/history/done.jsonl`]).toBe('{"id":1,"text":"x","left":"removed"}\n{"id":2,"text":"y","left":"removed"}\n');
  });

  it('loads an unreadable file as empty, names it, leaves it until a change, then copies its text to history/unreadable first', async () => {
    const fs = memFs({ [`${R}/${FRONTIER_FILE}`]: '{broken', [`${R}/history/done.jsonl`]: '{"id":7,"text":"x","left":"removed"}\n' });
    const files = new PartyFiles(R);
    const { held, problems } = await files.load(fs);
    expect(problems.map((p) => p.file)).toEqual([FRONTIER_FILE]);
    expect([held.lists.done, held.next, [...files.unreadable]]).toEqual([{ next_id: 8, items: [] }, undefined, ['orders', 'goals', 'decisions', 'done', 'remaining', 'blocked', 'findings', 'next', 'objective']]);
    expect(await files.flush(fs, held)).toEqual([]);
    expect(fs.files[`${R}/${FRONTIER_FILE}`]).toBe('{broken');
    held.lists.done = listApply('done', held.lists.done, { add: ['z'] }).list;
    files.changed('done');
    expect(await files.flush(fs, held)).toEqual([]);
    expect([fs.files[`${R}/history/unreadable/${FRONTIER_FILE}`], frontierOf(fs).done]).toEqual(['{broken', { next_id: 9, items: [{ id: 8, text: 'z' }] }]);
  });

  it('never writes over a file it cannot read at all, and reports it at each write', async () => {
    const fs = memFs({ [`${R}/${FRONTIER_FILE}`]: 'kept' }, { read: { [`${R}/${FRONTIER_FILE}`]: 'EACCES: permission denied' } });
    const files = new PartyFiles(R), { held } = await files.load(fs);
    held.lists.done = listApply('done', held.lists.done, { add: ['z'] }).list;
    files.changed('done');
    const refused = [{ file: FRONTIER_FILE, error: 'EACCES: permission denied' }];
    expect([await files.flush(fs, held), await files.flush(fs, held)]).toEqual([refused, refused]);
    expect([fs.files[`${R}/${FRONTIER_FILE}`], files.due]).toEqual(['kept', true]);
  });

  it('writes a list or text of frontier.json that is none back as it was read when a call changes another, until a call changes it', async () => {
    const fs = memFs({ [`${R}/${FRONTIER_FILE}`]: JSON.stringify({ done: 'not a list', next: 'ship it' }) }), files = new PartyFiles(R);
    const { held, problems } = await files.load(fs);
    expect(problems).toEqual([{ file: FRONTIER_FILE, error: 'done is not a list of {next_id, items}' }]);
    held.next = 'ship it today';
    files.changed('next');
    expect(await files.flush(fs, held)).toEqual([]);
    expect([frontierOf(fs).done, frontierOf(fs).next]).toEqual(['not a list', 'ship it today']);
    held.lists.done = listApply('done', held.lists.done, { add: ['z'] }).list;
    files.changed('done');
    expect(await files.flush(fs, held)).toEqual([]);
    expect(frontierOf(fs).done).toEqual({ next_id: 2, items: [{ id: 1, text: 'z' }] });
  });

  it('starts every list past the numbers its history holds, and past those an unparsable live file still names', async () => {
    const fs = memFs({
      [`${R}/history/done.jsonl`]: '{"id":4,"text":"x","left":"removed"}\n',
      [`${R}/data/remaining.json`]: '{"next_id": 7, "items": [{"id": 5, "text": "a"}, {"id": 6,', [`${R}/history/remaining.jsonl`]: '{"id":3,"text":"x","left":"removed"}\n',
      [`${R}/data/blocked.json`]: '{"next_id":2,"items":[{"id":1,"text":"b"}]}', [`${R}/history/blocked.jsonl`]: '{"id":9,"text":"x","left":"edited"}\n',
    });
    const { held } = await new PartyFiles(R).load(fs);
    expect([held.lists.done, held.lists.remaining, held.lists.blocked, held.lists.findings]).toEqual([{ next_id: 5, items: [] }, { next_id: 7, items: [] }, { next_id: 10, items: [{ id: 1, text: 'b' }] }, { next_id: 1, items: [] }]);
  });

  it('writes no live file while its history cannot be appended, so what left is never in memory alone', async () => {
    const fs = memFs({ [`${R}/${FRONTIER_FILE}`]: 'as it was' }, { read: { [`${R}/history/done.jsonl`]: 'EIO: i/o error' } });
    const files = new PartyFiles(R);
    files.changed('done', [{ id: 1, text: 'x', left: 'removed' }]);
    expect(await files.flush(fs, emptyHeld())).toEqual([{ file: 'history/done.jsonl', error: 'EIO: i/o error' }]);
    expect([fs.files[`${R}/${FRONTIER_FILE}`], [...files.dirty]]).toEqual(['as it was', ['done']]);
    expect(await files.flush(memFs(fs.files), emptyHeld())).toEqual([]);
    expect([fs.files[`${R}/history/done.jsonl`], frontierOf(fs).done]).toEqual(['{"id":1,"text":"x","left":"removed"}\n', EMPTY]);
  });

  it('copies an unreadable file to history/unreadable once, however often the write after it fails', async () => {
    const fs = memFs({ [`${R}/${FRONTIER_FILE}`]: '{broken' }, { write: { [`${R}/${FRONTIER_FILE}`]: 'EACCES' } });
    const files = new PartyFiles(R);
    const { held } = await files.load(fs);
    files.changed('done');
    expect([await files.flush(fs, held), await files.flush(fs, held)]).toEqual([[{ file: FRONTIER_FILE, error: 'EACCES' }], [{ file: FRONTIER_FILE, error: 'EACCES' }]]);
    expect(Object.keys(fs.files).filter((path) => path.includes('/history/'))).toEqual([`${R}/history/unreadable/${FRONTIER_FILE}`]);
  });

  it('names a file not saved by its list or entry, a storage file by its place in the folder, never the path of a list or history file', () => {
    expect([
      notSaved({ file: 'data/remaining.json', error: `EACCES: permission denied, open '${R}/data/remaining.json'` }, R),
      notSaved({ file: 'history/orders.jsonl', error: `EIO, read ${R}/history/orders.jsonl: bad sector` }, R),
      notSaved({ file: 'storage/a.md', error: `ENOSPC, write '${R}/storage/a.md'` }, R),
    ]).toEqual([
      "Not saved to disk yet: remaining (EACCES: permission denied, open '…'); it is held and saved again at your next call.",
      'Not saved to disk yet: what left orders (EIO, read …: bad sector); it is held and saved again at your next call.',
      "Not saved to disk yet: storage/a.md (ENOSPC, write '…/storage/a.md'); it is held and saved again at your next call.",
    ]);
  });

  it('says when no orders file was found, so the previous build\'s orders may seed it', async () => {
    const none = new PartyFiles(R);
    await none.load(memFs());
    const some = new PartyFiles(R);
    await some.load(memFs({ [`${R}/orders.json`]: '{"next_id":1,"items":[]}' }));
    expect([none.ordersAbsent, some.ordersAbsent]).toEqual([true, false]);
  });

  it('copies a storage value that leaves to history/storage under a free name, then writes the new one', async () => {
    const fs = memFs({ [`${R}/history/storage/survey.md`]: 'oldest' });
    const files = new PartyFiles(R);
    files.queueStorage('survey.md', 'new', 'old');
    expect(await files.flush(fs, emptyHeld())).toEqual([]);
    expect([fs.files[`${R}/history/storage/survey.2.md`], fs.files[`${R}/storage/survey.md`], files.storage]).toEqual(['old', 'new', []]);
  });

  it('holds a storage write back while the copy before it fails', async () => {
    const fs = memFs({}, { write: { [`${R}/history/storage/a.md`]: 'ENOSPC' } });
    const files = new PartyFiles(R);
    files.queueStorage('a.md', 'new', 'old');
    expect(await files.flush(fs, emptyHeld())).toEqual([{ file: 'history/storage/a.md', error: 'ENOSPC' }]);
    expect([fs.files[`${R}/storage/a.md`], files.storage.length]).toEqual([undefined, 2]);
  });
});

describe('the old layout, moved to frontier.json and state.json at the first load', () => {
  // The files the build before frontier.json wrote, as it wrote them: one per list and text, then rounds, floor and model switch.
  const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
  const OLD_DONE = { next_id: 3, items: [{ id: 1, text: 'a', round: 1 }, { id: 2, text: 'b', added: '2026-10-27T14:53:00.000Z' }] };
  const OLD: Record<string, string> = {
    'orders.json': json({ next_id: 2, items: [{ id: 1, text: 'never push' }] }),
    'data/done.json': json(OLD_DONE),
    'data/objective.json': json({ text: 'ship it' }),
    'data/next.json': json({ text: 'wire it' }),
    'rounds.json': json({ rounds: 1 }),
    'floor.json': json({ floor: 42_000, settled: true }),
    'model-switch.json': json({ active: { model: 'opus', from: 'claude-sonnet-5-5', took: true } }),
  };
  const oldFs = (more: Record<string, string> = {}, fail: Parameters<typeof memFs>[1] = {}, mtimes: Record<string, number> = {}) =>
    memFs({ ...Object.fromEntries(Object.entries(OLD).map(([file, text]) => [`${R}/${file}`, text])), [`${R}/history/done.jsonl`]: '{"id":0,"text":"z","left":"removed"}\n', ...more }, fail, mtimes);
  // An earlier build's objective is goal 1.
  const WANT = { orders: { next_id: 2, items: [{ id: 1, text: 'never push' }] }, done: { next_id: 3, items: [{ id: 1, text: 'a', round: 1 }, { id: 2, text: 'b', added: '2026-10-27T14:53:00.000Z' }] }, goals: { next_id: 2, items: [{ id: 1, text: 'ship it' }] }, next: 'wire it', rounds: 1, floor: 42_000, modelSwitch: { active: { model: 'opus', from: 'claude-sonnet-5-5', took: true } } };
  const got = (held: Held) => ({ orders: held.lists.orders, done: held.lists.done, goals: held.lists.goals, next: held.next, rounds: held.rounds, floor: held.floor, modelSwitch: held.modelSwitch });
  const legacy = Object.fromEntries(Object.entries(OLD).map(([file, text]) => [`${R}/${LEGACY_DIR}/${file}`, text]));
  const NEW = [`${R}/${FRONTIER_FILE}`, `${R}/${STATE_FILE}`, `${R}/history/done.jsonl`, ...Object.keys(legacy)].sort();

  it('loads every value, writes the new files and moves the old ones byte for byte to history/legacy-layout, which no load reads again', async () => {
    const fs = oldFs({ [`${R}/data`]: '' }); // the old layout's folder, which goes once it is empty
    const first = await loadParty(fs, R, async () => []);
    expect([got(first.held), first.problems, first.migrated, first.unsaved]).toEqual([WANT, [], [], []]);
    expect(Object.keys(fs.files).sort()).toEqual(NEW);
    expect(Object.fromEntries(Object.keys(legacy).map((path) => [path, fs.files[path]]))).toEqual(legacy);
    const again = new PartyFiles(R), loaded = await again.load(fs);
    expect([got(loaded.held), loaded.problems, loaded.migrated, again.migrating]).toEqual([WANT, [], [], false]);
  });

  it('keeps the old files readable when moving them fails after the new files are written, moves them at the next flush with every value as it was, and keeps a copy moved earlier', async () => {
    const fs = oldFs({}, { rename: { [`${R}/${LEGACY_DIR}/orders.json`]: 'EBUSY: resource busy' } });
    const first = await loadParty(fs, R, async () => []);
    expect([got(first.held), first.unsaved]).toEqual([WANT, [{ file: 'orders.json', error: 'moving orders.json: EBUSY: resource busy' }]]);
    expect([fs.files[`${R}/orders.json`], `${R}/${FRONTIER_FILE}` in fs.files]).toEqual([OLD['orders.json'], true]);
    const ok = memFs(fs.files, {}, fs.mtimes);
    expect(await first.files.flush(ok, first.held)).toEqual([]); // the next flush tries the move again, nothing changed since
    expect(Object.keys(ok.files).sort()).toEqual(NEW);
    const next = await loadParty(ok, R, async () => []);
    expect([got(next.held), next.migrated, next.unsaved]).toEqual([WANT, [], []]);
    const twice = oldFs({ [`${R}/${LEGACY_DIR}/orders.json`]: 'moved by an earlier load' }); // the old build ran again after a rollback
    await loadParty(twice, R, async () => []);
    expect([twice.files[`${R}/${LEGACY_DIR}/orders.json`], twice.files[`${R}/${LEGACY_DIR}/orders.2.json`]]).toEqual([OLD['orders.json'], 'moved by an earlier load']);
    expect(Object.keys(ok.files).sort()).toEqual(NEW);
  });

  it('leaves the old files where they are on a Claude Code without rename, no failure named, and moves them once it has one', async () => {
    const fs = oldFs(), lacking = { ...fs, rename: undefined, remove: undefined };
    for (let load = 0; load < 2; load += 1) {
      const out = await loadParty(lacking, R, async () => []);
      expect([got(out.held), out.problems, out.migrated, out.unsaved]).toEqual([WANT, [], [], []]);
      expect(Object.fromEntries(Object.keys(OLD).map((file) => [file, fs.files[`${R}/${file}`]]))).toEqual(OLD);
    }
    expect((await loadParty(fs, R, async () => [])).unsaved).toEqual([]);
    expect(Object.keys(fs.files).sort()).toEqual([...NEW, `${R}/${FRONTIER_FILE}${WHOLE_COPY}`, `${R}/${STATE_FILE}${WHOLE_COPY}`].sort());
  });

  it('takes an old file newer than frontier.json over it, names it, and moves it like the rest', async () => {
    const newer = json({ orders: { next_id: 1, items: [] }, decisions: { next_id: 1, items: [] }, done: OLD_DONE, remaining: { next_id: 1, items: [] }, blocked: { next_id: 1, items: [] }, findings: { next_id: 1, items: [] }, objective: 'ship it', next: 'wire it' });
    const state = json({ floor: 42_000, settled: true, rounds: 1, modelSwitch: WANT.modelSwitch, kept: {} });
    const only = (file: string) => memFs({ [`${R}/${FRONTIER_FILE}`]: newer, [`${R}/${STATE_FILE}`]: state, [`${R}/orders.json`]: OLD['orders.json']!, [`${R}/history/done.jsonl`]: '{"id":0,"text":"z","left":"removed"}\n' }, {}, { [`${R}/${FRONTIER_FILE}`]: file === 'old' ? 1 : 3, [`${R}/${STATE_FILE}`]: 1, [`${R}/orders.json`]: 2 });
    const [oldWins, newWins] = [only('old'), only('new')];
    const a = await loadParty(oldWins, R, async () => []), b = await loadParty(newWins, R, async () => []);
    expect([got(a.held), a.migrated, Object.keys(oldWins.files).sort()]).toEqual([WANT, ['orders.json'], [`${R}/${FRONTIER_FILE}`, `${R}/${STATE_FILE}`, `${R}/history/done.jsonl`, `${R}/${LEGACY_DIR}/orders.json`].sort()]);
    expect([got(b.held).orders, b.migrated, `${R}/orders.json` in newWins.files]).toEqual([{ next_id: 1, items: [] }, [], false]);
  });

  const busy = (op: string) => `handoff-compaction: $.fs.${op}(/x) failed: EBUSY`;
  it.each<[string, 'write' | 'rename', string, number, number, string | undefined]>([
    ['a write refused once with EBUSY is tried again', 'write', busy('write'), 1, 2, undefined],
    ['a rename refused twice with EBUSY is tried again', 'rename', busy('rename'), 2, 3, undefined],
    ['a write refused every time is thrown after the last try', 'write', busy('write'), 3, 3, busy('write')],
    ['a rename refused every time is thrown after the last try', 'rename', busy('rename'), 3, 3, busy('rename')],
    ['another error is never tried again', 'write', 'EACCES: permission denied', 1, 1, 'EACCES: permission denied'],
  ])('%s', async (_name, op, message, refusals, tries, thrown) => {
    const disk = memFs({ [`${R}/a`]: 'as it was' }), temps: string[] = [];
    let left = refusals;
    const refuse = (which: string) => { if (which === op && left > 0) { left -= 1; throw new Error(message); } };
    const fs = { ...disk, write: async (path: string, text: string) => { temps.push(path); refuse('write'); await disk.write(path, text); }, rename: async (from: string, to: string) => { refuse('rename'); await disk.rename(from, to); } };
    const caught = await writeWhole(fs, `${R}/a`, 'new').then(() => undefined, (error: Error) => error.message);
    expect([caught, temps.length, new Set(temps).size, disk.files]).toEqual([thrown, tries, tries, { [`${R}/a`]: thrown === undefined ? 'new' : 'as it was' }]);
  });

  // `$.fs.rename` and `$.fs.remove` came to Claude Code after its function hooks did: an older one has neither.
  it.each<[string, (disk: ReturnType<typeof memFs>) => Partial<Fs>]>([
    ['no remove, its rename refused once with EBUSY', (disk) => { let left = 1; return { remove: undefined, rename: async (from, to) => { if (left-- > 0) throw new Error(busy('rename')); await disk.rename(from, to); } }; }],
    ['a remove that throws instead of rejecting, its rename refused once', (disk) => { let left = 1; return { remove: () => { throw new TypeError('$.fs.remove is not a function'); }, rename: async (from, to) => { if (left-- > 0) throw new Error(busy('rename')); await disk.rename(from, to); } }; }],
    ['neither rename nor remove', () => ({ rename: undefined, remove: undefined })],
    ['neither, its write refused twice with EBUSY', (disk) => { let left = 2; return { rename: undefined, remove: undefined, write: async (path, text) => { if (left-- > 0) throw new Error(busy('write')); await disk.write(path, text); } }; }],
  ])('writes the frontier and state.json on a Claude Code with %s', async (_name, lacking) => {
    const disk = memFs(), files = new PartyFiles(R), held = Object.assign(emptyHeld(), { next: 'wire it', floor: 42_000 });
    files.changed('next'), files.changed('floor');
    expect(await files.flush({ ...disk, ...lacking(disk) }, held)).toEqual([]);
    expect([frontierOf(disk).next, stateOf(disk).floor, files.due]).toEqual(['wire it', 42_000, false]);
  });

  it.each<[string, string, number, string, FileProblem[]]>([
    ['the frontier emptied', FRONTIER_FILE, 0, 'new', [{ file: FRONTIER_FILE, error: 'Unexpected end of JSON input', copy: true }]],
    ['the frontier cut after its first brace', FRONTIER_FILE, 1, 'new', [{ file: FRONTIER_FILE, error: "Expected property name or '}' in JSON at position 1 (line 1 column 2)", copy: true }]],
    ['its copy emptied, the frontier not reached', `${FRONTIER_FILE}${WHOLE_COPY}`, 0, 'old', []],
  ])('reads a whole frontier back after a write in place was cut short, naming the torn file: %s', async (_name, torn, left, next, named) => {
    const disk = memFs(), inPlace: Fs = { ...disk, rename: undefined, remove: undefined }, files = new PartyFiles(R), held = Object.assign(emptyHeld(), { next: 'old' });
    files.changed('next');
    expect(await files.flush(inPlace, held)).toEqual([]);
    held.next = 'new', files.changed('next');
    const cut: Fs = { ...inPlace, write: async (path, text) => { if (path !== `${R}/${torn}`) return disk.write(path, text); disk.files[path] = text.slice(0, left); throw new Error('cut'); } };
    expect(await files.flush(cut, held)).toEqual([{ file: FRONTIER_FILE, error: 'cut' }]);
    const back = await new PartyFiles(R).load(inPlace), again = await new PartyFiles(R).load(inPlace);
    expect([back.held.next, back.problems, again.held.next, again.problems]).toEqual([next, named, next, []]);
  });

  /** A disk with no `$.fs.rename` whose next write of `cut()` stores `left` characters and rejects. */
  const older = (cut: () => string | undefined, left = 3) => {
    const disk = memFs(), inPlace: Fs = { ...disk, rename: undefined, remove: undefined };
    const fs: Fs = { ...inPlace, write: async (path, text) => { if (path !== cut()) return disk.write(path, text); disk.files[path] = text.slice(0, left); throw new Error('cut'); } };
    return { disk, inPlace, fs };
  };

  it('says a first save cut in its copy, never reading it as a party with nothing', async () => {
    const root = `${R}-first`, { inPlace, fs } = older(() => `${root}/${FRONTIER_FILE}${WHOLE_COPY}`);
    const files = new PartyFiles(root), held = Object.assign(emptyHeld(), { next: 'new' });
    files.changed('next');
    await files.flush(fs, held);
    expect((await new PartyFiles(root).load(inPlace)).problems).toEqual([{ file: FRONTIER_FILE, error: 'it is missing and the whole copy beside it was cut short' }]);
  });

  it.each([['the frontier again', FRONTIER_FILE, 'new'], ['its copy', `${FRONTIER_FILE}${WHOLE_COPY}`, 'newer']])('keeps one whole frontier when the save after a cut one cuts %s', async (name, second, want) => {
    const root = `${R}-twice-${want}`;
    let torn = `${root}/${FRONTIER_FILE}`;
    const { inPlace, fs } = older(() => torn), files = new PartyFiles(root), held = Object.assign(emptyHeld(), { next: 'old' });
    files.changed('next');
    await files.flush(inPlace, held);
    held.next = 'new', files.changed('next');
    await files.flush(fs, held);
    torn = `${root}/${second}`, held.next = 'newer', files.changed('next');
    await files.flush(fs, held);
    expect((await new PartyFiles(root).load(inPlace)).held.next, name).toBe(want);
  });

  it('keeps every history line when a write in place is cut short, each once', async () => {
    const root = `${R}-history`, path = `${root}/history/next.jsonl`;
    let torn: string | undefined;
    const { disk, inPlace, fs } = older(() => torn), files = new PartyFiles(root), held = emptyHeld();
    const values = () => disk.files[path]!.trimEnd().split('\n').map((line) => (JSON.parse(line) as { text: string }).text);
    const set = (next: string) => { const before = held.next; held.next = next; files.changed('next', before === undefined ? undefined : [{ text: before, left: 'edited' } as never]); };
    set('one'), await files.flush(inPlace, held);
    set('two'), await files.flush(inPlace, held);
    torn = path, set('three');
    expect(await files.flush(fs, held)).toEqual([{ file: 'history/next.jsonl', error: 'cut' }]);
    torn = undefined;
    expect(await files.flush(fs, held)).toEqual([]);
    expect(values()).toEqual(['one', 'two']);
  });

  it('reads a JSON Lines file as it is where the API can rename, its copy left by an older Claude Code unread', async () => {
    const disk = memFs({ [`${R}/a.jsonl`]: 'x\n', [`${R}/a.jsonl${WHOLE_COPY}`]: 'x\ny\n' });
    expect(await readLines(disk, `${R}/a.jsonl`)).toEqual({ text: 'x\n', cut: false });
  });

  it.each([
    ['its temporary file is torn as it is written', { write: { [`${R}/${FRONTIER_FILE}`]: 'ENOSPC: no space left on device' } }, 'ENOSPC: no space left on device'],
    ['the rename over it fails', { rename: { [`${R}/${FRONTIER_FILE}`]: 'EBUSY: resource busy' } }, 'EBUSY: resource busy'],
  ])('never replaces a file when %s, and leaves no temporary file', async (_name, fail, error) => {
    const fs = memFs({ [`${R}/${FRONTIER_FILE}`]: 'as it was' }, fail), files = new PartyFiles(R), held = emptyHeld();
    held.next = 'new';
    files.changed('next');
    expect(await files.flush(fs, held)).toEqual([{ file: FRONTIER_FILE, error }]);
    expect(fs.files).toEqual({ [`${R}/${FRONTIER_FILE}`]: 'as it was' });
  });
});
