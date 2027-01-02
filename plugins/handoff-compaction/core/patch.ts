// A call's changes as the model writes them, in both engines: one text of plain lines, part by part, in the form it is
// shown its frontier in. This applies that text to the frontier, and writes the frontier so that every sentence has a
// letter to name it by. What cannot be read is a note; words a call wrote are never lost to a number.
import { itemsOf, listOf, THREAD_LISTS, unchanged, worded, type Frontier, type Item, type Kind, type Thread, type ThreadList } from './frontier';
import { sameItem, titleOf, untagged, WAITS_SHOWN } from './items';
import { marked, parts, TICKED } from './render';
import { labelOf } from './rows';
import { alreadyNote, NO_RESULT, noKindNote, notChangeNote, notLiveNote, notStepNote, REWRITE_EMPTY_NOTE, underNoListNote } from './words';

/** A part's heading. The lists of a frontier before threads are read too: a chat goes on writing the headings its earlier calls had. */
const HEAD = /^#{1,4}\s*(?:(orders|places|closed|next)\b[\s:(—-]*(.*)|\[?T(\d+)\]?(?!\w)(.*)|new\b(?:\s+thread\s*:)?[\s:—-]*(.*)|(goals|remaining|blocked|decisions|findings|todo|done|rulings|known)\b[\s:(—-]*(.*))$/i;
const LIST = /^(goals?|todo|done|rulings?|known)\s*:\s*(.*)$/i;
const NEXT = /^next\s*[:=]\s*(\S.*)$/i;
const ADD = /^\+\s*(?:(goal|todo|step|done|ruling|decision|known|finding)s?(?:\s*:\s*|\s+))?(?:(before|after)\s+\[?(\d+)\]?\s*:\s*)?(.*)$/i;
const BESIDE = /^(?:before|after)\s+\[?\d+\]?\s*:/i;
const IDS = '\\[?\\d+\\]?';
/** `x 12: what came of it`, `x 12, 14: …`, `- [x] 12 …`; without a colon only commas part the numbers, as `x 12 41 tests pass` ticks one. */
const TICK = new RegExp(`^(?:[-+]\\s*)?(?:x(?=[\\s[])|\\[x\\]|✓)\\s*(?:((?:\\[?\\d+(?:[a-z]|[-–]\\d+)?\\]?[\\s,]*)+)(?:[:—–-]\\s*(.*)|$)|(${IDS}(?:\\s*,\\s*${IDS})*)\\s+(.*))$`, 'i');
/** `- 12, 13b`, `- 12-15`; what a model writes behind the numbers is its reason, read over once a mark sets it off. `- 41 tests pass` removes nothing. */
const REMOVE = /^-\s*((?:\[?\d+(?:[a-z]|[-–]\d+)?\]?(?:\s*,\s*|\s+|$|(?=[:;])))+)(?:[:;—–-].*)?$/i;
const MOVE = /^>\s*((?:\[?\d+(?:[-–]\d+)?\]?[\s,]*)+)\s*(?:[:—–-].*)?$/;
const ITEM = /^(?:\+\s*)?\[(\d+)([a-z])?\]\s*(\+=)?\s*(.*)$/i;
const CLOSE = /^closed\s*:\s*(.*)$/i;
/** A goal closed the way it was before threads: `[2] closed: merged`, `- 2: merged`. */
const CLOSED = /^closed\s*(?::\s*|$)/i;
const CLOSED_LINE = /^(?:\+\s*)?\[?T(\d+)\]?(?:\s+([^:]*?))?\s*:\s*(\S.*)$/i;
/** A place's key ends at the first colon outside brackets. */
const PLACE = /^((?:\([^()\n]*\)|[^()\n]){1,80}?):\s+(\S[\s\S]*)$/;

const KIND: Record<string, Kind> = { goal: 'goal', todo: 'todo', step: 'todo', done: 'todo', ruling: 'ruling', decision: 'ruling', known: 'known', finding: 'known' };
/** What each list was before threads. */
const LISTED: Record<string, { list: ThreadList; was: readonly string[] }> = {
  goals: { list: 'goals', was: ['goals'] }, todo: { list: 'todo', was: ['remaining', 'blocked'] }, done: { list: 'done', was: ['done'] }, rulings: { list: 'rulings', was: ['decisions'] }, known: { list: 'known', was: ['findings'] },
  remaining: { list: 'todo', was: ['remaining'] }, blocked: { list: 'todo', was: ['blocked'] }, decisions: { list: 'rulings', was: ['decisions'] }, findings: { list: 'known', was: ['findings'] },
};
const KIND_OF: Record<ThreadList, Kind> = { goals: 'goal', todo: 'todo', done: 'todo', rulings: 'ruling', known: 'known' };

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
const letterOf = (i: number): string => String.fromCharCode(97 + i);
const indexOf = (letter: string): number => letter.toLowerCase().charCodeAt(0) - 97;

/** An item as the call's notice shows it: `[2a] Title: first sentence. [2b] The second.`; one of a single sentence has no letter. */
export function lettered(item: Item): string {
  const parts = sentences(item.text), shown = worded(item), head = shown.slice(0, shown.length - item.text.length);
  return parts.length < 2 ? `[${item.id}] ${shown}` : parts.map((s, i) => `[${item.id}${letterOf(i)}] ${i === 0 ? head : ''}${s.trim()}`).join(' ');
}

/** The whole frontier, every sentence with its letter, in the form a call's changes are written in. */
export const letteredFrontier = (f: Frontier): string => [`next: ${f.next ?? ''}`, ...parts(f, (item) => marked(item, lettered(item)))].join('\n').replace(/\n{2,}/g, '\n');

/**
 * `rewrite`: the call asks to replace the whole frontier. `cut`: it ended cut off, so what it does not hold was never
 * reached. `addedAt`: the call's time. `was`: the model has not been shown the numbers the upgrade gave (`Frontier.was`).
 */
export type Rules = { rewrite?: boolean; cut?: boolean; addedAt?: string; was?: boolean };
/** `rewrote`: the call replaced the frontier. */
export type Applied<F extends Frontier = Frontier> = { frontier: F; notes: string[]; rewrote: boolean };

/** A held item as the call's lines leave it: its sentences, null for one taken out. `whole`: written anew. */
type Touched = { item: Item; parts: (string | null)[]; whole?: true };
/** Where the lines being read stand. `said`: what the heading says. */
type Place = { at: 'orders' | 'places' | 'closed' | 'next' | Thread; list?: ThreadList; was: readonly string[] };

const spaced = (s: string): string => (/\s$/.test(s) ? s : `${s} `);
const textOf = (t: Touched): string => t.parts.filter((s) => s !== null).map(spaced).join('').trim();

/**
 * One call's changes on the frontier, which is left as it was. An edited item takes the frontier's `rounds`.
 *
 * A rewrite keeps, of each part it writes items for, those items alone: one sent under its number, or word for word,
 * stays that item. A part it only says something of stays as it is, and so do the places it does not name; every other
 * part it does not name is gone, `next` too. One that holds no item at all would only lose what is held: it is applied
 * as any other call, and a note says so.
 */
export function applyPatch<F extends Frontier>(patch: string, held: F, rules: Rules = {}): Applied<F> {
  const out = read(patch, held, rules);
  if (!rules.rewrite || out.rewrote) return out;
  const plain = read(patch, held, { ...rules, rewrite: false });
  return { ...plain, notes: [REWRITE_EMPTY_NOTE, ...plain.notes] };
}

function read<F extends Frontier>(patch: string, held: F, { rewrite = false, cut = false, addedAt, was = false }: Rules): Applied<F> {
  const f = structuredClone(held), notes: string[] = [];
  const note = (text: string): void => void (notes.includes(text) || notes.push(text));
  const touched = new Map<number, Touched>(), gone = new Set<number>(), ticked = new Set<number>(), closing = new Map<Thread, string>();
  /** What a rewrite writes: each part's items in their order, and the parts it says something of. */
  const written = new Map<string, Item[]>(), said = new Map<string, string>(), anew = new Set<string>(), mended = new Set<string>();
  let place: Place | undefined, next: string | undefined;
  // The line being read takes the lines behind it that begin nothing of their own.
  let open: { lines: string[]; put: (text: string) => void } | undefined;
  const end = (): void => {
    open?.put(untagged(open.lines.join('\n').trim()));
    open = undefined;
  };
  const write = (first: string, put: (text: string) => void): void => void (open = { lines: [first], put });

  const live = (id: number): Item | undefined => itemsOf(f).find((i) => i.id === id);
  const known = was && held.was !== undefined ? held.was : undefined;
  /** The number a model wrote, as this frontier has it. */
  const numbered = (n: number, { was: lists }: Place): number => {
    if (known === undefined) return n;
    const old = lists.map((list) => known[`${list} ${n}`]).find((id) => id !== undefined);
    return old ?? (Object.values(known).includes(n) ? 0 : n);
  };
  /** The items a line names, one by one or as a range: of a range, those `holds` takes and no word on the rest. A number that names none is a note. */
  const named = (numbers: string, p: Place, holds: (item: Item) => boolean): { ref: string; id: number; letter?: string }[] =>
    [...numbers.matchAll(/(\d+)(?:[-–](\d+)|([a-z]))?/gi)].flatMap(([ref, n, to, letter]) => {
      if (to === undefined) return [{ ref, id: numbered(Number(n), p), ...(letter === undefined ? {} : { letter }) }];
      const within = (id: number): boolean => id >= Number(n) && id <= Number(to);
      const ids = known === undefined ? itemsOf(f).map((i) => i.id).filter(within) : p.was.flatMap((list) => Object.entries(known).flatMap(([key, id]) => (key.startsWith(`${list} `) && within(Number(key.slice(list.length + 1))) ? [id] : [])));
      const own = ids.filter((id) => itemsOf(f).some((i) => i.id === id && holds(i)));
      if (own.length === 0) note(notLiveNote(ref));
      return own.map((id) => ({ ref, id }));
    });
  /** Whether an item stands in the part a line stands in. */
  const here = (p: Place) => (item: Item): boolean => (typeof p.at === 'string' ? listOf(item) === p.at : p.at.items.includes(item) && (p.list === undefined || listOf(item) === p.list));
  const touch = (id: number): Touched | undefined => {
    const item = live(id);
    if (item === undefined) return undefined;
    return touched.get(id) ?? touched.set(id, { item, parts: sentences(item.text) }).get(id)!;
  };
  const keyOf = (p: Place, item?: Item): string => (typeof p.at === 'string' ? p.at : `T${p.at.id}:${p.list ?? (item === undefined ? '' : listOf(item))}`);
  /** Marks the item as one the part a rewrite writes holds; `how` the part was written: `anew` or `mended`. */
  const keep = (item: Item, p: Place, how?: Set<string>): void => {
    for (const items of written.values()) if (items.includes(item)) items.splice(items.indexOf(item), 1);
    const key = keyOf(p, item);
    (written.get(key) ?? written.set(key, []).get(key)!).push(item);
    how?.add(key);
  };
  const waiting = (item: Item, text: string): string => {
    const shown = item.kind === 'todo' ? WAITS_SHOWN.exec(text) : null;
    delete item.waits;
    if (shown === null) return text;
    item.waits = shown[1]?.trim() ?? 'user';
    return text.slice(0, shown.index);
  };
  /** An item's words without the label they open with, which is its title. */
  const labelled = (item: Item, text: string): string => {
    if (item.kind === 'place') {
      const [, key, where] = PLACE.exec(text) ?? [], same = item.title !== undefined && key?.toLowerCase() === item.title.toLowerCase();
      if (key === undefined || where === undefined || (item.title !== undefined && !same && /[/~`]/.test(key))) return text;
      if (!same) item.title = key;
      return where;
    }
    const bare = item.kind === 'goal' && text.startsWith(TICKED) ? text.slice(TICKED.length) : text, label = labelOf(bare);
    if (bare !== text) item.done = true;
    if (label === undefined) return bare;
    item.title = titleOf(label.title)!;
    return label.rest;
  };

  const add = (text: string, p: Place, { kind, done = false, beside, after = false }: { kind: Item['kind']; done?: boolean; beside?: number; after?: boolean }): void => {
    const list = p.at === 'places' ? f.places : typeof p.at === 'string' ? f.orders : p.at.items;
    const item: Item = { id: 0, kind, text: '', round: f.rounds };
    if (kind === 'todo' && p.was[0] === 'blocked' && p.was.length === 1) item.waits = 'user';
    item.text = labelled(item, WAITS_SHOWN.test(text) ? waiting(item, text) : text);
    if (item.text === '') return;
    if (done) item.done = true;
    const live = (rewrite ? itemsOf(f) : list).filter((i) => i.kind === kind && !gone.has(i.id) && sameItem(i, item.text));
    // A step said again as finished is that step ticked; one said again after it was finished is to be done once more.
    const again = kind === 'place' ? f.places.find((i) => item.title !== undefined && i.title?.toLowerCase() === item.title.toLowerCase() && !gone.has(i.id))
      : live.find((i) => i.done === item.done) ?? (kind === 'todo' && item.done !== true ? undefined : live[0]);
    if (again !== undefined) {
      if (kind === 'place') Object.assign(touch(again.id)!, { parts: [item.text], whole: true });
      else if (item.done === true && again.done !== true) touch(again.id)!.item.done = true;
      else if (!rewrite) note(alreadyNote(again.id));
      else if (item.waits !== undefined) again.waits = item.waits;
      keep(again, p, anew);
      return;
    }
    item.id = f.next_id++;
    if (addedAt !== undefined) item.added = addedAt;
    const at = beside === undefined ? -1 : list.findIndex((i) => i.id === beside);
    if (beside !== undefined && at < 0) note(notStepNote(beside));
    list.splice(at < 0 ? list.length : at + (after ? 1 : 0), 0, item);
    keep(item, p, anew);
  };
  const kindAt = (p: Place): Item['kind'] => (p.at === 'places' ? 'place' : typeof p.at === 'string' ? 'order' : p.list === undefined ? 'known' : KIND_OF[p.list]);

  const tick = (ids: readonly number[], text: string, p: Place): void => {
    for (const id of ids) {
      const t = touch(id);
      if (t === undefined) {
        note(notLiveNote(id));
        if (text !== '') add(text, p, { kind: 'todo', done: true });
        continue;
      }
      const { item } = t;
      gone.delete(id);
      if (item.kind === 'todo' || item.kind === 'goal') {
        item.done = true;
        ticked.add(id);
        delete item.waits;
      }
      keep(item, { at: p.at, was: p.was });
      if (text === '') continue;
      // A step's text becomes what came out of it, under its title; a goal keeps his words, and so does what was no step.
      if (item.kind === 'todo') item.title ??= titleOf(item.text);
      Object.assign(t, { parts: [item.kind === 'todo' ? text : `${textOf(t)} — ${text}`], whole: true });
    }
  };
  const edit = (id: number, letter: string | undefined, behind: boolean, text: string, p: Place): void => {
    const t = touch(id);
    if (t === undefined) {
      add(text, p, { kind: kindAt(p), done: p.list === 'done' });
      return;
    }
    const { item } = t, last = t.parts.length - 1, at = letter === undefined ? last + 1 : indexOf(letter);
    if (item.kind === 'goal' && letter === undefined && CLOSED.test(text)) {
      tick([id], text.replace(CLOSED, '') || NO_RESULT, p);
      return;
    }
    gone.delete(id);
    if (letter === undefined && !behind) {
      // A step written anew under the other of its two lists has gone over to it.
      if (item.kind === 'todo' && p.list === 'done') item.done = true;
      else if (item.kind === 'todo' && p.list === 'todo') delete item.done;
      if (rewrite && typeof p.at !== 'string' && p.list !== undefined) item.kind = KIND_OF[p.list];
      Object.assign(t, { parts: [labelled(item, waiting(item, text))], whole: true });
      keep(item, p, anew);
      return;
    }
    keep(item, { at: p.at, was: p.was }, mended);
    if (at > last || t.whole) t.parts.push(text);
    else if (behind) t.parts[at] = `${t.parts[at]?.trimEnd() ?? ''} ${text}`;
    // A step's waits stand behind its last sentence: written anew without them, it waits no more.
    else {
      const words = at === last ? waiting(item, text) : text;
      t.parts[at] = (at === 0 ? labelled(item, words) : words) + (/\s+$/.exec(t.parts[at] ?? '')?.[0] ?? '');
    }
  };
  const remove = (numbers: string, p: Place): void => {
    for (const { ref, id, letter } of named(numbers, p, here(p))) {
      const t = touch(id), at = letter === undefined ? -1 : indexOf(letter);
      if (t === undefined || at >= t.parts.length || (at >= 0 && t.whole)) note(notLiveNote(ref));
      // An open goal taken out is ticked off, with what its heading says of it: what he asked for stays findable.
      else if (at < 0 && t.item.kind === 'goal' && !t.item.done && said.has(keyOf(p))) {
        const words = said.get(keyOf(p))!;
        tick([id], words.split(/;\s*/).find((clause) => new RegExp(`\\b${ref}\\b`).test(clause)) ?? words, p);
      } else {
        if (at < 0) gone.add(id);
        else t.parts[at] = null;
        keep(t.item, { at: p.at, was: p.was }, mended);
      }
    }
  };
  const move = (numbers: string, p: Place): void => {
    for (const { ref, id } of named(numbers, p, (i) => i.kind !== 'order' && i.kind !== 'place')) {
      const item = live(id);
      if (item === undefined || item.kind === 'place' || p.at === 'places') {
        note(notLiveNote(ref));
        continue;
      }
      f.orders = f.orders.filter((i) => i !== item);
      for (const t of f.threads) t.items = t.items.filter((i) => i !== item);
      if (typeof p.at === 'string') item.kind = 'order';
      else if (item.kind === 'order') item.kind = 'ruling';
      (typeof p.at === 'string' ? f.orders : p.at.items).push(item);
      keep(item, { at: p.at, was: p.was });
    }
  };

  const openThread = (name: string, id = f.next_thread): Thread => {
    const thread: Thread = { id, name, items: [] };
    f.threads.push(thread);
    f.next_thread = Math.max(f.next_thread, id + 1);
    return thread;
  };
  /** The thread a list with no thread's heading above it is of: the one `next` names, else the newest. */
  const lone = (): Thread => {
    const named = Number(/\bT(\d+)\b/.exec(f.next ?? '')?.[1]);
    return f.threads.find((t) => t.id === named) ?? f.threads.at(-1) ?? openThread('');
  };
  const say = (p: Place, words: string): void => void (words !== '' && said.set(keyOf(p), words));

  for (const sent of patch.split(/\r?\n/)) {
    let line = sent;
    const now = NEXT.exec(line), head = now === null ? HEAD.exec(line) : null;
    if (now !== null || head !== null) {
      end();
      const [, part, words = '', thread, behind = '', fresh, flat, looked = ''] = head ?? [];
      if (now !== null || part?.toLowerCase() === 'next') {
        place = { at: 'next', was: [] };
        write(now?.[1] ?? words, (text) => void (text !== '' && (next = text)));
      } else if (part !== undefined) {
        place = { at: part.toLowerCase() as 'orders' | 'places' | 'closed', was: ['orders'] };
        say(place, words);
      } else if (flat !== undefined) {
        const { list, was: lists } = LISTED[flat.toLowerCase()]!;
        place = { at: typeof place?.at === 'object' ? place.at : lone(), list, was: lists };
        say(place, looked);
      } else {
        const [name = '', ...rest] = (fresh ?? behind.replace(/^[\s—-]+/, '')).split(/:\s|:$/), id = Number(thread);
        // A call sent twice names an open thread as new: it means that one.
        const called = name.trim().toLowerCase();
        const at = (thread === undefined ? f.threads.find((t) => called !== '' && t.name.toLowerCase() === called) : f.threads.find((t) => t.id === id)) ?? openThread(name.trim(), thread === undefined ? undefined : id);
        place = { at, was: ['remaining', 'blocked'] };
        say(place, rest.join(': ').trim() || (rewrite && name !== '' && at.name !== name.trim() ? name.trim() : ''));
      }
      continue;
    }
    if (place === undefined) {
      if (line.trim() !== '') note(underNoListNote(line));
      continue;
    }
    const p = place;
    if (p.at === 'next') {
      open?.lines.push(line);
      continue;
    }
    if (p.at === 'closed') {
      const out_ = /^-\s*\[?T?(\d+)/i.exec(line), entry = CLOSED_LINE.exec(line);
      if (out_ !== null) f.closed = f.closed.filter((c) => c.id !== Number(out_[1]));
      else if (entry !== null) {
        end();
        const id = Number(entry[1]), old = f.closed.find((c) => c.id === id) ?? { id, name: entry[2] || `T${id}`, text: '' };
        write(entry[3]!, (text) => {
          f.closed = f.closed.includes(old) ? f.closed : [...f.closed, old];
          old.text = text;
          said.set(`closed ${id}`, text);
        });
      } else if (open !== undefined) open.lines.push(line);
      else if (line.trim() !== '') note(notChangeNote('closed', line));
      continue;
    }
    const thread = typeof p.at === 'string' ? undefined : p.at, list = thread === undefined ? null : LIST.exec(line);
    if (list !== null) {
      end();
      const { list: name, was: lists } = LISTED[list[1]!.toLowerCase().replace(/^(goal|ruling)$/, '$1s')]!;
      place = { at: p.at, list: name, was: lists };
      say(place, list[2]!);
      continue;
    }
    if (p.list !== undefined && BESIDE.test(line)) line = `+ ${line}`;
    const close = thread === undefined ? null : CLOSE.exec(line), bare = line.replace(/\([^)]*\)/g, '');
    const item = ITEM.exec(line), ticks = TICK.exec(line), moved = MOVE.exec(line), removed = REMOVE.exec(bare), added = item === null ? ADD.exec(line) : null;
    const key = p.at === 'places' ? /^-\s*(.+)$/.exec(line)?.[1]?.trim().toLowerCase() : undefined, at = key === undefined ? undefined : f.places.find((i) => key === i.title?.toLowerCase() || key === worded(i).toLowerCase());
    if (close !== null || item !== null || ticks !== null || moved !== null || removed !== null || added !== null || at !== undefined) end();
    if (at !== undefined) gone.add(at.id);
    else if (close !== null) write(close[1]!, (text) => void closing.set(thread!, text));
    else if (moved !== null) move(moved[1]!, p);
    else if (ticks !== null) write(ticks[2] ?? ticks[4] ?? '', (text) => tick(named(ticks[1] ?? ticks[3] ?? '', p, (i) => i.kind === 'todo' && !i.done && here({ ...p, list: undefined })(i)).map(({ id }) => id), text, p));
    else if (removed !== null) {
      const closes = p.list === 'goals' && known !== undefined ? /^-\s*\[?(\d+)\]?\s*[:—–]\s*(\S.*)$/.exec(line) : null;
      if (closes !== null) tick([numbered(Number(closes[1]), p)], closes[2]!, p);
      else remove(removed[1]!, p);
    } else if (item !== null) {
      const [, n, letter, behind, text = ''] = item, id = numbered(Number(n), p);
      // A line may hold several of an item's sentences, as the frontier shows them.
      const more = letter === undefined ? [] : text.split(new RegExp(`\\s+(?=\\[${n}[a-z]\\]\\s)`, 'i'));
      if (more.length < 2) write(text, (words) => edit(id, letter, behind !== undefined, words, p));
      else
        for (const [i, one] of more.entries()) {
          const own = i === 0 ? undefined : ITEM.exec(one)!;
          end();
          write(own?.[4] ?? one, (words) => edit(id, own?.[2] ?? letter, (own?.[3] ?? (i === 0 ? behind : undefined)) !== undefined, words, p));
        }
    } else if (added !== null) {
      const [, word, side, ref, text = ''] = added, beside = ref === undefined ? undefined : numbered(Number(ref), p), step = beside === undefined ? undefined : live(beside);
      // Inside a list a kind's word is the item's own title; beside a step stands a step.
      const as = thread !== undefined && p.list === undefined ? word?.toLowerCase() : undefined, label = as === undefined && word !== undefined && side === undefined ? line.replace(/^\+\s*/, '') : text;
      const kind = thread === undefined ? kindAt(p) : step !== undefined && !step.done && step.kind === 'todo' ? 'todo' : as !== undefined ? KIND[as]! : kindAt(p);
      if (thread !== undefined && p.list === undefined && as === undefined && step === undefined) note(noKindNote(line));
      const done = kind === 'todo' && (step === undefined || step.done === true) && (as === 'done' || p.list === 'done');
      write(label, (words) => add(words, kind === 'todo' && p.list !== undefined ? { ...p, list: done ? 'done' : 'todo' } : p, { kind, done, ...(beside === undefined ? {} : { beside, after: side?.toLowerCase() === 'after' }) }));
    } else if (p.at === 'places' && PLACE.test(line) && !/^\s/.test(line)) {
      end();
      write(line, (words) => add(words, p, { kind: 'place' }));
    } else if (open !== undefined) open.lines.push(line);
    else if (line.trim() !== '') note(notChangeNote(thread === undefined ? (p.at as string) : `T${thread.id}`, line));
  }
  end();

  for (const [id, t] of touched) {
    const text = textOf(t);
    if (text === '') gone.add(id);
    else t.item.text = text;
  }
  const rewrote = rewrite && anew.size > 0;
  if (rewrote) rewritten(f, { written, said, anew, mended, cut });
  f.orders = f.orders.filter((i) => !gone.has(i.id));
  f.places = f.places.filter((i) => !gone.has(i.id));
  for (const t of f.threads) {
    t.items = t.items.filter((i) => !gone.has(i.id));
    // The steps a goal was reached by leave with it, unless another goal of the thread is still open or this call wrote them.
    const goals = t.items.filter((i) => i.kind === 'goal');
    if (goals.some((i) => ticked.has(i.id)) && goals.every((i) => i.done)) t.items = t.items.filter((i) => listOf(i) !== 'done' || touched.has(i.id) || i.id >= held.next_id);
    if (t.name === '') t.name = goals.map((i) => i.title ?? titleOf(i.text)).find((name) => name !== undefined) ?? UNNAMED;
  }
  for (const [t, text] of closing) f.closed.push({ id: t.id, name: t.name, text: text || said.get(`T${t.id}:`) || NO_RESULT });
  f.threads = f.threads.filter((t) => !closing.has(t) && (t.items.length > 0 || !held.threads.some((h) => h.id === t.id)));
  const before = new Map(itemsOf(held).map((i) => [i.id, i]));
  for (const item of itemsOf(f)) {
    const old = before.get(item.id);
    item.round = old !== undefined && unchanged(old, item) ? old.round : f.rounds;
  }
  if (next !== undefined) f.next = next;
  else if (rewrote && !cut) delete f.next;
  return { frontier: f, notes, rewrote };
}

/** The name of a thread a call opened with no name and no goal. */
const UNNAMED = 'Work';

type Written = { written: ReadonlyMap<string, readonly Item[]>; said: ReadonlyMap<string, string>; anew: ReadonlySet<string>; mended: ReadonlySet<string>; cut: boolean };
const NOTHING = /^(none|empty)\b/i;

/** Leaves of each part what a rewrite says of it. */
function rewritten(f: Frontier, { written, said, anew, mended, cut }: Written): void {
  const taken = new Set([...written.values()].flat()), named = [...written.keys(), ...said.keys()];
  const reached = (key: string): boolean => named.some((k) => k.startsWith(key));
  /** A part's items: those written for it, with all it holds where it is only mended, said to hold, or never reached by a cut call. */
  const left = (key: string, items: readonly Item[]): Item[] => {
    const own = written.get(key) ?? [], words = said.get(key);
    const stays = !anew.has(key) && (mended.has(key) || (words !== undefined && !NOTHING.test(words)) || (cut && !reached(key)));
    return stays ? [...items.filter((i) => own.includes(i) || !taken.has(i)), ...own.filter((i) => !items.includes(i))] : [...own];
  };
  f.orders = left('orders', f.orders);
  if (anew.has('places') || NOTHING.test(said.get('places') ?? '')) f.places = left('places', f.places);
  if ([...said.keys()].some((k) => k.startsWith('closed '))) f.closed = f.closed.filter((c) => said.has(`closed ${c.id}`));
  for (const t of f.threads) {
    const whole = THREAD_LISTS.every(([name]) => !reached(`T${t.id}:${name}`));
    if (whole) t.items = left(`T${t.id}:`, t.items);
    else t.items = THREAD_LISTS.flatMap(([name, holds]) => left(`T${t.id}:${name}`, t.items.filter(holds)));
  }
}
