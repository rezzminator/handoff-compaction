// Line ranges as a `load_files` entry names them, the same in both engines.

/** `10-40,60-85` as the ranges it names, in the order written; undefined for anything else. */
export function parseLineRanges(text: string): { from: number; to: number }[] | undefined {
  const out: { from: number; to: number }[] = [];
  for (const part of text.split(',')) {
    const m = /^\s*(\d+)\s*(?:[-:]\s*(\d+))?\s*$/.exec(part);
    if (!m) return undefined;
    const from = Number(m[1]);
    const to = m[2] === undefined ? from : Number(m[2]);
    if (from < 1 || to < from) return undefined;
    out.push({ from, to });
  }
  return out;
}

export type Range = { from: number; to: number };

/**
 * What a slice of a file holds: the ranges shown, in file order, none touching the next; those past the file's end and
 * those its end cuts short, as asked; how many asked lines the cap left out, and the first of them.
 */
export type Slice = { lines: readonly string[]; shown: Range[]; past: Range[]; short: Range[]; left: number; next?: number };

/** The lines of `text` that `ranges` name, all of them without ranges, at most `most`; a file that holds no text is a problem. */
export function sliceLines(text: string, ranges: readonly Range[] | undefined, most: number): Slice | { problem: string } {
  if (text.includes('\0')) return { problem: 'not a text file' };
  if (text.trim() === '') return { problem: 'the file is empty' };
  const lines = text.replace(/\n$/, '').split('\n');
  // An overlap never loads a line twice, and a reversed list never reads as one stretch.
  const asked: Range[] = [];
  for (const range of [...(ranges ?? [{ from: 1, to: lines.length }])].sort((a, b) => a.from - b.from)) {
    const before = asked.at(-1);
    if (before !== undefined && range.from <= before.to + 1) before.to = Math.max(before.to, range.to);
    else asked.push({ ...range });
  }
  const slice: Slice = { lines, shown: [], past: [], short: [], left: 0 };
  let room = most;
  for (const range of asked) {
    if (range.from > lines.length) {
      slice.past.push(range);
      continue;
    }
    const to = Math.min(range.to, lines.length), end = Math.min(to, range.from + room - 1);
    if (to < range.to) slice.short.push(range);
    if (end >= range.from) slice.shown.push({ from: range.from, to: end });
    if (end < to) {
      slice.left += to - end;
      slice.next ??= end + 1;
    }
    room -= end - range.from + 1;
  }
  return slice;
}

/** The text a slice shows, what lies between two ranges worded by `gap`. */
export const joinRanges = ({ lines, shown }: Pick<Slice, 'lines' | 'shown'>, gap: (between: Range) => string): string =>
  shown.flatMap((range, i) => {
    const before = shown[i - 1];
    return [...(before ? [gap({ from: before.to + 1, to: range.from - 1 })] : []), ...lines.slice(range.from - 1, range.to)];
  }).join('\n');
