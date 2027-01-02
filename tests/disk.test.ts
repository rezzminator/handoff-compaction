import { describe, expect, it } from 'vitest';
import { FRONTIER_FILE, HISTORY_FILE, loadParty, notSaved, PartyFiles, partyRoot, projectName, readLines, STATE_FILE, WHOLE_COPY, writeWhole } from '../plugins/handoff-compaction/src/disk.ts';
import type { FileProblem, Fs } from '../plugins/handoff-compaction/src/disk.ts';
import { memFs } from './fakes/fs.ts';
import { held as heldBy } from './fakes/held.ts';
import { leftOf } from '../plugins/handoff-compaction/core/left.ts';
import { emptyHeld } from '../plugins/handoff-compaction/src/lists.ts';
import { until } from './fakes/until.ts';

const R = '/h/.local/state/handoff-compaction/proj/s1';
/** One thread with a goal, two rulings and a next: numbers 1 to 3. */
const ONE = '## T1 Work\ngoals:\n+ goal\nrulings:\n+ a\n+ b\nnext: wire it';
/** A party's `frontier.json` and `state.json` as parsed, `{}` for one not written. */
const frontierOf = (fs: { files: Record<string, string> }): Record<string, unknown> => JSON.parse(fs.files[`${R}/${FRONTIER_FILE}`] ?? '{}');
const historyOf = (fs: { files: Record<string, string> }): Record<string, unknown>[] => (fs.files[`${R}/${HISTORY_FILE}`] ?? '').split('\n').filter(Boolean).map((line) => JSON.parse(line));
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
  it('writes the whole frontier and appends what left it to its history, then loads it all back with every number', async () => {
    const fs = memFs();
    const files = new PartyFiles(R);
    const before = heldBy(`## orders\n+ never push\n## places\n+ hook: src/hook.ts:4\n${ONE}\n## T2 Docs\ngoals:\n+ write docs\n`);
    files.changed('frontier');
    expect(await files.flush(fs, before)).toEqual([]);
    const after = heldBy('## T1\n- 4\n[5] B\n## T2 Docs\nclosed: written', before);
    files.changed('frontier', leftOf(before, after));
    expect(await files.flush(fs, after)).toEqual([]);
    expect(fs.files[`${R}/${FRONTIER_FILE}`]).toBe(`${JSON.stringify({
      next_id: 7, next_thread: 3, orders: [{ id: 1, kind: 'order', text: 'never push', round: 0 }], places: [{ id: 2, kind: 'place', text: 'src/hook.ts:4', round: 0, title: 'hook' }], closed: [{ id: 2, name: 'Docs', text: 'written' }],
      threads: [{ id: 1, name: 'Work', items: [{ id: 3, kind: 'goal', text: 'goal', round: 0 }, { id: 5, kind: 'ruling', text: 'B', round: 0 }] }], next: 'wire it',
    }, null, 2)}\n`);
    expect(historyOf(fs).map(({ id, at, text, left }) => [id, at, text, left])).toEqual([[4, 'T1 rulings', 'a', 'removed'], [5, 'T1 rulings', 'b', 'edited'], [6, 'T2 goals', 'write docs', 'closed']]);
    expect([files.dirty.size, files.history.length]).toEqual([0, 0]);
    const loaded = await new PartyFiles(R).load(fs);
    expect([loaded.held, loaded.problems]).toEqual([after, []]);
  });

  it('keeps the round count and each item\'s round and title, never loads a count behind an item\'s own, and names a count it cannot read', async () => {
    const fs = memFs();
    const files = new PartyFiles(R);
    const held = heldBy('## T1 Work\ndone:\n+ First piece: a', { ...emptyHeld(), rounds: 2 });
    const items = [{ id: 1, kind: 'todo', text: 'a', round: 2, title: 'First piece', done: true }];
    files.changed('frontier'), files.changed('rounds');
    expect(await files.flush(fs, held)).toEqual([]);
    expect([stateOf(fs), frontierOf(fs).threads]).toEqual([{ floor: null, settled: true, rounds: 2, modelSwitch: {}, kept: {} }, [{ id: 1, name: 'Work', items }]]);
    const loaded = await new PartyFiles(R).load(fs);
    expect([loaded.held.rounds, loaded.held.threads[0]!.items, loaded.problems]).toEqual([2, items, []]);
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

  it('keeps each item\'s added time in its file and its history line, loads it back, loads an item stored without one, and drops one that is no ISO time', async () => {
    const fs = memFs(), files = new PartyFiles(R), at = '2026-10-27T14:53:00.000Z', item = (id: number, added?: string) => ({ id, kind: 'known' as const, text: `k${id}`, round: 0, ...(added === undefined ? {} : { added }) });
    const before = { ...emptyHeld(), next_id: 3, next_thread: 2, threads: [{ id: 1, name: 'Work', items: [item(1, at), item(2, at)] }] }, after = { ...before, threads: [{ id: 1, name: 'Work', items: [item(2, at)] }] };
    files.changed('frontier', leftOf(before, after));
    expect(await files.flush(fs, after)).toEqual([]);
    expect([frontierOf(fs).threads, historyOf(fs)]).toEqual([after.threads, [{ id: 1, at: 'T1 known', text: 'k1', left: 'removed', added: at }]]);
    const threads = [{ id: 1, name: 'Work', items: [item(3), item(4, 'yesterday'), item(5, '2026-10-27T14:53:00Z')] }];
    const loaded = await new PartyFiles(R).load(memFs({ ...fs.files, [`${R}/${FRONTIER_FILE}`]: JSON.stringify({ ...frontierOf(fs), threads }) }));
    expect([loaded.held.threads[0]!.items, loaded.held.next_id, loaded.problems]).toEqual([[item(3), item(4), item(5, '2026-10-27T14:53:00Z')], 6, []]);
  });

  it('keeps a change it could not write due, and writes it at the next flush', async () => {
    const fs = memFs({}, { write: { [`${R}/${FRONTIER_FILE}`]: 'EACCES: permission denied' } });
    const files = new PartyFiles(R);
    const held = heldBy('## orders\n+ never push');
    files.changed('frontier');
    expect(await files.flush(fs, held)).toEqual([{ file: FRONTIER_FILE, error: 'EACCES: permission denied' }]);
    expect([...files.dirty]).toEqual(['frontier']);
    const ok = memFs(fs.files);
    expect(await files.flush(ok, held)).toEqual([]);
    expect(frontierOf(ok).orders).toEqual(held.orders);
  });

  /** The history line of a value that left T1, and the file's text with `ids` in it. */
  const gone = (id: number) => ({ id, at: 'T1 done', text: `v${id}`, left: 'removed' as const });
  const lines = (...ids: number[]) => ids.map((id) => `${JSON.stringify(gone(id))}\n`).join('');

  it('keeps history lines it could not append, never losing the file\'s own lines', async () => {
    const fs = memFs({ [`${R}/${HISTORY_FILE}`]: lines(1).trimEnd() }, { read: { [`${R}/${HISTORY_FILE}`]: 'EIO: i/o error' } });
    const files = new PartyFiles(R);
    files.changed('frontier', [gone(2)]);
    expect(await files.flush(fs, emptyHeld())).toEqual([{ file: HISTORY_FILE, error: 'EIO: i/o error' }]);
    expect(await files.flush(memFs(fs.files), emptyHeld())).toEqual([]);
    expect(fs.files[`${R}/${HISTORY_FILE}`]).toBe(lines(1, 2));
  });

  it('loads an unreadable file as empty, names it, leaves it until a change, then copies its text to history/unreadable first', async () => {
    const fs = memFs({ [`${R}/${FRONTIER_FILE}`]: '{broken', [`${R}/${HISTORY_FILE}`]: lines(7) });
    const files = new PartyFiles(R);
    const { held, problems } = await files.load(fs);
    expect(problems.map((p) => p.file)).toEqual([FRONTIER_FILE]);
    expect([held, [...files.unreadable]]).toEqual([{ ...emptyHeld(), next_id: 8, next_thread: 2 }, ['frontier']]);
    expect(await files.flush(fs, held)).toEqual([]);
    expect(fs.files[`${R}/${FRONTIER_FILE}`]).toBe('{broken');
    files.changed('frontier');
    expect(await files.flush(fs, heldBy('## new Work\ndone:\n+ z', held))).toEqual([]);
    expect([fs.files[`${R}/history/unreadable/${FRONTIER_FILE}`], frontierOf(fs).threads]).toEqual(['{broken', [{ id: 2, name: 'Work', items: [{ id: 8, kind: 'todo', text: 'z', round: 0, done: true }] }]]);
  });

  it('never writes over a file it cannot read at all, and reports it at each write', async () => {
    const fs = memFs({ [`${R}/${FRONTIER_FILE}`]: 'kept' }, { read: { [`${R}/${FRONTIER_FILE}`]: 'EACCES: permission denied' } });
    const files = new PartyFiles(R), held = heldBy(ONE, (await files.load(fs)).held);
    files.changed('frontier');
    const refused = [{ file: FRONTIER_FILE, error: 'EACCES: permission denied' }];
    expect([await files.flush(fs, held), await files.flush(fs, held)]).toEqual([refused, refused]);
    expect([fs.files[`${R}/${FRONTIER_FILE}`], files.due]).toEqual(['kept', true]);
  });

  it('loads every part of frontier.json that can be read, names each that cannot, and copies the file before the first write over it', async () => {
    const good = { id: 1, kind: 'goal', text: 'ship', round: 0 };
    const text = JSON.stringify({ next_id: 4, next_thread: 3, orders: 'none', places: [{ id: 2, kind: 'goal', text: 'x' }], closed: [{ id: 2 }], threads: [{ id: 1, name: 'Work', items: [good, { text: 'no number' }, { id: 3 }] }, { items: [] }], next: 7 });
    const fs = memFs({ [`${R}/${FRONTIER_FILE}`]: text }), files = new PartyFiles(R), { held, problems } = await files.load(fs);
    expect([held, problems]).toEqual([{ ...emptyHeld(), next_id: 4, next_thread: 3, threads: [{ id: 1, name: 'Work', items: [good] }] }, [
      'orders is not a list', 'an item of places has no number, text or kind', 'an item of thread 1 has no number, text or kind', 'a thread has no number or name', 'a closed thread has no number, name or text', 'next is not a text',
    ].map((error) => ({ file: FRONTIER_FILE, error }))]);
    files.changed('frontier');
    expect(await files.flush(fs, held)).toEqual([]);
    expect([fs.files[`${R}/history/unreadable/${FRONTIER_FILE}`], frontierOf(fs).threads]).toEqual([text, held.threads]);
  });

  it('starts past the numbers its history holds, items and threads alike, and past those an unparsable live file still names', async () => {
    const history = { [`${R}/${HISTORY_FILE}`]: `${lines(4)}{"id":6,"at":"closed","text":"x","left":"edited"}\n{"id":5,"at":"T1 kn` };
    const load = async (files: Record<string, string>) => { const { held } = await new PartyFiles(R).load(memFs(files)); return [held.next_id, held.next_thread]; };
    const cut = '{"next_id": 9, "next_thread": 8, "orders": [{"id": 8, "text": "a"}, {"id": 11,';
    expect([await load(history), await load({ ...history, [`${R}/${FRONTIER_FILE}`]: cut }), await load({})]).toEqual([[5, 7], [12, 8], [1, 1]]);
  });

  it('writes no live file while its history cannot be appended, so what left is never in memory alone', async () => {
    const fs = memFs({ [`${R}/${FRONTIER_FILE}`]: 'as it was' }, { read: { [`${R}/${HISTORY_FILE}`]: 'EIO: i/o error' } });
    const files = new PartyFiles(R), held = heldBy(ONE);
    files.changed('frontier', [gone(1)]);
    expect(await files.flush(fs, held)).toEqual([{ file: HISTORY_FILE, error: 'EIO: i/o error' }]);
    expect([fs.files[`${R}/${FRONTIER_FILE}`], [...files.dirty]]).toEqual(['as it was', ['frontier']]);
    expect(await files.flush(memFs(fs.files), held)).toEqual([]);
    expect([fs.files[`${R}/${HISTORY_FILE}`], frontierOf(fs).threads]).toEqual([lines(1), held.threads]);
  });

  it('copies an unreadable file to history/unreadable once, however often the write after it fails', async () => {
    const fs = memFs({ [`${R}/${FRONTIER_FILE}`]: '{broken' }, { write: { [`${R}/${FRONTIER_FILE}`]: 'EACCES' } });
    const files = new PartyFiles(R);
    const { held } = await files.load(fs);
    files.changed('frontier');
    expect([await files.flush(fs, held), await files.flush(fs, held)]).toEqual([[{ file: FRONTIER_FILE, error: 'EACCES' }], [{ file: FRONTIER_FILE, error: 'EACCES' }]]);
    expect(Object.keys(fs.files).filter((path) => path.includes('/history/'))).toEqual([`${R}/history/unreadable/${FRONTIER_FILE}`]);
  });

  it('names a file not saved by what it keeps, a storage file by its place in the folder, never the path of a frontier or history file', () => {
    expect([
      notSaved({ file: FRONTIER_FILE, error: `EACCES: permission denied, open '${R}/${FRONTIER_FILE}'` }, R),
      notSaved({ file: HISTORY_FILE, error: `EIO, read ${R}/${HISTORY_FILE}: bad sector` }, R),
      notSaved({ file: 'storage/a.md', error: `ENOSPC, write '${R}/storage/a.md'` }, R),
    ]).toEqual([
      "Not saved to disk yet: your frontier (EACCES: permission denied, open '…'); it is held and saved again at your next call.",
      'Not saved to disk yet: what left your frontier (EIO, read …: bad sector); it is held and saved again at your next call.',
      "Not saved to disk yet: storage/a.md (ENOSPC, write '…/storage/a.md'); it is held and saved again at your next call.",
    ]);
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

describe('a party kept by an earlier build', () => {
  const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`, AT = '2026-10-27T14:53:00.000Z';
  const list = (...items: unknown[]) => ({ next_id: items.length + 1, items });
  const FLAT = { orders: list({ id: 1, text: 'never push' }), goals: list({ id: 1, text: 'ship it' }), remaining: list({ id: 1, text: 'wire it', title: 'Hook' }), blocked: list({ id: 1, text: 'keep it?' }), done: list({ id: 1, text: 'a', round: 1 }, { id: 2, text: 'b', added: AT }), decisions: list({ id: 1, text: 'one file' }), findings: list({ id: 1, text: 'slow' }) };
  const MODEL = { active: { model: 'opus', from: 'claude-sonnet-5-5', took: true } };
  // Each part by kind, in the one thread the flat lists become.
  const got = (held: Awaited<ReturnType<typeof loadParty>>['held']) => ({ orders: held.orders.map((i) => i.text), places: held.places.map((i) => [i.title, i.text]), threads: held.threads.map((t) => t.items.map((i) => [i.kind, i.text, i.round, ...(i.done ? ['done'] : []), ...(i.waits ? [i.waits] : []), ...(i.added ? [i.added] : [])])), next: held.next, rounds: held.rounds, floor: held.floor, modelSwitch: held.modelSwitch });
  const WANT = { orders: ['never push'], places: [['hook', 'src/hook.ts:4']], threads: [[['goal', 'ship it', 0], ['todo', 'wire it', 0], ['todo', 'keep it?', 0, 'user'], ['todo', 'a', 1, 'done'], ['todo', 'b', 0, 'done', AT], ['ruling', 'one file', 0], ['known', 'slow', 0]]], next: 'wire the hook', rounds: 1, floor: 42_000, modelSwitch: MODEL };
  const state = json({ floor: 42_000, settled: true, rounds: 1, modelSwitch: MODEL, kept: {} });

  it('makes one thread of a frontier of flat lists, each item kept, and maps its old numbers until they are shown anew', async () => {
    const { held, problems } = await loadParty(memFs({ [`${R}/${FRONTIER_FILE}`]: json({ ...FLAT, places: { hook: 'src/hook.ts:4' }, next: 'wire the hook' }), [`${R}/${STATE_FILE}`]: state }), R);
    expect([got(held), problems, held.was?.['remaining 1'], held.was?.['done 2']]).toEqual([WANT, [], 4, 7]);
  });

  it('reads the layout of one file a list while frontier.json or state.json is missing, writes both, and leaves the old files, which no load reads again', async () => {
    const { orders, goals: _, ...data } = FLAT, old: Record<string, string> = { 'orders.json': json(orders), 'data/objective.json': json({ text: 'ship it' }), 'data/next.json': json({ text: 'wire the hook' }), 'rounds.json': json({ rounds: 1 }), 'floor.json': json({ floor: 42_000, settled: true }), 'model-switch.json': json(MODEL), ...Object.fromEntries(Object.entries(data).map(([name, value]) => [`data/${name}.json`, json(value)])) };
    const fs = memFs(Object.fromEntries(Object.entries(old).map(([file, text]) => [`${R}/${file}`, text]))), first = await loadParty(fs, R), want = { ...WANT, places: [] };
    expect([got(first.held), first.problems, [...first.files.dirty]]).toEqual([want, [], ['frontier', 'rounds']]);
    expect(await first.files.flush(fs, first.held)).toEqual([]);
    expect(Object.keys(fs.files).sort()).toEqual([...Object.keys(old), FRONTIER_FILE, STATE_FILE].map((file) => `${R}/${file}`).sort());
    fs.files[`${R}/orders.json`] = json(list({ id: 1, text: 'written by the earlier build since' }));
    const again = await loadParty(fs, R);
    expect([again.held, again.problems, again.files.due]).toEqual([first.held, [], false]);
  });
});

describe('a file written whole', () => {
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
    files.changed('frontier'), files.changed('floor');
    expect(await files.flush({ ...disk, ...lacking(disk) }, held)).toEqual([]);
    expect([frontierOf(disk).next, stateOf(disk).floor, files.due]).toEqual(['wire it', 42_000, false]);
  });

  it.each<[string, string, number, string, FileProblem[]]>([
    ['the frontier emptied', FRONTIER_FILE, 0, 'new', [{ file: FRONTIER_FILE, error: 'Unexpected end of JSON input', copy: true }]],
    ['the frontier cut after its first brace', FRONTIER_FILE, 1, 'new', [{ file: FRONTIER_FILE, error: "Expected property name or '}' in JSON at position 1 (line 1 column 2)", copy: true }]],
    ['its copy emptied, the frontier not reached', `${FRONTIER_FILE}${WHOLE_COPY}`, 0, 'old', []],
  ])('reads a whole frontier back after a write in place was cut short, naming the torn file: %s', async (_name, torn, left, next, named) => {
    const disk = memFs(), inPlace: Fs = { ...disk, rename: undefined, remove: undefined }, files = new PartyFiles(R), held = Object.assign(emptyHeld(), { next: 'old' });
    files.changed('frontier');
    expect(await files.flush(inPlace, held)).toEqual([]);
    held.next = 'new', files.changed('frontier');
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
    files.changed('frontier');
    await files.flush(fs, held);
    expect((await new PartyFiles(root).load(inPlace)).problems).toEqual([{ file: FRONTIER_FILE, error: 'it is missing and the whole copy beside it was cut short' }]);
  });

  it.each([['the frontier again', FRONTIER_FILE, 'new'], ['its copy', `${FRONTIER_FILE}${WHOLE_COPY}`, 'newer']])('keeps one whole frontier when the save after a cut one cuts %s', async (name, second, want) => {
    const root = `${R}-twice-${want}`;
    let torn = `${root}/${FRONTIER_FILE}`;
    const { inPlace, fs } = older(() => torn), files = new PartyFiles(root), held = Object.assign(emptyHeld(), { next: 'old' });
    files.changed('frontier');
    await files.flush(inPlace, held);
    held.next = 'new', files.changed('frontier');
    await files.flush(fs, held);
    torn = `${root}/${second}`, held.next = 'newer', files.changed('frontier');
    await files.flush(fs, held);
    expect((await new PartyFiles(root).load(inPlace)).held.next, name).toBe(want);
  });

  it('keeps every history line when a write in place is cut short, each once', async () => {
    const root = `${R}-history`, path = `${root}/${HISTORY_FILE}`;
    let torn: string | undefined;
    const { disk, inPlace, fs } = older(() => torn), files = new PartyFiles(root), held = emptyHeld();
    const values = () => disk.files[path]!.trimEnd().split('\n').map((line) => (JSON.parse(line) as { text: string }).text);
    const set = (next: string) => { const before = held.next; held.next = next; files.changed('frontier', before === undefined ? undefined : [{ at: 'next', text: before, left: 'edited' }]); };
    set('one'), await files.flush(inPlace, held);
    set('two'), await files.flush(inPlace, held);
    torn = path, set('three');
    expect(await files.flush(fs, held)).toEqual([{ file: HISTORY_FILE, error: 'cut' }]);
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
    const fs = memFs({ [`${R}/${FRONTIER_FILE}`]: 'as it was' }, fail), files = new PartyFiles(R), held = Object.assign(emptyHeld(), { next: 'new' });
    files.changed('frontier');
    expect(await files.flush(fs, held)).toEqual([{ file: FRONTIER_FILE, error }]);
    expect(fs.files).toEqual({ [`${R}/${FRONTIER_FILE}`]: 'as it was' });
  });
});
