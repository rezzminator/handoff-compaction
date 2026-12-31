// Which of the user's messages a wake carries, the same in both engines: whole ones only, the newest first to fit.
import { PROMPT_WORDS_KEPT } from './limits.ts';

/** A message; one with an `answer` answers a question the model asked. */
type Said = { text: string; answer?: string | true | undefined };

/** A text's word count: runs of non-space characters. */
export const wordsOf = (text: string): number => text.split(/\s+/).filter(Boolean).length;

/** The newest messages that fit PROMPT_WORDS_KEPT, oldest first, each whole: the newest always, even alone over the budget; each older while the running total stays within it; the first that would overflow ends the walk, it and every older one left out. */
export function newestWithinWords<T extends Said>(said: readonly T[]): T[] {
  let total = 0;
  const leftOut = said.findLastIndex((message, i) => {
    total += wordsOf(message.text);
    return total > PROMPT_WORDS_KEPT && i < said.length - 1;
  });
  return said.slice(leftOut + 1);
}

/** The messages kept, oldest first: the newest typed that fit PROMPT_WORDS_KEPT whole, and every answer to a question however old and outside the budget, a ruling the work rests on. */
export function keptSaid<T extends Said>(said: readonly T[]): T[] {
  const typed = new Set(newestWithinWords(said.filter((p) => p.answer === undefined)));
  return said.filter((p) => p.answer !== undefined || typed.has(p));
}
