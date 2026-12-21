import { afterEach, describe, expect, it } from 'vitest';
import { fakeEngine, usage } from './fakes/engine.ts';
import { callKey, callResultRow, callRow, callStats, foldKey, type CallMeasure, type CallProps } from '../plugins/handoff-compaction/src/call-row.ts';
import type { ListName } from '../plugins/handoff-compaction/src/lists.ts';
import type { RowNode } from '../plugins/handoff-compaction/src/wake-row.ts';

const FORWARD = 'mcp__handoff-compaction__handoff_compaction';
const END = 'handoff-compaction is experimental. If it gave you any trouble, append a short note of what happened to your reply.';
const BEHIND = 'The newest messages after this call that fit are kept verbatim behind it, the rest named as not carried';

/** A main chat's call past its notice point, as its result reads: every kind of change, two files to load. */
const STORED = [
  'Added to decisions: [2], [3]',
  'Edited in done: [1], was: Cause found',
  'Removed from remaining: [3] the old step, which named [9] and [12]',
  'Removed from findings: [6] a wrong finding',
  'Edited in findings: [7], was: old',
  'next replaced',
  'Stored map.md (9,320 characters, as it is in the folder)',
  'Described notes.md',
  'Storage no longer lists old.md',
  'remaining.add[2] must be a text; got a number: skipped.',
  'Closed goal [2]: the docs — merged. Remove or edit every item only it needed, and each order given only for it.',
  'Frontier: 9,321 characters in 29 items (orders 18, goals 1, decisions 2, done 1, remaining 1, findings 6)',
  'Storage: 2 files (map.md, notes.md)',
  `Frontier stored with 2 files to load. It installs at the end of this turn, or at Claude Code's next compaction ask if one comes first. ${BEHIND}, so finish the step in hand; you need not stop.`,
  END,
].join('\n');
/** A call that closed two goals, one whose text holds a bracketed number. */
const CLOSED = ['next unchanged', 'Closed goal [4]: ship [9] — merged. Remove or edit every item only it needed, and each order given only for it.', 'Closed goal [12]: docs — dropped. Remove or edit every item only it needed, and each order given only for it.', 'Frontier: 40 characters in 1 items (done 1)', 'Storage: none', `Frontier stored. It installs at the end of this turn, or at Claude Code's next compaction ask if one comes first. ${BEHIND}, so finish the step in hand; you need not stop.`, END].join('\n');
/** A call below its notice point that changed nothing but `next`, which it sent as it was held. */
const UPDATED = ['next unchanged', 'Frontier: 40 characters in 1 items (done 1)', 'Storage: none', 'Frontier updated. Nothing compacts: your context is still too small for a compaction to pay, and stays as it is. Carry on; a handoff-compaction notice asks for the call once it has grown enough.', END].join('\n');
/** Results carrying the call's model and cache_1h lines: both changing at the compaction the call makes; a result written before such a call compacted, with a forced 5-minute cache; a name not taken, with the length already set; a sub-agent's, its length the main chat's. */
const SETS = (model: string, cache: string): string => ['next unchanged', 'Frontier: 40 characters in 1 items (done 1)', 'Storage: none', `Frontier stored. It installs at the end of this turn, or at Claude Code's next compaction ask if one comes first. ${BEHIND}, so finish the step in hand; you need not stop.`, model, cache, END].join('\n');
const CHANGING = SETS('model opus: you continue on it from the first request after this compaction.', "cache_1h true: main's prompt cache lasts 1 hour from this compaction on.");
const WAITS = SETS('model opus: taken; you continue on it from the first request after your next compaction, and stay on claude-sonnet-5-5 until then.', "cache_1h true: FORCE_PROMPT_CACHING_5M=1 keeps main's prompt cache at 5 minutes, so this call changes nothing.");
const REFUSED = SETS('model no-such-model: not taken (model_not_found, status 404); you stay on claude-sonnet-5-5.', "cache_1h false: main's prompt cache already lasts 5 minutes; nothing changes.");
const SUBAGENT = SETS('model opus: you continue on it from the first request after this compaction.', 'cache_1h: the prompt-cache length is one per Claude Code process, set by the main chat and shared by every sub-agent; a sub-agent cannot set its own, so nothing changes.');
/** A main chat's call with reply past its ask point: it installs inside the turn, and its reply is delivered as the final message. */
const REPLIED = ['next unchanged', 'Frontier: 40 characters in 1 items (done 1)', 'Storage: none', `Frontier stored. It installs before your next request, inside this turn: what you have read is gone then, and the rest of the turn, your reply to the user included, is written from the frontier. ${BEHIND}.`, 'Your reply is delivered word for word as your final message to the user, and your turn ends with it: write nothing after this call.', END].join('\n');
/** A sub-agent's first call, with no goal, before Claude Code asked, as a build before the result's storage line wrote it. */
const WAITING = ['next set', 'Frontier: 4 characters in 0 items', `Frontier stored, without goals: send it before it installs, or the wake names it missing. Claude Code has not asked to compact you yet: it installs at Claude Code's next ask, from about 67k context. ${BEHIND}. Carry on with your work.`, END].join('\n');
const FAILED = `handoff_compaction failed, nothing stored: disk full\n${END}`;

const DIM = { dimColor: true };
const T = (value: string, props: RowNode['props'] = {}): RowNode => ({ type: 'Text', props, children: [value] });
const line = (label: string, ...cells: RowNode[]): RowNode => ({ type: 'Text', props: {}, children: [T(label.padEnd(11), DIM), ...cells.flatMap((c, i) => (i === 0 ? [c] : ['  ', c]))] });
/** A list's line as its toggle: closed (`▸`) or open (`▾`), keyed by the call's input and the list. */
const fold = (name: ListName, cells: RowNode[], input: unknown = { next: 'x' }, open = false): RowNode => ({ type: 'Button', props: { key: foldKey(input, name), plain: true }, children: [T(open ? '▾ ' : '▸ ', DIM), ...line(name, ...cells).children!] });
/** An opened list's items under its line. */
const items = (...rows: RowNode[]): RowNode => ({ type: 'Box', props: { flexDirection: 'column', marginLeft: 4 }, children: rows });
const NOT_HELD = T("its other items are not known, and a removed or edited item's old text is cut at 80 characters: the call came before a plugin reload or a resume", DIM);
/** One item of an opened list: its mark and number in their own column, its text beside them, an edited one's change on a line under the text. */
const item = (mark: '+' | '~' | '-' | ' ', label: string, body: string, change?: RowNode[]): RowNode => ({ type: 'Box', props: { flexDirection: 'row' }, children: [
  { type: 'Box', props: { flexShrink: 0 }, children: [T(`${mark} ${label} `, mark === ' ' ? DIM : { color: { '+': 'success', '~': 'warning', '-': 'error' }[mark] })] },
  { type: 'Box', props: { flexDirection: 'column' }, children: [T(body, mark === '-' ? DIM : {}), ...(change === undefined ? [] : [{ type: 'Text' as const, props: {}, children: change }])] },
] });
/** A call's row: its head, then every line under it, one that is no toggle starting where a toggle's cells do. */
const drawn = (head: RowNode[], lines?: RowNode[]): RowNode => ({
  type: 'Box', props: { flexDirection: 'column', marginTop: 1 },
  children: [{ type: 'Text', props: {}, children: head }, ...(lines === undefined ? [] : [{ type: 'Box' as const, props: { flexDirection: 'row' }, children: [T('  ⎿  ', DIM), { type: 'Box' as const, props: { flexDirection: 'column' }, children: lines.map((n) => (n.type === 'Text' ? { type: 'Text' as const, props: {}, children: ['  ', n] } : n)) }] }])],
});
const DONE = [T('● ', { color: 'success' }), T('handoff_compaction', { bold: true })];
const NOTHING: RowNode = { type: 'Box', props: { display: 'none' } };
const EMPTY = T('0', DIM), SAME = T('unchanged', DIM), NONE = T('none', DIM);
const UNKNOWN_SKILLS = line('skills', T('not known: the call came before a plugin reload or a resume', DIM));
/** The model and cache rows of a call that sent neither. */
const SETTINGS = [line('model', SAME), line('cache', SAME)];

const call = (over: Partial<CallProps> = {}): CallProps => ({ tool: FORWARD, input: { next: 'x' }, isRunning: false, isErrored: false, ...over });

describe('callRow: what a handoff_compaction call draws in place of its arguments and result', () => {
  it.each<[string, CallProps, CallMeasure | undefined, RowNode | undefined]>([
    ['a stored call draws every list with what it holds and each change by item number, both texts, the storage, the load files, the skills its wake drops and carries, what it wrote, the frontier and the context', call({ output: STORED }), { output: 2080, context: 218_300, skills: { drops: ['ultimate', 'dataviz'], carries: ['god-speed'] } }, drawn([...DONE, T('  frontier stored', { color: 'success' }), T(' · compacts at the end of this turn', DIM)], [
      fold('orders', [T('18')]),
      fold('goals', [T('1  '), T('-1 [2]', { color: 'error' })]),
      fold('decisions', [T('2  '), T('+2 [2] [3]', { color: 'success' })]),
      fold('done', [T('1  '), T('~1 [1]', { color: 'warning' })]),
      fold('remaining', [T('1  '), T('-1 [3]', { color: 'error' })]),
      line('blocked', EMPTY),
      fold('findings', [T('6  '), T('~1 [7]', { color: 'warning' }), T('-1 [6]', { color: 'error' })]),
      line('next', T('replaced', { color: 'warning' })),
      line('storage', T('2 files: map.md, notes.md'), T('+map.md', { color: 'success' }), T('~notes.md', { color: 'warning' }), T('-old.md', { color: 'error' })),
      line('load_files', T('2 read in at the install')),
      ...SETTINGS, line('skills', T('drops 2: ultimate, dataviz', { color: 'error' }), T('·', DIM), T('carries 1: god-speed')),
      line('wrote', T('12 chars of arguments · its request wrote 2,080 tokens')),
      line('frontier', T('9,321 chars · 29 items')),
      line('context', T('218k at the call')),
    ])],
    ['a call below its notice point says nothing compacts, and one that changed nothing still draws every part, the empty ones too', call({ output: UPDATED }), undefined, drawn([...DONE, T('  frontier updated', { color: 'warning' }), T(' · nothing compacts, the context is still small', DIM)], [
      line('orders', EMPTY), line('goals', EMPTY), line('decisions', EMPTY), fold('done', [T('1')]), line('remaining', EMPTY), line('blocked', EMPTY), line('findings', EMPTY),
      line('next', SAME), line('storage', NONE), line('load_files', NONE), ...SETTINGS, UNKNOWN_SKILLS,
      line('wrote', T('12 chars of arguments')),
      line('frontier', T('40 chars · 1 item')),
    ])],
    ['a call with reply draws its length and that it is delivered as the final message below, never its text', call({ input: { next: 'x', reply: 'All done: three parsers ship.' }, output: REPLIED }), undefined, drawn([...DONE, T('  frontier stored', { color: 'success' }), T(' · compacts before the next request', DIM)], [
      line('orders', EMPTY), line('goals', EMPTY), line('decisions', EMPTY), fold('done', [T('1')], { next: 'x', reply: 'All done: three parsers ship.' }), line('remaining', EMPTY), line('blocked', EMPTY), line('findings', EMPTY),
      line('next', SAME), line('storage', NONE), line('load_files', NONE), line('reply', T('29 chars'), T('delivered as the final message below', DIM)), ...SETTINGS, UNKNOWN_SKILLS,
      line('wrote', T('52 chars of arguments')),
      line('frontier', T('40 chars · 1 item')),
    ])],
    ["a sub-agent's call names Claude Code's ask and what the frontier lacks, and a result with no storage line says the storage is not reported", call({ tool: 'mcp__handoff-compaction-dev__handoff_compaction', output: WAITING }), { output: 300, skills: { drops: [], carries: [] } }, drawn([...DONE, T('  frontier stored', { color: 'success' }), T(" · compacts at Claude Code's next ask", DIM), T(' · without goals', { color: 'warning' })], [
      line('orders', EMPTY), line('goals', T('missing', { color: 'error' })), line('decisions', EMPTY), line('done', EMPTY), line('remaining', EMPTY), line('blocked', EMPTY), line('findings', EMPTY),
      line('next', T('set', { color: 'success' })), line('storage', T('not reported', DIM)), line('load_files', NONE), ...SETTINGS, line('skills', T('none loaded', DIM)),
      line('wrote', T('12 chars of arguments · its request wrote 300 tokens')),
      line('frontier', T('4 chars · 0 items')),
    ])],
    ["a wake that drops no skill names only those it carries, the one the call's keep_skills carries marked apart", call({ output: UPDATED.replace('40 characters in 1 items (done 1)', '63,704 characters in 57 items (done 57)') }), { skills: { drops: [], carries: ['god-speed', 'ultimate'], kept: ['ultimate'] } }, drawn([...DONE, T('  frontier updated', { color: 'warning' }), T(' · nothing compacts, the context is still small', DIM)], [
      line('orders', EMPTY), line('goals', EMPTY), line('decisions', EMPTY), fold('done', [T('57')]), line('remaining', EMPTY), line('blocked', EMPTY), line('findings', EMPTY),
      line('next', SAME), line('storage', NONE), line('load_files', NONE), ...SETTINGS, line('skills', T('carries 2: god-speed, ultimate (keep_skills)')),
      line('wrote', T('12 chars of arguments')),
      line('frontier', T('63,704 chars · 57 items')),
    ])],
    ['each closed goal line draws its number as a removed goal, the text after it never read as one', call({ output: CLOSED }), undefined, drawn([...DONE, T('  frontier stored', { color: 'success' }), T(' · compacts at the end of this turn', DIM)], [
      line('orders', EMPTY), fold('goals', [T('0  ', DIM), T('-2 [4] [12]', { color: 'error' })]), line('decisions', EMPTY), fold('done', [T('1')]), line('remaining', EMPTY), line('blocked', EMPTY), line('findings', EMPTY),
      line('next', SAME), line('storage', NONE), line('load_files', NONE), ...SETTINGS, UNKNOWN_SKILLS,
      line('wrote', T('12 chars of arguments')),
      line('frontier', T('40 chars · 1 item')),
    ])],
    ['a call still running draws its name alone', call({ isRunning: true }), undefined, drawn([T('● ', DIM), T('handoff_compaction', { bold: true }), T('  writing the frontier', DIM)])],
    ['a failed call stays whole', call({ output: FAILED }), undefined, undefined],
    ['a result that is no text stays whole', call({ output: { content: STORED } }), undefined, undefined],
    ...([
      ['a model and a cache length that change at the compaction the call makes, in green with when', CHANGING, line('model', T('opus', { color: 'success' }), T('from the first request after this compaction', DIM)), line('cache', T('1 hour', { color: 'success' }), T('from this compaction on', DIM))],
      ['a model left waiting by a result written before such a call compacted, and a cache length a forced 5 minutes refuses', WAITS, line('model', T('opus', { color: 'warning' }), T("waits for main's next compaction", DIM)), line('cache', T('1 hour not taken', { color: 'error' }), T('FORCE_PROMPT_CACHING_5M=1 keeps 5 minutes', DIM))],
      ['a model name not taken with why, and a cache length already set', REFUSED, line('model', T('no-such-model not taken', { color: 'error' }), T('model_not_found, status 404', DIM)), line('cache', T('5 minutes already so', DIM))],
      ["a sub-agent's model switched like main's, and its cache length the main chat's process-wide one", SUBAGENT, line('model', T('opus', { color: 'success' }), T('from the first request after this compaction', DIM)), line('cache', T("the main chat's process-wide length", DIM))],
    ] as [string, string, RowNode, RowNode][]).map(([name, output, model, cache]): [string, CallProps, CallMeasure | undefined, RowNode | undefined] => [name, call({ output }), undefined, drawn([...DONE, T('  frontier stored', { color: 'success' }), T(' · compacts at the end of this turn', DIM)], [
      line('orders', EMPTY), line('goals', EMPTY), line('decisions', EMPTY), fold('done', [T('1')]), line('remaining', EMPTY), line('blocked', EMPTY), line('findings', EMPTY),
      line('next', SAME), line('storage', NONE), line('load_files', NONE), model, cache, UNKNOWN_SKILLS,
      line('wrote', T('12 chars of arguments')),
      line('frontier', T('40 chars · 1 item')),
    ])]),
    ['the expanded view keeps the arguments and the result whole', call({ output: STORED, isExpanded: true }), undefined, undefined],
    ['a call that errored stays whole', call({ output: STORED, isErrored: true }), undefined, undefined],
    ['a call an abort cut stays whole', call({ isInterrupted: true }), undefined, undefined],
    ["another tool's row stays whole", call({ tool: 'mcp__handoff-compaction__look_back', output: STORED }), undefined, undefined],
  ])('%s', (_name, props, measure, tree) => {
    expect(callRow(props, measure)).toEqual(tree);
  });

    it("draws an opened list's items under its line, each marked by what the call did to it, a removed one with the text it had and an edited one with its change on one line, and what the arguments and the result name once the items are no longer held", () => {
    const input = { decisions: { add: ['ask first', 'no pushes'] }, findings: { edit: [{ id: 7, text: 'the cache is cold' }, { id: 9, waits: 'user' }], remove: [6] }, next: 'x' };
    const head = [...DONE, T('  frontier stored', { color: 'success' }), T(' · compacts at the end of this turn', DIM)];
    const lines = (decisions: RowNode, done: RowNode[], remaining: RowNode[], findings: RowNode): RowNode[] => [
      fold('orders', [T('18')], input),
      fold('goals', [T('1  '), T('-1 [2]', { color: 'error' })], input),
      fold('decisions', [T('2  '), T('+2 [2] [3]', { color: 'success' })], input, true), decisions,
      ...done, ...remaining,
      line('blocked', EMPTY),
      fold('findings', [T('6  '), T('~1 [7]', { color: 'warning' }), T('-1 [6]', { color: 'error' })], input, true), findings,
      line('next', T('replaced', { color: 'warning' })),
      line('storage', T('2 files: map.md, notes.md'), T('+map.md', { color: 'success' }), T('~notes.md', { color: 'warning' }), T('-old.md', { color: 'error' })),
      line('load_files', T('2 read in at the install')), ...SETTINGS, UNKNOWN_SKILLS,
      line('wrote', T('153 chars of arguments')), line('frontier', T('9,321 chars · 29 items')),
    ];
    const DONE_CELLS = [T('1  '), T('~1 [1]', { color: 'warning' })], LEFT_CELLS = [T('1  '), T('-1 [3]', { color: 'error' })];
    const held = { decisions: [{ id: 1, text: 'tests first' }, { id: 2, text: 'ask first' }, { id: 3, text: 'no pushes' }], done: [{ id: 1, text: 'Cause found and fixed', was: 'Cause found' }], remaining: [{ id: 1, text: 'run the gate' }, { id: 3, text: 'the old step' }, { id: 12, text: 'land it' }], findings: [{ id: 6, text: 'a wrong finding' }, { id: 7, text: 'on the build machine in the far rack the cache is cold after every single nightly run of the gate', was: 'on the build machine in the far rack the cache is warm after every single nightly run of the gate' }] };
    const opened = new Set([foldKey(input, 'decisions'), foldKey(input, 'done'), foldKey(input, 'remaining'), foldKey(input, 'findings')]);
    expect(callRow(call({ input, output: STORED }), { items: held }, opened)).toEqual(drawn(head, lines(
      items(item(' ', '[1]', 'tests first'), item('+', '[2]', 'ask first'), item('+', '[3]', 'no pushes')),
      [fold('done', DONE_CELLS, input, true), items(item('~', '[1]', 'Cause found and fixed', [T('Cause found', DIM), T(' and fixed', { color: 'success' })]))],
      [fold('remaining', LEFT_CELLS, input, true), items(item(' ', '[1] ', 'run the gate'), item('-', '[3] ', 'the old step'), item(' ', '[12]', 'land it'))], // every number as wide as the list's widest
      items(item('-', '[6]', 'a wrong finding'), item('~', '[7]', 'on the build machine in the far rack the cache is cold after every single nightly run of the gate', [T('…r rack the cache is ', DIM), T('warm', { color: 'error' }), T(' → ', DIM), T('cold', { color: 'success' }), T(' after every single …', DIM)])),
    )));
    expect(callRow(call({ input, output: STORED }), undefined, new Set([foldKey(input, 'decisions'), foldKey(input, 'findings')]))).toEqual(drawn(head, lines(
      items(item('+', '[2]', 'ask first'), item('+', '[3]', 'no pushes'), NOT_HELD),
      [fold('done', DONE_CELLS, input)], [fold('remaining', LEFT_CELLS, input)],
      items(item('~', '[7]', 'the cache is cold', [T('old', { color: 'error' }), T(' → ', DIM), T('the cache is cold', { color: 'success' })]), item('-', '[6]', 'a wrong finding'), NOT_HELD),
    )));
    expect(callStats(STORED)?.lists.goals).toEqual({ added: [], edited: [], removed: [2], was: { 2: 'the docs — merged' } }); // a closed goal's text and result, as its line carries them
  });

  it.each<[string, CallProps, RowNode | undefined]>([
    ['the result of a call drawn whole draws nothing', call({ output: STORED }), NOTHING],
    ['the result of a failed call stays whole', call({ output: FAILED }), undefined],
    ['the expanded view keeps the result whole', call({ output: STORED, isExpanded: true }), undefined],
    ["another tool's result stays whole", call({ tool: 'Bash', output: STORED }), undefined],
  ])('%s', (_name, props, tree) => {
    expect(callResultRow(props)).toEqual(tree);
  });
});

describe('the adapter draws a handoff_compaction call as what it did', () => {
  let f: ReturnType<typeof fakeEngine> | undefined;
  afterEach(() => { f?.cleanup(); f = undefined; });

  const ENGINE = { type: 'engine', ref: 0 };
  const draw = (component: string, props: Record<string, unknown>): Promise<unknown> => f!.dispatch('ui.render', { surface: 'terminal', component, requestId: 'tu-1', props }, async () => ENGINE);

  it('draws the real result of a call with the skills its wake drops as of the call, then the tokens its request wrote once Claude Code measured them, says the skills are not known for a call this process never answered, and leaves every other row to the engine', async () => {
    f = fakeEngine({ window: 1_000_000 });
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    await f.dispatch('tool.call', { tool: 'Skill', tool_use_id: 'tu-s', skill: 'dataviz' }, async () => {
      await f!.dispatch('skill.prompt', { skill: 'dataviz', text: 'DATAVIZ BODY', frontmatter: {} }, async () => ({ text: 'DATAVIZ BODY' }));
      return { result: 'loaded' };
    });
    const input = { goals: { add: ['ship it'] }, next: 'run the gate', done: { add: ['parser merged'] } };
    const answered = await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-1', ...input }, async () => ({ result: 'not ours' })) as { result: string };
    const props = { tool_use_id: 'tu-1', tool: FORWARD, input, output: answered.result, isRunning: false, isErrored: false, isInterrupted: false };
    const head = [...DONE, T('  frontier stored', { color: 'success' }), T(' · compacts at the end of this turn', DIM)], ADDED = [T('1  '), T('+1 [1]', { color: 'success' })];
    const lists = (of: unknown, open: { goals?: RowNode; done?: RowNode } = {}): RowNode[] => [line('orders', EMPTY), fold('goals', ADDED, of, open.goals !== undefined), ...(open.goals === undefined ? [] : [open.goals]), line('decisions', EMPTY), fold('done', ADDED, of, open.done !== undefined), ...(open.done === undefined ? [] : [open.done]), line('remaining', EMPTY), line('blocked', EMPTY), line('findings', EMPTY)];
    const rest = [line('next', T('set', { color: 'success' })), line('storage', NONE), line('load_files', NONE), ...SETTINGS, line('skills', T('drops 1: dataviz', { color: 'error' }))], size = line('frontier', T('32 chars · 2 items'));
    expect(callKey(input)).toBe('3bf70887'); // FNV-1a of the input's JSON (wake-row.ts `rowKey`)
    expect(foldKey(input, 'goals')).toBe('handoff-compaction:call:3bf70887:goals');
    expect(await draw('ToolUse', props)).toEqual(drawn(head, [...lists(input), ...rest, line('wrote', T('84 chars of arguments')), size]));
    expect(f.invalidated).toEqual([]);
    f.presses.get(foldKey(input, 'goals'))!(); // a click on a list's line opens its items and redraws
    expect(f.invalidated).toEqual(['ui.render']);
    const shipped = { goals: items(item('+', '[1]', 'ship it')) };
    expect(await draw('ToolUse', props)).toEqual(drawn(head, [...lists(input, shipped), ...rest, line('wrote', T('84 chars of arguments')), size]));

    await f.dispatch('turn.step', { turnId: 't1', index: 0, model: 'claude-sonnet-4-5', messageCount: 4 }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [{ name: 'Read', input: { file_path: '/x' } }, { name: FORWARD, input }], stopReason: 'tool_use', ...usage(50_000, 812) }));
    expect(f.invalidated).toEqual(['ui.render', 'ui.render']);
    const measured = [line('wrote', T('84 chars of arguments · its request wrote 812 tokens')), size, line('context', T('51k at the call'))];
    expect(await draw('ToolUse', props)).toEqual(drawn(head, [...lists(input, shipped), ...rest, ...measured]));

    const later = { ...input, next: 'a call made before a reload' };
    await draw('ToolUse', { ...props, input: later });
    f.presses.get(foldKey(later, 'done'))!(); // a call this process never answered holds no items: its opened list draws what its arguments name
    expect(await draw('ToolUse', { ...props, input: later })).toEqual(drawn(head, [...lists(later, { done: items(item('+', '[1]', 'parser merged'), NOT_HELD) }), ...rest.slice(0, -1), UNKNOWN_SKILLS, line('wrote', T('99 chars of arguments')), size]));
    f.presses.get(foldKey(input, 'goals'))!(); // a second click folds the list again
    expect(await draw('ToolUse', props)).toEqual(drawn(head, [...lists(input), ...rest, ...measured]));
    const opensDone = async (tool_use_id: string, next: Record<string, unknown>): Promise<RowNode | undefined> => { // a later call's `done`, opened: the items the adapter held of it
      const said = await f!.dispatch('tool.call', { tool: FORWARD, tool_use_id, ...next }, async () => ({ result: 'not ours' })) as { result: string }, row = { ...props, tool_use_id, input: next, output: said.result };
      await draw('ToolUse', row); f!.presses.get(foldKey(next, 'done'))!();
      const under = ((((await draw('ToolUse', row)) as RowNode).children![1] as RowNode).children![1] as RowNode).children as RowNode[];
      return under[under.findIndex((n) => n.props.key === foldKey(next, 'done')) + 1];
    };
    expect(await opensDone('tu-2', { done: { edit: [{ id: 1, text: 'parser merged, 41 tests pass' }] }, next: 'run the gate' })).toEqual(items(item('~', '[1]', 'parser merged, 41 tests pass', [T('parser ', DIM), T('merged', { color: 'error' }), T(' → ', DIM), T('merged, 41 tests pass', { color: 'success' })])));
    expect(await opensDone('tu-3', { done: { remove: [1] }, next: 'run the gate' })).toEqual(items(item('-', '[1]', 'parser merged, 41 tests pass')));
    expect(await draw('ToolResult', props)).toEqual(NOTHING);
    expect(await draw('ToolUse', { ...props, isExpanded: true })).toBe(ENGINE);
    expect(await draw('ToolResult', { ...props, isExpanded: true })).toBe(ENGINE);
    expect(await draw('ToolUse', { ...props, tool: 'Read' })).toBe(ENGINE);
    expect(f.unscripted).toEqual([]);
  });
});
