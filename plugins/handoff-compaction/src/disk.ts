// The files that keep one party's frontier and the plugin's own state across a plugin reload and a restart, under
// `$HOME/.local/state/handoff-compaction/{project}/{session id}/` (a sub-agent's under `agents/{agent id}/`):
// `frontier.json`, every list and text whole; `state.json`, the party's floor, its count of compactions installed, its
// model switch (model-switch.ts) and the plugin's own values for it (`PartyFiles.keep`); the storage listing and files; the
// history every value that left is appended to; the facts journal (ledger-journal.ts). They are the plugin's one
// source of truth: a new process or a reloaded plugin reads them back. Every whole-file write goes to a temporary file
// beside its name, then is renamed over it (`writeWhole`), so no reader finds one part written.
// The plugin alone writes them; a session's whole folder goes only by state-retention.ts, 30 days after its last change. A file that cannot be written loses no change: it stays dirty
// in memory and the next call writes it again. Pure but for the file calls, which arrive as `Fs`.
import { titleOf } from '../core/items';
import { LISTS, type Item, type List, type ListName } from '../core/frontier';
import { emptyHeld, listApply, TEXTS, type Held, type Left, type StorageEntry, type TextName } from './lists';
import { switchRead } from './model-switch';

/** The file calls the adapter hands in: `$.fs.read`, `$.fs.write` (which creates directories), `$.fs.exists`, `$.fs.rename` (one step, over a file at its target), `$.fs.remove` and `mtime`, `$.fs.stat`'s `mtimeMs` (rejecting for a missing path). `rename` and `remove` are absent on a Claude Code whose API lacks them (lacked-calls.ts). The API has no append: a file that grows is written whole. */
export type Fs = { read: (path: string) => Promise<string>; write: (path: string, text: string) => Promise<void>; exists: (path: string) => Promise<boolean>; rename?: (from: string, to: string) => Promise<void>; remove?: (path: string) => Promise<void>; mtime: (path: string) => Promise<number> };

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
/** What a change marks due: a list, a text, the places map, the storage listing, and the parts of `state.json`; `objective`, the text goals replaced, is only read (`load`). */
export type FileKey = ListName | TextName | 'objective' | 'places' | 'storage' | 'rounds' | 'floor' | 'modelSwitch' | 'kept';
/** Every list and text, whole, with each list's next number. */
export const FRONTIER_FILE = 'frontier.json';
/** The party's floor, round count and model switch, and the plugin's own values for it (`PartyFiles.keep`). */
export const STATE_FILE = 'state.json';
/** The file each key lives in, relative to the party's folder. */
export const fileOf = (key: FileKey): string => (key === 'storage' ? 'storage.json' : hasHistory(key) || key === 'objective' || key === 'places' ? FRONTIER_FILE : STATE_FILE);
/** The layout before `frontier.json` and `state.json`, one file per key: read once when the new file is absent, then moved to `LEGACY_DIR` once the new one is written (`PartyFiles.load`). */
/** Where a migration moves the old layout's files, under the same names: never read again; moving them back to the folder's root rolls the folder back for the earlier build. */
export const LEGACY_DIR = 'history/legacy-layout';
const OLD_FILE: Record<Exclude<FileKey, 'storage' | 'kept' | 'places'>, string> = {
  orders: 'orders.json',
  ...(Object.fromEntries([...LISTS.filter((l) => l !== 'orders'), ...TEXTS, 'objective'].map((k) => [k, `data/${k}.json`])) as Record<Exclude<ListName | TextName | 'objective', 'orders'>, string>),
  rounds: 'rounds.json',
  floor: 'floor.json',
  modelSwitch: 'model-switch.json',
};
/** A list or a text: each value that left it is appended to `history/`; the others are written over. */
const hasHistory = (key: FileKey): key is ListName | TextName => (LISTS as readonly string[]).includes(key) || (TEXTS as readonly string[]).includes(key);
export const STORAGE_DIR = 'storage';
/** What a file that could not be read at load means for the party, as the line naming it ends. */
export const UNREAD_MEANS = 'it is shown empty and left as it is until a call changes it';
/** What a torn file read from its whole copy means, as the line naming it ends. */
export const COPY_MEANS = 'a write to it was cut short, so the whole copy beside it was read in its place';
/** One history file per list and text, one JSON line appended per value that left. */
export const historyFile = (key: ListName | TextName): string => `history/${key}.jsonl`;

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

/** A live list file's value, or undefined when it is not one. `next_id` is raised past every live number, so none is reused. */
function asList(v: unknown): List | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const { next_id, items } = v as Record<string, unknown>;
  if (!isInt(next_id) || !Array.isArray(items) || !items.every((i) => typeof i === 'object' && i !== null && isInt(i.id) && typeof i.text === 'string')) return undefined;
  const kept = items.map(({ id, text, round, added, waits, title }) => ({ id: id as number, text: text as string, ...(isInt(round) ? { round } : {}), ...(isAdded(added) ? { added } : {}), ...(typeof waits === 'string' && waits.trim() !== '' ? { waits } : {}), ...(titleOf(title) !== undefined ? { title: titleOf(title)! } : {}) }));
  return { next_id: Math.max(next_id, ...kept.map((i) => i.id + 1)), items: kept };
}
/** The highest number an unparsable live list's text still names: its items' ids and, less one, its next number. */
function rawMax(raw: string | undefined): number {
  let max = 0;
  for (const m of (raw ?? '').matchAll(/"(next_id|id)"\s*:\s*(\d+)/g)) max = Math.max(max, Number(m[2]) - (m[1] === 'next_id' ? 1 : 0));
  return max;
}
const asText = (v: unknown): string | undefined => (typeof v === 'object' && v !== null && typeof (v as Record<string, unknown>).text === 'string' ? ((v as Record<string, unknown>).text as string) : undefined);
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
  /** Files that could not be read at load, by the file now holding their keys: each is copied to `history/unreadable/` before the first write of that file. */
  private readonly unreadFiles = new Map<string, Set<string>>();
  /** The old layout's files read at load, by the new file holding their keys: moved to `LEGACY_DIR` once it is written. */
  private readonly oldFiles = new Map<string, string[]>();
  /** The plugin's own values `state.json` keeps beside the floor (`keep`): what was read at load, then what was kept since. */
  private kept: Record<string, unknown> = {};
  /** History lines not yet appended, by history file. */
  readonly history = new Map<string, string[]>();
  /** Storage file writes not yet done, in order: a `save` copies a value that leaves to `history/storage/`, a `write` sets `storage/{name}`. */
  readonly storage: StorageOp[] = [];
  /** No frontier file (`frontier.json`, or the old layout's `orders.json`) was found at load: the previous build's remembered orders may become the first numbered ones. */
  ordersAbsent = false;
  /** Neither a frontier file nor a state file, of either layout, was found at load: the party is new to this folder. */
  fresh = false;
  /** The flush now running, which the next one waits for: two at once never write one file in mixed order or mark a change written that neither wrote. */
  private flushing: Promise<FileProblem[]> = Promise.resolve([]);
  /** A list, text or places map of `frontier.json` that is none, as read: written back as it is until a call changes it. */
  private readonly badValues = new Map<FileKey, unknown>();

  constructor(readonly root: string) {}

  /**
   * The party's held frontier and state from its files. A missing file is empty; one that cannot be read or parsed is empty,
   * named in `problems` and left as it is on disk until its file is next written, which copies it to `history/unreadable/`
   * first. With `frontier.json` or `state.json` absent, the old layout's files (`OLD_FILE`) are read instead, once: their
   * keys are due, so the next flush writes the new file and moves them to `LEGACY_DIR`. Every list's next number is past every number its
   * history holds, and past those an unparsable file's own text names, so none is reused.
   */
  async load(fs: Fs): Promise<{ held: Held; problems: FileProblem[]; migrated: string[] }> {
    const held = emptyHeld(), problems: FileProblem[] = [], migrated: string[] = [];
    /** `file` could not be read: its keys shown empty, and its text copied to `history/unreadable/` before `into` is first written. */
    const unread = (keys: readonly FileKey[], file: string, error: string, into: string = fileOf(keys[0]!)): void => {
      problems.push({ file, error });
      for (const key of keys) this.unreadable.add(key);
      this.unreadFiles.set(into, new Set([...(this.unreadFiles.get(into) ?? []), file]));
    };
    const readJson = async (file: string, keys: readonly FileKey[], into?: string): Promise<{ value?: unknown; missing?: true; raw?: string }> => {
      const path = `${this.root}/${file}`, raw = await fs.read(path).catch((error: unknown) => ({ error }));
      if (typeof raw !== 'string' && !absent(raw.error)) return (unread(keys, file, message(raw.error), into), {});
      let reason = 'it is missing';
      if (typeof raw === 'string') try { return { value: JSON.parse(raw), raw }; } catch (error) { reason = message(error); }
      const beside = await fs.read(`${path}${WHOLE_COPY}`).catch(() => undefined);
      const copy = beside === undefined ? undefined : await Promise.resolve().then(() => ({ value: JSON.parse(beside) as unknown, raw: beside })).catch(() => undefined);
      if (typeof raw === 'string' && copy === undefined) return (unread(keys, file, reason, into), { raw });
      if (beside === undefined) return { missing: true };
      // A copy cut short with no file beside it is a first save that never landed: said, never read as a party with nothing.
      if (copy === undefined) return (unread(keys, file, 'it is missing and the whole copy beside it was cut short', into), {});
      problems.push({ file, error: reason, copy: true });
      await fs.write(path, copy.raw).then(() => { torn.delete(path); }, () => { torn.add(path); }); // put back before the next save writes over the copy; one refused is written with that save
      return copy;
    };
    const mtime = (file: string): Promise<number | undefined> => fs.mtime(`${this.root}/${file}`).catch((error: unknown) => (absent(error) ? undefined : Promise.reject(error)));
    /**
     * Each key's value: from its new file, else its old one (`OLD_FILE`), each old file found due for its move after the new
     * file is written. Both present (a flush cut short between, or an earlier build in another process wrote since), the newer
     * by mtime wins, named in `migrated`; an old one unreadable then is copied to `history/unreadable/`, the new value kept.
     */
    const values = async (file: string, keys: readonly Exclude<FileKey, 'storage' | 'kept' | 'places'>[]): Promise<{ of: (key: string) => { value?: unknown; raw?: string; file: string }; missing: boolean }> => {
      const whole = await readJson(file, keys), at = whole.missing ? undefined : await mtime(file).catch(() => Infinity); // a new file whose time cannot be read wins
      const record = typeof whole.value === 'object' && whole.value !== null ? (whole.value as Record<string, unknown>) : undefined;
      if (whole.value !== undefined && record === undefined) unread(keys, file, 'not an object');
      const old = new Map<string, { value?: unknown; raw?: string; file: string }>();
      for (const key of keys) {
        const oldAt = await mtime(OLD_FILE[key]).catch(() => 0);
        if (oldAt === undefined) continue;
        this.oldFiles.set(file, [...(this.oldFiles.get(file) ?? []), OLD_FILE[key]]);
        this.dirty.add(key);
        if (at !== undefined && oldAt <= at) continue; // the new file is as new: the old one only goes
        const read = await readJson(OLD_FILE[key], at === undefined ? [key] : [], file);
        if (read.missing || (at !== undefined && read.value === undefined)) continue;
        old.set(key, { ...read, file: OLD_FILE[key] });
        if (at !== undefined) migrated.push(OLD_FILE[key]);
      }
      return { of: (key) => old.get(key) ?? { value: record?.[key], raw: whole.raw, file }, missing: whole.missing === true && old.size === 0 };
    };
    const bad = (key: FileKey, file: string, what: string, value?: unknown): void => void (unread([key], file, `${key} is not ${what}`), file === FRONTIER_FILE && this.badValues.set(key, value));
    const frontier = await values(FRONTIER_FILE, [...LISTS, ...TEXTS, 'objective']);
    this.ordersAbsent = frontier.missing;
    for (const name of LISTS) {
      const read = frontier.of(name), value = read.value; // an old list file held the list itself, as frontier.json holds it under its name
      const list = value === undefined ? undefined : asList(value);
      if (list === undefined && value !== undefined) bad(name, read.file, 'a list of {next_id, items}', value);
      const past = Math.max(await this.historyMax(fs, name), list === undefined && (value !== undefined || this.unreadable.has(name)) ? rawMax(read.raw) : 0) + 1; // a list the file never held (goals, in an earlier build's file) starts at 1
      held.lists[name] = list === undefined ? { next_id: past, items: [] } : { ...list, next_id: Math.max(list.next_id, past) };
    }
    for (const name of TEXTS) {
      const read = frontier.of(name);
      if (read.value === undefined || read.value === null) continue; // null: frontier.json holds no such text
      const text = read.file === FRONTIER_FILE ? (typeof read.value === 'string' ? read.value : undefined) : asText(read.value); // an old text file held `{text}`
      if (text !== undefined) held[name] = text;
      else bad(name, read.file, read.file === FRONTIER_FILE ? 'a text' : 'a {text}', read.value);
    }
    const objective = frontier.of('objective'), was = typeof objective.value === 'string' ? objective.value : asText(objective.value); // an earlier build's objective: goal 1
    if (was !== undefined && was.trim() !== '' && held.lists.goals.items.length === 0) {
      const goal = held.lists.goals.next_id;
      held.lists.goals = { next_id: goal + 1, items: [{ id: goal, text: was }] };
      this.dirty.add('goals');
    }
    const places = frontier.of('places');
    if (places.value !== undefined) {
      const map = typeof places.value === 'object' && places.value !== null && !Array.isArray(places.value) && Object.values(places.value).every((v) => typeof v === 'string') ? (places.value as Record<string, string>) : undefined;
      if (map === undefined) bad('places', places.file, 'a map of texts', places.value);
      else if (Object.keys(map).length > 0) held.places = map;
    }
    const read = await readJson('storage.json', ['storage']);
    if (read.value !== undefined) {
      const entries = asStorage(read.value);
      if (entries !== undefined) held.storage = entries;
      else bad('storage', 'storage.json', 'a list of {name, description}');
    }
    const state = await values(STATE_FILE, ['rounds', 'floor', 'modelSwitch']);
    this.fresh = frontier.missing && state.missing;
    const field = (key: FileKey, name: string): unknown => {
      const v = state.of(key);
      return v.file === STATE_FILE ? v.value : typeof v.value === 'object' && v.value !== null ? (v.value as Record<string, unknown>)[name] : undefined; // an old file held `{rounds}`, `{floor, settled}`
    };
    const sent = field('rounds', 'rounds');
    if (sent !== undefined && !isInt(sent) && sent !== 0) bad('rounds', state.of('rounds').file, 'a round count');
    const rounds = Math.max(isInt(sent) ? sent : 0, ...LISTS.flatMap((name) => held.lists[name].items.map((item) => item.round ?? 0))); // never behind an item's own round
    if (rounds > 0) held.rounds = rounds;
    const floored = state.of('floor'), floor = field('floor', 'floor'), settled = floored.file === STATE_FILE ? state.of('settled').value : field('floor', 'settled');
    if (floor !== undefined && floor !== null && !isInt(floor)) bad('floor', floored.file, 'a floor');
    else if (isInt(floor) && settled === true) held.floor = floor; // one not settled (an install's first reading alone, as an earlier version kept every floor) is below the party's context: its next reading is its floor
    const switching = state.of('modelSwitch'), switched = switching.value === undefined ? {} : switchRead(switching.value); // main's, or a sub-agent's own (model-switch.ts)
    if (switched === undefined) bad('modelSwitch', switching.file, 'a model switch');
    else if (switched.modelSwitch !== undefined) held.modelSwitch = switched.modelSwitch;
    const kept = state.of('kept');
    if (kept.file === STATE_FILE && typeof kept.value === 'object' && kept.value !== null) this.kept = kept.value as Record<string, unknown>;
    return { held, problems, migrated };
  }

  /** Whether old-layout files were found at load and not yet moved (`load`). */
  get migrating(): boolean {
    return this.oldFiles.size > 0;
  }

  /** A file's text copied to `history/unreadable/` under a free name, before the first write over it. Throws when the file is there and cannot be read: it is never written over. */
  private async keepUnreadable(fs: Fs, file: string): Promise<void> {
    const old = await fs.read(`${this.root}/${file}`).catch((error: unknown) => {
      if (absent(error)) return undefined; // gone since: nothing to keep
      throw Object.assign(new Error(message(error)), { file });
    });
    if (old !== undefined) await writeWhole(fs, await freeName(fs, `${this.root}/history/unreadable`, file.split('/').at(-1)!), old);
  }

  /** The highest number a list's history holds, 0 when it holds none or cannot be read: a list whose live file is missing, stale or unreadable never reuses a number that left. */
  private async historyMax(fs: Fs, name: ListName): Promise<number> {
    const text = await fs.read(`${this.root}/${historyFile(name)}`).catch(() => '');
    return text.split('\n').reduce((max, line) => {
      try {
        const id = (JSON.parse(line) as { id?: unknown }).id;
        return isInt(id) ? Math.max(max, id) : max;
      } catch {
        return max;
      }
    }, 0);
  }

  /** A list or text a call changed: its live file is due, and each value that left is due in its history. */
  changed(key: FileKey, left: readonly Left[] | readonly string[] = []): void {
    this.dirty.add(key), this.badValues.delete(key);
    if (!hasHistory(key) || left.length === 0) return;
    const lines = left.map((l) => JSON.stringify(typeof l === 'string' ? { text: l } : l));
    const file = historyFile(key);
    this.history.set(file, [...(this.history.get(file) ?? []), ...lines]);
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
    return this.dirty.size + this.history.size + this.storage.length > 0;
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
   * once): what left is in its history before the live file that no longer holds it is written, which waits while that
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
    const blocked = new Set<string>(), unsaved = new Set<string>();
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
    for (const [file, lines] of only === undefined ? [...this.history] : []) {
      try {
        const { text: old, cut } = await readLines(fs, `${this.root}/${file}`).catch((error: unknown) => {
          if (absent(error)) return { text: '', cut: false };
          throw error;
        });
        const added = `${lines.join('\n')}\n`;
        // A write cut short may have left these lines in the copy already.
        if (!(cut && old.endsWith(added))) await writeWhole(fs, `${this.root}/${file}`, `${old}${old === '' || old.endsWith('\n') ? '' : '\n'}${added}`);
        this.history.delete(file);
      } catch (error) {
        problems.push({ file, error: message(error) });
        unsaved.add(file);
      }
    }
    for (const file of new Set([...[...this.dirty].map(fileOf), ...this.oldFiles.keys()].filter((f) => only === undefined || f === only))) {
      const keys = [...this.dirty].filter((key) => fileOf(key) === file);
      if (keys.some((key) => hasHistory(key) && unsaved.has(historyFile(key)))) continue; // its file waits for the history: what left is never only in memory and gone from disk
      try {
        for (const unread of [...(this.unreadFiles.get(file) ?? [])]) { await this.keepUnreadable(fs, unread); this.unreadFiles.get(file)!.delete(unread); } // copied once, whatever the write below does
        if (keys.length > 0) {
          for (const key of keys) this.dirty.delete(key); // taken with the value below: a change made while it is written stays due
          const value = file === 'storage.json' ? held.storage
            : file === FRONTIER_FILE ? Object.fromEntries([...LISTS.map((name) => [name, this.badValues.get(name) ?? held.lists[name]]), ...TEXTS.map((name) => [name, this.badValues.get(name) ?? held[name] ?? null]), ...(this.badValues.has('places') || held.places !== undefined ? [['places', this.badValues.get('places') ?? held.places]] : [])])
            : { floor: held.floor ?? null, settled: held.settling !== true, rounds: held.rounds ?? 0, modelSwitch: held.modelSwitch ?? {}, kept: this.kept };
          await writeWhole(fs, `${this.root}/${file}`, `${JSON.stringify(value, null, 2)}\n`).catch((error: unknown) => { for (const key of keys) this.dirty.add(key); throw error; });
          for (const key of keys) this.unreadable.delete(key);
        }
        const rename = fs.rename, moving = rename === undefined ? [] : [...(this.oldFiles.get(file) ?? [])]; // with no rename they stay where they are, older than the new file, which then wins every load
        for (const old of moving) { // one that failed stays listed, moved at the next flush; a copy moved there earlier keeps a free name, the newest the plain one
          const [from, to] = [`${this.root}/${old}`, `${this.root}/${LEGACY_DIR}/${old}`];
          if ((await fs.exists(from)) && (await fs.exists(to))) await rename!(to, await freeName(fs, `${this.root}/${LEGACY_DIR}`, old));
          await rename!(from, to).catch((error: unknown) => { if (!absent(error)) throw Object.assign(new Error(`moving ${old}: ${message(error)}`), { file: old }); });
          this.oldFiles.set(file, this.oldFiles.get(file)!.filter((o) => o !== old));
        }
        if (moving.length > 0) this.oldFiles.delete(file);
        if (moving.some((old) => old.startsWith('data/'))) await tryRemove(fs, `${this.root}/data`); // the old layout's folder once empty; one still holding a file stays
      } catch (error) {
        problems.push({ file: (error as { file?: string }).file ?? file, error: message(error) });
      }
    }
    return problems;
  }
}

/**
 * A party's files and its held frontier from them; with no frontier file yet, the previous build's remembered orders (`kept`,
 * read only then; orders.ts `keptOrders`) become its first numbered orders, due to be written. A folder in the old layout is
 * moved to the new one here, at its first load: the new files written whole, the old ones moved to `LEGACY_DIR` only after (`flush`), so a
 * failure between leaves the old ones to be read again at the next load. `migrated`: the old files found newer than the new
 * file holding their keys, whose values won; `unsaved`: what the move could not write or move yet, due again at the next flush.
 */
export async function loadParty(fs: Fs, root: string, kept: () => Promise<readonly string[]>): Promise<{ files: PartyFiles; held: Held; problems: FileProblem[]; migrated: string[]; unsaved: FileProblem[] }> {
  const files = new PartyFiles(root);
  const { held, problems, migrated } = await files.load(fs);
  const orders = files.ordersAbsent ? await kept() : [];
  if (orders.length > 0) (held.lists.orders = listApply('orders', held.lists.orders, { add: [...orders] }, held.rounds).list), files.changed('orders');
  const unsaved = files.migrating ? await files.flush(fs, held) : [];
  return { files, held, problems, migrated, unsaved };
}

/** The result's line for a party with no files (HOME unknown, or its folder could not be named): nothing it sends reaches the disk. */
export const NO_FOLDER = 'Not saved to disk: this run has no folder for your frontier; it is held in memory only, and a restart begins it again.';

/** The result's line for a file not written: the list, text or storage entry it keeps, and the error with the whole path of a list's, text's or history file taken out (the model is not shown where they live); a storage file's path keeps its place in the party's folder. */
export function notSaved(problem: FileProblem, root: string): string {
  const name = problem.file.replace(/^(data|history)\//, '').replace(/\.jsonl?$/, '');
  const what = problem.file.startsWith('history/storage/') ? `the earlier value of ${name.replace(/^storage\//, '')}` : problem.file.startsWith('history/') ? `what left ${name}` : problem.file === FRONTIER_FILE ? 'your frontier' : problem.file === STATE_FILE ? "the plugin's state for you" : name;
  const inFolder = problem.error.split(root);
  const error = problem.file.startsWith(`${STORAGE_DIR}/`) ? inFolder.join('…') : inFolder.map((part, i) => (i === 0 ? part : part.replace(/^[^\s'"`:,;)]*/, ''))).join('…');
  return `Not saved to disk yet: ${what} (${error}); it is held and saved again at your next call.`;
}
