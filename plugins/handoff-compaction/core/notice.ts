// The words that ask for a frontier call in both engines: the size line, the notices, what the call is to send, the
// user's messages it has to settle, and the over-sized frontier's lines. What a notice adds about ending the work, and
// the last one before the ceiling, are each engine's own. Sizes come worded (`152k`, `31,250`).

export const sizeLine = (size: string, most: string): string => `[Context-size: ${size} of ${most}]`;

/** What the call sends: a party holding a frontier its changes, one holding none its first, one over-sized all of it. */
export const HELD_ARGS = 'with only what changed since your last frontier';
export const FIRST_ARGS = 'with next, a thread for each piece of work with its goals, and what the rest of the work needs added to its todo, done, rulings and known, to orders and to places';
export const REWRITE_ARGS = 'with "rewrite": true and your whole frontier rewritten from scratch: orders, places, every thread with its lists, and next, each item with `+`, nothing that is still needed left out';

/**
 * A notice's words by its count, each firmer than the one before: the first lets the party pick the moment within the
 * step in hand, and says how small a step is; each later one is the order itself. `most` is the size the notices say the
 * context stays under, `call` the tool with what it sends. `finish` closes the first two: the only case a party may
 * answer otherwise. Every sentence was tried live: change none unmeasured.
 */
export function noticeText(count: number, size: string, most: string, call: string, finish: string): string {
  const open = "what is unfinished goes in its thread's todo, and you go on from it right after";
  switch (count) {
    case 1: return `context ${size}. A context here stays under ${most}. Compact at the end of the step in hand, which is the one edit or check you are in the middle of, never the whole piece of work: then, before you read or start anything else, call ${call}. The work need not be finished: ${open}. ${finish}`;
    case 2: return `context ${size}, of ${most} at most, and one notice unanswered. Your next call is ${call}. Finish nothing first: ${open}. ${finish}`;
    case 3: return `context ${size}, of ${most} at most, and 2 notices unanswered. Before any other call or text, call ${call}. That only a few calls are left, or that there is still room, is no reason to wait: ${open}.`;
    default: return `context ${size}, of ${most} at most, and ${count - 1} notices unanswered. Stop where you are, finished or not, and call ${call}, and nothing else: all other work waits for the wake.`;
  }
}

/** The user's messages since the party's last frontier call, as its notice ends on them. */
export const promptsHeading = (count: number): string => `The user's messages since your last frontier call (${count}):`;
export const promptLine = (text: string): string => `- "${text}"`;
export const PROMPTS_CLOSING = "Each one's outcome goes in this call.";

/** Before the frontier of a chat from before threads that holds several pieces of work in one. */
export const MIXED = 'This frontier is from before threads and stands in one, "All work". Open a thread for each piece of work in it that is still going, and bring its items there by number: `## new Name`, and under it `> 12, 14-20`.';

/** The frontier a call is to change, shown again behind the notice: `letteredFrontier`'s text. A model names an item by what stands right before the call, not by one 100k tokens back. */
export const heldBlock = (frontier: string, mixed: boolean): string =>
  `${mixed ? `${MIXED}\n\n` : ''}Your frontier as it stands, each sentence with its letter. Go through them one by one: a step since carried out, a question since answered, a state, version, figure or file since changed or gone, a view he has since overruled, a thing put off that he has since taken up, a place or command that has since failed. In this call each of those sentences goes (\`- 2b\`) or gets its new text (\`[2b] ...\`), and the rest of its item stays:\n\n${frontier}`;

/** The over-sized frontier's block in a wake; `limit` as `25k`, `kept` the engine's own lines on what stays and where the rest goes. */
export const attentionLines = (limit: string, kept: readonly string[]): string =>
  [
    '===== ATTENTION: FRONTIER OVER-SIZED =====',
    `Your frontier is over ${limit} tokens. At your next compaction, call handoff_compaction with "rewrite": true and rewrite the frontier from scratch. Look around and gather all the data you need; make sure you miss and forget NOTHING.`,
    'Get your shit together: lose no data when you compact the items, sort everything, keep the frontier efficient and clean.',
    ...kept,
    '=====',
  ].join('\n');

/** A call's result while the stored frontier stays over the limit. */
export const oversizedLine = (tokens: string, limit: string): string =>
  `Your frontier is ${tokens} tokens, over the ${limit} limit: your next compaction call is handoff_compaction with "rewrite": true, which rewrites the whole frontier from scratch.`;

/** A size of the rewrite receipt, and its row: before → after. */
export type RewriteSize = { items: number; tokens: string };
export const rewriteRow = (label: string, before: RewriteSize, after: RewriteSize): string => `${label}: ${before.items} → ${after.items} items, ${before.tokens} → ${after.tokens} tokens`;
export const REWRITTEN = 'Frontier rewritten';

/** The rewrite's line naming the file the replaced frontier was saved to. */
export const replacedSavedLine = (path: string): string => `The frontier you replaced is saved whole in ${path}.`;
