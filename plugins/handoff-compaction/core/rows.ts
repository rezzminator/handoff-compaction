// What both engines' rows share: a frontier with what a call did to it, and of an item's text as a person reads it the
// label it opens with, taken as its title, and where it breaks into rows. No word is changed, dropped or reordered; no word of it reaches a model.
import { listOf, THREAD_LISTS, type Change, type Closed, type Item } from './frontier';
import { TITLE_MAX_CHARS } from './items';

/** The widest an item's card is drawn, in columns. */
export const CARD_WIDTH = 100;

/** The most words a label holds: more is a sentence that happens to hold a colon. */
const LABEL_MAX_WORDS = 4;
/** Words a period follows without ending a sentence; a word holding a period (`e.g`, `store.js`), ending in a digit (`v3`, `41`) or of one letter never ends one either. */
const ABBREVIATIONS = ['vs', 'etc', 'cf', 'approx', 'no', 'fig'];

/** The label an untitled item opens with (`Cause found: …`), as its title, and the text after it; undefined when it opens with none. */
export function labelOf(text: string): { title: string; rest: string } | undefined {
  const m = new RegExp(`^([^:.\\n\`]{2,${TITLE_MAX_CHARS}}):[ \\t]+(\\S[\\s\\S]*)$`).exec(text.trim());
  const [, title, rest] = m ?? [];
  return title === undefined || rest === undefined || title.trim().split(/\s+/).length > LABEL_MAX_WORDS ? undefined : { title: title.trim(), rest };
}

const OPENS = '([{', CLOSES = ')]}';

/** A row of a text: `text.slice(from, to)`; `bullet`, a clause that followed a semicolon. */
export type Row = { from: number; to: number; bullet: boolean };

/** The rows of the line `text.slice(start, end)`; with `nest`, nothing inside brackets, a code span or double quotes cuts, and undefined says one of them never closed. */
function cut(text: string, start: number, end: number, nest: boolean): Row[] | undefined {
  const rows: Row[] = [];
  let from = start, bullet = false, depth = 0, tick = false, quote = false;
  const row = (to: number, next: number, nextBullet: boolean): void => {
    const piece = text.slice(from, to), trimmed = piece.trim();
    if (trimmed !== '') {
      const at = from + piece.indexOf(trimmed);
      rows.push({ from: at, to: at + trimmed.length, bullet });
    }
    from = next;
    bullet = nextBullet;
  };
  for (let i = start; i < end; i++) {
    const c = text.charAt(i);
    if (nest) {
      if (c === '`') { tick = !tick; continue; }
      if (tick) continue;
      if (c === '"') { quote = !quote; continue; }
      if (quote) continue;
      if (OPENS.includes(c)) depth++;
      else if (CLOSES.includes(c)) depth = Math.max(0, depth - 1);
      if (depth > 0) continue;
    }
    if (i + 1 >= end || text[i + 1] !== ' ') continue;
    if (c === ';') row(i, i + 2, true);
    else if (c === '.' && /^ +[\p{Lu}"`]/u.test(text.slice(i + 1, end))) {
      const word = (/(\S*)$/.exec(text.slice(from, i))?.[1] ?? '').replace(/^[^\p{L}\p{N}]+/u, '');
      if (word.length > 1 && !word.includes('.') && !/\d$/.test(word) && !ABBREVIATIONS.includes(word.toLowerCase())) row(i + 1, i + 2, false);
    }
  }
  if (nest && (tick || quote || depth > 0)) return undefined;
  row(end, end, false);
  return rows;
}

/**
 * An item's text as rows: a line break in it is a row break; a semicolon ends a clause and the clause after it is a
 * bullet row, the semicolon dropped; a period before a capital, a quote or a code span ends a sentence and its row.
 * Nothing inside brackets, a code span or double quotes cuts; a text where one of them never closes is cut as plain text.
 */
export function rowsOf(text: string): Row[] {
  const lines = [...text.matchAll(/[^\n]+/g)].map((m) => [m.index, m.index + m[0].length] as const);
  const nested = lines.map(([start, end]) => cut(text, start, end, true));
  return nested.every((rows) => rows !== undefined) ? nested.flat() : lines.flatMap(([start, end]) => cut(text, start, end, false) ?? []);
}

/** What a call did to an item, and the word for it. */
export type Mark = '+' | '~' | '→' | '✓' | '−';
export const DID: Record<Mark, string> = { '+': 'added', '~': 'edited', '→': 'moved here', '✓': 'done', '−': 'removed' };
const markOf = { add: '+', edit: '~', move: '→', tick: '✓', remove: '−' } as const;

/** An item as a row draws it. */
export type RowItem = Omit<Item, 'round' | 'added'>;
/** A frontier a call left and what the call did to it. */
export type Sight = { frontier: { orders: readonly RowItem[]; places: readonly RowItem[]; closed: readonly Closed[]; threads: readonly { id: number; name: string; items: readonly RowItem[] }[]; next?: string }; changes: readonly Change<RowItem>[] };
/** An item as a call left it; `old`: as it was before, where its words changed. `shown`: what stands for its number. */
export type Seen = RowItem & { mark?: Mark; old?: RowItem; shown?: string };
/** A list a person opens; `key`: what a click on it turns; `held`: how many items the call left in it. */
export type SeenList = { key: string; name: string; held: number; items: Seen[] };
/** A thread; `going`: the call changed it, or the work goes on there. */
export type SeenThread = { key: string; name: string; mark?: Mark; going: boolean; lists: SeenList[] };

/** Every part of a frontier after a call, what the call took out behind what is left. */
export function seen({ frontier: f, changes }: Sight): { orders: SeenList; threads: SeenThread[]; closed: SeenList; places: SeenList } {
  const marks = new Map<number, Pick<Seen, 'mark' | 'old'>>(), gone = new Map<string, Seen[]>();
  const opened = new Set<string>(), shut = new Set<string>(), dropped: Seen[] = [];
  const row = (at: string, name: string, text: string): Seen => ({ id: Number(at.slice(1)), shown: at, kind: 'known', title: name, text });
  for (const c of changes) {
    if (c.op === 'next') continue;
    if (c.op === 'open') opened.add(c.at);
    else if (c.op === 'close') shut.add(c.at);
    else if (c.op === 'drop') dropped.push({ ...row(c.at, c.name, c.text), mark: '−' });
    else if (c.op === 'remove') gone.set(c.at, [...(gone.get(c.at) ?? []), { ...c.old, mark: '−' }]);
    else marks.set(c.id, { mark: markOf[c.op], ...(c.op === 'edit' || c.op === 'tick' ? { old: c.old } : {}) });
  }
  const list = (at: string, name: string, items: readonly RowItem[], key = name): SeenList => ({
    key, name, held: items.length,
    items: [...items.map((item) => ({ ...item, ...marks.get(item.id) })), ...(gone.get(at) ?? []).filter((item) => listOf(item) === name)],
  });
  // A thread no longer held, its items taken out one by one, still shows them.
  const left = [...gone.keys()].filter((at) => /^T\d+$/.test(at) && !f.threads.some((t) => `T${t.id}` === at));
  const on = new Set(f.next?.match(/\bT\d+\b/g));
  const all: { at: string; name: string; items: readonly RowItem[] }[] = [...f.threads.map((t) => ({ at: `T${t.id}`, name: t.name, items: t.items })), ...left.map((at) => ({ at, name: '', items: [] }))];
  const threads = all.map(({ at, name, items }): SeenThread => {
    const lists = THREAD_LISTS.map(([kind, holds]) => list(at, kind, items.filter(holds), `${at} ${kind}`));
    const mark: Mark | undefined = left.includes(at) ? '−' : opened.has(at) ? '+' : undefined;
    return { key: at, name, ...(mark === undefined ? {} : { mark }), lists, going: f.threads.length === 1 || on.has(at) || mark !== undefined || lists.some((l) => l.items.some((item) => item.mark !== undefined)) };
  });
  const closed = [...f.closed.map((c): Seen => ({ ...row(`T${c.id}`, c.name, c.text), ...(shut.has(`T${c.id}`) ? { mark: '✓' as const } : {}) })), ...dropped];
  return { orders: list('orders', 'orders', f.orders), threads, closed: { key: 'closed', name: 'closed', held: f.closed.length, items: closed }, places: list('places', 'places', f.places) };
}
