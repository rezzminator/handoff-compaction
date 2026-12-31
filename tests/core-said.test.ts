import { describe, expect, it } from 'vitest';
import { PROMPT_WORDS_KEPT } from '../plugins/handoff-compaction/core/limits.ts';
import { keptSaid, newestWithinWords, wordsOf } from '../plugins/handoff-compaction/core/said.ts';

const B = PROMPT_WORDS_KEPT;
const words = (n: number, tag: string): string => Array.from({ length: n }, (_, i) => (i === 0 ? tag : 'w')).join(' ');
const tags = (said: readonly { text: string }[]): string[] => said.map((p) => p.text.split(/\s/)[0]!);

describe('the user\'s messages a wake keeps', () => {
  it('counts words as runs of non-space characters', () => {
    expect(['', '  \n ', 'one', ' a  b\nc\td '].map(wordsOf)).toEqual([0, 0, 1, 4]);
  });

  it.each<{ name: string; sizes: number[]; kept: number[] }>([
    { name: 'the older ones add up to exactly the budget', sizes: [B - 5, 5], kept: [0, 1] },
    { name: 'the older ones are one word over the budget', sizes: [B - 4, 5], kept: [1] },
    { name: 'the newest alone is over the budget', sizes: [3, B + 50], kept: [1] },
    { name: 'a short older one lies beyond an overflowing one', sizes: [2, B - 1, 5], kept: [2] },
    { name: 'every one fits', sizes: [10, 20, 30], kept: [0, 1, 2] },
  ])('keeps the newest whole while the words fit: $name', ({ sizes, kept }) => {
    const said = sizes.map((n, i) => ({ text: words(n, `p${i}`) }));
    expect(newestWithinWords(said)).toEqual(kept.map((i) => said[i]));
    expect(keptSaid(said)).toEqual(kept.map((i) => said[i]));
  });

  it('keeps every answer to a question in its place, however old and long, outside the budget', () => {
    // Claude Code keeps the answer's own words, omp only that it is one.
    for (const answer of ['', true as const]) expect(tags(keptSaid([{ text: words(B + 10, 'answer'), answer }, { text: words(B, 'old') }, { text: words(2, 'new'), answer: undefined }]))).toEqual(['answer', 'new']);
    expect(keptSaid([])).toEqual([]);
  });
});
