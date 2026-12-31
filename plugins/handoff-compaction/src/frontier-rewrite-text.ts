// Claude Code's own words of the over-sized frontier flow (frontier-rewrite.ts): what the wake's ATTENTION block says
// of the files a party has, the saved-file lines and the notes a rewrite gives. The words omp says too are
// core/notice.ts's. Wording only, no logic.

import type { ListName } from '../core/frontier';
import { attentionLines, REWRITTEN, rewriteRow, type RewriteSize } from '../core/notice';

/** The wake's block directly before the frontier while it is over the limit; `limit` is the limit as `25k`. */
export const attentionBlock = (limit: string): string =>
  attentionLines(limit, [
    'Your storage files stay as they are. Move most of what you do not need now into a storage file named in the frontier, and sort and tidy your storage files too.',
    'What stays in front of you stays whole: every goal, every order, every remaining step and every question on hold keep each condition, name, number and path they carry. The goals and the next step change only where the work since this wake changed them, never because the latest messages were about something else. Orders are copied, never rewritten: each order you hold goes in word for word, and only one the user lifted is left out. The goal is a frontier clearly under the limit, not the smallest one: finished work and findings are where the size goes, and only they move out.',
    'The call saves the frontier it replaces whole, every item under the number it has now; its result and your next wake name that file. It is the safety net, not the filing: what you will need again goes into the frontier or a storage file.',
  ]);

/** The wake's head clause while over-sized. */
export const ATTENTION_HEAD = 'Your next compaction call is handoff_compaction with "rewrite": true, as the ATTENTION block below says.';

/** A mechanical wake's clause while over-sized, in place of the one asking to bring the frontier up to date by item number. */
export const MECHANICAL_REWRITE = 'rewrite the frontier with one handoff_compaction call with "rewrite": true, as the ATTENTION block below says.';

/** The wake's one line after the frontier, naming the file the last rewrite saved the frontier it replaced to. */
export const replacedWakeLine = (path: string): string => `The frontier your rewrite call replaced is saved whole, every list numbered as it was, in ${path}; the frontier each earlier rewrite replaced is beside it, as frontier-replaced*.md.`;

/** A rewrite call's receipt: the whole frontier, then each list, old → new; `still` holds the sizes as `31,250` when the new frontier is still over the limit. */
export function rewriteLines(total: { before: RewriteSize; after: RewriteSize }, lists: readonly { name: ListName | 'places'; before: RewriteSize; after: RewriteSize }[], still?: { tokens: string; limit: string }): string[] {
  return [
    rewriteRow(REWRITTEN, total.before, total.after),
    ...lists.map((l) => rewriteRow(l.name, l.before, l.after)),
    ...(still === undefined ? [] : [`Still over-sized: ${still.tokens} tokens, over the ${still.limit} limit. It is stored as sent; your next compaction call is handoff_compaction with "rewrite": true again.`]),
  ];
}

/** The notes on a list a rewrite could not take as sent. */
export const rewriteNotes = {
  nothingToActOn: (at: string): string => `${at} has nothing to act on in a rewrite: ignored.`,
  keptAsWas: (name: string): string => `${name} must be {add: [...]}: it is kept as it was.`,
};

/** The result's line when the replaced frontier could not be saved; each replaced item is still in the party's history files. */
export const replacedUnsavedLine = (error: string, history: string): string => `Saving the frontier you replaced failed (${error}); each item it held is in ${history}.`;

/** The text of the saved file when the replaced frontier held nothing. */
export const REPLACED_EMPTY = 'The replaced frontier held nothing.';
