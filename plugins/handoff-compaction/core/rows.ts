// What both engines' rows share of an item's text as a person reads it: the label it opens with, taken as its title,
// and where it breaks into rows. No word is changed, dropped or reordered; no word of it reaches a model.
import { TITLE_MAX_CHARS } from './items.ts';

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
