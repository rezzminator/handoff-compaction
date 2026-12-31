// A call's changes as the model writes them, in both engines: one text of plain lines, list by list, in the form it is
// shown its frontier in. This reads that text into what `frontierApply` takes, and writes the frontier so that every
// sentence has a letter to name it by. What cannot be read is a note; words a call wrote are never lost to a number.
import { LISTS, type Frontier, type Item, type ListName } from './frontier';
import { titled, waitsOn, WAITS_SHOWN } from './items';
import { labelOf } from './rows';
import { notChangeNote, notLiveNote, notPlaceLineNote, underNoListNote } from './words';

const NAMES = `${LISTS.join('|')}|next|places`;
/** `## done`, `## done: what of it no longer holds`, or a list's bare name on its line. */
const HEAD = new RegExp(`^(?:#+\\s*(${NAMES})\\b[\\s:(—-]*(.*)|(${NAMES})\\s*:?\\s*)$`, 'i');
const NEXT = /^next\s*[:=]\s*(\S.*)$/i;
const ADD = /^\+\s*(?:(before|after)\s+\[?(\d+)\]?\s*:\s*)?(.*)$/i;
const REMOVE = /^-\s*((?:\[?\d+[a-z]?\]?[\s,]*)+)$/i;
const ITEM = /^\[(\d+)([a-z])?\]\s*(\+=)?\s*(.*)$/i;
/** `- 2: merged as 4f2c` closes a goal as `[2] closed: merged as 4f2c` does. */
const DROPPED = /^-\s*\[?(\d+)\]?\s*(?::|—|–)\s*(\S.*)$/;
const CLOSED = /^closed\s*(?::\s*|$)/i;

/** Under this many characters a sentence is no part of its own: a letter for `Yes.` helps nobody. */
const SENTENCE_MIN_CHARS = 20;
const LETTERS = 26;

/** An item's sentences, one a letter; joined they are the text again, each with the space behind it. */
export function sentences(text: string): string[] {
  const out: string[] = [];
  for (const s of text.split(/(?<=[.;!?]["')]?\s+)(?=[A-Z0-9`"'(~/])/)) {
    const last = out.at(-1);
    if (last !== undefined && (s.trim().length < SENTENCE_MIN_CHARS || last.trim().length < SENTENCE_MIN_CHARS || out.length === LETTERS)) out[out.length - 1] = last + s;
    else out.push(s);
  }
  return out;
}

/** An item as the call's notice shows it: `[2a] Title: first sentence. [2b] The second.`; one of a single sentence has no letter. */
export function lettered({ id, text, title }: Pick<Item, 'id' | 'text' | 'title'>): string {
  const parts = sentences(text), shown = titled(text, title), head = shown.slice(0, shown.length - text.length);
  return parts.length < 2 ? `[${id}] ${shown}` : parts.map((s, i) => `[${id}${letterOf(i)}] ${i === 0 ? head : ''}${s.trim()}`).join(' ');
}
const letterOf = (i: number): string => String.fromCharCode(97 + i);

/** The lists in the order a frontier is shown to the model. */
const SHOWN = ['goals', ...LISTS.filter((name) => name !== 'goals')] as const;

/** The whole frontier, every sentence with its letter, in the form a call's changes are written in. */
export const letteredFrontier = ({ lists, places, next }: Frontier): string =>
  [
    `next: ${next ?? ''}`,
    ...SHOWN.flatMap((name) => [`## ${name}${lists[name].items.length === 0 ? ': none' : ''}`, ...lists[name].items.map((item) => lettered(item) + (item.waits ? waitsOn(item.waits) : ''))]),
    '## places',
    ...Object.entries(places).map(([key, place]) => `${key}: ${place}`),
  ].join('\n').replace(/\n{2,}/g, '\n');

type AddOp = { text: string; title?: string; before?: number };
type EditOp = { id: number; text: string; title?: string; waits?: string };
type Ops = { add?: AddOp[]; edit?: EditOp[]; remove?: number[]; close?: { id: number; result: string }[] };
/** `named`: the lists whose heading says something and has no change under it: looked through, and left as they are. */
export type PatchRead = { lists: Partial<Record<ListName, Ops>>; places?: Record<string, string | null>; next?: string; named: ListName[]; notes: string[] };

/** A held item as the call's lines leave it: its sentences, null for one taken out. */
type Touched = { item: Item; parts: (string | null)[]; title?: string; written?: true; whole?: true; gone?: true; waits?: string };
/** A list's lines in their order. */
type Entry = { add: AddOp } | { close: { id: number; result: string } } | { missing: number } | Touched;

const spaced = (s: string): string => (/\s$/.test(s) ? s : `${s} `);
const labelled = (text: string): { text: string; title?: string } => {
  const label = labelOf(text);
  return label === undefined ? { text } : { text: label.rest, title: label.title };
};

/** Reads a call's `changes`. `rewrite`: the call replaces the frontier, so a numbered line is an item of the new one. */
export function readPatch(patch: string, held: Frontier, rewrite = false): PatchRead {
  const out: PatchRead = { lists: {}, named: [], notes: [] };
  const entries = new Map<ListName, Entry[]>(), said = new Map<ListName, string>();
  let list: ListName | 'next' | 'places' | undefined;
  // The line being read takes the lines behind it that begin nothing of their own.
  let open: { lines: string[]; put: (text: string) => void } | undefined;
  const close = (): void => {
    open?.put(open.lines.join('\n').trim());
    open = undefined;
  };
  const write = (first: string, put: (text: string) => void): void => {
    open = { lines: [first], put };
  };
  const of = (name: ListName): Entry[] => entries.get(name) ?? entries.set(name, []).get(name)!;
  const touch = (name: ListName, id: number): Touched | undefined => {
    const known = of(name).find((e): e is Touched => 'parts' in e && e.item.id === id);
    if (known !== undefined) return known;
    const item = held.lists[name].items.find((it) => it.id === id);
    if (item === undefined) return undefined;
    const touched: Touched = { item, parts: sentences(item.text) };
    of(name).push(touched);
    return touched;
  };
  /** Words written in the place of sentence `at`, or behind the last one. A step's waits stand behind its last sentence: written anew without them, it waits no more. */
  const put = (name: ListName, t: Touched, at: number, text: string, behind: boolean): void => {
    const old = t.parts[at], last = at === t.parts.length - 1;
    t.written = true;
    if (at >= t.parts.length) t.parts.push(text);
    else if (behind) t.parts[at] = `${old?.trimEnd() ?? ''} ${text}`;
    else {
      const label = at === 0 ? labelled(text) : { text };
      if (label.title !== undefined) t.title = label.title;
      t.parts[at] = label.text + (/\s+$/.exec(old ?? '')?.[0] ?? '');
      if (name === 'remaining' && last && !WAITS_SHOWN.test(text)) t.waits = '';
    }
  };
  const remove = (name: ListName, numbers: string): void => {
    for (const [ref, n, letter] of numbers.matchAll(/(\d+)([a-z])?/gi)) {
      const id = Number(n), t = touch(name, id), at = letter === undefined ? -1 : letter.toLowerCase().charCodeAt(0) - 97;
      if (t === undefined) letter === undefined ? of(name).push({ missing: id }) : out.notes.push(notLiveNote(name, ref));
      else if (letter === undefined) t.gone = true;
      else if (at >= t.parts.length || t.whole) out.notes.push(notLiveNote(name, ref));
      else t.parts[at] = null;
    }
  };
  const item = (name: ListName, line: RegExpExecArray): void => {
    const id = Number(line[1]), behind = line[3] !== undefined, text = line[4] ?? '', letter = line[2]?.toLowerCase();
    if (name === 'goals' && CLOSED.test(text)) {
      write(text.replace(CLOSED, ''), (result) => void of(name).push({ close: { id, result } }));
      return;
    }
    if (letter !== undefined) {
      // A line may hold several of an item's sentences, as the frontier shows them.
      const [first = '', ...more] = text.split(new RegExp(`\\s+(?=\\[${id}[a-z]\\]\\s)`, 'i'));
      if (more.length > 0) {
        for (const one of [`[${id}${letter}] ${behind ? '+= ' : ''}${first}`, ...more]) {
          close();
          item(name, ITEM.exec(one)!);
        }
        return;
      }
    }
    write(text, (words) => {
      const t = (rewrite && letter === undefined && !behind) ? undefined : touch(name, id);
      if (t === undefined) of(name).push({ add: labelled(words) });
      else if (letter !== undefined) put(name, t, t.whole ? t.parts.length : letter.charCodeAt(0) - 97, words, behind);
      else if (behind) put(name, t, t.parts.length, words, true);
      else {
        // Taken out above and written again, it stays.
        delete t.gone;
        t.parts = [null];
        t.whole = true;
        put(name, t, 0, words, false);
      }
    });
  };
  const place = (line: string): void => {
    const minus = /^-\s*/.test(line), text = line.replace(/^[-+]\s*/, '').trim();
    // A held key may hold a colon itself.
    const key = Object.keys(held.places).filter((k) => text === k || text.startsWith(`${k}: `)).sort((a, b) => b.length - a.length)[0] ?? /^(.*?):\s/.exec(text)?.[1]?.trim();
    const value = key === undefined || text === key ? undefined : text.slice(text.indexOf(':', key.length) + 1).trim();
    out.places ??= {};
    const places = out.places;
    // `- key: place` is a wake's own line of a place: with the place it already has, it takes it out.
    if (minus && (value === undefined || value === held.places[key ?? ''])) places[key ?? text] = null;
    else if (key !== undefined && value) places[key] = value;
    else out.notes.push(notPlaceLineNote(line));
  };
  for (const line of patch.split(/\r?\n/)) {
    const head = HEAD.exec(line), next = NEXT.exec(line);
    if (head !== null || next !== null) {
      close();
      list = next !== null ? 'next' : ((head?.[1] ?? head?.[3] ?? '').toLowerCase() as typeof list);
      const words = next?.[1] ?? head?.[2]?.trim() ?? '';
      if (list === 'next') {
        write(words, (text) => {
          if (text !== '') out.next = text;
        });
      }
      else if (list !== undefined && list !== 'places' && words !== '') said.set(list, words);
      continue;
    }
    if (list === 'places' || list === undefined) {
      if (line.trim() !== '') list === undefined ? out.notes.push(underNoListNote(line)) : place(line.trim());
      continue;
    }
    if (list !== 'next') {
      const name = list, gone = REMOVE.exec(line), add = ADD.exec(line);
      const numbered = ITEM.exec(name === 'goals' ? line.replace(DROPPED, '[$1] closed: $2') : line);
      if (gone !== null || add !== null || numbered !== null) close();
      if (gone !== null) {
        remove(name, gone[1] ?? '');
        continue;
      }
      if (add !== null) {
        const step = add[2] === undefined ? undefined : Number(add[2]), steps = held.lists[name].items;
        const before = add[1]?.toLowerCase() === 'after' ? steps[steps.findIndex((it) => it.id === step) + 1]?.id : step;
        write(add[3] ?? '', (text) => void of(name).push({ add: { ...labelled(text), ...(before === undefined ? {} : { before }) } }));
        continue;
      }
      if (numbered !== null) {
        item(name, numbered);
        continue;
      }
    }
    if (open !== undefined) open.lines.push(line);
    else if (line.trim() !== '') out.notes.push(notChangeNote(list, line));
  }
  close();
  for (const name of LISTS) {
    const lines = entries.get(name) ?? [], words = said.get(name);
    if (lines.length > 0) out.lists[name] = opsOf(name, lines, words, rewrite);
    else if (words !== undefined && !/^(none|empty)\.?$/i.test(words)) out.named.push(name);
  }
  return out;
}

/** A list's lines as the operations `frontierApply` takes. */
function opsOf(name: ListName, lines: readonly Entry[], words: string | undefined, rewrite: boolean): Ops {
  const add: AddOp[] = [], edit: EditOp[] = [], remove: number[] = [], close: { id: number; result: string }[] = [];
  // A goal keeps its result in done: one taken out is closed, with what its heading says of it.
  const result = words ?? 'finished';
  // A rewrite that adds to a list empties it first: an item it only mends is one it keeps.
  const anew = rewrite && lines.some((e) => 'add' in e);
  for (const e of lines) {
    if ('add' in e) add.push(e.add);
    else if ('close' in e) close.push(e.close);
    else if ('missing' in e) name === 'goals' ? close.push({ id: e.missing, result }) : remove.push(e.missing);
    else {
      const { id } = e.item, text = e.parts.filter((s) => s !== null).map(spaced).join('').trim(), title = e.title ?? e.item.title;
      if (!e.gone && !e.written && !e.parts.includes(null)) continue; // only a letter it does not have was named
      if (e.gone && name === 'goals') close.push({ id, result });
      else if (e.gone || (text === '' && !e.written)) anew || remove.push(id);
      else if (anew) add.push({ text: e.waits === undefined && e.item.waits && !WAITS_SHOWN.test(text) ? text + waitsOn(e.item.waits) : text, ...(title === undefined ? {} : { title }) });
      else edit.push({ id, text, ...(title === undefined ? {} : { title }), ...(e.waits === undefined ? {} : { waits: e.waits }) });
      if (e.gone && e.written && name !== 'goals' && !anew) edit.push({ id, text }); // both: the core says which it took
    }
  }
  return { ...(add.length > 0 ? { add } : {}), ...(edit.length > 0 ? { edit } : {}), ...(remove.length > 0 ? { remove } : {}), ...(close.length > 0 ? { close } : {}) };
}
