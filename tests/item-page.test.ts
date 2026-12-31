import { describe, expect, it } from 'vitest';
import { labelOf } from '../plugins/handoff-compaction/core/rows.ts';
import { pageOf, type Para } from '../plugins/handoff-compaction/src/item-page.ts';

/** A page as one string a row: a bullet row opens `· `, a code span stands in `‹›`. */
const rows = (page: Para[]): string[] => page.map((p) => `${p.bullet ? '· ' : ''}${p.spans.map((s) => (s.code === true ? `‹${s.text}›` : s.text)).join('')}`);

describe('pageOf: an item\'s text set as rows, no word changed', () => {
  it.each<[string, string, string[]]>([
    ['a text of one clause is one row', 'Parser merged, 41 tests pass', ['Parser merged, 41 tests pass']],
    ['each clause after a semicolon is a bullet row, the semicolon dropped', 'Page: store.js fold quota; pure meter(m, now); replay footer', ['Page: store.js fold quota', '· pure meter(m, now)', '· replay footer']],
    ['a sentence ends a row before a capital, a quote or a code span, never after an abbreviation, an initial, a number or a file name', 'Ran it twice, e.g. On sonnet. v3.1. Is next. See a.B. Then `x` came. "Done" it said. `npm test` passes.', ['Ran it twice, e.g. On sonnet. v3.1. Is next.', 'See a.B. Then ‹x› came.', '"Done" it said.', '‹npm test› passes.']],
    ['a semicolon or a sentence end inside brackets, a code span or double quotes splits nothing', 'Call f(a; b. C) then `x; y. Z` and "p; q. R" stay; [m; n. O] too', ['Call f(a; b. C) then ‹x; y. Z› and "p; q. R" stay', '· [m; n. O] too']],
    ['a bracket, a quote or a code span never closed is plain text, split as it reads', 'It broke (see log; rerun. Then stop `now', ['It broke (see log', '· rerun.', 'Then stop `now']],
    ['a line break in the text is a row break, a blank line dropped', 'One\n\n  Two; three', ['One', 'Two', '· three']],
    ['a blank text is no row', '  ', []],
  ])('%s', (_name, text, expected) => expect(rows(pageOf(text))).toEqual(expected));
});

describe('labelOf: the label an untitled item opens with, as its title', () => {
  it.each<[string, string, { title: string; rest: string } | undefined]>([
    ['one to four words before a colon and a space', 'Cause found: the cache held ten minutes', { title: 'Cause found', rest: 'the cache held ten minutes' }],
    ['four words', 'A b c d: e', { title: 'A b c d', rest: 'e' }],
    ['five words are a sentence, no label', 'A b c d e: f', undefined],
    ['a colon with no space after it is no label', 'http://x.test: y', undefined],
    ['a period before the colon is no label', 'Done. Next: go', undefined],
    ['a label longer than a title is none', `${'x'.repeat(33)}: y`, undefined],
    ['nothing after the label is no label', 'Note: ', undefined],
  ])('%s', (_name, text, expected) => expect(labelOf(text)).toEqual(expected));
});
