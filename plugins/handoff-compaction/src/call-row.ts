// A handoff_compaction call as the transcript draws it. Outside the expanded view the call's row draws what the call did
// in place of its raw arguments and result, as an index a person reads at a glance: the next step, the orders, each thread of work with its lists
// (one the work does not go on in folded to one line), the closed threads, the places, each list with what it holds and what changed by name.
// A list's line is a toggle a click opens to one row an item, an item's row a toggle that opens its card with its whole text set as rows;
// then a row for each thing that comes with the call, and its sizes. The expanded view (ctrl+o, --verbose, an export) and the stored result, the one the model reads,
// keep every character. Pure: the row's props arrive as plain data and the tree leaves as plain data.

import { SUBAGENT_CACHE } from './cache-ttl';
import type { SkillNames } from './carry';
import { FORWARD_TOOL } from './frontier-schema';
import { CARD_WIDTH, DID, labelOf, seen, type Mark, type RowItem, type Seen, type SeenList, type SeenThread, type Sight } from '../core/rows';
import { pageOf, type Para } from './item-page';
import { titleOf } from '../core/items';
import type { Change, Frontier, Item } from '../core/frontier';
import { isObject } from '../core/values';
import { num } from './lists';
import { k, type ContextLimit } from './nudge';
import { rowKey, type RowNode } from './wake-row';

/** The props of a tool call's transcript row that decide its drawing (`ui.render`'s ToolUse; a ToolResult row has no `input`). */
export type CallProps = { tool: string; input?: unknown; output?: unknown; isRunning?: boolean; isErrored: boolean; isInterrupted?: boolean; isExpanded?: boolean };

/** What Claude Code measured of the request that made a call (`turn.step` usage): the tokens it wrote, and the context with them; and the skills the party's wake drops and carries as of the call (carry.ts `skillsNamed`). */
export type CallMeasure = { output?: number; context?: number; skills?: SkillNames; /** The frontier as the call left it and what the call did to it (`callSight`): what the lists' lines draw. */ sight?: Sight; /** Where the context number turns colour (nudge.ts `contextLimit`); absent while the party has no marks. */ limit?: ContextLimit; /** The storage's files as the call left them, each with its description when it has one. */ storage?: { name: string; description?: string }[] };

/** What a call's row draws of the frontier it left and of each change: every item without what only the wake reads of it. */
export function callSight(after: Frontier, changes: readonly Change[]): Sight {
  const bare = ({ round: _round, added: _added, ...item }: Item): RowItem => item;
  return {
    frontier: { orders: after.orders.map(bare), places: after.places.map(bare), closed: after.closed, threads: after.threads.map((t) => ({ id: t.id, name: t.name, items: t.items.map(bare) })), ...(after.next === undefined ? {} : { next: after.next }) },
    changes: changes.map((c): Change<RowItem> => (c.op === 'next' || c.op === 'open' || c.op === 'close' || c.op === 'drop' ? c : c.op === 'add' ? { ...c, new: bare(c.new) } : c.op === 'remove' ? { ...c, old: bare(c.old) } : { ...c, old: bare(c.old), new: bare(c.new) })),
  };
}

/** What the items a call added carry, over every list: how many, how many of them with a title, and the characters of those titles beside the characters of the added texts; the decision log's `stored` row keeps it, so a title's cost is read from the log. */
export type CallTitles = { added: number; titled: number; titleChars: number; textChars: number };
export const callTitles = (changes: readonly Change[]): CallTitles => {
  const added = changes.flatMap((c) => (c.op === 'add' ? [c.new] : [])), titled = added.filter((item) => item.title !== undefined);
  return { added: added.length, titled: titled.length, titleChars: titled.reduce((n, item) => n + item.title!.length, 0), textChars: added.reduce((n, item) => n + item.text.length, 0) };
};

/** The marks a fold's toggle opens with: closed, then open. */
export const FOLD_MARK = { closed: '▸ ', open: '▾ ' } as const;

/** The key a fold is opened by, and its toggle's address: the call's key and the line's: a list's or thread's (core/rows.ts `SeenList`), or `storage`, `skills`. */
export const foldKey = (input: unknown, list: string): string => `handoff-compaction:call:${callKey(input)}:${list}`;

/**
 * A row's tree as the surface draws it: each toggle (a list's line, an item's row, the line that turns a list's items over) made the surface's `Button`, whose press opens or closes its key in `opened`
 * and calls `redraw`; every other node as it is.
 */
export function withToggles<T>(node: RowNode | undefined, Button: (props: { key: string; plain: true; children: (T | string)[]; onPress: () => void }) => T, opened: Set<string>, redraw: () => void): T | undefined {
  const draw = (n: RowNode | string): T | string => {
    if (typeof n === 'string') return n;
    const children = n.children?.map(draw), key = String(n.props.key);
    return n.type === 'Button' ? Button({ key, plain: true, children: children ?? [], onPress: () => (opened.delete(key) || opened.add(key), redraw()) }) : ({ type: n.type, props: n.props, ...(children === undefined ? {} : { children }) } as T);
  };
  return node === undefined ? undefined : (draw(node) as T);
}

/** A call's `model` or `cache_1h` as its result's line says it (model-switch.ts `switchAsk`, cache-ttl.ts `cacheAsk`): `changes` at the compaction the call feeds; `waits` for main's next one (a result written before a changing call compacted at any size); `same`, already so; `refused`, a name not taken or a forced 5-minute cache; `ignored`. `value`: the model name or the length; `note`: when, or why not. */
export type CallSetting = { state: 'changes' | 'waits' | 'same' | 'refused' | 'ignored'; value?: string; note?: string };

/** What a call's result says it did and holds. `model`, `cache`: the call's model and cache_1h, absent when it sent none. `when`: the receipt's own words for the install; `sizes`: the result's size line; `changes`: its lines on what changed, as they stand; `storage.held`: the listed files by the result's storage line, absent when it has none. */
export type CallStats = {
  compacts: boolean; when?: string; files: number; without?: string;
  changes: string[];
  storage: { stored: string[]; described: string[]; unlisted: string[]; held?: string[] };
  /** `at` absent: just under `from`, the two rounding alike. */
  below?: { from: string; at?: string }; sizes?: { chars: string; items: string };
  /** The next step the call left as it was, as the result's `next kept:` line carries it. */
  next?: string;
  model?: CallSetting; cache?: CallSetting;
};

/** A call's key in the adapter's measures: its arguments as JSON, which the step that asked for it and its row both carry (a step names no call id). */
export const callKey = (input: unknown): string => rowKey(JSON.stringify(input) ?? '');

/** A result line that names a change of the frontier (core/words.ts), those of results from before threads among them. */
const CHANGE_LINE = /^(?:(?:Added to|Edited in|Removed from|Ticked off in|Moved to) [^:]+: |Opened T\d+ |Closed (?:T\d+|goal) |next (?:set|replaced|removed)$|Places: )/;

/** A result line about the call's `model` or `cache_1h` read back; undefined for any other line. */
function settingOf(line: string): { key: 'model' | 'cache'; setting: CallSetting } | undefined {
  if (line === SUBAGENT_CACHE) return { key: 'cache', setting: { state: 'same', note: "the main chat's process-wide length" } };
  const m = /^(model|cache_1h) (.+)$/.exec(line);
  if (m === null) return undefined;
  const key = m[1] === 'model' ? ('model' as const) : ('cache' as const), named = /^(\S+): (.+)$/.exec(m[2]!);
  if (m[2]!.endsWith(': ignored.') || named === null) return { key, setting: { state: 'ignored', note: m[2]!.replace(/: ignored\.$/, '') } };
  const value = key === 'model' ? named[1]! : named[1] === 'true' ? '1 hour' : '5 minutes', said = named[2]!, refused = /^not taken \((.*)\); you stay on /.exec(said);
  if (/from your next request\.$/.test(said)) return { key, setting: { state: 'changes', value, note: 'from its next request' } };
  if (/after this compaction\.$|from this compaction on\.$/.test(said)) return { key, setting: { state: 'changes', value, note: key === 'model' ? 'from the first request after this compaction' : 'from this compaction on' } };
  if (/your next compaction|main's next compaction on/.test(said)) return { key, setting: { state: 'waits', value, note: "waits for main's next compaction" } };
  if (/already/.test(said)) return { key, setting: { state: 'same', value, note: key === 'model' ? 'already on it' : 'already so' } };
  if (refused !== null) return { key, setting: { state: 'refused', value, note: refused[1]! } };
  if (said.startsWith('FORCE_PROMPT_CACHING_5M=1 ')) return { key, setting: { state: 'refused', value, note: 'FORCE_PROMPT_CACHING_5M=1 keeps 5 minutes' } };
  return { key, setting: { state: 'ignored', value, note: said } };
}

/**
 * Reads a call's result (frontier.ts `receipt` after core/result.ts `resultLines`, lists.ts `sizeLines` and storage.ts
 * `storageApply`, `storageHeld`) back into what it did; undefined for a text that is no stored or updated frontier (a failed call).
 */
export function callStats(result: string): CallStats | undefined {
  const lines = result.split('\n'), door = lines.map((line) => /^Frontier (stored|updated)(?: with (\d+) files? to load)?(?:, without ([^:]+):)?.*$/.exec(line)).find((m) => m !== null);
  if (door === undefined || door === null) return undefined;
  const below = /a call compacts from (\S+) and your context is (?:at (\S+?)|just under that)\./.exec(door[0]);
  const when = /[Ii]t installs ([^.:,]+)/.exec(door[0])?.[1]?.replace(/\byour\b/g, 'the'); // the receipt's first words on the install: "at the end of this turn"
  const stats: CallStats = { compacts: door[1] === 'stored', files: Number(door[2] ?? 0), changes: [], storage: { stored: [], described: [], unlisted: [] }, ...(when !== undefined && door[1] === 'stored' ? { when } : {}), ...(below !== null && door[1] === 'updated' ? { below: { from: below[1]!, ...(below[2] === undefined ? {} : { at: below[2] }) } } : {}), ...(door[3] !== undefined ? { without: door[3] } : {}) };
  for (const line of lines) {
    const setting = settingOf(line); if (setting !== undefined) { stats[setting.key] = setting.setting; continue; }
    if (line.startsWith('next kept: ')) { stats.next = line.slice(11); continue; }
    if (CHANGE_LINE.test(line)) { stats.changes.push(line); continue; }
    const size = /^Frontier: ([\d,]+) characters in (\d+) items/.exec(line), store = /^Storage: (?:none|\d+ files? \((.*)\))$/.exec(line);
    if (size !== null) stats.sizes = { chars: size[1]!, items: size[2]! };
    else if (store !== null) stats.storage.held = store[1] === undefined ? [] : store[1].split(', ');
    else if (line.startsWith('Stored ')) stats.storage.stored.push(line.slice(7).split(' ')[0]!);
    else if (line.startsWith('Described ')) stats.storage.described.push(line.slice(10));
    else if (line.startsWith('Storage no longer lists ')) stats.storage.unlisted.push(line.slice(24));
  }
  return stats;
}

const DIM = { dimColor: true }, LABEL_WIDTH = 11, COUNT_WIDTH = 3, GUTTER = '  ';
/** A row that never wraps: cut at the surface's width with an ellipsis. */
const ONE_ROW = { wrap: 'truncate-end' } as const;
const text = (value: string, props: RowNode['props'] = {}): RowNode => ({ type: 'Text', props, children: [value] });
const quiet = (value: string): RowNode => text(value, DIM);
/** Cells on one line, `between` each two; an undefined cell leaves no gap. */
const joined = (cells: (RowNode | undefined)[], between: RowNode | string): (RowNode | string)[] => cells.filter((c) => c !== undefined).flatMap((c, i) => (i === 0 ? [c] : [between, c]));
/** The line drawn between the row's parts: the next step, the lists, what comes with the call; RULE_CHARS wide, cut at the surface's width. */
const RULE_CHARS = 64;
const RULE: RowNode = text('─'.repeat(RULE_CHARS), { dimColor: true, ...ONE_ROW });
/** A line of the block that is no toggle: its dim label where a toggle's label stands, then its cells, wrapping under their own first word. */
const labelled = (label: string, cells: (RowNode | string)[]): RowNode => ({ type: 'Box', props: { flexDirection: 'row' }, children: [{ type: 'Box', props: { flexShrink: 0 }, children: [quiet(`${GUTTER}${label.padEnd(LABEL_WIDTH)}`)] }, { type: 'Text', props: {}, children: cells }] });

const MARK_COLOR: Record<Mark, string> = { '+': 'success', '~': 'warning', '→': 'suggestion', '✓': 'suggestion', '−': 'error' };
/** How much of an edit's line is drawn: the unchanged words either side of the change, and each side of the change itself. */
const CHANGE_CONTEXT = 20, CHANGE_PART = 40;
/** The characters of names a list's folded line draws for one kind of change, or for the items it holds, before `+N more`; and of an item's text its index row carries, more than the widest surface shows. */
const NAMES_CHARS = 56, SNIPPET_CHARS = 240;
/** The widest the name column of an opened place, file or skill stands: a longer name wraps inside it, so the column beside it stays aligned. */
const NAME_WIDTH = 28;
/** The characters of an untitled item's opening words its index row's toggle holds. */
const LEAD_CHARS = 28;

/** An item's name and the text under it: its title; else the label its text opens with, the text going on after it (core/rows.ts `labelOf`); else none. */
function namedItem(item: Pick<Seen, 'text' | 'title'>): { title?: string; body: string } {
  if (item.title !== undefined) return { title: item.title, body: item.text };
  const label = labelOf(item.text);
  return label === undefined ? { body: item.text } : { title: label.title, body: label.rest };
}

/** An edited item's change on one line: the words it lost (red), an arrow, the words it gained (green), between the nearest unchanged words (dim); undefined when the texts differ in nothing. Words are compared from both ends, so one changed stretch is drawn, cut where it is long. */
function changeLine(was: string, now: string): RowNode | undefined {
  const a = was.split(/(\s+)/), b = now.split(/(\s+)/), one = (words: string[]): string => words.join('').replace(/\s+/g, ' '), cut = (v: string): string => (v.length > CHANGE_PART ? `${v.slice(0, CHANGE_PART)}…` : v);
  let head = 0, tail = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const before = one(a.slice(0, head)), after = one(a.slice(a.length - tail)), lost = one(a.slice(head, a.length - tail)), gained = one(b.slice(head, b.length - tail));
  if (lost === '' && gained === '') return undefined;
  const cells = [text(before.length > CHANGE_CONTEXT ? `…${before.slice(-CHANGE_CONTEXT)}` : before, DIM), text(cut(lost), { color: 'error' }), text(lost !== '' && gained !== '' ? ' → ' : '', DIM), text(cut(gained), { color: 'success' }), text(after.length > CHANGE_CONTEXT ? `${after.slice(0, CHANGE_CONTEXT)}…` : after, DIM)];
  return { type: 'Text', props: {}, children: cells.filter((c) => c.children![0] !== '') };
}

/** The names of `items` on a folded line: each one's title, for one with none its number as `[n]`, or `whole` its text cut at a title's length (a goal is its own name), or nothing when `untitled` is undefined; ` · ` between, as many as NAMES_CHARS take and at least one, then `+N more`. */
function names(items: readonly (Pick<Seen, 'text' | 'title'> & { id?: number; shown?: string })[], untitled: 'number' | 'whole' | undefined): string {
  const all = items.map((item) => namedItem(item).title ?? (untitled === 'whole' && item.text !== '' ? titleOf(item.text) : untitled === undefined || item.id === undefined ? undefined : `[${item.id}]`)).filter((n): n is string => n !== undefined), shown: string[] = [];
  for (const n of all) { if (shown.length > 0 && [...shown, n].join(' · ').length > NAMES_CHARS) break; shown.push(n); }
  const more = items.length - shown.length;
  return shown.length === 0 ? '' : `${shown.join(' · ')}${more > 0 ? ` · +${more} more` : ''}`;
}

/** An untitled item's opening words, the part of its index row that is its toggle: whole words up to LEAD_CHARS, and the text after them. */
function lead(body: string): { lead: string; rest: string } {
  if (body.length <= LEAD_CHARS) return { lead: body, rest: '' };
  const at = body.lastIndexOf(' ', LEAD_CHARS), cut = at < LEAD_CHARS / 2 ? LEAD_CHARS : at;
  return { lead: body.slice(0, cut), rest: body.slice(cut) };
}

/** An item of an opened list on one row of its index: a toggle that opens it, holding a bar in its change's colour (dim for one the call left alone; `✓` for a finished one), its number and its name in a column as wide as the list's widest (`titleWidth`), an untitled one's opening words in the name's place; then who a step waits on and the start of its text, cut at the surface's width (a toggle's own text wraps, so the cut part stands beside it). */
function indexRow(item: Seen, key: string, numberWidth: number, titleWidth: number): RowNode {
  const { title, body } = namedItem(item), gone = item.mark === '−', flat = body.replace(/\s+/g, ' ').trim(), opening = title === undefined ? lead(flat) : { lead: title.padEnd(titleWidth), rest: flat };
  return { type: 'Box', props: { flexDirection: 'row', ...ONE_ROW_BOX }, children: [
    { type: 'Box', props: { flexShrink: 0 }, children: [{ type: 'Button', props: { key, plain: true }, children: [text(item.done === true && !gone ? '✓' : '▌', item.mark === undefined ? DIM : { color: MARK_COLOR[item.mark] }), text(` ${(item.shown ?? String(item.id)).padStart(numberWidth)}  `, DIM), text(opening.lead, gone ? DIM : title === undefined ? {} : { bold: true })] }] },
    ...(opening.rest === '' && item.waits === undefined ? [] : [{ type: 'Text' as const, props: ONE_ROW, children: [title === undefined ? '' : '  ', ...(item.waits === undefined ? [] : [text(`${title === undefined ? ' ' : ''}⧖ ${item.waits}  `, { color: 'warning' })]), text(opening.rest.slice(0, SNIPPET_CHARS), title !== undefined || gone ? DIM : {})] }]),
  ] };
}

/** An opened item, a card bordered in its change's colour (dim for one the call left alone): its head a toggle that closes it, with its number, name and what the call did to it in a word; who a step waits on; its text set as rows (item-page.ts `pageOf`), a code span coloured; under an edited one its change (`changeLine`), then the text it had, whole and dim. A removed one is dim. */
function card(item: Seen, key: string): RowNode {
  const { title, body } = namedItem(item), gone = item.mark === '−', did = item.mark === undefined ? undefined : DID[item.mark], was = item.old !== undefined && item.old.text !== item.text ? item.old.text : undefined;
  const change = was !== undefined ? changeLine(was, item.text) : undefined;
  const para = (p: Para, dim = gone): RowNode => {
    const spans: RowNode = { type: 'Text', props: dim ? DIM : {}, children: p.spans.map((s) => (s.code === true && !dim ? text(s.text, { color: 'suggestion' }) : s.text)) };
    return p.bullet ? { type: 'Box', props: { flexDirection: 'row' }, children: [{ type: 'Box', props: { flexShrink: 0 }, children: [quiet('· ')] }, spans] } : spans;
  };
  return { type: 'Box', props: { flexDirection: 'row' }, children: [{ type: 'Box', props: { flexDirection: 'column', borderStyle: 'round', paddingX: 1, width: CARD_WIDTH, flexShrink: 1, ...(item.mark === undefined ? { borderDimColor: true } : { borderColor: MARK_COLOR[item.mark] }) }, children: [
    { type: 'Button', props: { key, plain: true }, children: [{ type: 'Text', props: ONE_ROW, children: joined([quiet(item.shown ?? String(item.id)), title === undefined ? undefined : text(title, gone ? DIM : { bold: true }), did === undefined ? undefined : text(did, { color: MARK_COLOR[item.mark!] })], '  ') }] },
    ...(item.waits === undefined ? [] : [text(`⧖ waits on ${item.waits}`, { color: 'warning' })]),
    ...pageOf(body).map((p) => para(p)),
    ...(change === undefined ? [] : [change]),
    ...(was !== undefined ? [quiet('before'), ...pageOf(was).map((p) => para(p, true))] : []),
  ] }] };
}

/** The key one item of a list's fold is opened by. And the key that turns every item of the list over: opened ones closed, closed ones opened. */
export const itemKey = (input: unknown, list: string, item: number | string): string => `${foldKey(input, list)}:${item}`;
export const allKey = (input: unknown, list: string): string => `${foldKey(input, list)}:all`;

/** A toggle's line held to one screen row at any width: the engine draws a toggle's own text wrapping whatever it asks, so the box hides all under the first row. */
const ONE_ROW_BOX = { height: 1, overflow: 'hidden' } as const;
const oneRow = (node: RowNode): RowNode => ({ type: 'Box', props: ONE_ROW_BOX, children: [node] });
/** A line a click opens: a toggle with its mark, its dim label and its cells, never wrapping; opened, `rows` under it, indented. */
function fold(key: string, label: string, cells: (RowNode | undefined)[], rows: () => RowNode[], opened: ReadonlySet<string>): RowNode[] {
  const open = opened.has(key);
  const toggle: RowNode = { type: 'Button', props: { key, plain: true }, children: [{ type: 'Text', props: ONE_ROW, children: [quiet(open ? FOLD_MARK.open : FOLD_MARK.closed), quiet(label.padEnd(LABEL_WIDTH)), ...joined(cells, '  ')] }] };
  return open ? [oneRow(toggle), { type: 'Box', props: { flexDirection: 'column', marginLeft: GUTTER.length + 1 }, children: rows() }] : [oneRow(toggle)];
}

/** One change's names on a folded line, in the change's colour after its sign, cut as a list's are (`names`). */
const marked = (mark: Mark, all: string[]): RowNode | undefined => (all.length === 0 ? undefined : text(`${mark} ${names(all.map((title) => ({ title, text: '' })), undefined)}`, { color: MARK_COLOR[mark] }));
/** The names a call left alone, dim. */
const unmarked = (all: string[]): RowNode | undefined => (all.length === 0 ? undefined : quiet(names(all.map((title) => ({ title, text: '' })), undefined)));
/** Whether a folded line leaves some of these names out (`names`). */
const overflows = (all: string[]): boolean => all.length > 1 && all.join(' · ').length > NAMES_CHARS;

/** Rows of two aligned columns, each behind a bar: the name in a column as wide as the widest (NAME_WIDTH at most), the value beside it, wrapping under its own first word. `color`: the value's, and `bar` the bar's (dim when none); a `gone` row is dim. */
function pairRows(rows: { name: string; value: string; color: string; bar?: string; gone?: boolean }[]): RowNode[] {
  const width = Math.min(NAME_WIDTH, Math.max(0, ...rows.map((row) => row.name.length)));
  return rows.map(({ name, value, color, bar, gone }) => ({ type: 'Box', props: { flexDirection: 'row' }, children: [
    { type: 'Box', props: { flexShrink: 0 }, children: [text('▌ ', bar === undefined ? DIM : { color: bar })] },
    { type: 'Box', props: { flexShrink: 0, width: width + 2 }, children: [text(value === '' ? name.padEnd(width) : name.padEnd(width + 2), gone ? DIM : { bold: true })] },
    ...(value === '' ? [] : [text(value, gone ? DIM : { color })]),
  ] }));
}

/**
 * One list's line, a toggle: what it holds, then by name what the call did to its items, each kind behind its mark in its colour,
 * or for a list the call left alone the names of what it holds (dim). Opened, its items under it as an index, one row each (`indexRow`), and the line that opens them all;
 * an item opened is its card (`card`). A list that holds and lost nothing draws no line.
 */
function listLines({ key, name, held, items }: SeenList, input: unknown, opened: ReadonlySet<string>): RowNode[] {
  if (items.length === 0) return [];
  const whole = name === 'goals' || name === 'closed', groups = didTo(items, whole), rest = groups.length > 0 ? '' : names(items, whole ? 'whole' : undefined);
  return fold(foldKey(input, key), name, [countCell(held), ...groups, rest === '' ? undefined : quiet(rest)], () => {
    const all = opened.has(allKey(input, key)), numberWidth = Math.max(...items.map((item) => (item.shown ?? String(item.id)).length)), titleWidth = Math.max(...items.map((item) => namedItem(item).title?.length ?? 0));
    const rows = items.map((item) => { const at = itemKey(input, key, item.id); return opened.has(at) !== all ? card(item, at) : indexRow(item, at, numberWidth, titleWidth); });
    const turn: RowNode[] = items.length < 2 ? [] : [oneRow({ type: 'Button', props: { key: allKey(input, key), plain: true }, children: [text(all ? `close all ${items.length}` : `open all ${items.length}`, { dimColor: true, underline: true })] })];
    return [...rows, ...turn];
  }, opened);
}
/** What the call did to `items`, by name, one cell a mark; none when it left them alone. */
const didTo = (items: readonly Seen[], whole: boolean): RowNode[] =>
  (Object.keys(MARK_COLOR) as Mark[]).flatMap((mark) => {
    const marked = items.filter((item) => item.mark === mark);
    return marked.length === 0 ? [] : [text(`${mark} ${names(marked, whole ? 'whole' : 'number')}`, { color: MARK_COLOR[mark] })];
  });

/** A thread: one the work goes on in, its name over its lists; any other a toggle with what each of its lists holds, opening to them. */
function threadLines({ key, name, mark, going, lists }: SeenThread, input: unknown, opened: ReadonlySet<string>): RowNode[] {
  const rows = (): RowNode[] => lists.flatMap((list) => listLines(list, input, opened)), cells = [text(name, mark === '−' ? DIM : { bold: true }), mark === undefined ? undefined : text(`${mark} ${mark === '+' ? 'opened' : DID[mark]}`, { color: MARK_COLOR[mark] })];
  if (going) return [labelled(key, joined(cells, '  ')), { type: 'Box', props: { flexDirection: 'column', marginLeft: GUTTER.length }, children: rows() }];
  return fold(foldKey(input, key), key, [...cells, quiet(lists.flatMap((l) => (l.held === 0 ? [] : [`${l.name} ${l.held}`])).join(' · '))], rows, opened);
}
const countCell = (count: number | undefined): RowNode | undefined => (count === undefined ? undefined : text(String(count).padEnd(COUNT_WIDTH), count === 0 ? DIM : {}));

/** The call's model or prompt-cache length when it sent one: the value it changes to (green) and when, one that waits (yellow), one not taken (red) and why, one already so or ignored (dim). */
function settingCell(s: CallSetting): RowNode {
  const note = s.note === undefined ? [] : [quiet(` ${s.note}`)];
  if (s.state === 'changes' || s.state === 'waits') return { type: 'Text', props: {}, children: [text(s.value ?? '', { color: s.state === 'changes' ? 'success' : 'warning' }), ...note] };
  if (s.state === 'refused') return { type: 'Text', props: {}, children: [text(`${s.value ?? ''} not taken`, { color: 'error' }), ...note] };
  return quiet(s.state === 'same' ? `${s.value ?? ''} ${s.note ?? ''}`.replace(/\s+/g, ' ').trim() : `ignored${s.note === undefined ? '' : `: ${s.note}`}`);
}

/** The next step as the frontier holds it after the call, up to three rows: the text the call sent, marked `+` (green) when it is the first and `~` (yellow) when it replaced one, or the text it kept; `missing` (red) when the frontier holds none. Its whole text is the expanded view's. */
function nextLine(stats: CallStats, sight: Sight | undefined, lacks: string[]): RowNode {
  const held = sight === undefined ? stats.next : sight.frontier.next, change = sight?.changes.find((c) => c.op === 'next');
  if (held === undefined) return labelled('next', [lacks.includes('next') ? text('missing', { color: 'error' }) : quiet('as the call says')]);
  const mark = change === undefined ? [] : change.old === undefined ? [text('+ ', { color: 'success' })] : [text('~ ', { color: 'warning' })];
  return { type: 'Box', props: { flexDirection: 'row' }, children: [{ type: 'Box', props: { flexShrink: 0 }, children: [quiet(`${GUTTER}${'next'.padEnd(LABEL_WIDTH)}`), ...mark] }, { type: 'Text', props: { maxLines: 3 }, children: [held] }] };
}

/** The places' line, folding as a list's does: how many are held, then by name what the call did to them, or the names held. Opened, one place a row, its name and its location (`pairRows`). */
function placesLines({ key, held, items }: SeenList, input: unknown, opened: ReadonlySet<string>): RowNode[] {
  if (items.length === 0) return [];
  const groups = didTo(items, false);
  return fold(foldKey(input, key), key, [countCell(held), ...groups, groups.length > 0 ? undefined : quiet(names(items, 'number'))], () => pairRows(items.map((p) => ({ name: p.title ?? String(p.id), value: p.text, color: 'suggestion', gone: p.mark === '−', ...(p.mark === undefined ? {} : { bar: MARK_COLOR[p.mark] }) }))), opened);
}

const files = (n: number): string => `${n} ${n === 1 ? 'file' : 'files'}`;
/** The storage's line, only when it holds or changed a file: how many, then by name what the call stored, described and unlisted, and the rest. It folds when a description is at hand or a name is left out: opened, one file a row, its name and description. */
function storageLines(stats: CallStats, input: unknown, measure: CallMeasure | undefined, opened: ReadonlySet<string>): RowNode[] {
  const { stored, described, unlisted, held } = stats.storage, all = held ?? [];
  if (all.length + stored.length + described.length + unlisted.length === 0) return [];
  const changed = described.filter((n) => !stored.includes(n)), rest = all.filter((n) => !stored.includes(n) && !changed.includes(n));
  const cells = [held === undefined ? undefined : text(files(held.length)), marked('+', stored), marked('~', changed), marked('−', unlisted), unmarked(rest)];
  const about = new Map((measure?.storage ?? []).flatMap((f) => (f.description === undefined ? [] : [[f.name, f.description] as const])));
  if (about.size === 0 && ![stored, changed, unlisted, rest].some(overflows)) return [labelled('storage', joined(cells, '  '))];
  const row = (name: string, mark: Mark | undefined) => ({ name, value: about.get(name) ?? '', color: 'suggestion', gone: mark === '−', ...(mark === undefined ? {} : { bar: MARK_COLOR[mark] }) });
  return fold(foldKey(input, 'storage'), 'storage', cells, () => pairRows([...all.map((n) => row(n, stored.includes(n) ? '+' : changed.includes(n) ? '~' : undefined)), ...unlisted.map((n) => row(n, '−'))]), opened);
}

/** The skills' line, only for a call that compacts (`statLines`) and only when its wake drops or carries one: the dropped (red) and the kept (green), each named by its word, `(keep_skills)` on one the call named. It folds when a name is left out: opened, one skill a row. */
function skillLines(skills: SkillNames | undefined, input: unknown, opened: ReadonlySet<string>): RowNode[] {
  if (skills === undefined || skills.drops.length + skills.carries.length === 0) return [];
  const named = (n: string): boolean => skills.kept?.includes(n) === true, kept = skills.carries.map((n) => (named(n) ? `${n} (keep_skills)` : n));
  const cell = (word: string, all: string[], color: string): RowNode | undefined => (all.length === 0 ? undefined : text(`${word} ${names(all.map((title) => ({ title, text: '' })), undefined)}`, { color }));
  const cells = [cell('dropped', skills.drops, 'error'), cell('kept', kept, 'success')];
  if (!overflows(skills.drops) && !overflows(kept)) return [labelled('skills', joined(cells, '  '))];
  return fold(foldKey(input, 'skills'), 'skills', cells, () => pairRows([
    ...skills.drops.map((name) => ({ name, value: 'dropped', color: 'error', bar: 'error' })),
    ...skills.carries.map((name) => ({ name, value: named(name) ? 'kept (keep_skills)' : 'kept', color: 'success', bar: 'success' })),
  ]), opened);
}

/** The size line: the frontier's, the call's own arguments and the tokens its request wrote, the context at the call. Labels and units dim, numbers bright, each group's in its own colour: the frontier's blue, the call's bold, the context's by how full it is against `limit`. */
function sizeLine(stats: CallStats, input: unknown, measure: CallMeasure | undefined): RowNode {
  const group = (...cells: RowNode[]): RowNode => ({ type: 'Text', props: {}, children: cells }), bright = (value: string): RowNode => text(value, { bold: true });
  const { context, limit, output } = measure ?? {};
  return labelled('size', joined([
    stats.sizes === undefined ? undefined : group(quiet('frontier '), text(stats.sizes.chars, { color: 'suggestion' }), quiet(' chars in '), text(stats.sizes.items, { color: 'suggestion' }), quiet(stats.sizes.items === '1' ? ' item' : ' items')),
    group(quiet('call '), bright(num((JSON.stringify(input) ?? '').length)), quiet(' chars'), ...(output === undefined ? [] : [quiet(', '), bright(num(output)), quiet(' tokens')])),
    context === undefined ? undefined : group(quiet('context '), ...(limit === undefined ? [bright(k(context))] : [text(k(context), { color: context >= limit.alarm ? 'error' : context >= limit.warn ? 'warning' : 'success' }), quiet(' of '), text(k(limit.most))])),
  ], quiet(' · ')));
}

/** What the call left of the frontier: the orders, each thread, the closed threads, the places; `goals` missing said where the frontier lacks them. Of a call whose frontier the conversation does not keep, what its result says it changed. */
function frontierLines(stats: CallStats, sight: Sight | undefined, lacks: string[], input: unknown, opened: ReadonlySet<string>): RowNode[] {
  const missing = lacks.includes('goals') ? [labelled('goals', [text('missing', { color: 'error' })])] : [];
  if (sight === undefined) return [...missing, ...stats.changes.map((line) => text(`${GUTTER}${line}`, { ...DIM, ...ONE_ROW }))];
  const { orders, threads, closed, places } = seen(sight);
  return [...listLines(orders, input, opened), ...missing, ...threads.flatMap((t) => threadLines(t, input, opened)), ...listLines(closed, input, opened), ...placesLines(places, input, opened)];
}

/**
 * The block under a call's row, in three parts with a line between: the next step (`nextLine`); the frontier (`frontierLines`);
 * then a labelled row for each thing that comes with the call, only what it has: the storage's files (`storageLines`), the skills its wake
 * drops and keeps (`skillLines`), the files it loads, the reply's length (its text is the party's final message below),
 * the model and the prompt-cache length it sent; and its size (`sizeLine`).
 */
function statLines(stats: CallStats, input: unknown, measure: CallMeasure | undefined, opened: ReadonlySet<string>): RowNode[] {
  const lacks = stats.without?.split(' and ') ?? [], sent = isObject(input) ? input.reply : undefined, reply = typeof sent === 'string' && sent.trim() !== '' ? sent : undefined;
  return [
    nextLine(stats, measure?.sight, lacks), RULE,
    ...frontierLines(stats, measure?.sight, lacks, input, opened),
    RULE,
    ...storageLines(stats, input, measure, opened),
    ...(stats.compacts ? skillLines(measure?.skills, input, opened) : []),
    ...(stats.files === 0 ? [] : [labelled('load', [text(files(stats.files))])]),
    ...(reply === undefined ? [] : [labelled('reply', [text(`${num(reply.length)} chars, the final message below`)])]),
    ...(stats.model === undefined ? [] : [labelled('model', [settingCell(stats.model)])]),
    ...(stats.cache === undefined ? [] : [labelled('cache', [settingCell(stats.cache)])]),
    sizeLine(stats, input, measure),
  ];
}

const ours = (row: CallProps): boolean => row.isExpanded !== true && !row.isErrored && row.isInterrupted !== true && (row.tool.endsWith(`__${FORWARD_TOOL}`));

/**
 * What a tool call's row draws in the engine's place, or undefined where the engine draws it: only a handoff_compaction
 * call, folded, running or answered with a stored or updated frontier. `measure`: what Claude Code measured of its request.
 * `opened`: the folds the person opened: a list's, the places', the storage's or the skills' (`foldKey`), drawing its rows under its line, an item's (`itemKey`), drawing its card, and a list's turn-over (`allKey`).
 */
export function callRow(row: CallProps, measure?: CallMeasure, opened: ReadonlySet<string> = new Set()): RowNode | undefined {
  if (!ours(row)) return undefined;
  const stats = typeof row.output === 'string' ? callStats(row.output) : undefined;
  if (stats === undefined && row.output !== undefined) return undefined;
  const state = stats === undefined ? [text('  writing the frontier', DIM)]
    : stats.compacts ? [text('  frontier stored', { color: 'success' }), text(` · compacts${stats.when === undefined ? '' : ` ${stats.when}`}`, DIM)]
    : [text('  frontier updated', { color: 'warning' }), text(stats.below === undefined ? ' · nothing compacts' : ` · compacts from ${stats.below.from}, the context is ${stats.below.at === undefined ? 'just under that' : `at ${stats.below.at}`}`, DIM)];
  const head: RowNode = { type: 'Text', props: {}, children: [text('● ', stats === undefined ? DIM : { color: 'success' }), text(FORWARD_TOOL, { bold: true }), ...state, ...(stats?.without === undefined ? [] : [text(` · without ${stats.without}`, { color: 'warning' })])] };
  const block: RowNode[] = stats === undefined ? [] : [{ type: 'Box', props: { flexDirection: 'row' }, children: [{ type: 'Box', props: { flexShrink: 0 }, children: [text('  ⎿  ', DIM)] }, { type: 'Box', props: { flexDirection: 'column', flexGrow: 1 }, children: statLines(stats, row.input, measure, opened) }] }];
  return { type: 'Box', props: { flexDirection: 'column', marginTop: 1 }, children: [head, ...block] };
}

/** What the result block under a call's row draws: nothing for a call `callRow` drew whole, else undefined (the engine's). */
export function callResultRow(row: CallProps): RowNode | undefined {
  return ours(row) && typeof row.output === 'string' && callStats(row.output) !== undefined ? { type: 'Box', props: { display: 'none' } } : undefined;
}
