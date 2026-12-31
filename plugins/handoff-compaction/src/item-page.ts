// A frontier item's text as a person reads it in a call's row (call-row.ts): its rows (core/rows.ts `rowsOf`), each with
// its code spans, whose backticks leave. Pure.

import { rowsOf } from '../core/rows';

/** One row of an item's page: `bullet`, a clause that followed a semicolon; `code`, a span that stood in backticks. */
export type Para = { bullet: boolean; spans: { text: string; code?: true }[] };

/** A row's text as spans: each stretch between two backticks a code span, the backticks dropped; a row with an odd one is plain. */
function spansOf(text: string): Para['spans'] {
  const parts = text.split('`');
  return parts.length % 2 === 0 ? [{ text }] : parts.flatMap((part, i): Para['spans'] => (part === '' ? [] : [i % 2 === 1 ? { text: part, code: true } : { text: part }]));
}

/** An item's text set as rows. */
export const pageOf = (text: string): Para[] => rowsOf(text).map(({ from, to, bullet }) => ({ bullet, spans: spansOf(text.slice(from, to)) }));
