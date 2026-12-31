import { describe, expect, it } from 'vitest';
import { joinRanges, sliceLines } from '../plugins/handoff-compaction/core/ranges.ts';

const file = (n: number): string => Array.from({ length: n }, (_, i) => `l${i + 1}`).join('\n') + '\n';
const gap = (r: { from: number; to: number }): string => `<${r.from}-${r.to}>`;

describe('sliceLines: the lines of a file a call asked for', () => {
  it('takes the whole file without ranges, its closing line break no line of its own', () => {
    expect(sliceLines('a\nb\n', undefined, 250)).toEqual({ lines: ['a', 'b'], shown: [{ from: 1, to: 2 }], past: [], short: [], left: 0 });
  });

  it('puts ranges in file order and loads an overlap or a neighbour as one', () => {
    const slice = sliceLines(file(9), [{ from: 7, to: 8 }, { from: 1, to: 2 }, { from: 2, to: 3 }, { from: 4, to: 4 }], 250);
    expect(slice).toMatchObject({ shown: [{ from: 1, to: 4 }, { from: 7, to: 8 }] });
    if ('lines' in slice) expect(joinRanges(slice, gap)).toBe('l1\nl2\nl3\nl4\n<5-6>\nl7\nl8');
  });

  it('stops at `most` lines over all ranges, counts what is left in them and names the first of it', () => {
    expect(sliceLines(file(100), [{ from: 1, to: 6 }, { from: 11, to: 20 }, { from: 31, to: 35 }], 10)).toMatchObject({ shown: [{ from: 1, to: 6 }, { from: 11, to: 14 }], left: 11, next: 15 });
    expect(sliceLines(file(100), [{ from: 1, to: 10 }, { from: 21, to: 25 }], 10)).toMatchObject({ shown: [{ from: 1, to: 10 }], left: 5, next: 21 });
  });

  it('tells a range past the end from one the end cuts short, two overlapping ones once', () => {
    expect(sliceLines(file(5), [{ from: 4, to: 9 }, { from: 20, to: 30 }, { from: 25, to: 40 }], 250)).toMatchObject({ shown: [{ from: 4, to: 5 }], short: [{ from: 4, to: 9 }], past: [{ from: 20, to: 40 }], left: 0 });
  });

  it('gives a binary file and one with no text as a problem, whatever was asked', () => {
    for (const ranges of [undefined, [{ from: 1, to: 2 }]]) expect([sliceLines('a\0b', ranges, 250), sliceLines(' \n\n', ranges, 250)]).toEqual([{ problem: 'not a text file' }, { problem: 'the file is empty' }]);
  });
});
