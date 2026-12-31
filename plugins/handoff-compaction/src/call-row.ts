// A handoff_compaction call as the transcript draws it. Outside the expanded view the call's row draws what the call did
// in place of its raw arguments and result, as an index a person reads at a glance: the next step, each list with what it holds and what changed by name,
// a list's line a toggle a click opens to one row an item, an item's row a toggle that opens its card with its whole text set as rows;
// the places fold the same way, to one row a place; then a row for each thing that comes with the call, and its sizes. The expanded view (ctrl+o, --verbose, an export) and the stored result, the one the model reads,
// keep every character. Pure: the row's props arrive as plain data and the tree leaves as plain data.

import { SUBAGENT_CACHE } from './cache-ttl';
import type { SkillNames } from './carry';
import { FORWARD_TOOL } from './frontier-schema';
import { CARD_WIDTH, labelOf } from '../core/rows';
import { pageOf, type Para } from './item-page';
import { titleOf } from '../core/items';
import { emptyLists, isObject, LISTS, readChange, type ListName, type Lists } from '../core/frontier';
import { readPatch } from '../core/patch';
import { LEFT_SHOWN_CHARS } from '../core/words';
import { num, TEXTS, WORDS, type Held, type TextName } from './lists';
import { k, type ContextLimit } from './nudge';
import { rowKey, type RowNode } from './wake-row';

/** The props of a tool call's transcript row that decide its drawing (`ui.render`'s ToolUse; a ToolResult row has no `input`). */
export type CallProps = { tool: string; input?: unknown; output?: unknown; isRunning?: boolean; isErrored: boolean; isInterrupted?: boolean; isExpanded?: boolean };

/** What Claude Code measured of the request that made a call (`turn.step` usage): the tokens it wrote, and the context with them; and the skills the party's wake drops and carries as of the call (carry.ts `skillsNamed`). */
export type CallMeasure = { output?: number; context?: number; skills?: SkillNames; /** Each list's items as the call left them (`callItems`): what a list's opened line draws. */ items?: CallItems; /** Where the context number turns colour (nudge.ts `contextLimit`); absent while the party has no marks. */ limit?: ContextLimit; /** The places as the call left them, and those it removed (`callPlaces`). */ places?: CallPlace[]; /** The storage's files as the call left them, each with its description when it has one. */ storage?: { name: string; description?: string }[] };

/** One place of the frontier as a call left it: what the call did to it (`mark`, none when it left it), and the location; a removed one keeps the location it had, one known from the arguments alone has none. */
export type CallPlace = { key: string; place?: string; mark?: Mark };
/** The places a call left, then those it removed, each marked with what it did; `before`: the map it changed. */
export const callPlaces = (before: Record<string, string> = {}, after: Record<string, string> = {}): CallPlace[] => [
  ...Object.entries(after).map(([key, place]): CallPlace => ({ key, place, ...(!Object.hasOwn(before, key) ? { mark: '+' } : before[key] !== place ? { mark: '~' } : {}) })),
  ...Object.entries(before).filter(([key]) => !Object.hasOwn(after, key)).map(([key, place]): CallPlace => ({ key, place, mark: '-' })),
];

/** Each list's items by number: those a call left held, and those it removed or closed, each with its title and who it waits on; `was`: the text of one whose text the call changed, before it. */
export type CallItems = Partial<Record<ListName, { id: number; text: string; was?: string; title?: string; waits?: string }[]>>;

/** What the items a call added carry, over every list: how many, how many of them with a title, and the characters of those titles beside the characters of the added texts; the decision log's `stored` row keeps it, so a title's cost is read from the log. */
export type CallTitles = { added: number; titled: number; titleChars: number; textChars: number };
/** `before`: the lists the call changed, empty for a rewrite, which adds every item anew. */
export const callTitles = (before: Held['lists'], after: Held['lists']): CallTitles => {
  const added = LISTS.flatMap((name) => after[name].items.filter((item) => !before[name].items.some((b) => b.id === item.id)));
  return { added: added.length, titled: added.filter((item) => item.title !== undefined).length, titleChars: added.reduce((n, item) => n + (item.title?.length ?? 0), 0), textChars: added.reduce((n, item) => n + item.text.length, 0) };
};

/** Each list's items as a call left them, an edited one with the text it had, and the items it removed or closed, whose whole texts neither its arguments nor its result carry; `before`: the lists the call changed, empty for a rewrite, which numbers every item anew. */
export const callItems = (before: Held['lists'], after: Held['lists']): CallItems =>
  Object.fromEntries(LISTS.map((name) => {
    const was = new Map(before[name].items.map((b) => [b.id, b.text])), named = ({ id, text, title, waits }: Held['lists'][ListName]['items'][number]) => ({ id, text, ...(title === undefined ? {} : { title }), ...(waits === undefined ? {} : { waits }) }), now = after[name].items.map((item) => ({ ...named(item), ...(was.has(item.id) && was.get(item.id) !== item.text ? { was: was.get(item.id)! } : {}) }));
    return [name, [...now, ...before[name].items.filter((b) => !now.some((a) => a.id === b.id)).map(named)].sort((a, b) => a.id - b.id)];
  }));

/** The marks a fold's toggle opens with: closed, then open. */
export const FOLD_MARK = { closed: '▸ ', open: '▾ ' } as const;

/** A line that folds: a list's, or one of the card's own. */
export type FoldName = ListName | 'places' | 'storage' | 'skills';
/** The key a fold is opened by, and its toggle's address: the call's key and the line. */
export const foldKey = (input: unknown, list: FoldName): string => `handoff-compaction:call:${callKey(input)}:${list}`;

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

/** One list's changes by item number, as the result's lines name them; `was`: the text a removed, closed or edited item had, as the result shows it (cut at lists.ts `LEFT_SHOWN_CHARS`). */
export type ListChange = { added: number[]; edited: number[]; removed: number[]; was: Record<number, string> };

/** A call's `model` or `cache_1h` as its result's line says it (model-switch.ts `switchAsk`, cache-ttl.ts `cacheAsk`): `changes` at the compaction the call feeds; `waits` for main's next one (a result written before a changing call compacted at any size); `same`, already so; `refused`, a name not taken or a forced 5-minute cache; `ignored`. `value`: the model name or the length; `note`: when, or why not. */
export type CallSetting = { state: 'changes' | 'waits' | 'same' | 'refused' | 'ignored'; value?: string; note?: string };

/** What a call's result says it did and holds. `model`, `cache`: the call's model and cache_1h, absent when it sent none. `when`: the receipt's own words for the install; `sizes`: the result's size line, `held` each list's items by it (a list it leaves out holds none); `storage.held`: the listed files by the result's storage line, absent when it has none. */
export type CallStats = { places?: { held?: number; set?: number; removed?: number };
  compacts: boolean; when?: string; files: number; without?: string;
  lists: Partial<Record<ListName, ListChange>>; texts: Partial<Record<TextName, 'set' | 'replaced'>>;
  storage: { stored: string[]; described: string[]; unlisted: string[]; held?: string[] };
  /** `at` absent: just under `from`, the two rounding alike. */
  below?: { from: string; at?: string }; sizes?: { chars: string; items: string }; held?: Record<ListName, number>;
  /** The next step the call left as it was, as the result's `next kept:` line carries it. */
  next?: string;
  model?: CallSetting; cache?: CallSetting;
};

/** A call's key in the adapter's measures: its arguments as JSON, which the step that asked for it and its row both carry (a step names no call id). */
export const callKey = (input: unknown): string => rowKey(JSON.stringify(input) ?? '');

const isList = (name: string): name is ListName => (LISTS as readonly string[]).includes(name);
const ids = (text: string): number[] => [...text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));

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
 * Reads a call's result (frontier.ts `receipt` after lists.ts `listApply`, `textApply`, `sizeLines` and storage.ts
 * `storageApply`, `storageHeld`) back into what it did; undefined for a text that is no stored or updated frontier (a failed call).
 */
export function callStats(result: string): CallStats | undefined {
  const lines = result.split('\n'), door = lines.map((line) => /^Frontier (stored|updated)(?: with (\d+) files? to load)?(?:, without ([^:]+):)?.*$/.exec(line)).find((m) => m !== null);
  if (door === undefined || door === null) return undefined;
  const below = /a call compacts from (\S+) and your context is (?:at (\S+?)|just under that)\./.exec(door[0]);
  const when = /[Ii]t installs ([^.:,]+)/.exec(door[0])?.[1]?.replace(/\byour\b/g, 'the'); // the receipt's first words on the install: "at the end of this turn"
  const stats: CallStats = { compacts: door[1] === 'stored', files: Number(door[2] ?? 0), lists: {}, texts: {}, storage: { stored: [], described: [], unlisted: [] }, ...(when !== undefined && door[1] === 'stored' ? { when } : {}), ...(below !== null && door[1] === 'updated' ? { below: { from: below[1]!, ...(below[2] === undefined ? {} : { at: below[2] }) } } : {}), ...(door[3] !== undefined ? { without: door[3] } : {}) };
  const places = (): NonNullable<CallStats['places']> => (stats.places ??= {});
  const change = (name: string): ListChange | undefined => (isList(name) ? (stats.lists[name] ??= { added: [], edited: [], removed: [], was: {} }) : undefined);
  for (const line of lines) {
    const setting = settingOf(line); if (setting !== undefined) { stats[setting.key] = setting.setting; continue; }
    const moved = /^Places: (?:(\d+) set)?(?:, )?(?:(\d+) removed)?$/.exec(line); if (moved !== null) { Object.assign(places(), { set: Number(moved[1] ?? 0), removed: Number(moved[2] ?? 0) }); continue; }
    if (line.startsWith('next kept: ')) { stats.next = line.slice(11); continue; }
    const list = /^(Added to|Edited in|Removed from) (\w+): (.*)$/.exec(line), text = /^(\w+) (set|replaced)$/.exec(line), size = /^Frontier: ([\d,]+) characters in (\d+) items(?: \((.+)\))?$/.exec(line), store = /^Storage: (?:none|\d+ files? \((.*)\))$/.exec(line);
    const closed = /^Closed goal \[(\d+)\](?:: (.*)\. Remove or edit every item only it needed)?/.exec(line); if (closed !== null) { const goals = change('goals')!; goals.removed.push(Number(closed[1])); if (closed[2] !== undefined) goals.was[Number(closed[1])] = closed[2]; continue; }
    if (list !== null) {
      const c = change(list[2]!), left = /^\[(\d+)\](?:, was:)? (.+)$/.exec(list[3]!);
      c?.[list[1] === 'Added to' ? 'added' : list[1] === 'Edited in' ? 'edited' : 'removed'].push(...(list[1] === 'Added to' ? ids(list[3]!) : ids(list[3]!).slice(0, 1)));
      if (c !== undefined && list[1] !== 'Added to' && left !== null) c.was[Number(left[1])] = left[2]!;
    }
    else if (text !== null && (TEXTS as readonly string[]).includes(text[1]!)) stats.texts[text[1] as TextName] = text[2] as 'set' | 'replaced';
    else if (size !== null) (stats.sizes = { chars: size[1]!, items: size[2]! }), (stats.held = Object.fromEntries(LISTS.map((name) => [name, Number(new RegExp(`\\b${name} (\\d+)`).exec(size[3] ?? '')?.[1] ?? 0)])) as Record<ListName, number>), /\bplaces (\d+)/.test(size[3] ?? '') && (places().held = Number(/\bplaces (\d+)/.exec(size[3]!)![1]));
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

/** What a call did to an item, a place or a file: added, edited, removed. */
type Mark = '+' | '~' | '-';
/** An item as a list's opened line draws it; `mark`, what the call did to it; `was`, the text an edited one had. */
type Shown = { id?: number; text: string; mark?: Mark; was?: string; title?: string; waits?: string };
const MARK_COLOR = { '+': 'success', '~': 'warning', '-': 'error' } as const;
const NOT_HELD = `its other items are not known, and a removed or edited item's old text is cut at ${LEFT_SHOWN_CHARS} characters: the conversation does not keep this call's items`;
/** How much of an edit's line is drawn: the unchanged words either side of the change, and each side of the change itself. */
const CHANGE_CONTEXT = 20, CHANGE_PART = 40;
/** The characters of names a list's folded line draws for one kind of change, or for the items it holds, before `+N more`; and of an item's text its index row carries, more than the widest surface shows. */
const NAMES_CHARS = 56, SNIPPET_CHARS = 240;
/** The widest the name column of an opened place, file or skill stands: a longer name wraps inside it, so the column beside it stays aligned. */
const NAME_WIDTH = 28;
const NOT_HELD_PLACES = "its other places are not known: the conversation does not keep this call's places";
/** The characters of an untitled item's opening words its index row's toggle holds. */
const LEAD_CHARS = 28;
/** An opened item's card: as wide as a line reads well, narrower where the surface is. */

/** An item's name and the text under it: its title; else the label its text opens with, the text going on after it (core/rows.ts `labelOf`); else none. */
function namedItem(item: Shown): { title?: string; body: string } {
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
function names(items: Shown[], untitled: 'number' | 'whole' | undefined): string {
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

/** An item of an opened list on one row of its index: a toggle that opens it, holding a bar in its change's colour (dim for one the call left alone), its number and its name in a column as wide as the list's widest (`titleWidth`), an untitled one's opening words in the name's place; then who a step waits on and the start of its text, cut at the surface's width (a toggle's own text wraps, so the cut part stands beside it). */
function indexRow(item: Shown, key: string, numberWidth: number, titleWidth: number): RowNode {
  const { title, body } = namedItem(item), gone = item.mark === '-', flat = body.replace(/\s+/g, ' ').trim(), opening = title === undefined ? lead(flat) : { lead: title.padEnd(titleWidth), rest: flat };
  return { type: 'Box', props: { flexDirection: 'row', ...ONE_ROW_BOX }, children: [
    { type: 'Box', props: { flexShrink: 0 }, children: [{ type: 'Button', props: { key, plain: true }, children: [text('▌', item.mark === undefined ? DIM : { color: MARK_COLOR[item.mark] }), text(` ${(item.id === undefined ? '' : String(item.id)).padStart(numberWidth)}  `, DIM), text(opening.lead, gone ? DIM : title === undefined ? {} : { bold: true })] }] },
    ...(opening.rest === '' && item.waits === undefined ? [] : [{ type: 'Text' as const, props: ONE_ROW, children: [title === undefined ? '' : '  ', ...(item.waits === undefined ? [] : [text(`${title === undefined ? ' ' : ''}⧖ ${item.waits}  `, { color: 'warning' })]), text(opening.rest.slice(0, SNIPPET_CHARS), title !== undefined || gone ? DIM : {})] }]),
  ] };
}

/** An opened item, a card bordered in its change's colour (dim for one the call left alone): its head a toggle that closes it, with its number, name and what the call did to it in a word; who a step waits on; its text set as rows (item-page.ts `pageOf`), a code span coloured; under an edited one its change (`changeLine`), then the text it had, whole and dim. A removed one is dim. */
function card(item: Shown, key: string, list: ListName): RowNode {
  const { title, body } = namedItem(item), gone = item.mark === '-', did = item.mark === undefined ? undefined : item.mark === '+' ? 'added' : item.mark === '~' ? 'edited' : list === 'goals' ? 'closed' : 'removed';
  const change = item.mark === '~' && item.was !== undefined ? changeLine(item.was, item.text) : undefined;
  const para = (p: Para, dim = gone): RowNode => {
    const spans: RowNode = { type: 'Text', props: dim ? DIM : {}, children: p.spans.map((s) => (s.code === true && !dim ? text(s.text, { color: 'suggestion' }) : s.text)) };
    return p.bullet ? { type: 'Box', props: { flexDirection: 'row' }, children: [{ type: 'Box', props: { flexShrink: 0 }, children: [quiet('· ')] }, spans] } : spans;
  };
  return { type: 'Box', props: { flexDirection: 'row' }, children: [{ type: 'Box', props: { flexDirection: 'column', borderStyle: 'round', paddingX: 1, width: CARD_WIDTH, flexShrink: 1, ...(item.mark === undefined ? { borderDimColor: true } : { borderColor: MARK_COLOR[item.mark] }) }, children: [
    { type: 'Button', props: { key, plain: true }, children: [{ type: 'Text', props: ONE_ROW, children: joined([item.id === undefined ? undefined : quiet(String(item.id)), title === undefined ? undefined : text(title, gone ? DIM : { bold: true }), did === undefined ? undefined : text(did, { color: MARK_COLOR[item.mark!] }), item.id === undefined && title === undefined && did === undefined ? quiet('item') : undefined], '  ') }] },
    ...(item.waits === undefined ? [] : [text(`⧖ waits on ${item.waits}`, { color: 'warning' })]),
    ...pageOf(body).map((p) => para(p)),
    ...(change === undefined ? [] : [change]),
    ...(item.mark === '~' && item.was !== undefined ? [quiet('before'), ...pageOf(item.was).map((p) => para(p, true))] : []),
  ] }] };
}

/**
 * A call's arguments with what its `changes` say in the fields' own places: `next`, `places`, and each list's adds and edits. The items it changed are known
 * from its result alone, so a line that names one sentence of an item is read against the text shown there.
 */
function argsOf(input: unknown, stats: CallStats): Record<string, unknown> {
  if (!isObject(input)) return {};
  if (typeof input.changes !== 'string') return input;
  const none = emptyLists(), lists = Object.fromEntries(LISTS.map((name) => {
    const c = stats.lists[name], items = [...(c?.edited ?? []), ...(c?.removed ?? [])].map((id) => ({ id, text: c?.was[id] ?? '' }));
    return [name, { ...none[name], items }];
  })) as Lists;
  const { lists: changed, next, places } = readPatch(input.changes, { lists, places: {} }, input.rewrite === true);
  const read = LISTS.flatMap((name) => {
    if (changed[name] === undefined) return [];
    const { adds, edits } = readChange(name, changed[name], WORDS);
    return [[name, { add: adds, edit: edits }]];
  });
  return { ...input, ...Object.fromEntries(read), ...(next === undefined ? {} : { next }), ...(places === undefined ? {} : { places }) };
}

/** A list's items as the call's own arguments and result name them, for a call whose items this process no longer holds: those it added, by the result's numbers when they pair up, with the title and waits each was sent with, those it edited with the text the result says each had, and those it removed or closed with the text the result shows. A rewrite's whole list is numbered from 1. */
function sentItems(change: ListChange | undefined, sent: unknown): Shown[] {
  const textOf = (v: unknown): string | undefined => (typeof v === 'string' ? v : typeof v === 'object' && v !== null && typeof (v as { text?: unknown }).text === 'string' ? (v as { text: string }).text : undefined);
  const extras = (v: unknown): Pick<Shown, 'title' | 'waits'> => { const o = (typeof v === 'object' && v !== null ? v : {}) as { title?: unknown; waits?: unknown }, title = titleOf(o.title); return { ...(title === undefined ? {} : { title }), ...(typeof o.waits === 'string' && o.waits.trim() !== '' ? { waits: o.waits.trim() } : {}) }; };
  if (Array.isArray(sent)) return sent.map((v, i) => ({ id: i + 1, text: textOf(v) ?? '', ...extras(v) }));
  const s = (typeof sent === 'object' && sent !== null ? sent : {}) as { add?: unknown; edit?: unknown }, add = Array.isArray(s.add) ? s.add : [], edit = Array.isArray(s.edit) ? s.edit : [], numbers = change?.added ?? [];
  return [
    ...add.map((v, i): Shown => ({ ...(numbers.length === add.length ? { id: numbers[i]! } : {}), text: textOf(v) ?? '', mark: '+', ...extras(v) })),
    ...edit.flatMap((v): Shown[] => { const id = (v as { id?: unknown } | null)?.id, t = textOf(v); return typeof id === 'number' && t !== undefined && change?.edited.includes(id) === true ? [{ id, text: t, mark: '~', ...(change.was[id] === undefined ? {} : { was: change.was[id] }), ...extras(v) }] : []; }),
    ...(change?.removed ?? []).map((id): Shown => ({ id, text: change?.was[id] ?? '', mark: '-' })),
  ];
}

/** The key one item of a list's fold is opened by; an item with no number, by its place. And the key that turns every item of the list over: opened ones closed, closed ones opened. */
export const itemKey = (input: unknown, list: ListName, item: number | string): string => `${foldKey(input, list)}:${item}`;
export const allKey = (input: unknown, list: ListName): string => `${foldKey(input, list)}:all`;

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
 * One list's line, a toggle: what it holds, then by name what the call added (green `+`), edited (yellow `~`) and removed or closed (red `-`),
 * or for a list the call left alone the names of what it holds (dim). Opened, its items under it as an index, one row each (`indexRow`), and the line that opens them all;
 * an item opened is its card (`card`). A list that holds and changed nothing draws no line here (`statLines` names it among the empty), one the frontier lacks reads `missing`.
 */
function listLines(name: ListName, stats: CallStats, lacks: string[], input: unknown, args: Record<string, unknown>, measure: CallMeasure | undefined, opened: ReadonlySet<string>): RowNode[] {
  const c = stats.lists[name], held = measure?.items?.[name], changed = c !== undefined && c.added.length + c.edited.length + c.removed.length > 0;
  if (lacks.includes(name) && !changed) return [labelled(name, [text('missing', { color: 'error' })])];
  if ((stats.held?.[name] ?? 0) === 0 && !changed) return [];
  const items: Shown[] = held === undefined ? sentItems(c, args[name]) : held.map((item): Shown => { const mark = c?.added.includes(item.id) ? '+' : c?.removed.includes(item.id) ? '-' : c?.edited.includes(item.id) ? '~' : undefined; return mark === undefined ? item : { ...item, mark }; });
  const group = (mark: Mark, numbers: number[]): RowNode | undefined => (numbers.length === 0 ? undefined : text(`${mark} ${names(numbers.map((id) => items.find((item) => item.id === id && item.mark === mark) ?? { id, text: '' }), name === 'goals' ? 'whole' : 'number')}`, { color: MARK_COLOR[mark] }));
  const groups = c === undefined ? [] : [group('+', c.added), group('~', c.edited), group('-', c.removed)], rest = changed || held === undefined ? '' : names(items, name === 'goals' ? 'whole' : undefined), count = stats.held?.[name];
  return fold(foldKey(input, name), name, [countCell(count), ...groups, rest === '' ? undefined : quiet(rest)], () => {
    const all = opened.has(allKey(input, name)), numberWidth = Math.max(0, ...items.map((item) => (item.id === undefined ? 0 : String(item.id).length))), titleWidth = Math.max(0, ...items.map((item) => namedItem(item).title?.length ?? 0));
    const rows = items.map((item, i) => { const at = itemKey(input, name, item.id ?? `+${i}`); return opened.has(at) !== all ? card(item, at, name) : indexRow(item, at, numberWidth, titleWidth); });
    const turn: RowNode[] = items.length < 2 ? [] : [oneRow({ type: 'Button', props: { key: allKey(input, name), plain: true }, children: [text(all ? `close all ${items.length}` : `open all ${items.length}`, { dimColor: true, underline: true })] })];
    return [...rows, ...turn, ...(held === undefined ? [quiet(NOT_HELD)] : [])];
  }, opened);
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
function nextLine(stats: CallStats, { next: sent }: Record<string, unknown>, lacks: string[]): RowNode {
  const held = typeof sent === 'string' && sent.trim() !== '' ? sent.trim() : stats.next;
  if (held === undefined) return labelled('next', [lacks.includes('next') ? text('missing', { color: 'error' }) : quiet('unchanged')]);
  const mark = stats.texts.next === 'set' ? [text('+ ', { color: 'success' })] : stats.texts.next === 'replaced' ? [text('~ ', { color: 'warning' })] : [];
  return { type: 'Box', props: { flexDirection: 'row' }, children: [{ type: 'Box', props: { flexShrink: 0 }, children: [quiet(`${GUTTER}${'next'.padEnd(LABEL_WIDTH)}`), ...mark] }, { type: 'Text', props: { maxLines: 3 }, children: [held] }] };
}

/** The places the call's arguments name, for a call whose places this process does not hold: each text it sent as added, each null as removed. */
function sentPlaces({ places: sent }: Record<string, unknown>): CallPlace[] {
  if (!isObject(sent)) return [];
  return Object.entries(sent).flatMap(([key, v]): CallPlace[] => (key.trim() === '' ? [] : v === null ? [{ key: key.trim(), mark: '-' }] : typeof v === 'string' && v.trim() !== '' ? [{ key: key.trim(), place: v.trim(), mark: '+' }] : []));
}

/** The places' line, only for a frontier that holds or changed one, folding as a list's does: how many are held, then by name what the call added, replaced and removed, or the names held. Opened, one place a row, its name and its location (`pairRows`). */
function placesLines(stats: CallStats, input: unknown, args: Record<string, unknown>, measure: CallMeasure | undefined, opened: ReadonlySet<string>): RowNode[] {
  if (stats.places === undefined) return [];
  const held = measure?.places, shown = held ?? sentPlaces(args);
  const of = (mark?: Mark): string[] => shown.filter((p) => p.mark === mark).map((p) => p.key), groups = [marked('+', of('+')), marked('~', of('~')), marked('-', of('-'))];
  const count = stats.places.held ?? (stats.sizes === undefined ? undefined : 0);
  return fold(foldKey(input, 'places'), 'places', [countCell(count), ...groups, groups.some((g) => g !== undefined) ? undefined : unmarked(of())], () => [
    ...pairRows(shown.map((p) => ({ name: p.key, value: p.place ?? '', color: 'suggestion', gone: p.mark === '-', ...(p.mark === undefined ? {} : { bar: MARK_COLOR[p.mark] }) }))),
    ...(held === undefined ? [quiet(NOT_HELD_PLACES)] : []),
  ], opened);
}

const files = (n: number): string => `${n} ${n === 1 ? 'file' : 'files'}`;
/** The storage's line, only when it holds or changed a file: how many, then by name what the call stored, described and unlisted, and the rest. It folds when a description is at hand or a name is left out: opened, one file a row, its name and description. */
function storageLines(stats: CallStats, input: unknown, measure: CallMeasure | undefined, opened: ReadonlySet<string>): RowNode[] {
  const { stored, described, unlisted, held } = stats.storage, all = held ?? [];
  if (all.length + stored.length + described.length + unlisted.length === 0) return [];
  const changed = described.filter((n) => !stored.includes(n)), rest = all.filter((n) => !stored.includes(n) && !changed.includes(n));
  const cells = [held === undefined ? undefined : text(files(held.length)), marked('+', stored), marked('~', changed), marked('-', unlisted), unmarked(rest)];
  const about = new Map((measure?.storage ?? []).flatMap((f) => (f.description === undefined ? [] : [[f.name, f.description] as const])));
  if (about.size === 0 && ![stored, changed, unlisted, rest].some(overflows)) return [labelled('storage', joined(cells, '  '))];
  const row = (name: string, mark: Mark | undefined) => ({ name, value: about.get(name) ?? '', color: 'suggestion', gone: mark === '-', ...(mark === undefined ? {} : { bar: MARK_COLOR[mark] }) });
  return fold(foldKey(input, 'storage'), 'storage', cells, () => pairRows([...all.map((n) => row(n, stored.includes(n) ? '+' : changed.includes(n) ? '~' : undefined)), ...unlisted.map((n) => row(n, '-'))]), opened);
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

/**
 * The block under a call's row, in three parts with a line between: the next step (`nextLine`); each list that holds or changed an item
 * (`listLines`), the places (`placesLines`), then on one dim line the lists that hold nothing; then a labelled row for each thing that comes with the call, only what it has:
 * the storage's files (`storageLines`), the skills its wake drops and keeps (`skillLines`), the files it loads, the reply's length (its text is the party's final message below),
 * the model and the prompt-cache length it sent; and its size (`sizeLine`).
 */
function statLines(stats: CallStats, input: unknown, measure: CallMeasure | undefined, opened: ReadonlySet<string>): RowNode[] {
  const lacks = stats.without?.split(' and ') ?? [], args = argsOf(input, stats), reply = typeof args.reply === 'string' && args.reply.trim() !== '' ? args.reply : undefined;
  const lists = LISTS.map((name) => listLines(name, stats, lacks, input, args, measure, opened)), empty = LISTS.filter((_, i) => lists[i]!.length === 0);
  return [
    nextLine(stats, args, lacks), RULE,
    ...lists.flat(),
    ...placesLines(stats, input, args, measure, opened),
    ...(empty.length === 0 ? [] : [labelled('empty', [quiet(empty.join(' · '))])]),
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
