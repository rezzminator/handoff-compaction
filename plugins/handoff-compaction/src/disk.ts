// The files that keep one party's frontier and the plugin's own state across a plugin reload and a restart, under
// `$HOME/.local/state/handoff-compaction/{project}/{session id}/` (a sub-agent's under `agents/{agent id}/`):
// `frontier.json`, the frontier whole; `state.json`, the party's floor, its count of compactions installed, its
// model switch (model-switch.ts) and the plugin's own values for it (`PartyFiles.keep`); the storage listing and files; the
// history every value that left is appended to (`history/items.jsonl`); the facts journal (ledger-journal.ts). They are the plugin's one
// source of truth: a new process or a reloaded plugin reads them back. Every whole-file write goes to a temporary file
// beside its name, then is renamed over it (`writeWhole`), so no reader finds one part written.
// The plugin alone writes them; a session's whole folder goes only by state-retention.ts, 30 days after its last change. A file that cannot be written loses no change: it stays dirty
// in memory and the next call writes it again. Pure but for the file calls, which arrive as `Fs`.
import { emptyFrontier, itemsOf, upgrade, type Flat, type Frontier, type Item } from '../core/frontier';
import { titleOf } from '../core/items';
import { isObject } from '../core/values';
import type { Left } from '../core/left';
import type { Held, StorageEntry } from './lists';
import { switchRead } from './model-switch';

/** The file calls the adapter hands in: `$.fs.read`, `$.fs.write` (which creates directories), `$.fs.exists`, `$.fs.rename` (one step, over a file at its target) and `$.fs.remove`. `rename` and `remove` are absent on a Claude Code whose API lacks them (lacked-calls.ts). The API has no append: a file that grows is written whole. */
export type Fs = { read: (path: string) => Promise<string>; write: (path: string, text: string) => Promise<void>; exists: (path: string) => Promise<boolean>; rename?: (from: string, to: string) => Promise<void>; remove?: (path: string) => Promise<void> };

let temps = 0;
/** How often a whole-file write is tried while Claude Code refuses it with `EBUSY`. */
const BUSY_TRIES = 3;
/** Claude Code serialises `$.fs` changes and refuses a plain write or rename with `EBUSY` when its turn takes too long. */
const busy = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'EBUSY' || /(^|: )EBUSY\b/.test(message(error));

/**
 * A whole-file write: the text goes to a temporary file beside `path`, renamed over it once written, so a reader never finds
 * `path` part written and a write cut short never replaces it. A write or rename refused with `EBUSY` is tried again under a
 * new temporary name, `BUSY_TRIES` times in all. A failed try's temporary file is removed when it can be; the last try's own
 * error is the one thrown. Without `$.fs.rename` the text goes straight to `path` (`writeInPlace`).
 */
export async function writeWhole(fs: Fs, path: string, text: string): Promise<void> {
  for (let left = BUSY_TRIES; ; left -= 1) {
    const temp = fs.rename === undefined ? path : `${path}.tmp-${Date.now().toString(36)}-${(temps += 1)}`;
    try {
      if (fs.rename === undefined) await writeInPlace(fs, path, text);
      else (await fs.write(temp, text), await fs.rename(temp, path));
      return;
    } catch (error) {
      if (temp !== path) await tryRemove(fs, temp); // best effort: the write's failure is what the caller says, and a temporary file is never read
      if (left <= 1 || !busy(error)) throw error;
    }
  }
}

/** What the name of the whole copy beside a JSON or JSON Lines file written in place ends in (`writeInPlace`). */
export const WHOLE_COPY = '.whole';

/** The paths whose last write in place did not land, so their copy is the one whole text there is. */
const torn = new Set<string>();

/**
 * A write with no `$.fs.rename`. A JSON or JSON Lines file is written whole to its `WHOLE_COPY` first, then to `path`, so a
 * write cut short tears one of the two, never both; where `path` is the torn one already, it is written first and its copy
 * stays. A load reads the copy for a torn file (`PartyFiles.load`, `readLines`).
 * shortcut: a text file (a stored value, a skill, a replaced frontier) has no copy, as the model reads it by its own path.
 */
async function writeInPlace(fs: Fs, path: string, text: string): Promise<void> {
  if (!path.endsWith('.json') && !path.endsWith('.jsonl')) return fs.write(path, text);
  const copy = (): Promise<void> => fs.write(`${path}${WHOLE_COPY}`, text), pathFirst = torn.has(path);
  if (!pathFirst) await copy();
  await fs.write(path, text).catch((error: unknown) => { torn.add(path); throw error; });
  torn.delete(path);
  if (pathFirst) await copy();
}

/**
 * A JSON Lines file's text. With no `$.fs.rename`, a file that is missing or holds only the first part of its whole copy was
 * cut short: the copy is read and put back (`cut`). Rejects as `fs.read` does when neither is there.
 */
export async function readLines(fs: Fs, path: string): Promise<{ text: string; cut: boolean }> {
  if (fs.rename !== undefined) return { text: await fs.read(path), cut: false };
  const own = await fs.read(path).then((text) => ({ text }), (error: unknown) => { if (absent(error)) return { error }; throw error; });
  const copy = await fs.read(`${path}${WHOLE_COPY}`).catch(() => undefined);
  if (copy !== undefined && (!('text' in own) || (copy.length > own.text.length && copy.startsWith(own.text)))) {
    await fs.write(path, copy).catch(() => { torn.add(path); }); // one refused is written with the next save
    return { text: copy, cut: true };
  }
  if ('text' in own) return { text: own.text, cut: false };
  throw own.error;
}

/** A removal nothing depends on: one that fails, throws or is not there to call leaves the path. */
const tryRemove = async (fs: Fs, path: string): Promise<void> => { try { await fs.remove?.(path); } catch { /* what stays is never read */ } };

/** Where every session's folder lives, under the home directory. */
export const STATE_DIR = '.local/state/handoff-compaction';
/** What a change marks due: the frontier, the storage listing, and the parts of `state.json`. */
export type FileKey = 'frontier' | 'storage' | 'rounds' | 'floor' | 'modelSwitch' | 'kept';
/** Orders, places, threads, closed threads and next, whole, with the next numbers. */
export const FRONTIER_FILE = 'frontier.json';
/** The party's floor, round count and model switch, and the plugin's own values for it (`PartyFiles.keep`). */
export const STATE_FILE = 'state.json';
/** The file each key lives in, relative to the party's folder. */
export const fileOf = (key: FileKey): string => (key === 'storage' ? 'storage.json' : key === 'frontier' ? FRONTIER_FILE : STATE_FILE);
/** The flat lists `frontier.json` held before threads. */
const FLAT_LISTS = ['orders', 'goals', 'remaining', 'blocked', 'done', 'decisions', 'findings'] as const;
/**
 * The layout before `frontier.json` and `state.json`, one file per key: read when the new file is missing, and left where
 * it is, as the new file then wins every later load.
 */
const OLD_FRONTIER: Record<string, string> = { orders: 'orders.json', ...Object.fromEntries([...FLAT_LISTS.slice(1), 'next', 'objective'].map((k) => [k, `data/${k}.json`])) };
const OLD_STATE: Record<string, string> = { rounds: 'rounds.json', floor: 'floor.json', modelSwitch: 'model-switch.json' };
export const STORAGE_DIR = 'storage';
/** What a file that could not be read at load means for the party, as the line naming it ends. */
export const UNREAD_MEANS = 'it is shown empty and left as it is until a call changes it';
/** What a torn file read from its whole copy means, as the line naming it ends. */
export const COPY_MEANS = 'a write to it was cut short, so the whole copy beside it was read in its place';
/** Each value that left the frontier, one JSON line appended (core/left.ts `Left`). */
export const HISTORY_FILE = 'history/items.jsonl';

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));
/**
 * Whether a file call failed because the path is missing. The host's `$.fs` rejects a missing path with an Error whose
 * message ends in its errno (`{plugin}: $.fs.read({path}) failed: ENOENT`) and no `code`; a Node-style `code` counts too.
 */
export const absent = (error: unknown): boolean => {
  const e = error as { code?: unknown; message?: unknown } | null;
  return e?.code === 'ENOENT' || (typeof e?.message === 'string' && /\bENOENT\b/.test(e.message));
};
/** A name safe as one path segment. */
export const segment = (name: string): string => name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^\.+/, '') || 'unknown';

/** `{project}`: the last name of the session's directory, without a leading dot. */
export function projectName(dir: string): string {
  return segment(dir.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) ?? '');
}

/** The party's folder: the session's, or a sub-agent's under its `agents/`. `party` is `main` or `agent:{id}`. */
export function partyRoot(home: string, dir: string, session: string, party: string): string {
  const base = `${home.replace(/\/+$/, '')}/${STATE_DIR}/${projectName(dir)}/${segment(session)}`;
  return party === 'main' ? base : `${base}/agents/${segment(party.replace(/^agent:/, ''))}`;
}

/** `name` as a file name free in `dir`: itself, else with a number before its extension (`survey.2.md`). */
export async function freeName(fs: Fs, dir: string, name: string): Promise<string> {
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? name : `${stem}.${n}${ext}`;
    if (!(await fs.exists(`${dir}/${candidate}`))) return `${dir}/${candidate}`;
  }
}

const isInt = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;
/** An item's `added` as the plugin writes it, an ISO 8601 UTC time; anything else is dropped at load. */
const isAdded = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(v) && !Number.isNaN(Date.parse(v));

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** The stored items that can be read, each field checked; `bad` is told of every other one. */
function itemsRead(v: unknown, kinds: readonly Item['kind'][], name: string, bad: (what: string) => void): Item[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) return (bad(`${name} is not a list`), []);
  return v.flatMap((i: unknown) => {
    if (!isObject(i) || !isInt(i.id) || typeof i.text !== 'string' || !kinds.some((k) => k === i.kind)) return (bad(`an item of ${name} has no number, text or kind`), []);
    return [{
      id: i.id, kind: i.kind as Item['kind'], text: i.text, round: isInt(i.round) ? i.round : 0,
      ...(titleOf(i.title) === undefined ? {} : { title: i.kind === 'place' ? (i.title as string) : titleOf(i.title)! }),
      ...(i.done === true ? { done: true as const } : {}), ...(isAdded(i.added) ? { added: i.added } : {}), ...(isText(i.waits) ? { waits: i.waits } : {}),
    }];
  });
}

/** The frontier a stored value holds, one from before threads upgraded; `bad` is told of each part that cannot be read, which is left out. */
function frontierRead(v: Record<string, unknown>, bad: (what: string) => void): Frontier {
  if (!('threads' in v)) return flatRead(v, bad);
  const f = emptyFrontier();
  f.orders = itemsRead(v.orders, ['order'], 'orders', bad);
  f.places = itemsRead(v.places, ['place'], 'places', bad);
  for (const t of listRead(v.threads, 'threads', bad)) {
    if (isObject(t) && isInt(t.id) && typeof t.name === 'string') f.threads.push({ id: t.id, name: t.name, items: itemsRead(t.items, ['goal', 'todo', 'ruling', 'known'], `thread ${t.id}`, bad) });
    else bad('a thread has no number or name');
  }
  for (const c of listRead(v.closed, 'closed', bad)) {
    if (isObject(c) && isInt(c.id) && typeof c.name === 'string' && typeof c.text === 'string') f.closed.push({ id: c.id, name: c.name, text: c.text });
    else bad('a closed thread has no number, name or text');
  }
  if (isText(v.next)) f.next = v.next;
  else if (v.next !== undefined && v.next !== null) bad('next is not a text');
  if (isObject(v.was)) f.was = Object.fromEntries(Object.entries(v.was).filter((e): e is [string, number] => isInt(e[1])));
  f.next_id = Math.max(isInt(v.next_id) ? v.next_id : 1, ...itemsOf(f).map((i) => i.id + 1));
  f.next_thread = Math.max(isInt(v.next_thread) ? v.next_thread : 1, ...[...f.threads, ...f.closed].map((t) => t.id + 1));
  return f;
}
const listRead = (v: unknown, name: string, bad: (what: string) => void): unknown[] => (Array.isArray(v) ? v : (v !== undefined && bad(`${name} is not a list`), []));

/** A frontier of flat lists (`{next_id, items}` each), a places map, next, and in the earliest builds an objective, which is its goal, as threads. */
function flatRead(v: Record<string, unknown>, bad: (what: string) => void): Frontier {
  const lists: Flat['lists'] = {};
  for (const name of FLAT_LISTS) {
    if (v[name] === undefined) continue;
    const items = isObject(v[name]) ? v[name].items : null;
    lists[name] = itemsRead(Array.isArray(items) ? items.map((i: unknown) => (isObject(i) ? { ...i, kind: 'known' } : i)) : items, ['known'], name, bad); // a flat item had no kind: `upgrade` gives it its list's
  }
  const text = (name: string): string | undefined => {
    const t = isObject(v[name]) ? v[name].text : v[name]; // the layout before frontier.json held `{text}`
    if (t !== undefined && t !== null && typeof t !== 'string') bad(`${name} is not a text`);
    return isText(t) ? t : undefined;
  };
  const objective = text('objective'), next = text('next'), places: Record<string, string> = {};
  if (objective !== undefined && (lists.goals === undefined || !('length' in lists.goals) || lists.goals.length === 0)) lists.goals = [{ id: 1, text: objective }];
  if (v.places !== undefined && !isObject(v.places)) bad('places is not a map');
  for (const [key, at] of Object.entries(isObject(v.places) ? v.places : {})) if (typeof at === 'string') places[key] = at; else bad(`place ${key} is not a text`);
  return upgrade({ lists, places, ...(next === undefined ? {} : { next }) });
}
/** The next number a text that cannot be read as JSON leaves free: past its items' own, its `next_id` and, for threads, its `next_thread`. */
const rawNext = (raw: string, name: 'next_id' | 'next_thread'): number =>
  Math.max(1, ...[...raw.matchAll(/"(next_id|next_thread|id)"\s*:\s*(\d+)/g)].flatMap((m) => (m[1] === name ? [Number(m[2])] : m[1] === 'id' && name === 'next_id' ? [Number(m[2]) + 1] : [])));
const asStorage = (v: unknown): StorageEntry[] | undefined => (Array.isArray(v) && v.every((e) => typeof e === 'object' && e !== null && typeof e.name === 'string' && typeof e.description === 'string') ? v.map(({ name, description }) => ({ name, description })) : undefined);

/** A problem a file call met: the file, relative to the party's folder, and the error; `copy`, a load read its whole copy instead, so nothing is lost. */
export type FileProblem = { file: string; error: string; copy?: true };

type StorageOp = { kind: 'save'; name: string; text: string } | { kind: 'write'; name: string; text: string };

/** One party's files: what it loaded, what waits to be written, and the history lines not yet appended. */
export class PartyFiles {
  /** Live files changed since they were last written. */
  readonly dirty = new Set<FileKey>();
  /** Keys whose value could not be read at load: shown empty, and not written until a call changes their file. */
  readonly unreadable = new Set<FileKey>();
  /** Files that could not be read whole at load, by the file now holding their keys: each is copied to `history/unreadable/` before the first write of that file. */
  private readonly unreadFiles = new Map<string, Set<string>>();
  /** The plugin's own values `state.json` keeps beside the floor (`keep`): what was read at load, then what was kept since. */
  private kept: Record<string, unknown> = {};
  /** History lines not yet appended. */
  readonly history: string[] = [];
  /** The history holds something, on disk or not yet appended: the wake names its file. */
  holdsLeft = false;
  /** Storage file writes not yet done, in order: a `save` copies a value that leaves to `history/storage/`, a `write` sets `storage/{name}`. */
  readonly storage: StorageOp[] = [];
  /** Neither a frontier file nor a state file, of either layout, was found at load: the party is new to this folder. */
  fresh = false;
  /** The flush now running, which the next one waits for: two at once never write one file in mixed order or mark a change written that neither wrote. */
  private flushing: Promise<FileProblem[]> = Promise.resolve([]);
  constructor(readonly root: string) {}

  /**
   * The party's held frontier and state from its files. A missing file is empty; what cannot be read or parsed is left out,
   * named in `problems` and left as it is on disk until its file is next written, which copies it to `history/unreadable/`
   * first. With `frontier.json` or `state.json` missing, the old layout's files are read instead and the new file is due. A
   * frontier of flat lists becomes threads (core `upgrade`). Numbers start past every one the history holds and every one an
   * unparsable file's own text names, so none is reused.
   */
  async load(fs: Fs): Promise<{ held: Held; problems: FileProblem[] }> {
    const problems: FileProblem[] = [];
    /** `file` could not be read, or `key` in it: its text is copied to `history/unreadable/` before `key`'s file is first written. */
    const unread = (key: FileKey, file: string, error: string): void => {
      problems.push({ file, error });
      this.unreadable.add(key);
      this.unreadFiles.set(fileOf(key), new Set([...(this.unreadFiles.get(fileOf(key)) ?? []), file]));
    };
    const readJson = async (file: string, key: FileKey): Promise<{ value?: unknown; missing?: true; raw?: string }> => {
      const path = `${this.root}/${file}`, raw = await fs.read(path).catch((error: unknown) => ({ error }));
      if (typeof raw !== 'string' && !absent(raw.error)) return (unread(key, file, message(raw.error)), {});
      let reason = 'it is missing';
      if (typeof raw === 'string') try { return { value: JSON.parse(raw) }; } catch (error) { reason = message(error); }
      const beside = await fs.read(`${path}${WHOLE_COPY}`).catch(() => undefined);
      const copy = beside === undefined ? undefined : await Promise.resolve().then(() => ({ value: JSON.parse(beside) as unknown, raw: beside })).catch(() => undefined);
      if (typeof raw === 'string' && copy === undefined) return (unread(key, file, reason), { raw });
      if (beside === undefined) return { missing: true };
      // A copy cut short with no file beside it is a first save that never landed: said, never read as a party with nothing.
      if (copy === undefined) return (unread(key, file, 'it is missing and the whole copy beside it was cut short'), {});
      problems.push({ file, error: reason, copy: true });
      await fs.write(path, copy.raw).then(() => { torn.delete(path); }, () => { torn.add(path); }); // put back before the next save writes over the copy; one refused is written with that save
      return { value: copy.value };
    };
    /** A file's record, else the old layout's files as one. */
    const record = async (key: FileKey, old: Record<string, string>): Promise<{ value: Record<string, unknown>; missing: boolean; raw: string }> => {
      const whole = await readJson(fileOf(key), key);
      if (!whole.missing) {
        if (whole.value !== undefined && !isObject(whole.value)) unread(key, fileOf(key), 'not an object');
        return { value: isObject(whole.value) ? whole.value : {}, missing: false, raw: whole.raw ?? '' };
      }
      const value: Record<string, unknown> = {}, raws: string[] = [];
      let missing = true;
      for (const [name, file] of Object.entries(old)) {
        const read = await readJson(file, key);
        if (read.missing) continue;
        missing = false;
        if (read.value !== undefined) value[name] = read.value;
        raws.push(read.raw ?? '');
      }
      if (!missing) this.dirty.add(key);
      return { value, missing, raw: raws.join('\n') };
    };

    const stored = await record('frontier', OLD_FRONTIER), told = new Set<string>();
    const frontier = frontierRead(stored.value, (what) => void (told.has(what) || (told.add(what), unread('frontier', FRONTIER_FILE, what))));
    const past = await this.historyMax(fs);
    const held: Held = { ...frontier, next_id: Math.max(frontier.next_id, past.item + 1, rawNext(stored.raw, 'next_id')), next_thread: Math.max(frontier.next_thread, past.thread + 1, rawNext(stored.raw, 'next_thread')), storage: [] };

    const listing = await readJson('storage.json', 'storage');
    if (listing.value !== undefined) {
      const entries = asStorage(listing.value);
      if (entries !== undefined) held.storage = entries;
      else unread('storage', 'storage.json', 'storage is not a list of {name, description}');
    }

    const state = await record('rounds', OLD_STATE), { value } = state;
    this.fresh = stored.missing && state.missing;
    const field = (key: FileKey, name: string): unknown => (isObject(value[key]) ? value[key][name] : value[key]); // an old file held `{rounds}`, `{floor, settled}`
    const bad = (key: FileKey, what: string): void => unread(key, STATE_FILE, `${key} is not ${what}`);
    const rounds = field('rounds', 'rounds'), floor = field('floor', 'floor'), settled = isObject(value.floor) ? value.floor.settled : value.settled;
    if (rounds !== undefined && !isInt(rounds) && rounds !== 0) bad('rounds', 'a round count');
    held.rounds = Math.max(isInt(rounds) ? rounds : 0, ...itemsOf(held).map((i) => i.round)); // never behind an item's own round
    if (floor !== undefined && floor !== null && !isInt(floor)) bad('floor', 'a floor');
    else if (isInt(floor) && settled === true) held.floor = floor; // one not settled (an install's first reading alone, as an earlier version kept every floor) is below the party's context: its next reading is its floor
    const switched = value.modelSwitch === undefined ? {} : switchRead(value.modelSwitch); // main's, or a sub-agent's own (model-switch.ts)
    if (switched === undefined) bad('modelSwitch', 'a model switch');
    else if (switched.modelSwitch !== undefined) held.modelSwitch = switched.modelSwitch;
    if (isObject(value.kept)) this.kept = value.kept;
    return { held, problems };
  }

  /** A file's text copied to `history/unreadable/` under a free name, before the first write over it. Throws when the file is there and cannot be read: it is never written over. */
  private async keepUnreadable(fs: Fs, file: string): Promise<void> {
    const old = await fs.read(`${this.root}/${file}`).catch((error: unknown) => {
      if (absent(error)) return undefined; // gone since: nothing to keep
      throw Object.assign(new Error(message(error)), { file });
    });
    if (old !== undefined) await writeWhole(fs, await freeName(fs, `${this.root}/history/unreadable`, file.split('/').at(-1)!), old);
  }

  /** The highest item and thread numbers the history holds, 0 when it holds none or cannot be read: a frontier whose file is missing, stale or unreadable never reuses a number that left. */
  private async historyMax(fs: Fs): Promise<{ item: number; thread: number }> {
    const max = { item: 0, thread: 0 };
    for (const line of (await fs.read(`${this.root}/${HISTORY_FILE}`).catch(() => '')).split('\n')) {
      let left: Partial<Left>;
      try { left = JSON.parse(line) as Partial<Left>; } catch { continue; } // blank, or cut short: it names no number
      this.holdsLeft = true;
      const thread = left.at === 'closed' ? left.id : Number(/^T(\d+)\b/.exec(left.at ?? '')?.[1]);
      if (isInt(thread)) max.thread = Math.max(max.thread, thread);
      if (left.at !== 'closed' && isInt(left.id)) max.item = Math.max(max.item, left.id);
    }
    return max;
  }

  /** A part changed: its file is due, and each value that left the frontier is due in the history. */
  changed(key: FileKey, left: readonly Left[] = []): void {
    if (left.length > 0) this.holdsLeft = true;
    this.dirty.add(key), this.history.push(...left.map((l) => JSON.stringify(l)));
  }

  /** What `state.json` kept of the plugin's own values for the party (`keep`), as read at load or kept since. */
  get keptValues(): Readonly<Record<string, unknown>> {
    return this.kept;
  }

  /** The plugin's own value `name` for the party, due in `state.json` when it changed. */
  keep(name: string, value: unknown): void {
    if (JSON.stringify(this.kept[name]) === JSON.stringify(value)) return;
    this.kept = { ...this.kept, [name]: value };
    this.dirty.add('kept');
  }

  /** Whether anything still waits to be written. */
  get due(): boolean {
    return this.dirty.size + this.history.length + this.storage.length > 0;
  }

  /** The newest value still queued for `name` (written by this call, or held by a failed write): what the folder will hold. */
  queuedStorage(name: string): string | undefined {
    return this.storage.findLast((op) => op.kind === 'write' && op.name === name)?.text;
  }

  /** A storage value to write; `old`, the value it replaces or that leaves, is copied to `history/storage/` first. */
  queueStorage(name: string, text: string | undefined, old: string | undefined): void {
    if (old !== undefined) this.storage.push({ kind: 'save', name, text: old });
    if (text !== undefined) this.storage.push({ kind: 'write', name, text });
  }

  /**
   * Writes everything due: storage values (a write held back while the save before it for the same name fails), the
   * history lines, then the live files changed (an unreadable one's old text first copied to `history/unreadable/`,
   * once): what left is in the history before the frontier that no longer holds it is written, which waits while that
   * append fails.
   * What fails stays due for the next flush; each failure is returned, never thrown. With `only`, that live file alone.
   * Flushes run one at a time (`flushing`), each live file's due keys taken in the same step its value is built.
   */
  flush(fs: Fs, held: Held, only?: string): Promise<FileProblem[]> {
    const run = (): Promise<FileProblem[]> => this.flushNow(fs, held, only);
    return (this.flushing = this.flushing.then(run, run));
  }

  private async flushNow(fs: Fs, held: Held, only?: string): Promise<FileProblem[]> {
    const problems: FileProblem[] = [];
    const blocked = new Set<string>();
    for (const op of only === undefined ? [...this.storage] : []) {
      const file = op.kind === 'save' ? `history/${STORAGE_DIR}/${op.name}` : `${STORAGE_DIR}/${op.name}`;
      if (blocked.has(op.name)) continue;
      try {
        await writeWhole(fs, op.kind === 'save' ? await freeName(fs, `${this.root}/history/${STORAGE_DIR}`, op.name) : `${this.root}/${file}`, op.text);
        this.storage.splice(this.storage.indexOf(op), 1);
      } catch (error) {
        problems.push({ file, error: message(error) });
        blocked.add(op.name);
      }
    }
    const lines = only === undefined ? [...this.history] : [];
    if (lines.length > 0) {
      try {
        const { text: old, cut } = await readLines(fs, `${this.root}/${HISTORY_FILE}`).catch((error: unknown) => {
          if (absent(error)) return { text: '', cut: false };
          throw error;
        });
        const added = `${lines.join('\n')}\n`;
        // A write cut short may have left these lines in the copy already.
        if (!(cut && old.endsWith(added))) await writeWhole(fs, `${this.root}/${HISTORY_FILE}`, `${old}${old === '' || old.endsWith('\n') ? '' : '\n'}${added}`);
        this.history.splice(0, lines.length);
      } catch (error) {
        problems.push({ file: HISTORY_FILE, error: message(error) });
      }
    }
    for (const file of new Set([...this.dirty].map(fileOf).filter((f) => only === undefined || f === only))) {
      if (file === FRONTIER_FILE && this.history.length > 0) continue; // it waits for the history: what left is never only in memory and gone from disk
      try {
        for (const unread of [...(this.unreadFiles.get(file) ?? [])]) { await this.keepUnreadable(fs, unread); this.unreadFiles.get(file)!.delete(unread); } // copied once, whatever the write below does
        const keys = [...this.dirty].filter((key) => fileOf(key) === file);
        for (const key of keys) this.dirty.delete(key); // taken with the value below: a change made while it is written stays due
        const { next_id, next_thread, orders, places, closed, threads, next, was } = held;
        const value = file === 'storage.json' ? held.storage
          : file === FRONTIER_FILE ? { next_id, next_thread, orders, places, closed, threads, next, was }
          : { floor: held.floor ?? null, settled: held.settling !== true, rounds: held.rounds, modelSwitch: held.modelSwitch ?? {}, kept: this.kept };
        await writeWhole(fs, `${this.root}/${file}`, `${JSON.stringify(value, null, 2)}\n`).catch((error: unknown) => { for (const key of keys) this.dirty.add(key); throw error; });
        for (const key of keys) this.unreadable.delete(key);
      } catch (error) {
        problems.push({ file: (error as { file?: string }).file ?? file, error: message(error) });
      }
    }
    return problems;
  }
}

/** A party's files, and its held frontier from them. */
export async function loadParty(fs: Fs, root: string): Promise<{ files: PartyFiles; held: Held; problems: FileProblem[] }> {
  const files = new PartyFiles(root);
  return { files, ...(await files.load(fs)) };
}

/** The result's line for a party with no files (HOME unknown, or its folder could not be named): nothing it sends reaches the disk. */
export const NO_FOLDER = 'Not saved to disk: this run has no folder for your frontier; it is held in memory only, and a restart begins it again.';

/** The result's line for a file not written: what it keeps, and the error with the whole path of a frontier, state or history file taken out (a line of the wake alone names the history); a storage file's path keeps its place in the party's folder. */
export function notSaved(problem: FileProblem, root: string): string {
  const name = problem.file.replace(/^history\//, '').replace(/\.jsonl?$/, '');
  const what = problem.file.startsWith('history/storage/') ? `the earlier value of ${name.replace(/^storage\//, '')}` : problem.file === HISTORY_FILE ? 'what left your frontier' : problem.file === FRONTIER_FILE ? 'your frontier' : problem.file === STATE_FILE ? "the plugin's state for you" : name;
  const inFolder = problem.error.split(root);
  const error = problem.file.startsWith(`${STORAGE_DIR}/`) ? inFolder.join('…') : inFolder.map((part, i) => (i === 0 ? part : part.replace(/^[^\s'"`:,;)]*/, ''))).join('…');
  return `Not saved to disk yet: ${what} (${error}); it is held and saved again at your next call.`;
}
