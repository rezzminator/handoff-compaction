import { describe, expect, it } from 'vitest';
import { asSize, DEFAULTS, grown, lastNotice, sizesFor, tokensIn } from '../plugins/handoff-compaction/core/sizes.ts';

describe('asSize: a size as a user writes it', () => {
  it('takes tokens, k, m and a share of the window', () => {
    expect(['125000', '125k', '0.6M', ' 60% '].map((written) => { const size = asSize(written); return size && tokensIn(size, 200_000); })).toEqual([125_000, 125_000, 600_000, 120_000]);
  });

  it('takes nothing under 10k, over 90% or no number at all', () => {
    for (const written of ['9999', '91%', '0%', '', 'half', '-5k']) expect(asSize(written)).toBeUndefined();
  });
});

describe('sizesFor: every size from start and ceiling', () => {
  it('main on 1M goes by start 125k and 60%', () => {
    expect(sizesFor(1_000_000, false)).toEqual({ start: 125_000, every: 25_000, most: 250_000, ceiling: 600_000 });
  });

  it('a sub-agent gets half of what main leaves free', () => {
    expect(sizesFor(1_000_000, true)).toMatchObject({ ceiling: 800_000 });
    expect(sizesFor(200_000, true)).toEqual({ start: 100_000, every: 20_000, most: 160_000, ceiling: 160_000 });
  });

  it('holds the start so that three notices fit below the ceiling', () => {
    expect(sizesFor(200_000, false)).toEqual({ start: 75_000, every: 15_000, most: 120_000, ceiling: 120_000 });
  });

  it('never leaves a context less than a tenth of the window', () => {
    expect(sizesFor(200_000, false, { ...DEFAULTS, ceiling: { percent: 100 } })).toMatchObject({ ceiling: 180_000 });
    expect(sizesFor(200_000, false, { ...DEFAULTS, ceiling: { tokens: 500_000 } })).toMatchObject({ ceiling: 180_000 });
  });
});

describe('lastNotice', () => {
  it('is true once one more step of growth reaches the ceiling', () => {
    expect([109_999, 110_000, 110_001].map((tokens) => lastNotice(tokens, 10_000, 120_000))).toEqual([false, true, true]);
  });
});

describe('grown: after a compaction a chat first grows by half of start', () => {
  const sizes = sizesFor(1_000_000, false);

  it('leaves the sizes of a chat that woke small', () => {
    expect(grown(sizes, undefined)).toEqual(sizes);
    expect(grown(sizes, 40_000)).toEqual(sizes);
  });

  it('moves the start past a large wake, the ceiling and what is told with it', () => {
    expect(grown(sizes, 300_000)).toEqual({ start: 362_500, every: 25_000, most: 387_500, ceiling: 600_000 });
    expect(grown(sizes, 590_000)).toEqual({ start: 652_500, every: 25_000, most: 652_500, ceiling: 652_500 });
  });
});
