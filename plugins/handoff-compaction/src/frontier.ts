// The handoff_compaction call as read: what the model sent (its schema in frontier-schema.ts), how a call changes the
// frontier the plugin holds (core/patch.ts), and what the result says. A call is never refused: whatever cannot be read is one note.

import { changesOf, type Change } from '../core/frontier';
import { LOAD_FILE_MAX_LINES } from '../core/limits';
import { applyPatch } from '../core/patch';
import { joinRanges, parseLineRanges, sliceLines, type Range } from '../core/ranges';
import { resultLines } from '../core/result';
import { isObject, kind } from '../core/values';
import { nextKeptLine } from '../core/words';
import { keepNamesOf, type KeepName } from './carry';
import { callWaits } from './decide';
import { leftOf, type Left } from '../core/left';
import { missingOf, type Held } from './lists';
import { andList, k } from './nudge';
import { repairJson, unparsedCall } from './repair';
import type { WakeFile } from './wake';

// Format caps: design budgets on what the model may send, never a measured size.
/** A load file's `why`: one line saying what it is for; a longer one is cut to it. */
export const WHY_MAX_CHARS = 200;

/** One file the model asked to carry into the wake: its path, absolute or resolved against the session's directory; `lines` and `why` the model's own text, `why` cut to WHY_MAX_CHARS. */
export type LoadFile = { path: string; lines?: string; why?: string };

/** A call as read: each field it sent that could be read, and one note per argument skipped or read another way. */
export type ParsedCall = {
  /** The frontier's changes as plain lines (core/patch.ts `applyPatch`), read by `applyCall` against the held frontier. */
  changes?: string;
  storage?: unknown;
  /** The whole frontier sent anew (`flagOf`). */
  rewrite?: boolean;
  /** The user asked to compact now, so the call compacts at any size. */
  now?: boolean;
  /** Absent when the call sent no `load_files`: the earlier call's stay. */
  loadFiles?: LoadFile[];
  /** The place in the call's `load_files` of each entry of `loadFiles`, so a note on one names the entry the model sent. */
  loadAt: number[];
  notes: string[];
  /** Something the model meant to send may be missing: its last argument was broken JSON that was repaired, its whole input arrived unparsed and reads as cut, or it sent a field there is none of. The call then waits one request (`callWaits`). */
  endedBroken?: true;
  /** The call's `model` as sent, read by the adapter's model switch (model-switch.ts `switchAsk`). */
  model?: unknown;
  /** Read by the adapter for main's prompt-cache length (cache-ttl.ts `cacheAsk`). */
  cache1h?: boolean;
  /** The call's `reply`, byte for byte, when it is a text that is not blank: the party's final message of its turn, which the plugin delivers by answering its next request (decide.ts `replyStep`). */
  reply?: string;
  keepSkills?: KeepName[]; // its keep_skills names as read (carry.ts `keepNamesOf`), for `keepOutcome`
};

const TEXT_FIELDS = ['changes', 'reply', 'model'], FLAG_FIELDS = ['rewrite', 'now', 'cache_1h'], JSON_FIELDS = ['storage', 'load_files', 'keep_skills'];
const FIELDS: readonly string[] = [...TEXT_FIELDS, ...FLAG_FIELDS, ...JSON_FIELDS];
/** A value that holds nothing to keep: null, a blank text, an empty array or object. */
const hollow = (v: unknown): boolean => v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0) || (isObject(v) && Object.keys(v).length === 0);
/** A flag field as read: a boolean as sent, the text of one read as it with a note, any other value ignored with a note. */
const flagOf = (field: string, v: unknown, notes: string[]): boolean | undefined => {
  const text = typeof v === 'string' ? v.trim().toLowerCase() : undefined;
  if (v === undefined || typeof v === 'boolean') return v;
  if (text === 'true' || text === 'false') return (notes.push(`${field} arrived as the text "${v as string}": read as ${text}.`), text === 'true');
  return void notes.push(`${field} must be true or false; got ${kind(v)}: ignored.`);
};
/** Whether `p` is absolute, POSIX or Windows. */
export const isAbsolutePath = (p: string): boolean => /^(\/|[A-Za-z]:[\\/]|\\\\)/.test(p);
/** `path` in `dir`: the session's directory, its trailing separators and the path's leading `./` dropped. */
const inDir = (dir: string, path: string): string => `${dir.replace(/[\\/]+$/, '')}/${path.replace(/^(\.[\\/])+/, '')}`;

const FOLD = /<\/(\w+)>\s*<parameter name="(\w+)">/g;

/**
 * A text whose value holds its own closing tag and then `<parameter name="other">`: the model's call markup closed it
 * early and folded the parameters after it into its text. Each folded one is taken back out as its own field, one note
 * each. One that cannot be (no field, one the call also sent, or one that should be JSON and is not) stays where it
 * arrived, under its name. `last`: the parameter taken out of the end of the input's last argument, the one the model
 * wrote last (`ParsedCall.endedBroken`).
 */
function unfold(input: Record<string, unknown>): { fields: Record<string, unknown>; notes: string[]; last?: string } {
  const fields = { ...input }, end = Object.keys(input).at(-1);
  const notes: string[] = [];
  let last: string | undefined;
  for (const key of FIELDS) {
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
      const keep = (why: string): void => void (kept.push(`[${name}, as it arrived inside ${key}]\n${text}`), notes.push(`${at}, but ${why}: kept in ${key} as it arrived.`));
      const take = (own: unknown): void => void ((fields[name] = own), notes.push(`${at}: your call's markup closed ${key} early; taken back out as its own field.`), key === end && (last = i + 3 < parts.length ? undefined : name));
      if (!FIELDS.includes(name)) keep(`${name} is no field`);
      else if (input[name] !== undefined) keep(`the call also sent ${name}`);
      else if (!JSON_FIELDS.includes(name)) take(text);
      else {
        try {
          take(JSON.parse(text));
        } catch (err) {
          keep(`it is not JSON (${(err as Error).message})`);
        }
      }
    }
    fields[key] = kept.join('\n\n');
  }
  return { fields, notes, ...(last === undefined ? {} : { last }) };
}

/** What an argument's text holds when it is JSON: as it stands, or repaired (repair.ts) with the arguments found written after it in `beside`; undefined for a plain text. */
function jsonOf(key: string, text: string): { own: unknown; beside: Record<string, unknown>; repaired: boolean } | undefined {
  if (/^\s*[[{]/.test(text)) {
    try {
      return { own: JSON.parse(text), beside: {}, repaired: false };
    } catch {
      // broken JSON: repaired below
    }
  } else if (key !== 'storage') return undefined; // storage's text may be its operations written bare (`add: [...]`), which the repair reads
  const fixed = repairJson(key, text);
  return fixed === undefined ? undefined : { ...fixed, repaired: true };
}

/**
 * A storage, load_files or keep_skills value that arrived as the text of its own JSON is read as that JSON, with one
 * note; one whose JSON is broken is repaired first (repair.ts) and its name joins `broken`. The text may also hold the
 * fields the model wrote after a value closed early (`[...],"changes": "..."}`): each is taken out as its own field. A
 * text that is no JSON, or one holding a name that is no field the call left out, stays as it arrived.
 */
function unstring(fields: Record<string, unknown>, notes: string[], broken: string[]): void {
  const pending = [...JSON_FIELDS];
  for (let key = pending.shift(); key !== undefined; key = pending.shift()) {
    const value = fields[key], found = typeof value === 'string' ? jsonOf(key, value) : undefined;
    if (found === undefined || (key === 'storage' ? !isObject(found.own) : !Array.isArray(found.own))) continue;
    const names = Object.keys(found.beside);
    if (names.some((name) => !FIELDS.includes(name) || fields[name] !== undefined)) continue;
    fields[key] = found.own;
    for (const name of names) (fields[name] = found.beside[name]), pending.push(...(JSON_FIELDS.includes(name) ? [name] : []));
    if (found.repaired) broken.push(key);
    const whole = found.repaired ? `${key} arrived as text whose JSON was broken: repaired and read, this result's lines show what it changed` : `${key} arrived as the text of its JSON: read as JSON`;
    notes.push(`${whole}${names.length === 0 ? '' : `, and ${andList(names)} inside it taken out as ${names.length === 1 ? 'its own field' : 'their own fields'}`}.`);
  }
}

/** The `changes` a call sent: a text, or the text its JSON holds; anything else is one note. */
function changesSent(sent: unknown, notes: string[]): string | undefined {
  if (typeof sent !== 'string') return void notes.push(`changes must be a text; got ${kind(sent)}: nothing changed.`);
  if (!/^\s*"[^]*"\s*$/.test(sent)) return sent;
  try {
    return JSON.parse(sent) as string;
  } catch {
    return sent; // a text that opens and ends with a quote of its own
  }
}

/** A line that ticks or moves items or closes its thread, as core/patch.ts reads them. */
const ACTS = /^(?:(?:[-+]\s*)?(?:x(?=[\s[])|\[x\]|✓)\s*(?:\[?\d|$)|>\s*(?:\[?\d|$)|closed\s*:)/i;
/** A line of `changes` that begins a change or a heading, as core/patch.ts reads them; a number the text ended inside of too. */
const BEGINS = new RegExp(`${ACTS.source}|^(?:#|\\+|next\\s*[:=]|-\\s*(?:\\[?\\d|$)|\\[(?:\\d|$))`, 'i');
/**
 * `changes` that ended inside its text, without the change it ended inside of where half of it would do harm: a half
 * heading or number names another one, half a result ends a step or a thread on it, and half a text in a held item's
 * place loses the rest of it. A new item and a next keep what arrived, and so does a numbered item of a `rewrite`,
 * which is a new one.
 */
function beforeCut(changes: string, rewrite: boolean): string {
  const lines = changes.split('\n'), last = lines.at(-1)!, at = lines.findLastIndex((line) => BEGINS.test(line)), begun = lines[at] ?? '';
  if (last.trim() === '') return changes;
  if (ACTS.test(begun) || (begun.startsWith('[') && !(rewrite && begun.includes(']')))) return lines.slice(0, at).join('\n');
  return at < 0 || /^[#-]/.test(begun) || /^\+\s*(?:(?:before|after)\b[^:]*)?$/i.test(last) ? lines.slice(0, -1).join('\n') : changes;
}

/**
 * Reads the model's tool input; nothing is refused. `changes` is passed on as its text; storage, load_files and
 * keep_skills are read as JSON where they arrived as its text (`unstring`). A field there is none of is ignored with a
 * note, and the call waits, so what it held can still be sent in `changes`. A load file's relative path is resolved
 * against `cwd`, the session's directory, when known; its `$.fs.stat` checks (V12-V15) are the adapter's, through
 * `loadFileNote`. A whole input that arrived unparsed (repair.ts `unparsedCall`) is read from its repaired text like any
 * call, with one note, and the call waits unless the text closed its own object; one no repair reads changes nothing,
 * and its note asks for it again.
 */
export function parseCall(input: unknown, cwd?: string): ParsedCall {
  const whole = unparsedCall(input), sent = whole === undefined ? (isObject(input) ? input : {}) : whole.read?.args ?? {};
  const { fields, notes, last: folded } = unfold(sent), broken: string[] = [];
  if (whole !== undefined) notes.unshift(whole.read === undefined ? `This call's arguments arrived as JSON no repair could read: nothing changed. Send them again.` : `This call's arguments arrived as JSON that did not parse: repaired and read, this result's lines show what they changed.`);
  unstring(fields, notes, broken);
  const call: ParsedCall = { loadAt: [], notes };
  const last = folded ?? Object.keys(sent).at(-1); // the arguments as the model wrote them, in its order: `fields` also holds what was taken out of a text
  const cut = whole !== undefined && whole.read?.open !== 0, unknown = Object.keys(fields).filter((key) => !FIELDS.includes(key)), lost = unknown.filter((key) => !hollow(fields[key]));
  if (cut || lost.length > 0 || (last !== undefined && broken.includes(last))) call.endedBroken = true;
  if (unknown.length > 0) notes.push(`${andList(unknown)} ${unknown.length === 1 ? 'is no field' : 'are no fields'}: ignored.${lost.length === 0 ? '' : ` Send what ${lost.length === 1 ? 'it holds' : 'they hold'} as lines of changes.`}`);

  const rewrite = flagOf('rewrite', fields.rewrite, notes), now = flagOf('now', fields.now, notes), cache1h = flagOf('cache_1h', fields.cache_1h, notes);
  if (rewrite !== undefined) call.rewrite = rewrite;
  if (now !== undefined) call.now = now;
  if (cache1h !== undefined) call.cache1h = cache1h;
  const changes = fields.changes === undefined ? undefined : changesSent(fields.changes, notes);
  if (changes !== undefined) call.changes = cut && last === 'changes' && whole?.read?.inText === true ? beforeCut(changes, rewrite === true) : changes;
  if (fields.storage !== undefined) call.storage = fields.storage;
  if (fields.model !== undefined) call.model = fields.model;
  if (fields.keep_skills !== undefined) call.keepSkills = keepNamesOf(fields.keep_skills, notes);
  const { reply } = fields;
  if (typeof reply === 'string' && reply.trim() !== '' && !(cut && last === 'reply')) call.reply = reply; // one the call ended inside is never delivered, as its end may be missing
  else if (reply !== undefined) notes.push(`${typeof reply !== 'string' ? `reply must be text; got ${kind(reply)}` : reply.trim() === '' ? 'reply held no text' : 'reply arrived cut off where the call ended'}: ignored, so nothing is delivered and your turn goes on.`);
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

/** What one call did: the frontier after it, each change, the result's lines and notes, the values that left (for disk.ts), how many changes of each kind (the log's), what the frontier still lacks (lists.ts `missingOf`), whether it replaced the whole frontier, and the storage change to apply (storage.ts `storageApply`): the call's own. */
export type Applied = { held: Held; changes: Change[]; lines: string[]; notes: string[]; left: Left[]; counts: Partial<Record<Change['op'], number>>; missing: string[]; rewrote: boolean; storage?: unknown };

/** Applies a call's `changes` to `held` (core/patch.ts `applyPatch`), which is left as it was. Each item added takes `now`, the adapter's clock, as its `added` (ISO 8601 UTC). Storage is storage.ts's. */
export function applyCall(before: Held, call: ParsedCall, now?: number): Applied {
  const { frontier: held, notes, rewrote } = applyPatch(call.changes ?? '', before, {
    ...(call.rewrite === undefined ? {} : { rewrite: call.rewrite }),
    ...(now === undefined ? {} : { addedAt: new Date(now).toISOString() }),
    cut: call.endedBroken === true,
    was: before.was !== undefined,
  });
  const changes = changesOf(before, held), counts: Applied['counts'] = {};
  for (const { op } of changes) counts[op] = (counts[op] ?? 0) + 1;
  const lines = [...resultLines(changes), ...(held.next !== undefined && held.next === before.next ? [nextKeptLine(held.next)] : [])];
  return { held, changes, lines, notes: [...call.notes, ...notes], left: leftOf(before, held), counts, missing: missingOf(held), rewrote, storage: call.storage };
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
