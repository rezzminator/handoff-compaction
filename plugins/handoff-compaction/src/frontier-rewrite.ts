// The over-sized frontier: its size in tokens, whether it is over the limit (HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS),
// a frontier_rewrite call read as the change that replaces the whole frontier, the text the replaced frontier is saved
// as, and the rewrite's receipt. The wording is frontier-rewrite-text.ts's; nothing here blocks, trims or splits.

import { freeName, writeWhole, type Fs } from './disk';
import { applyCall, type Applied, type ParsedCall } from './frontier';
import { REPLACED_EMPTY, rewriteLines, type RewriteSize } from './frontier-rewrite-text';
import { tokensOf } from './kept';
import { frontierSize, itemLines, LISTS, num, plain, TEXTS, type Held, type Left, type ListName } from './lists';
import { renderFrontier } from './goals';
import { goalNotes, OBJECTIVE_TAKEN, waitsShown } from './goals-text';

/** Characters per token of a frontier: measured on 9,256 frontier calls of 30 days (median 1.95, interquartile range 1.64 to 2.14), wake size against measured context agreeing. shortcut: one ratio for every frontier; measure per party once the plugin reads a frontier's real token count. */
export const FRONTIER_CHARS_PER_TOKEN = 2;

/** The frontier's size in tokens: every live item and next (lists.ts `frontierSize`). */
export const frontierTokens = (held: Held): number => tokensOf(frontierSize(held).chars, FRONTIER_CHARS_PER_TOKEN);

/** Over the limit: more tokens than `limit`; a limit of 0 turns the flow off. */
export const oversized = (held: Held | undefined, limit: number): boolean => limit > 0 && held !== undefined && frontierTokens(held) > limit;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** An item as a rewrite sends it: a text, or the object with its text, title and waits. */
type Sent = string | { text: string; waits?: unknown; title?: unknown };

/** `sent` with the title the list's held item of the same text (`plain`) carries, when it names none itself: an item a rewrite sends again stays named. */
function titled(sent: Sent, held: Held['lists'][ListName]): Sent {
  const text = typeof sent === 'string' ? sent : sent.text, title = typeof sent !== 'string' && sent.title !== undefined ? undefined : held.items.find((item) => item.title !== undefined && plain(item.text) === plain(text))?.title;
  return title === undefined ? sent : { ...(typeof sent === 'string' ? { text } : sent), title };
}

/** A list as a rewrite sent it, as its texts: an array's texts (an entry's `text` too, kept with its title, and with its waits but in goals and orders), a change's `add` texts, a single text as one item; each entry skipped is noted. A list sent as any other shape (a change that also edits or removes, a number) is undefined: kept as it was, never emptied. */
function rewriteTexts(name: ListName, sent: unknown, notes: string[]): Sent[] | undefined {
  if (sent === undefined) return [];
  if (typeof sent === 'string') return sent.trim() === '' ? [] : [sent];
  const onlyAdd = isObject(sent) && Array.isArray(sent.add) && Object.keys(sent).every((key) => key === 'add');
  const entries = Array.isArray(sent) ? sent : onlyAdd ? (sent as { add: unknown[] }).add : undefined;
  if (entries === undefined) return (notes.push(`${name} must be an array of texts: it is kept as it was.`), undefined);
  if (!Array.isArray(sent)) notes.push(`${name} was sent as changes: its add texts are the whole list now.`);
  const texts = entries.map((entry): Sent | undefined => (typeof entry === 'string' ? unnumbered(entry) : isObject(entry) && typeof entry.text === 'string' ? (name === 'goals' ? unnumbered(entry.text) : name === 'orders' ? { text: unnumbered(entry.text), ...(entry.title === undefined ? {} : { title: entry.title }) } : { ...entry, text: unnumbered(entry.text) }) : undefined));
  const skipped = texts.filter((t) => t === undefined).length;
  if (skipped > 0) notes.push(`${name}: ${skipped} ${skipped === 1 ? 'entry that is' : 'entries that are'} no text skipped.`);
  return texts.filter((t): t is Sent => t !== undefined && (typeof t === 'string' ? t : t.text).trim() !== '');
}

/** A text without the item number a model copied in front of it from the old frontier (`[12] Never push.`): the frontier numbers each item itself. */
const unnumbered = (text: string): string => text.replace(/^\s*\[\d+\]\s+/, '');

/**
 * A frontier_rewrite call applied to `held`: each list replaced whole by the texts sent (every live item removed, each text
 * added, so numbers go on from where they were and the history files keep every removed item), next replaced or, left
 * out, gone. An older `objective` joins
 * the goals as one more. A call that ended cut off or arrived unreadable (`endedBroken`) never reached what it left
 * out: those lists and texts are kept as they were. The rest of the call (storage, load_files, keep_skills, model, reply)
 * is read as any call's.
 */
export function rewriteApply(held: Held, call: ParsedCall, now?: number): Applied {
  const notes: string[] = [], lists: ParsedCall['lists'] = {};
  const objective = typeof call.objective === 'string' && call.objective.trim() !== '' ? [call.objective] : [];
  if (call.objective !== undefined) notes.push(goalNotes.objective(objective.length > 0 ? OBJECTIVE_TAKEN.added : 'ignored'));
  let goalsKept = false; // goals a cut-off call never reached, or sent in a shape that keeps them: the objective joins them
  for (const name of LISTS) {
    if (call.endedBroken === true && call.lists[name] === undefined) {
      if (name === 'goals' && objective.length > 0) (lists.goals = { add: objective }), (goalsKept = true);
      continue;
    }
    const live = held.lists[name].items.map((item) => item.id), sent = rewriteTexts(name, call.lists[name], notes)?.map((item) => titled(item, held.lists[name]));
    if (name === 'goals' && sent === undefined && objective.length > 0) (lists.goals = { add: objective }), (goalsKept = true);
    const texts = name === 'goals' && sent !== undefined ? [...sent, ...objective] : sent;
    if (texts !== undefined && live.length + texts.length > 0) lists[name] = name === 'goals' ? { add: texts } : { remove: live, add: texts }; // a goal leaves no list by remove: goals is emptied below
  }
  const base: Held = { ...held, lists: { ...held.lists } }, cleared = lists.goals === undefined || goalsKept ? [] : held.lists.goals.items;
  if (lists.goals !== undefined && !goalsKept) base.lists.goals = { ...held.lists.goals, items: [] };
  for (const name of TEXTS) if (!(call.endedBroken === true && call.texts[name] === undefined)) delete base[name];
  const { objective: _taken, ...rest } = call; // the objective joined the goals above
  const applied = applyCall(base, { ...rest, lists, notes: [...call.notes, ...notes] }, now);
  for (const name of TEXTS) {
    const old = held[name];
    if (old !== undefined && old !== applied.held[name]) applied.changed = [...applied.changed.filter((c) => c.key !== name), { key: name, left: [old] }];
  }
  if (cleared.length > 0) applied.changed = [...applied.changed.filter((c) => c.key !== 'goals'), { key: 'goals', left: [...(applied.changed.find((c) => c.key === 'goals')?.left as Left[] | undefined ?? []), ...cleared.map((g): Left => ({ id: g.id, text: g.text, left: 'removed', ...(g.added !== undefined ? { added: g.added } : {}) }))] }];
  return applied;
}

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
function sizes(held: Held): { total: RewriteSize; lists: Record<ListName, RewriteSize> } {
  const size = frontierSize(held);
  return {
    total: { items: size.items, tokens: num(tokensOf(size.chars, FRONTIER_CHARS_PER_TOKEN)) },
    lists: Object.fromEntries(size.lists.map((l) => [l.name, { items: l.items, tokens: num(tokensOf(l.chars, FRONTIER_CHARS_PER_TOKEN)) }])) as Record<ListName, RewriteSize>,
  };
}

/** A rewrite's receipt: the whole frontier and each list that held or holds an item, old → new; over `limit` still, the line saying so. */
export function rewriteReceipt(before: Held, after: Held, limit: number): string[] {
  const b = sizes(before), a = sizes(after);
  const lists = LISTS.filter((name) => b.lists[name].items + a.lists[name].items > 0).map((name) => ({ name, before: b.lists[name], after: a.lists[name] }));
  return rewriteLines({ before: b.total, after: a.total }, lists, oversized(after, limit) ? { tokens: num(frontierTokens(after)), limit: num(limit) } : undefined);
}

/** What a wake shows of a party's over-sized state: `limit` while over it and frontier_rewrite is registered (a wake never names a tool the model lacks), the file its last rewrite saved, and the tool its lines name, frontier_rewrite while over-sized. */
export function rewriteWake(party: { oversized?: boolean; replaced?: string }, limit: number, tools: { handoff_compaction?: string; frontier_rewrite?: string }): { oversized?: number; replaced?: string; tool?: string } {
  const over = party.oversized === true && tools.frontier_rewrite !== undefined, tool = over ? tools.frontier_rewrite ?? tools.handoff_compaction : tools.handoff_compaction;
  return { ...(over ? { oversized: limit } : {}), ...(party.replaced !== undefined ? { replaced: party.replaced } : {}), ...(tool !== undefined ? { tool } : {}) };
}
