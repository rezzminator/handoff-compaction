// What a compaction itself makes of the frontier, in both engines: finished threads folded, long finished steps cut.
import { foldFinished, type Frontier, type Item } from './frontier';
import { sentences } from './patch';

/** The most characters of a finished step a compaction leaves as they are. */
const DONE_MOST_CHARS = 200;
/** What a cut text ends in. */
const CUT = ' …';

/** Whether an item is a finished step a compaction cut. */
const isCut = (i: Item): boolean => i.kind === 'todo' && i.done === true && i.text.endsWith(CUT);
/** Whether a frontier holds a finished step a compaction cut, whose rest stands in the file of what left it. */
export const holdsCut = (f: Frontier): boolean => f.threads.some((t) => t.items.some(isCut));

/** A text's first sentence, or as many of its words as fit DONE_MOST_CHARS where that is longer. */
function opening(text: string): string {
  const first = sentences(text)[0]!.trimEnd();
  if (first.length <= DONE_MOST_CHARS) return first;
  const room = first.slice(0, DONE_MOST_CHARS);
  return (/\s/.test(room) ? room.replace(/\s+\S*$/, '') : room).trimEnd();
}

/** The frontier with each long finished step as its opening. Its round stays, as the model changed nothing. */
function shortDone<F extends Frontier>(f: F): F {
  const long = (i: Item): boolean => i.kind === 'todo' && i.done === true && i.text.length > DONE_MOST_CHARS && !isCut(i);
  if (!f.threads.some((t) => t.items.some(long))) return f;
  return { ...f, threads: f.threads.map((t) => (t.items.some(long) ? { ...t, items: t.items.map((i) => (long(i) ? { ...i, text: opening(i.text) + CUT } : i)) } : t)) };
}

/** The frontier as a compaction installs it, the same object where nothing changes. `saved`: what leaves it is kept in a file, without which no step is cut. */
export const installedOf = <F extends Frontier>(f: F, saved: boolean): F => (saved ? shortDone(foldFinished(f)) : foldFinished(f));
