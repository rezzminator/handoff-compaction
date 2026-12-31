// A frontier item's text as a person reads it in a call's row (call-row.ts): set as rows, one clause or sentence each,
// and the label an untitled item opens with taken as its title. No word is changed, dropped or reordered: only the
// separator a row break replaces (a semicolon, a space, a line break) and a code span's backticks leave. Pure.

import { TITLE_MAX_CHARS } from '../core/items';

/** One row of an item's page: `bullet`, a clause that followed a semicolon; `code`, a span that stood in backticks. */
export type Para = { bullet: boolean; spans: { text: string; code?: true }[] };

/** The most words a label holds: more is a sentence that happens to hold a colon. */
const LABEL_MAX_WORDS = 4;
/** Words a period follows without ending a sentence; a word holding a period (`e.g`, `store.js`), ending in a digit (`v3`, `41`) or of one letter never ends one either. */
const ABBREVIATIONS = ['vs', 'etc', 'cf', 'approx', 'no', 'fig'];

/** The label an untitled item opens with (`Cause found: …`), as its title, and the text after it; undefined when it opens with none. */
export function labelOf(text: string): { title: string; rest: string } | undefined {
  const m = new RegExp(`^([^:.\\n\`]{2,${TITLE_MAX_CHARS}}):[ \\t]+(\\S[\\s\\S]*)$`).exec(text.trim());
  return m === null || m[1]!.trim().split(/\s+/).length > LABEL_MAX_WORDS ? undefined : { title: m[1]!.trim(), rest: m[2]! };
}

const OPENS = '([{', CLOSES = ')]}';

/** One line of the text cut into rows; with `nest`, nothing inside brackets, a code span or double quotes cuts, and undefined says one of them never closed. */
function cut(line: string, nest: boolean): { bullet: boolean; text: string }[] | undefined {
  const rows: { bullet: boolean; text: string }[] = [];
  let from = 0, bullet = false, depth = 0, tick = false, quote = false;
  const row = (to: number, next: number, nextBullet: boolean): void => { rows.push({ bullet, text: line.slice(from, to).trim() }); from = next; bullet = nextBullet; };
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (nest) {
      if (c === '`') { tick = !tick; continue; }
      if (tick) continue;
      if (c === '"') { quote = !quote; continue; }
      if (quote) continue;
      if (OPENS.includes(c)) depth++;
      else if (CLOSES.includes(c)) depth = Math.max(0, depth - 1);
      if (depth > 0) continue;
    }
    if (line[i + 1] !== ' ') continue;
    if (c === ';') row(i, i + 2, true);
    else if (c === '.' && /^ +[A-Z"`]/.test(line.slice(i + 1))) {
      const word = /(\S*)$/.exec(line.slice(from, i))![1]!.replace(/^[^\p{L}\p{N}]+/u, '');
      if (word.length > 1 && !word.includes('.') && !/\d$/.test(word) && !ABBREVIATIONS.includes(word.toLowerCase())) row(i + 1, i + 2, false);
    }
  }
  if (nest && (tick || quote || depth > 0)) return undefined;
  row(line.length, line.length, false);
  return rows.filter((r) => r.text !== '');
}

/** A row's text as spans: each stretch between two backticks a code span, the backticks dropped; a row with an odd one is plain. */
function spansOf(text: string): Para['spans'] {
  const parts = text.split('`');
  return parts.length % 2 === 0 ? [{ text }] : parts.flatMap((part, i): Para['spans'] => (part === '' ? [] : [i % 2 === 1 ? { text: part, code: true } : { text: part }]));
}

/**
 * An item's text as rows: a line break in it is a row break; a semicolon ends a clause and the clause after it is a
 * bullet row; a period before a capital, a quote or a code span ends a sentence and its row. Nothing inside brackets, a
 * code span or double quotes cuts; a text where one of them never closes is cut as plain text.
 */
export function pageOf(text: string): Para[] {
  const lines = text.split('\n').map((line) => line.trim()).filter((line) => line !== '');
  const nested = lines.map((line) => cut(line, true)), rows = nested.every((r) => r !== undefined) ? nested.flat() : lines.flatMap((line) => cut(line, false)!);
  return rows.map((r) => ({ bullet: r!.bullet, spans: spansOf(r!.text) }));
}
