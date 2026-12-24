// Every model-facing word of the over-sized frontier flow (frontier-rewrite.ts): the wake's ATTENTION block and its
// saved-file line, the lines a call's result adds, and the notice's wording. Wording only, no logic: a bench tunes the flow by editing this one file.

import type { ListName } from './lists';

/** The wake's block directly before the frontier while it is over the limit; `limit` is the limit as `25k`. */
export const attentionBlock = (limit: string): string =>
  [
    '===== ATTENTION: FRONTIER OVER-SIZED =====',
    `Your frontier is over ${limit} tokens. At your next compaction, call handoff_compaction with "rewrite": true and rewrite the frontier from scratch. Look around and gather all the data you need; make sure you miss and forget NOTHING.`,
    'Get your shit together: lose no data when you compact the items, sort everything, keep the frontier efficient and clean.',
    'Your storage files stay as they are. Move most of what you do not need now into a storage file named in the frontier, and sort and tidy your storage files too.',
    'What stays in front of you stays whole: every goal, every order, every remaining step and every question on hold keep each condition, name, number and path they carry. The goals and the next step change only where the work since this wake changed them, never because the latest messages were about something else. Orders are copied, never rewritten: each order you hold goes in word for word, and only one the user lifted is left out. The goal is a frontier clearly under the limit, not the smallest one: finished work and findings are where the size goes, and only they move out.',
    'The call saves the frontier it replaces whole, every item under the number it has now; its result and your next wake name that file. It is the safety net, not the filing: what you will need again goes into the frontier or a storage file.',
    '=====',
  ].join('\n');

/** The wake's head clause while over-sized. */
export const ATTENTION_HEAD = 'Your next compaction call is handoff_compaction with "rewrite": true, as the ATTENTION block below says.';

/** A mechanical wake's clause while over-sized, in place of the one asking to bring the frontier up to date by item number. */
export const MECHANICAL_REWRITE = 'rewrite the frontier with one handoff_compaction call with "rewrite": true, as the ATTENTION block below says.';

/** The wake's one line after the frontier, naming the file the last rewrite saved the frontier it replaced to. */
export const replacedWakeLine = (path: string): string => `The frontier your rewrite call replaced is saved whole, every list numbered as it was, in ${path}; the frontier each earlier rewrite replaced is beside it, as frontier-replaced*.md.`;

/** A handoff_compaction call's result line while the stored frontier stays over the limit; sizes as `31,250`. */
export const oversizedLine = (tokens: string, limit: string): string =>
  `Your frontier is ${tokens} tokens, over the ${limit} limit: your next compaction call is handoff_compaction with "rewrite": true, which rewrites the whole frontier from scratch.`;

/** One size of the rewrite receipt: items and tokens, before and after. */
export type RewriteSize = { items: number; tokens: string };

/** A rewrite call's receipt: the whole frontier, then each list, old → new; `still` holds the sizes as `31,250` when the new frontier is still over the limit. */
export function rewriteLines(total: { before: RewriteSize; after: RewriteSize }, lists: readonly { name: ListName | 'places'; before: RewriteSize; after: RewriteSize }[], still?: { tokens: string; limit: string }): string[] {
  const row = (label: string, s: { before: RewriteSize; after: RewriteSize }): string => `${label}: ${s.before.items} → ${s.after.items} items, ${s.before.tokens} → ${s.after.tokens} tokens`;
  return [
    row('Frontier rewritten', total),
    ...lists.map((l) => row(l.name, l)),
    ...(still === undefined ? [] : [`Still over-sized: ${still.tokens} tokens, over the ${still.limit} limit. It is stored as sent; your next compaction call is handoff_compaction with "rewrite": true again.`]),
  ];
}

/** The result's line for a `rewrite: true` no notice asked for. */
export const REWRITE_IGNORED = 'rewrite ignored: no notice has said your frontier is over-sized, so this call was applied as an ordinary one and what it left out stays.';

/** The notes on a list a rewrite could not take as sent. */
export const rewriteNotes = {
  nothingToActOn: (at: string): string => `${at} has nothing to act on in a rewrite: ignored.`,
  keptAsWas: (name: string): string => `${name} must be {add: [...]}: it is kept as it was.`,
};

/** The result's line naming the file the replaced frontier was saved to. */
export const replacedSavedLine = (path: string): string => `The frontier you replaced is saved whole in ${path}.`;

/** The result's line when the replaced frontier could not be saved; each replaced item is still in the party's history files. */
export const replacedUnsavedLine = (error: string, history: string): string => `Saving the frontier you replaced failed (${error}); each item it held is in ${history}.`;

/** The text of the saved file when the replaced frontier held nothing. */
export const REPLACED_EMPTY = 'The replaced frontier held nothing.';

/** The notice's words on what the call sends while over-sized, in place of the changes by item number. */
export const REWRITE_NOTICE_ARGS = 'with "rewrite": true and your whole frontier rewritten from scratch: goals, next and every list, each item sent with add, nothing that is still needed left out';
