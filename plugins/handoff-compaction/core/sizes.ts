// The sizes of a context, all derived from two settings: `start` and `ceiling`. Shared by both engines' adapters.

/** A context size: a token count, or a percentage of the model's window. */
export type Size = { tokens: number } | { percent: number };
/** A size and the words it was written in. */
export type Written = Size & { text: string };
/** What the user sets; every other size follows from it. */
export type Settings = { start: Size; ceiling: Size };
/** `start`: the first notice, and from where a call compacts. `every`: the next notices. `most`: what the model is told a context may reach. `ceiling`: compacted without a call. */
export type Sizes = { start: number; every: number; most: number; ceiling: number };

export const DEFAULTS: { start: Written; ceiling: Written } = { start: { text: '125k', tokens: 125_000 }, ceiling: { text: '60%', percent: 60 } };

/** A context has to hold a turn's reply and a few results more once it is this full. */
const SHARE_MOST = 90;
const SIZE_LEAST = 10_000;
/** What `asSize` takes, as a refusal of one says it. */
export const SIZE_FORMS = `a size is 125000, 125k or 0.6m, ${SIZE_LEAST / 1000}k at least, or 60% of the model's window, ${SHARE_MOST}% at most`;

export function asSize(written: string): Written | undefined {
  const text = written.trim().toLowerCase();
  const [, digits, unit] = /^(\d+(?:\.\d+)?)([km%]?)$/.exec(text) ?? [];
  if (digits === undefined) return undefined;
  const n = Number(digits);
  if (unit === '%') return n >= 1 && n <= SHARE_MOST ? { text, percent: n } : undefined;
  const tokens = n * (unit === 'm' ? 1_000_000 : unit === 'k' ? 1_000 : 1);
  return tokens >= SIZE_LEAST ? { text, tokens } : undefined;
}

/** A size's tokens in a window, unrounded. */
export const tokensIn = (size: Size, window: number): number => ('tokens' in size ? size.tokens : (window * size.percent) / 100);

/** `start` as it goes below `ceiling`: held so that three notices fit between them, whatever is set. */
export const startBelow = (ceiling: number, start: Size, window: number): number => Math.floor(Math.min(tokensIn(start, window), ceiling / 1.6));
/** The growth between two notices. */
export const everyOf = (start: number): number => Math.floor(start / 5);
/** The most the model is told its context may reach: five notice steps past the start, twice the start unless the user set the step. */
export const mostFor = (start: number, ceiling: number, every?: number): number => Math.min(every === undefined ? 2 * start : start + 5 * every, ceiling);
/** How much a chat grows past the size a compaction left, before a call compacts again. */
export const grownBy = (start: number): number => Math.floor(start / 2);

/** The sizes of a main chat's context, or a sub-agent's (`sub`), in `window`. */
export function sizesFor(window: number, sub: boolean, settings: Settings = DEFAULTS): Sizes {
  const main = Math.min(tokensIn(settings.ceiling, window), (window * SHARE_MOST) / 100);
  // A sub-agent ends with its report: it gets half of what the main chat leaves free, to end without a compaction.
  const ceiling = Math.floor(sub ? (main + window) / 2 : main);
  const start = startBelow(ceiling, settings.start, window);
  return { start, every: everyOf(start), most: mostFor(start, ceiling), ceiling };
}

/** The sizes once a compaction left `first` tokens: a chat first grows past them, or one that wakes large would compact at every step. */
export function grown(sizes: Sizes, first: number | undefined): Sizes {
  if (first === undefined) return sizes;
  const { every } = sizes;
  const start = Math.max(sizes.start, first + grownBy(sizes.start));
  const ceiling = Math.max(sizes.ceiling, start);
  return { start, every, ceiling, most: Math.max(sizes.most, Math.min(start + every, ceiling)) };
}

/** Whether a notice at `tokens` is the last: the next one waits one `every` of growth, and that reaches the ceiling. */
export const lastNotice = (tokens: number, every: number, ceiling: number): boolean => tokens + every >= ceiling;

/** Whether `tokens` reach `start`, compared as both are shown, or a text could say that 125k is under 125k. */
export const reaches = (tokens: number, start: number): boolean => Math.round(tokens / 1000) >= Math.round(start / 1000);
