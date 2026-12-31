// The over-sized frontier: its size in tokens, whether it is over the limit (HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS),
// the text the frontier a rewrite replaced is saved as, and the rewrite's receipt. The wording is frontier-rewrite-text.ts's; nothing here blocks, trims or splits.

import { freeName, writeWhole, type Fs } from './disk';
import type { RewriteSize } from '../core/notice';
import { REPLACED_EMPTY, rewriteLines } from './frontier-rewrite-text';
import { tokensOf } from './kept';
import { FRONTIER_CHARS_PER_TOKEN, LISTS, type ListName } from '../core/frontier';
import { frontierSize, itemLines, num, type Held } from './lists';
import { renderFrontier } from './goals';
import { waitsShown } from './goals-text';

/** The frontier's size in tokens: every live item and next (lists.ts `frontierSize`). */
export const frontierTokens = (held: Held): number => tokensOf(frontierSize(held).chars, FRONTIER_CHARS_PER_TOKEN);

/** Over the limit: more tokens than `limit`; a limit of 0 turns the flow off. */
export const oversized = (held: Held | undefined, limit: number): boolean => limit > 0 && held !== undefined && frontierTokens(held) > limit;

/** The replaced frontier as its saved file holds it: orders, then every section as the wake shows it, each list numbered as it was, no rounds tag. */
export function replacedText(held: Held): string {
  const untagged: Held = { ...held };
  delete untagged.rounds;
  const orders = held.lists.orders.items.length === 0 ? [] : [`## Orders\n${itemLines(held.lists.orders).join('\n')}`];
  const body = [...orders, renderFrontier(untagged, (item) => (item.waits === undefined ? '' : waitsShown(item.waits)))].filter((part) => part !== '').join('\n\n');
  return `${body === '' ? REPLACED_EMPTY : body}\n`;
}

/** The file a rewrite saves the frontier it replaced to, in the party's folder; each rewrite its own, numbered once taken (`frontier-replaced.2.md`). */
export const REPLACED_FILE = 'frontier-replaced.md';

/** Writes the replaced frontier (`replacedText`) to a free REPLACED_FILE name in `root`, never over an earlier one; returns its path. */
export async function replacedSave(fs: Fs, root: string, held: Held): Promise<string> {
  const path = await freeName(fs, root, REPLACED_FILE);
  await writeWhole(fs, path, replacedText(held));
  return path;
}

/** Each list's and the whole frontier's items and tokens. */
function sizes(held: Held): { total: RewriteSize; lists: Partial<Record<ListName | 'places', RewriteSize>> } {
  const size = frontierSize(held);
  return {
    total: { items: size.items, tokens: num(tokensOf(size.chars, FRONTIER_CHARS_PER_TOKEN)) },
    lists: Object.fromEntries(size.lists.map((l) => [l.name, { items: l.items, tokens: num(tokensOf(l.chars, FRONTIER_CHARS_PER_TOKEN)) }])) as Partial<Record<ListName | 'places', RewriteSize>>,
  };
}

/** A rewrite's receipt: the whole frontier and each list that held or holds an item, old → new; over `limit` still, the line saying so. */
export function rewriteReceipt(before: Held, after: Held, limit: number): string[] {
  const b = sizes(before), a = sizes(after);
  const none: RewriteSize = { items: 0, tokens: '0' };
  const lists = ([...LISTS, 'places'] as const).map((name) => ({ name, before: b.lists[name] ?? none, after: a.lists[name] ?? none })).filter((l) => l.before.items + l.after.items > 0);
  return rewriteLines({ before: b.total, after: a.total }, lists, oversized(after, limit) ? { tokens: num(frontierTokens(after)), limit: num(limit) } : undefined);
}

/** What a wake shows of a party's over-sized state: `limit` while over it and handoff_compaction is registered (a wake never names a tool the model lacks), the file its last rewrite saved, and the tool its lines name. */
export function rewriteWake(party: { oversized?: boolean; replaced?: string }, limit: number, tools: { handoff_compaction?: string }): { oversized?: number; replaced?: string; tool?: string } {
  const tool = tools.handoff_compaction, over = party.oversized === true && tool !== undefined;
  return { ...(over ? { oversized: limit } : {}), ...(party.replaced !== undefined ? { replaced: party.replaced } : {}), ...(tool !== undefined ? { tool } : {}) };
}
