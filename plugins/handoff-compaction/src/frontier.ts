// The handoff_compaction call as read: what the model sent (its schema in frontier-schema.ts), how a call changes the
// frontier the plugin holds (lists.ts), and what the result says. A call is never refused: whatever cannot be read is one note.

import { joinRanges, parseLineRanges, sliceLines, type Range } from '../core/ranges';
import { k, andList } from './nudge';
import { goalNotes } from './goals-text';
import type { WakeFile } from './wake';
import { frontierApply, isObject, kind, LISTS, type ListName } from '../core/frontier';
import { readPatch } from '../core/patch';
import { closedLine, placedLine } from '../core/words';
import { LOAD_FILE_MAX_LINES } from '../core/limits';
import { leaving, listOutcome, missingOf, PLACE_WORDS, textApply, TEXTS, WORDS, type Held, type Left, type ListCount, type TextName } from './lists';
import { objectiveChange } from './goals';
import { repairJson, unparsedCall } from './repair';
import { callWaits } from './decide';
import { keepNamesOf, type KeepName } from './carry';

// Format caps: design budgets on what the model may send, never a measured size.
/** A load file's `why`: one line saying what it is for; a longer one is cut to it. */
export const WHY_MAX_CHARS = 200;

/** One file the model asked to carry into the wake: its path, absolute or resolved against the session's directory; `lines` and `why` the model's own text, `why` cut to WHY_MAX_CHARS. */
export type LoadFile = { path: string; lines?: string; why?: string };

/** A call as read: its changes and each older field's as sent, the storage change, the load files, and one note per argument skipped or read another way. */
export type ParsedCall = {
  /** The call's `changes`, the frontier's changes as plain lines (core/patch.ts `readPatch`), read by `applyCall` against the held frontier; absent when the call sent none. `texts`, `lists` and `places` hold the fields a call had before it, one a list, which an open chat or a transcript still holds. */
  changes?: string;
  texts: Partial<Record<TextName, unknown>>;
  lists: Partial<Record<ListName, unknown>>;
  /** Items the call sent outside its lists that join one: an unknown field's text joins findings, a `standing_orders` entry joins orders. */
  extra: Partial<Record<ListName, string[]>>;
  storage?: unknown;
  /** The call's `places` as sent (core/frontier.ts `placesApply`). */
  places?: unknown;
  /** The call's `rewrite` as read (`flagOf`): the whole frontier sent anew (frontier-rewrite.ts); absent when the call sent none or no flag. */
  rewrite?: boolean;
  /** The call's `now` as read (`flagOf`): the user asked to compact now, so it compacts at any size; absent when the call sent none or no flag. */
  now?: boolean;
  /** Absent when the call sent no `load_files`: the earlier call's stay. */
  loadFiles?: LoadFile[];
  /** The place in the call's `load_files` of each entry of `loadFiles`, so a note on one names the entry the model sent. */
  loadAt: number[];
  notes: string[];
  /** The fields that arrived as text whose JSON was broken and was repaired; absent when none. */
  broken?: string[];
  /** The call's last argument is one of `broken`, or its whole input arrived unparsed and its text reads as cut (`parseCall`): the model's markup may have closed the call there, so what it meant to send after it never arrived (`callWaits`). A broken field with an argument after it ended nothing; absent then. */
  endedBroken?: true;
  /** The call's `model` as sent, read by the adapter's model switch (model-switch.ts `switchAsk`); absent when the call sent none. */
  model?: unknown;
  /** The call's `cache_1h` as read (`flagOf`), read by the adapter for main's prompt-cache length (cache-ttl.ts `cacheAsk`); absent when the call sent none or no flag. */
  cache1h?: boolean;
  /** The call's `reply` as sent, byte for byte, when it is a text that is not blank: the party's final message of its turn, which the plugin delivers by answering its next request (decide.ts `replyStep`); absent otherwise. */
  reply?: string;
  keepSkills?: KeepName[]; // its keep_skills names as read (carry.ts `keepNamesOf`), for `keepOutcome`; absent when the call sent none
  /** The call's `objective` as sent, an older field no schema names now, taken as a goals change (goals.ts `objectiveChange`); absent when the call sent none. */
  objective?: unknown;
};

/** Fields an older call shape held: each read one way or ignored, with a note. A field a list, `next` and `places`, the shape before `changes`, are read without one. */
const OLD_FIELDS = ['standing_orders', 'lifted', 'drop_files', 'drop_skills', 'reply_next'];
const FIELDS: string[] = ['changes', ...TEXTS, ...LISTS, 'places', 'storage', 'load_files'];
const KEEP_FIELD = 'keep_skills'; // a schema field FIELDS_ARE never names, like model and reply, read in `parseCall`'s loop
const JSON_FIELDS = [...LISTS, 'places', 'storage', 'load_files', KEEP_FIELD, ...OLD_FIELDS] as string[];
const FIELDS_ARE = 'The fields are changes, storage and load_files.';
/** A value that holds nothing to keep: null, a blank text, an empty array or object. */
const hollow = (v: unknown): boolean => v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0) || (isObject(v) && Object.keys(v).length === 0);
/** A flag field as read: a boolean as sent, the text of one read as it with a note, any other value `fallback` with a note (none: ignored). */
const flagOf = (field: string, v: unknown, fallback?: boolean): { on?: boolean; note?: string } => {
  const text = typeof v === 'string' ? v.trim().toLowerCase() : undefined;
  if (typeof v === 'boolean') return { on: v };
  if (text === 'true' || text === 'false') return { on: text === 'true', note: `${field} arrived as the text "${v as string}": read as ${text}.` };
  return { ...(fallback !== undefined ? { on: fallback } : {}), note: `${field} must be true or false; got ${kind(v)}: ${fallback === undefined ? 'ignored' : `read as ${String(fallback)}`}.` };
};
/** Whether `p` is absolute, POSIX or Windows. */
export const isAbsolutePath = (p: string): boolean => /^(\/|[A-Za-z]:[\\/]|\\\\)/.test(p);
/** `path` in `dir`: the session's directory, its trailing separators and the path's leading `./` dropped. */
const inDir = (dir: string, path: string): string => `${dir.replace(/[\\/]+$/, '')}/${path.replace(/^(\.[\\/])+/, '')}`;

const FOLD = /<\/(\w+)>\s*<parameter name="(\w+)">/g;

/**
 * A text whose value holds its own closing tag and then `<parameter name="other">`: the model's call markup closed it
 * early and folded the parameters after it into its text. Each folded one is taken back out as its own field (a list,
 * places, storage or load_files one parsed as JSON, a list one that is no JSON kept as text), one note each. One that cannot be
 * (no field, one the call also sent, or a places, storage or load_files one that is not JSON) stays where it arrived, under its name.
 * `last`: the parameter taken out of the end of the input's last argument, the one the model wrote last (`ParsedCall.endedBroken`).
 */
function unfold(input: Record<string, unknown>): { fields: Record<string, unknown>; notes: string[]; last?: string } {
  const fields = { ...input }, end = Object.keys(input).at(-1);
  const notes: string[] = [];
  let last: string | undefined; // the input's last argument, when its text ends on a parameter taken out: the one the model wrote last
  const known = [...FIELDS, ...OLD_FIELDS, KEEP_FIELD, 'reply', 'rewrite', 'now'];
  for (const key of known) {
    const value = fields[key];
    if (typeof value !== 'string') continue;
    const parts = value.split(FOLD);
    if (parts.length < 4 || parts[1] !== key) continue;
    const kept = [parts[0]];
    for (let i = 1; i + 2 < parts.length; i += 3) {
      const name = parts[i + 1] ?? '';
      const segment = parts[i + 2] ?? '';
      const text = i + 3 < parts.length ? segment : segment.replace(new RegExp(`</${name}>\\s*$`), '');
      const at = `${name} arrived inside ${key}, after "</${key}>"`;
      const taken = `${at}: your call's markup closed ${key} early; taken back out as its own field.`;
      const keep = (why: string): void => void (kept.push(`[${name}, as it arrived inside ${key}]\n${text}`), notes.push(`${at}, but ${why}: kept in ${key} as it arrived.`));
      const take = (value: unknown): void => void ((fields[name] = value), notes.push(taken), key === end && (last = i + 3 < parts.length ? undefined : name));
      if (!known.includes(name)) keep(`${name} is no field`);
      else if (input[name] !== undefined) keep(`the call also sent ${name}`);
      else if (!JSON_FIELDS.includes(name)) take(text);
      else {
        try {
          take(JSON.parse(text));
        } catch (err) {
          if ((LISTS as readonly string[]).includes(name)) take(text);
          else keep(`it is not JSON (${(err as Error).message})`);
        }
      }
    }
    fields[key] = kept.join('\n\n');
  }
  return { fields, notes, ...(last === undefined ? {} : { last }) };
}

const OPS = ['add', 'remove', 'edit'];

/** What an argument's text holds when it is JSON: as it stands, or repaired (repair.ts) with the arguments found written after it in `beside`; undefined for a plain text. */
function jsonOf(key: string, text: string, list: boolean): { own: unknown; beside: Record<string, unknown>; repaired: boolean } | undefined {
  const json = /^\s*[[{]/.test(text);
  if (!json && !list) return undefined; // a list's text may be its operations written bare (`add: [...]`), which the repair reads
  if (json) {
    try {
      return { own: JSON.parse(text), beside: {}, repaired: false };
    } catch {
      // broken JSON: repaired below
    }
  }
  const fixed = repairJson(key, text);
  return fixed === undefined ? undefined : { ...fixed, repaired: true };
}

/**
 * A list, places, storage, load_files or keep_skills value that arrived as the text of its own JSON is read as that JSON, with one note; one
 * whose JSON is broken is repaired first (repair.ts). The text may also hold the fields the model wrote with it: inside a
 * list's object beside its operations (`{"add": [...], "remaining": {...}}`), or after a value closed early
 * (`{"add": [...]},"done": {...}}`); each is taken out as its own field. A list sent as an object holding such fields
 * beside its operations, as a call one closer short nests the arguments written after the list, gives them up the same
 * way, and its name joins `hosts`. A list's text that is an empty array or object
 * changes nothing and is read as not sent. A text that is no JSON, or a value holding a key that
 * is neither an operation nor a field the call left out, stays as it arrived, for lists.ts to read.
 */
function unstring(fields: Record<string, unknown>, notes: string[], broken: string[], hosts: string[]): void {
  const pending: string[] = [...LISTS, 'places', 'storage', 'load_files', KEEP_FIELD];
  for (let key = pending.shift(); key !== undefined; key = pending.shift()) {
    const value = fields[key];
    const list = (LISTS as readonly string[]).includes(key);
    const text = typeof value === 'string';
    if (!text && !(list && isObject(value))) continue;
    const found = text ? jsonOf(key, value, list) : { own: value, beside: {}, repaired: false };
    if (found === undefined) continue; // no JSON: a plain text, read as one
    const read = found.own;
    const inside = list && isObject(read) ? Object.keys(read).filter((k) => !OPS.includes(k)) : [];
    const others: Record<string, unknown> = { ...found.beside, ...Object.fromEntries(inside.map((k) => [k, (read as Record<string, unknown>)[k]])) };
    const names = Object.keys(others);
    if (!text && names.length === 0) continue; // a list's object holding its operations alone: as sent
    if (names.some((k) => k === key || !FIELDS.includes(k) || fields[k] !== undefined)) continue;
    let mine: unknown; // stays undefined when the text held only other fields
    if (!list) {
      if (key === 'storage' || key === 'places' ? !isObject(read) : !Array.isArray(read)) continue; // load_files and keep_skills: an array
      mine = read;
    } else if (Array.isArray(read)) {
      if (!read.every((entry) => typeof entry === 'string' || isObject(entry))) continue;
      if (read.length > 0) mine = read; // an empty array changes nothing: as if not sent
    } else if (isObject(read)) {
      const ops = Object.keys(read).filter((k) => OPS.includes(k));
      if (ops.length > 0) mine = Object.fromEntries(ops.map((k) => [k, read[k]])); // an empty object changes nothing: as if not sent
    } else continue;
    if (mine === undefined) delete fields[key];
    else fields[key] = mine;
    for (const k of names) (fields[k] = others[k]), pending.push(k);
    if (names.length > 0) hosts.push(key);
    if (found.repaired) broken.push(key);
    const taken = `taken out as ${names.length === 1 ? 'its own field' : 'their own fields'}`;
    const whole = found.repaired ? `${key} arrived as text whose JSON was broken: repaired and read, this result's lines show what it changed` : `${key} arrived as the text of its JSON: read as JSON`;
    notes.push(text ? `${whole}${names.length === 0 ? '' : `, and ${andList(names)} inside it ${taken}`}.` : `${andList(names)} arrived inside ${key}, beside its operations: ${taken}.`);
  }
}

/** The `changes` a call sent: a text, or the text its JSON holds; anything else is one note. */
function changesOf(sent: unknown, notes: string[]): string | undefined {
  if (typeof sent !== 'string') return void notes.push(`changes must be a text; got ${kind(sent)}: nothing changed.`);
  if (!/^\s*"[^]*"\s*$/.test(sent)) return sent;
  try {
    return JSON.parse(sent) as string;
  } catch {
    return sent; // a text that opens and ends with a quote of its own
  }
}

/** A line of `changes` that begins a change or a heading, as core/patch.ts reads them; a number the text ended inside of too. */
const BEGINS = /^(?:#|\+|next\s*[:=]|-\s*(?:\[?\d|$)|\[(?:\d|$))/i;
/**
 * `changes` that ended inside its text, without the change it ended inside of where half of it would do harm: a half
 * heading, number or place names another one, and half a text in a held item's place loses the rest of it. A new item
 * and a next keep what arrived, and so does a numbered item of a `rewrite`, which is a new one.
 */
function beforeCut(changes: string, rewrite: boolean): string {
  const lines = changes.split('\n'), last = lines.at(-1)!, at = lines.findLastIndex((line) => BEGINS.test(line)), begun = lines[at] ?? '';
  if (last.trim() === '') return changes;
  if (begun.startsWith('[') && !(rewrite && begun.includes(']'))) return lines.slice(0, at).join('\n');
  return at < 0 || /^[#-]/.test(begun) || /^\+\s*(?:(?:before|after)\b[^:]*)?$/i.test(last) ? lines.slice(0, -1).join('\n') : changes;
}

/**
 * Reads the model's tool input; nothing is refused. `changes` is passed on as its text, an older call's text and list changes as sent, for lists.ts to read
 * leniently, after a value sent as the text of its JSON is read as JSON (`unstring`). An unknown field's text joins findings under its name, one that holds nothing is ignored; `standing_orders` entries join orders as adds;
 * `lifted` is answered by a note; drop_files, drop_skills, reply_next (the reply now travels as `reply`) and a load file's `later` are ignored;
 * each with one note. keep_skills is read leniently (carry.ts `keepNamesOf`). A load file's relative path is resolved against `cwd`, the session's directory, when known.
 * `$.fs.stat` checks (V12-V15) are the adapter's, through `loadFileNote`. A whole input that arrived unparsed
 * (repair.ts `unparsedCall`) is read from its repaired text like any call, with one note; one no repair reads joins findings whole.
 * Its text reads as cut, and the call waits (`endedBroken`), unless the text closed its own object or its end is one
 * closer short and its last argument held a field written after its operations: there the model dropped that list's
 * closer and wrote on, so nothing after it is missing.
 */
export function parseCall(input: unknown, cwd?: string): ParsedCall {
  const whole = unparsedCall(input), sent = whole === undefined ? (isObject(input) ? input : {}) : whole.read?.args ?? {};
  const { fields, notes, last: folded } = unfold(sent), broken: string[] = [], hosts: string[] = [];
  if (whole?.read !== undefined) notes.unshift(`This call's arguments arrived as JSON that did not parse: repaired and read, this result's lines show what they changed.`);
  unstring(fields, notes, broken, hosts);
  const call: ParsedCall = { texts: {}, lists: {}, extra: {}, loadAt: [], notes };
  if (broken.length > 0) call.broken = broken;
  const last = folded ?? Object.keys(sent).at(-1); // the arguments as the model wrote them, in its order: `fields` also holds what was taken out of a text
  const cut = whole !== undefined && !(whole.read !== undefined && (whole.read.open === 0 || (whole.read.open === 1 && last !== undefined && hosts.includes(last))));
  if (cut || (last !== undefined && broken.includes(last))) call.endedBroken = true;
  if (fields.changes !== undefined) call.changes = changesOf(fields.changes, notes);
  if (call.changes !== undefined && cut && last === 'changes' && whole.read?.inText === true) call.changes = beforeCut(call.changes, flagOf('rewrite', fields.rewrite).on === true);
  for (const name of TEXTS) if (fields[name] !== undefined) call.texts[name] = fields[name];
  for (const name of LISTS) if (fields[name] !== undefined) call.lists[name] = fields[name];
  if (fields.storage !== undefined) call.storage = fields.storage;
  if (fields.places !== undefined) call.places = fields.places;
  const join = (name: ListName, text: string): void => void (call.extra[name] ??= []).push(text);
  if (whole !== undefined && whole.read === undefined) (join('findings', `[this call's arguments, as they arrived]\n${whole.raw}`), notes.push(`This call's arguments arrived as JSON no repair could read: kept whole as one finding. Send them again.`));
  for (const key of Object.keys(fields)) {
    if (FIELDS.includes(key)) continue;
    const value = fields[key];
    if (key === 'objective') { if (!(cut && last === key)) call.objective = value; else notes.push(goalNotes.objective('it arrived cut off where the call ended, ignored')); } // the older text goals replaced: taken by applyCall, never a finding; one the call ended inside is never taken, as its end may be missing
    else if (key === 'model') call.model = value; // main's model switch (model-switch.ts): a schema field FIELDS_ARE never names, so no note invites it
    else if (key === KEEP_FIELD) call.keepSkills = keepNamesOf(value, notes);
    else if (key === 'cache_1h') { const flag = flagOf(key, value); if (flag.on !== undefined) call.cache1h = flag.on; if (flag.note !== undefined) notes.push(flag.note); } // like model, a schema field FIELDS_ARE never names
    else if (key === 'rewrite') { const flag = flagOf(key, value); if (flag.on !== undefined) call.rewrite = flag.on; if (flag.note !== undefined) notes.push(flag.note); } // like model, a schema field FIELDS_ARE never names
    else if (key === 'now') { const flag = flagOf(key, value); if (flag.on !== undefined) call.now = flag.on; if (flag.note !== undefined) notes.push(flag.note); }
    else if (key === 'reply') { if (typeof value === 'string' && value.trim() !== '' && !(cut && last === key)) call.reply = value; else notes.push(`${typeof value !== 'string' ? `reply must be text; got ${kind(value)}` : value.trim() === '' ? 'reply held no text' : 'reply arrived cut off where the call ended'}: ignored, so nothing is delivered and your turn goes on.`); } // like model, a schema field FIELDS_ARE never names; a reply the call ended inside is delivered never, as its end may be missing
    else if (key === 'standing_orders') {
      const entries = Array.isArray(value) ? value : [value];
      const orders = entries.map((o) => (typeof o === 'string' ? o : isObject(o) && typeof o.order === 'string' ? o.order : '')).filter((o) => o.trim() !== '');
      for (const order of orders) join('orders', order);
      notes.push(`standing_orders is now orders: its ${orders.length} ${orders.length === 1 ? 'entry is' : 'entries are'} taken as orders.add.`);
    } else if (key === 'lifted') notes.push('lifted is no field: to lift an order, send `- ` and its number under orders in changes. Nothing lifted.');
    else if (key === 'reply_next') notes.push('reply_next is no field: pass your final message as reply, and the call delivers it and ends your turn. Ignored.');
    else if (OLD_FIELDS.includes(key)) notes.push(`${key} is no field: ignored.`);
    else if (hollow(value)) notes.push(`unknown field "${key}" held nothing: ignored. ${FIELDS_ARE}`);
    else {
      join('findings', `[${key}, an argument handoff_compaction does not take]\n${typeof value === 'string' ? value : JSON.stringify(value)}`);
      notes.push(`unknown field "${key}" added to findings. ${FIELDS_ARE}`);
    }
  }
  /** A path as sent, or resolved against `cwd`; a relative one is named in `notes` under `at`. */
  const resolve = (at: string, sent: string): string => {
    if (isAbsolutePath(sent)) return sent;
    if (cwd === undefined) return (notes.push(`${at} "${sent}" is relative and the session's directory is unknown: carried as given.`), sent);
    const path = inDir(cwd, sent);
    return (notes.push(`${at} "${sent}" is relative: carried as ${path}, in the session's directory.`), path);
  };
  const files = fields.load_files;
  if (files !== undefined && !Array.isArray(files)) notes.push('load_files must be an array of {path, lines?, why}: none carried.');
  else if (files !== undefined) {
    call.loadFiles = [];
    for (const [i, entry] of files.entries()) {
      const { path: sent, why, lines: ranges, later } = isObject(entry) ? entry : ({} as Record<string, unknown>);
      if (typeof sent !== 'string' || sent.trim() === '') {
        notes.push(`load_files[${i}].path must be a non-blank string; got ${kind(sent)}: skipped.`);
        continue;
      }
      const path = resolve(`load_files[${i}].path`, sent);
      const file: LoadFile = { path };
      if (later !== undefined) notes.push(`load_files[${i}].later is no field: ${path} is carried.`);
      if (ranges !== undefined && (typeof ranges !== 'string' || parseLineRanges(ranges) === undefined)) notes.push(`load_files[${i}].lines "${String(ranges)}" is not a range like "10-40" or "1-60,160-185": ${path} carried from line 1.`);
      else if (ranges !== undefined) file.lines = ranges as string;
      if (why !== undefined && typeof why !== 'string') notes.push(`load_files[${i}].why must be a string; got ${kind(why)}: ${path} carried without it.`);
      else if (why !== undefined && why.length > WHY_MAX_CHARS) (file.why = why.slice(0, WHY_MAX_CHARS)), notes.push(`load_files[${i}].why is ${why.length} characters, over ${WHY_MAX_CHARS}: cut to its first ${WHY_MAX_CHARS}.`);
      else if (why !== undefined && why.trim() !== '') file.why = why;
      call.loadFiles.push(file), call.loadAt.push(i);
    }
  }
  return call;
}

/** What one call did to the held frontier: the frontier after it, the result's lines and notes, each list and text changed with the values that left (for disk.ts), each list's counts, what it still lacks (lists.ts `missingOf`), whether it replaced the whole frontier and the storage change to apply (storage.ts `storageApply`): the call's own. */
export type Applied = { held: Held; lines: string[]; notes: string[]; changed: { key: ListName | TextName | 'places'; left: Left[] | string[] }[]; counts: Partial<Record<ListName, ListCount>>; missing: string[]; rewrote: boolean; storage?: unknown };

/** Applies a call's `changes` to `held` (core/patch.ts `readPatch`, core/frontier.ts `frontierApply`, a rewrite too). An older field of a list, places or next stands where `changes` says nothing of it; a list both change takes the field after it, as it does an item joined from outside its list (`extra`). Each item added takes `now`, the adapter's clock, as its `added` (ISO 8601 UTC). Storage is storage.ts's. */
export function applyCall(held: Held, call: ParsedCall, now?: number): Applied {
  const objective = call.objective === undefined ? undefined : objectiveChange(held, call.objective, call.rewrite);
  const before = { lists: held.lists, places: held.places ?? {}, next: held.next }, patch = call.changes === undefined ? undefined : readPatch(call.changes, before, call.rewrite);
  const sent = { ...call.lists, ...patch?.lists }, sentNext = patch?.next ?? call.texts.next;
  const more = [...(objective?.change === undefined ? [] : [{ list: 'goals' as const, change: objective.change }]), ...LISTS.flatMap((list) => [...(patch?.lists[list] === undefined || call.lists[list] === undefined ? [] : [{ list, change: call.lists[list] }]), ...(call.extra[list] === undefined ? [] : [{ list, change: { add: call.extra[list] } }])])];
  const { frontier, changes, skipped, notes, rewrote } = frontierApply(
    before,
    { lists: sent, more, named: patch?.named, places: patch?.places ?? call.places, next: sentNext },
    { round: held.rounds, addedAt: now === undefined ? undefined : new Date(now).toISOString(), words: WORDS, placeWords: PLACE_WORDS, rewrite: call.rewrite, cut: call.endedBroken },
  );
  const next = textApply('next', frontier.next, sentNext), { places: _held, next: _old, ...rest } = held;
  const out: Applied = { held: { ...rest, lists: frontier.lists, ...(Object.keys(frontier.places).length > 0 ? { places: frontier.places } : {}), ...(next.text === undefined ? {} : { next: next.text }) }, lines: [], notes: [...call.notes, ...(patch?.notes ?? []), ...(objective === undefined ? [] : [objective.note]), ...notes, ...next.notes], changed: [], counts: {}, missing: [], rewrote, storage: call.storage };
  const lists = changes.filter((c) => c.list !== 'places'), closed = lists.filter((c) => c.op === 'close'), placed = changes.filter((c) => c.list === 'places');
  for (const name of LISTS) {
    const own = lists.filter((c) => c.list === name && c.op !== 'close'), again = skipped.filter((s) => s.list === name).map((s) => s.id);
    if (own.length + again.length === 0 && sent[name] === undefined) continue;
    const { lines, left, count } = listOutcome(name, own, again);
    out.lines.push(...lines), (out.counts[name] = count);
    if (own.length > 0) out.changed.push({ key: name, left });
  }
  if (closed.length > 0) (out.lines.push(...closed.map((c) => closedLine(c.id, c.old!.text, c.result!))), out.changed.push({ key: 'goals', left: closed.map((c) => leaving(c.old!, 'closed')) }, { key: 'done', left: [] }));
  if (placed.length > 0) {
    const removed = placed.filter((c) => c.op === 'remove').length;
    out.lines.push(placedLine(placed.length - removed, removed)), out.changed.push({ key: 'places', left: [] });
  }
  out.lines.push(...next.lines);
  if (next.text !== held.next) out.changed.push({ key: 'next', left: held.next === undefined ? [] : [held.next] });
  out.missing = missingOf(out.held);
  return out;
}

/** What the adapter learned from `$.fs.stat(path)` on one load file: its stat, or `absent` (ENOENT), or the error text of any other throw. */
export type FileCheck = { kind: 'file' | 'dir' | 'other'; size: number } | { absent: true } | { error: string };

/** V12-V15: the note for one load file that is skipped (`index` is its place in `load_files`, from 0), or undefined when it can be carried. */
export function loadFileNote(index: number, path: string, check: FileCheck): string | undefined {
  const at = `load_files[${index}] ${path}`;
  if ('error' in check) return `${at} could not be checked: ${check.error}: skipped.`;
  if ('absent' in check) return `${at}: no such file: skipped.`;
  if (check.kind !== 'file') return `${at} is not a regular file: skipped.`;
  return undefined;
}

/** `tokens`: the party's last reading, absent when it has none; it picks the sentence and is never printed, being a step behind the call. `missing`: the texts the frontier still lacks, which its wake names. `endedBroken`: the call ended at a field whose broken JSON was repaired (`ParsedCall.endedBroken`). `reply`: the call passed a reply (`ParsedCall.reply`), which the party's next request delivers as its final message: a line saying so follows the sentences. `compacts`: parties.ts `Parties.compacts` for the call; true when absent. */
export type ReceiptInput =
  | { party: 'main'; files: number; tokens?: number; askPoint?: number; replaced?: boolean; missing?: readonly string[]; endedBroken?: boolean; compacts?: boolean; from?: number; reply?: boolean }
  | { party: 'subagent'; files: number; tokens?: number; askPoint: number; replaced?: boolean; missing?: readonly string[]; endedBroken?: boolean; compacts?: boolean; from?: number; reply?: boolean };

/** The line a call with `reply` adds to its receipt: the reply ends the party's turn as its final message. */
const REPLY_LINE = {
  main: 'Your reply is delivered word for word as your final message to the user, and your turn ends with it: write nothing after this call.',
  subagent: 'Your message is delivered word for word as your final message to your parent, and your run ends with it: write nothing after this call.',
} as const;

/** The result's last sentences (`installSentences`), and for a call with `reply` the line saying the reply ends the turn. */
export const receipt = (input: ReceiptInput): string => `${installSentences(input)}${input.reply === true ? `\n${REPLY_LINE[input.party]}` : ''}`;

/** Whether the call compacts, when the frontier then installs, true to the party's door (a sub-agent's only door is Claude Code's ask) and one request later for a call that waits (`callWaits`), and what it lacks; a call with `reply` sends nothing after it, so its sentences ask for nothing more. */
function installSentences(input: ReceiptInput): string {
  const missing = input.missing ?? [], endedBroken = input.endedBroken === true, waits = callWaits(missing, endedBroken), reply = input.reply === true, them = missing.length === 1 ? 'it' : 'them';
  const replaced = input.replaced ? ' This call applied on top of your earlier one since the last wake.' : '';
  const held = `${input.files === 0 ? '' : ` with ${input.files} ${input.files === 1 ? 'file' : 'files'} to load`}${missing.length === 0 ? '' : `, without ${andList(missing)}: ${reply ? '' : `send ${them} before it installs, or `}the wake names ${them} missing`}.`;
  const from = input.from === undefined ? 'a larger size' : k(input.from);
  const at = input.tokens === undefined ? 'at a size not measured since its last compaction' : k(input.tokens) === from ? 'just under that' : `at ${k(input.tokens)}`; // rounded alike, the two sizes would read as reached
  if (input.compacts === false) return `Frontier updated${held} Nothing compacts: a call compacts from ${from} and your context is ${at}.${reply ? '' : ' Carry on; a handoff-compaction notice asks for the call once it has grown enough.'}${replaced}`;
  const stored = `Frontier stored${held}${!endedBroken ? '' : reply ? ' A broken field can end a call early: the lines above show what was stored.' : ' A broken field can end a call early: if the lines above lack something you meant to send, send it before it installs.'}`;
  const behind = 'The newest messages after this call that fit are kept verbatim behind it, the rest named as not carried';
  if (reply) return `${stored} It installs at Claude Code's compaction ask before your ${input.party === 'main' ? 'reply is delivered, or when the turn ends if no ask comes first' : 'message is delivered, or at its next ask if a later message resumes you'}. ${behind}.${replaced}`;
  if (input.party === 'main' && input.tokens !== undefined && input.askPoint !== undefined && input.tokens >= input.askPoint) return `${stored} It installs ${waits ? 'after' : 'before'} your next request, inside this turn: what you have read is gone then, and the rest of the turn, your reply to the user included, is written from the frontier. ${behind}.${replaced}`;
  if (input.party === 'main') return `${stored} It installs at the end of this turn, or at Claude Code's ${waits ? 'second compaction ask from here if that' : 'next compaction ask if one'} comes first. ${behind}, so finish the step in hand; you need not stop.${replaced}`;
  if (input.tokens !== undefined && input.tokens >= input.askPoint) return `${stored} It installs ${waits ? 'after your next request' : "at Claude Code's next compaction ask, before your next request"}. ${behind}.${replaced}`;
  return `${stored} Claude Code has not asked to compact you yet: it installs at Claude Code's ${waits ? 'second' : 'next'} ask, from about ${k(input.askPoint)} context. ${behind}. Carry on with your work.${replaced}`;
}

/** Keys the tool.call event carries beside the tool's arguments (`requestMeta` a hook may add, `consent` a press may carry). */
const EVENT_KEYS = new Set(['tool', 'tool_use_id', 'agentId', 'requestMeta', 'consent']);

/** The arguments of a tool call: every key of the event but its own (a key that is not a field included, so the check names it) or, when none is there, the event's `input`. */
export function toolInput(e: Record<string, unknown>): Record<string, unknown> {
  const top: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(e)) if (!EVENT_KEYS.has(key) && key !== 'input' && value !== undefined) top[key] = value;
  if (Object.keys(top).length > 0) return top;
  const nested = e.input;
  return nested !== null && typeof nested === 'object' && !Array.isArray(nested) ? (nested as Record<string, unknown>) : {};
}

/** Every handoff_compaction answer, receipt or failure, ends with this line; `logDir` is the level-log directory, where the issues file lives. */
export const EXPERIMENTAL_OPENING = 'handoff-compaction is experimental.';
export function experimental(text: string, logDir: string | undefined): string {
  const where = logDir === undefined ? 'your reply.' : `${logDir.replace(/\/+$/, '')}/issues.md; it will be taken care of later.`;
  return `${text}\n${EXPERIMENTAL_OPENING} If it gave you any trouble, append a short note of what happened to ${where}`;
}

const span = (r: Range): string => (r.from === r.to ? `${r.from}` : `${r.from}-${r.to}`);

/**
 * A file's text as `load_files` asked for it (core/ranges.ts `sliceLines`), in Claude Code's words: what lies between two
 * ranges and what the cap left out are named in the body. `shown` is the ranges that loaded, clipped to the file and the
 * cap ('' for a whole file, given as it is). A range past the file's end, or clipped by it, is a `problem`, and so is a
 * slice of blank lines only: a slice of nothing never reaches the wake as a Load block that says nothing. With
 * `maxChars`, a body past it is cut there and says so. `maxLines` is the cap in place of LOAD_FILE_MAX_LINES, for a
 * caller with a budget of its own (brief-files.ts).
 */
export function sliceFile(path: string, text: string, ranges: readonly Range[] | undefined, maxChars?: number, maxLines: number = LOAD_FILE_MAX_LINES): { body: string; shown: string; problem?: string } | { problem: string } {
  const slice = sliceLines(text, ranges, maxLines);
  if ('problem' in slice) return slice;
  const { lines, shown, past, short, left, next } = slice;
  const capped = (body: string): string => (maxChars === undefined || body.length <= maxChars ? body : `${body.slice(0, maxChars)}\n[cut at ${maxChars} characters: Read ${path} for the rest]`);
  if (ranges === undefined && left === 0) return { body: capped(text), shown: '' };
  const problems = [
    ...short.map((r) => `lines ${span(r)}: the file ends at line ${lines.length}`),
    ...past.map((r) => `lines ${span(r)}: past the end of the file, which has ${lines.length} ${lines.length === 1 ? 'line' : 'lines'}`),
  ];
  const loaded = shown.map(span).join(',');
  if (shown.length > 0 && !shown.some((r) => lines.slice(r.from - 1, r.to).some((line) => line.trim() !== ''))) problems.push(`lines ${loaded}: only blank lines`);
  else if (shown.length > 0) {
    const body = joinRanges(slice, (between) => `[lines ${span(between)} not loaded]`);
    return { body: capped(left > 0 ? `${body}\n[${left} more lines not carried: Read ${path} from line ${next}]` : body), shown: loaded, ...(problems.length > 0 ? { problem: problems.join('; ') } : {}) };
  }
  return { problem: problems.join('; ') };
}


/** Each load file read now through `read` (`$.fs.read`), whole or by its lines, cut at `maxChars` when given; one that cannot be read is carried as its problem. */
export async function readLoadFiles(read: (path: string) => Promise<string>, files: readonly LoadFile[], maxChars?: number): Promise<WakeFile[]> {
  return Promise.all(files.map(async (file): Promise<WakeFile> => {
    try {
      const sliced = sliceFile(file.path, await read(file.path), file.lines === undefined ? undefined : parseLineRanges(file.lines), maxChars);
      return 'body' in sliced ? { ...file, ...(sliced.shown ? { lines: sliced.shown } : {}), content: sliced.body } : { ...file, problem: sliced.problem };
    } catch (error) {
      return { ...file, problem: error instanceof Error ? error.message : String(error) };
    }
  }));
}
