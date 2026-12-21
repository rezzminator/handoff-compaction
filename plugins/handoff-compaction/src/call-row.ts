// A handoff_compaction call as the transcript draws it. Outside the expanded view the call's row draws what the call did
// in place of its raw arguments and result: every list with what it holds and its changes by item number, a list's line a toggle a click opens to its items' texts, both texts,
// the storage, the load files, the reply's length when sent, the model and the prompt-cache length it changes, the skills its wake drops and carries, what it wrote, the frontier's size, the done items its wake shows and names elsewhere, and whether it compacts, changed by the call or not.
// The expanded view (ctrl+o, --verbose, an export) and the stored result, the one the model reads,
// keep every character. Pure: the row's props arrive as plain data and the tree leaves as plain data.

import { SUBAGENT_CACHE } from './cache-ttl';
import type { SkillNames } from './carry';
import { FORWARD_TOOL } from './frontier-schema';
import { REWRITE_TOOL } from './frontier-rewrite-text';
import { LEFT_SHOWN_CHARS, LISTS, num, TEXTS, type Held, type ListName, type TextName } from './lists';
import { k } from './nudge';
import { rowKey, type RowNode } from './wake-row';

/** The props of a tool call's transcript row that decide its drawing (`ui.render`'s ToolUse; a ToolResult row has no `input`). */
export type CallProps = { tool: string; input?: unknown; output?: unknown; isRunning?: boolean; isErrored: boolean; isInterrupted?: boolean; isExpanded?: boolean };

/** What Claude Code measured of the request that made a call (`turn.step` usage): the tokens it wrote, and the context with them; and the skills the party's wake drops and carries as of the call (carry.ts `skillsNamed`). */
export type CallMeasure = { output?: number; context?: number; skills?: SkillNames; /** Each list's items as the call left them (`callItems`): what a list's opened line draws. */ items?: CallItems };

/** Each list's items by number: those a call left held, and those it removed or closed; `was`: the text of one whose text the call changed, before it. */
export type CallItems = Partial<Record<ListName, { id: number; text: string; was?: string }[]>>;

/** Each list's items as a call left them, an edited one with the text it had, and the items it removed or closed, whose whole texts neither its arguments nor its result carry; `before`: the lists the call changed, empty for a rewrite, which numbers every item anew. */
export const callItems = (before: Held['lists'], after: Held['lists']): CallItems =>
  Object.fromEntries(LISTS.map((name) => {
    const was = new Map(before[name].items.map((b) => [b.id, b.text])), now = after[name].items.map(({ id, text }) => ({ id, text, ...(was.has(id) && was.get(id) !== text ? { was: was.get(id)! } : {}) }));
    return [name, [...now, ...before[name].items.filter((b) => !now.some((a) => a.id === b.id)).map(({ id, text }) => ({ id, text }))].sort((a, b) => a.id - b.id)];
  }));

/** The marks a fold's toggle opens with: closed, then open. */
export const FOLD_MARK = { closed: '▸ ', open: '▾ ' } as const;

/** The key a list's fold is opened by, and its toggle's address: the call's key and the list. */
export const foldKey = (input: unknown, list: ListName): string => `handoff-compaction:call:${callKey(input)}:${list}`;

/** A fold's toggle: its cells as one pressable, keyed by what it folds (`foldKey`), the mark saying whether it is open. */
const foldToggle = (key: string, open: boolean, cells: RowNode[]): RowNode =>
  ({ type: 'Button', props: { key, plain: true }, children: [{ type: 'Text', props: { dimColor: true }, children: [open ? FOLD_MARK.open : FOLD_MARK.closed] }, ...cells] });

/**
 * A row's tree as the surface draws it: each fold's toggle made the surface's `Button`, whose press opens or closes that fold in `opened`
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
export type CallStats = {
  compacts: boolean; when?: string; files: number; without?: string;
  lists: Partial<Record<ListName, ListChange>>; texts: Partial<Record<TextName, 'set' | 'replaced'>>;
  storage: { stored: string[]; described: string[]; unlisted: string[]; held?: string[] };
  sizes?: { chars: string; items: string }; held?: Record<ListName, number>;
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
  const when = /[Ii]t installs ([^.:,]+)/.exec(door[0])?.[1]?.replace(/\byour\b/g, 'the'); // the receipt's first words on the install: "at the end of this turn"
  const stats: CallStats = { compacts: door[1] === 'stored', files: Number(door[2] ?? 0), lists: {}, texts: {}, storage: { stored: [], described: [], unlisted: [] }, ...(when !== undefined && door[1] === 'stored' ? { when } : {}), ...(door[3] !== undefined ? { without: door[3] } : {}) };
  const change = (name: string): ListChange | undefined => (isList(name) ? (stats.lists[name] ??= { added: [], edited: [], removed: [], was: {} }) : undefined);
  for (const line of lines) {
    const setting = settingOf(line); if (setting !== undefined) { stats[setting.key] = setting.setting; continue; }
    const list = /^(Added to|Edited in|Removed from) (\w+): (.*)$/.exec(line), text = /^(\w+) (set|replaced)$/.exec(line), size = /^Frontier: ([\d,]+) characters in (\d+) items(?: \((.+)\))?$/.exec(line), store = /^Storage: (?:none|\d+ files? \((.*)\))$/.exec(line);
    const closed = /^Closed goal \[(\d+)\](?:: (.*)\. Remove or edit every item only it needed)?/.exec(line); if (closed !== null) { const goals = change('goals')!; goals.removed.push(Number(closed[1])); if (closed[2] !== undefined) goals.was[Number(closed[1])] = closed[2]; continue; }
    if (list !== null) {
      const c = change(list[2]!), left = /^\[(\d+)\](?:, was:)? (.+)$/.exec(list[3]!);
      c?.[list[1] === 'Added to' ? 'added' : list[1] === 'Edited in' ? 'edited' : 'removed'].push(...(list[1] === 'Added to' ? ids(list[3]!) : ids(list[3]!).slice(0, 1)));
      if (c !== undefined && list[1] !== 'Added to' && left !== null) c.was[Number(left[1])] = left[2]!;
    }
    else if (text !== null && (TEXTS as readonly string[]).includes(text[1]!)) stats.texts[text[1] as TextName] = text[2] as 'set' | 'replaced';
    else if (size !== null) (stats.sizes = { chars: size[1]!, items: size[2]! }), (stats.held = Object.fromEntries(LISTS.map((name) => [name, Number(new RegExp(`\\b${name} (\\d+)`).exec(size[3] ?? '')?.[1] ?? 0)])) as Record<ListName, number>);
    else if (store !== null) stats.storage.held = store[1] === undefined ? [] : store[1].split(', ');
    else if (line.startsWith('Stored ')) stats.storage.stored.push(line.slice(7).split(' ')[0]!);
    else if (line.startsWith('Described ')) stats.storage.described.push(line.slice(10));
    else if (line.startsWith('Storage no longer lists ')) stats.storage.unlisted.push(line.slice(24));
  }
  return stats;
}

const DIM = { dimColor: true }, LABEL_WIDTH = 11, COUNT_WIDTH = 3, GUTTER = '  ';
const text = (value: string, props: RowNode['props'] = {}): RowNode => ({ type: 'Text', props, children: [value] });
/** One line of the block under the row: a dim label column, then its cells two spaces apart. */
const line = (label: string, ...cells: (RowNode | undefined)[]): RowNode => ({ type: 'Text', props: {}, children: [text(label.padEnd(LABEL_WIDTH), DIM), ...cells.filter((c) => c !== undefined).flatMap((c, i) => (i === 0 ? [c] : ['  ', c]))] });
const marked = (mark: string, numbers: number[], color: string): RowNode | undefined => (numbers.length === 0 ? undefined : text(`${mark}${numbers.length} ${numbers.map((n) => `[${n}]`).join(' ')}`, { color }));
const named = (mark: string, names: string[], color: string): RowNode | undefined => (names.length === 0 ? undefined : text(names.map((n) => `${mark}${n}`).join(' '), { color }));

/** A cell that says a part holds nothing or did not change. */
const quiet = (value: string): RowNode => text(value, DIM);
/** What a part holds, before its changes: padded to the count column when changes follow, dim when it holds nothing. */
const holds = (count: number | undefined, changes: (RowNode | undefined)[]): RowNode | undefined => (count === undefined ? undefined : text(changes.some((c) => c !== undefined) ? String(count).padEnd(COUNT_WIDTH) : String(count), count === 0 ? DIM : {}));

/** An item as a list's opened line draws it; `mark`, where its number does not say what the call did to it; `was`, the text an edited one had. */
type Shown = { id?: number; text: string; mark?: '+' | '~' | '-'; was?: string };
const MARK_COLOR = { '+': 'success', '~': 'warning', '-': 'error' } as const;
const NOT_HELD = `its other items are not known, and a removed or edited item's old text is cut at ${LEFT_SHOWN_CHARS} characters: the call came before a plugin reload or a resume`;
/** How much of an edit's line is drawn: the unchanged words either side of the change, and each side of the change itself. */
const CHANGE_CONTEXT = 20, CHANGE_PART = 40;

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

/** One item of an opened list: its mark and number in a column of their own (`width`: the list's widest number), so a long text wraps under its own first word; a removed one's text dim, an edited one's change on a line under it (`changeLine`). */
function itemRow(item: Shown, mark: Shown['mark'], width: number): RowNode {
  const change = mark === '~' && item.was !== undefined ? changeLine(item.was, item.text) : undefined;
  return { type: 'Box', props: { flexDirection: 'row' }, children: [
    { type: 'Box', props: { flexShrink: 0 }, children: [text(`${mark ?? ' '} ${(item.id === undefined ? '' : `[${item.id}]`).padEnd(width)} `, mark === undefined ? DIM : { color: MARK_COLOR[mark] })] },
    { type: 'Box', props: { flexDirection: 'column' }, children: [text(item.text, mark === '-' ? DIM : {}), ...(change === undefined ? [] : [change])] },
  ] };
}

/** A list's items as the call's own arguments and result name them, for a call whose items this process no longer holds: those it added, by the result's numbers when they pair up, those it edited with the text the result says each had, and those it removed or closed with the text the result shows. A rewrite's whole list is numbered from 1. */
function sentItems(change: ListChange | undefined, sent: unknown): Shown[] {
  const textOf = (v: unknown): string | undefined => (typeof v === 'string' ? v : typeof v === 'object' && v !== null && typeof (v as { text?: unknown }).text === 'string' ? (v as { text: string }).text : undefined);
  if (Array.isArray(sent)) return sent.map((v, i) => ({ id: i + 1, text: textOf(v) ?? '' }));
  const s = (typeof sent === 'object' && sent !== null ? sent : {}) as { add?: unknown; edit?: unknown }, add = Array.isArray(s.add) ? s.add : [], edit = Array.isArray(s.edit) ? s.edit : [], numbers = change?.added ?? [];
  return [
    ...add.map((v, i): Shown => ({ ...(numbers.length === add.length ? { id: numbers[i]! } : {}), text: textOf(v) ?? '', mark: '+' })),
    ...edit.flatMap((v): Shown[] => { const id = (v as { id?: unknown } | null)?.id, t = textOf(v); return typeof id === 'number' && t !== undefined && change?.edited.includes(id) === true ? [{ id, text: t, mark: '~', ...(change.was[id] === undefined ? {} : { was: change.was[id] }) }] : []; }),
    ...(change?.removed ?? []).map((id): Shown => ({ id, text: change?.was[id] ?? '', mark: '-' })),
  ];
}

/** One list's line, and under it, opened, its items by number (`itemRow`): added green `+`, edited yellow `~` with its change, removed red `-` with the text it had, the rest unmarked. A list that holds and changed nothing is no toggle. */
function listLines(name: ListName, stats: CallStats, lacks: string[], input: unknown, measure: CallMeasure | undefined, opened: ReadonlySet<string>): RowNode[] {
  const c = stats.lists[name], cells = c === undefined ? [] : [marked('+', c.added, 'success'), marked('~', c.edited, 'warning'), marked('-', c.removed, 'error')];
  const row = line(name, lacks.includes(name) && c === undefined ? text('missing', { color: 'error' }) : holds(stats.held?.[name], cells), ...cells);
  if ((stats.held?.[name] ?? 0) === 0 && cells.every((cell) => cell === undefined)) return [row];
  const key = foldKey(input, name), toggle = foldToggle(key, opened.has(key), row.children as RowNode[]);
  if (!opened.has(key)) return [toggle];
  const held = measure?.items?.[name], items: Shown[] = held ?? sentItems(c, typeof input === 'object' && input !== null ? (input as Record<string, unknown>)[name] : undefined), width = Math.max(0, ...items.map((item) => (item.id === undefined ? 0 : `[${item.id}]`.length)));
  const rows = items.map((item) => itemRow(item, item.mark ?? (item.id === undefined ? undefined : c?.added.includes(item.id) ? '+' : c?.removed.includes(item.id) ? '-' : c?.edited.includes(item.id) ? '~' : undefined), width));
  return [toggle, { type: 'Box', props: { flexDirection: 'column', marginLeft: GUTTER.length + 2 }, children: [...rows, ...(held === undefined ? [quiet(NOT_HELD)] : [])] }];
}

/**
 * The lines under a call's row, every one on every call: each list with what it holds and its changes (`listLines`), each text
 * (set, replaced, unchanged or missing), the storage's listed files and its changes, the load files, the reply's length when the call passed one (its text is never drawn here: it is delivered as the party's final message below), the model and the prompt-cache length (`unchanged` when the call sent none), the skills its wake drops and carries, then what the
 * call wrote, the frontier's size, and the context. A result with no storage line (a build before it) reads `not reported`.
 */
function statLines(stats: CallStats, input: unknown, measure: CallMeasure | undefined, opened: ReadonlySet<string>): RowNode[] {
  const lacks = stats.without?.split(' and ') ?? [], held = stats.storage.held, sent = typeof input === 'object' && input !== null ? (input as Record<string, unknown>).reply : undefined, reply = typeof sent === 'string' && sent.trim() !== '' ? sent : undefined;
  const stored = [named('+', stats.storage.stored, 'success'), named('~', stats.storage.described, 'warning'), named('-', stats.storage.unlisted, 'error')];
  return [
    ...LISTS.flatMap((name) => listLines(name, stats, lacks, input, measure, opened)),
    ...TEXTS.map((name) => line(name, stats.texts[name] !== undefined ? text(stats.texts[name], { color: stats.texts[name] === 'set' ? 'success' : 'warning' }) : lacks.includes(name) ? text('missing', { color: 'error' }) : quiet('unchanged'))),
    line('storage', held === undefined ? (stored.some((c) => c !== undefined) ? undefined : quiet('not reported')) : held.length === 0 ? quiet('none') : text(`${held.length} ${held.length === 1 ? 'file' : 'files'}: ${held.join(', ')}`), ...stored),
    line('load_files', stats.files === 0 ? quiet('none') : text(`${stats.files} read in at the install`)),
    ...(reply === undefined ? [] : [line('reply', text(`${num(reply.length)} chars`), quiet('delivered as the final message below'))]),
    settingLine('model', stats.model), settingLine('cache', stats.cache),
    skillsLine(measure?.skills),
    line('wrote', text(`${num((JSON.stringify(input) ?? '').length)} chars of arguments${measure?.output === undefined ? '' : ` · its request wrote ${num(measure.output)} tokens`}`)),
    ...(stats.sizes === undefined ? [] : [line('frontier', text(`${stats.sizes.chars} chars · ${stats.sizes.items} ${stats.sizes.items === '1' ? 'item' : 'items'}`))]),
    ...(measure?.context === undefined ? [] : [line('context', text(`${k(measure.context)} at the call`))]),
  ].map((node) => (node.type === 'Text' ? { type: 'Text' as const, props: {}, children: [GUTTER, node] } : node)); // every line that is no toggle starts where a toggle's cells do
}

/** The call's model or prompt-cache length: the value it changes to (green) and when, one that waits (yellow), one not taken (red) and why, `unchanged` (dim) for a call that sent none. */
function settingLine(label: string, s: CallSetting | undefined): RowNode {
  if (s === undefined) return line(label, quiet('unchanged'));
  const note = s.note === undefined ? undefined : quiet(s.note);
  if (s.state === 'changes' || s.state === 'waits') return line(label, text(s.value ?? '', { color: s.state === 'changes' ? 'success' : 'warning' }), note);
  if (s.state === 'refused') return line(label, text(`${s.value ?? ''} not taken`, { color: 'error' }), note);
  return line(label, quiet(s.state === 'same' ? `${s.value ?? ''} ${s.note ?? ''}`.trim() : `ignored${s.note === undefined ? '' : `: ${s.note}`}`));
}

/** The skills the party's coming wake drops (red) and carries whole, by name, those the call's keep_skills carries marked `(keep_skills)`, as of the call; `none loaded` (dim) when it loaded none, and said not known for a call this process never answered (a plugin reload, a resumed chat). */
function skillsLine(skills: SkillNames | undefined): RowNode {
  if (skills === undefined) return line('skills', quiet('not known: the call came before a plugin reload or a resume'));
  if (skills.drops.length === 0 && skills.carries.length === 0) return line('skills', quiet('none loaded'));
  const drops = skills.drops.length === 0 ? undefined : text(`drops ${skills.drops.length}: ${skills.drops.join(', ')}`, { color: 'error' }), carries = skills.carries.length === 0 ? undefined : text(`carries ${skills.carries.length}: ${skills.carries.map((n) => (skills.kept?.includes(n) ? `${n} (keep_skills)` : n)).join(', ')}`);
  return line('skills', drops, drops !== undefined && carries !== undefined ? quiet('·') : undefined, carries);
}

const ours = (row: CallProps): boolean => row.isExpanded !== true && !row.isErrored && row.isInterrupted !== true && (row.tool.endsWith(`__${FORWARD_TOOL}`) || row.tool.endsWith(`__${REWRITE_TOOL}`));

/**
 * What a tool call's row draws in the engine's place, or undefined where the engine draws it: only a handoff_compaction
 * call, folded, running or answered with a stored or updated frontier. `measure`: what Claude Code measured of its request.
 * `opened`: the list folds the person opened (`foldKey`), each drawing its items under its line.
 */
export function callRow(row: CallProps, measure?: CallMeasure, opened: ReadonlySet<string> = new Set()): RowNode | undefined {
  if (!ours(row)) return undefined;
  const stats = typeof row.output === 'string' ? callStats(row.output) : undefined;
  if (stats === undefined && row.output !== undefined) return undefined;
  const state = stats === undefined ? [text('  writing the frontier', DIM)]
    : stats.compacts ? [text('  frontier stored', { color: 'success' }), text(` · compacts${stats.when === undefined ? '' : ` ${stats.when}`}`, DIM)]
    : [text('  frontier updated', { color: 'warning' }), text(' · nothing compacts, the context is still small', DIM)];
  const head: RowNode = { type: 'Text', props: {}, children: [text('● ', stats === undefined ? DIM : { color: 'success' }), text(row.tool.endsWith(`__${REWRITE_TOOL}`) ? REWRITE_TOOL : FORWARD_TOOL, { bold: true }), ...state, ...(stats?.without === undefined ? [] : [text(` · without ${stats.without}`, { color: 'warning' })])] };
  const block: RowNode[] = stats === undefined ? [] : [{ type: 'Box', props: { flexDirection: 'row' }, children: [text('  ⎿  ', DIM), { type: 'Box', props: { flexDirection: 'column' }, children: statLines(stats, row.input, measure, opened) }] }];
  return { type: 'Box', props: { flexDirection: 'column', marginTop: 1 }, children: [head, ...block] };
}

/** What the result block under a call's row draws: nothing for a call `callRow` drew whole, else undefined (the engine's). */
export function callResultRow(row: CallProps): RowNode | undefined {
  return ours(row) && typeof row.output === 'string' && callStats(row.output) !== undefined ? { type: 'Box', props: { display: 'none' } } : undefined;
}
