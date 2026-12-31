import { afterEach, describe, expect, it } from 'vitest';
import { fakeEngine, usage } from './fakes/engine.ts';
import { rows } from './fakes/session.ts';
import { allKey, callItems, callPlaces, callKey, callTitles, callResultRow, callRow, callStats, foldKey, itemKey, type CallItems, type CallMeasure, type CallProps } from '../plugins/handoff-compaction/src/call-row.ts';
import { contextLimit } from '../plugins/handoff-compaction/src/nudge.ts';
import { emptyHeld, listApply } from '../plugins/handoff-compaction/src/lists.ts';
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
const UPDATED = ['next unchanged', 'Frontier: 40 characters in 1 items (done 1)', 'Storage: none', 'Frontier updated. Nothing compacts: a call compacts from 71k and your context is at 41k. Carry on; a handoff-compaction notice asks for the call once it has grown enough.', END].join('\n');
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

/** A row's tree as the lines a person sees, each styled stretch tagged with its style: `{dim:…}`, `{success:…}`, `{bold:…}`, `{1row:…}` a text cut at the surface's width, `{max3:…}` one of three rows at most; a toggle as `<key>…</>`, its key after the call's own; a bordered box as `╭ {its props}`, `│ ` before each of its lines, `╰`; a box's left margin as spaces, its top margin as a blank line. */
function paint(node: RowNode | string | undefined): string[] {
  if (node === undefined) return ['(the engine draws it)'];
  if (typeof node === 'string') return [node];
  const kids = (node.children ?? []).map(paint), { key, plain: _plain, flexDirection, flexShrink: _shrink, flexGrow: _grow, marginLeft, marginTop, display, borderStyle, ...style } = node.props;
  if (node.type === 'Button') return [`<${String(key).replace(/^handoff-compaction:call:[0-9a-f]{8}:/, '')}>${kids.flat().join('')}</>`];
  if (node.type === 'Text') {
    const tags = Object.entries(style).map(([name, value]) => (name === 'dimColor' ? 'dim' : name === 'color' ? String(value) : name === 'wrap' && value === 'truncate-end' ? '1row' : name === 'maxLines' ? `max${value}` : value === true ? name : `${name}=${value}`));
    return [tags.length === 0 ? kids.flat().join('') : `{${tags.join(',')}:${kids.flat().join('')}}`];
  }
  if (display === 'none') return ['(nothing)'];
  const lines = flexDirection !== 'column' ? (() => { const tall = kids.findIndex((k) => k.length > 1), before = kids.slice(0, tall < 0 ? kids.length : tall).flat().join(''); return tall < 0 ? [before] : kids[tall]!.map((line, i) => (i === 0 ? before : ' '.repeat(before.length)) + line); })() : kids.flat();
  const boxed = borderStyle === undefined ? lines : [`╭ ${JSON.stringify(style)}`, ...lines.map((line) => `│ ${line}`), '╰'];
  return [...(marginTop === undefined ? [] : ['']), ...boxed.map((line) => ' '.repeat(Number(marginLeft ?? 0)) + line)];
}

const call = (over: Partial<CallProps> = {}): CallProps => ({ tool: FORWARD, input: { next: 'x' }, isRunning: false, isErrored: false, ...over });
const NOTHING: RowNode = { type: 'Box', props: { display: 'none' } };
const NOT_HELD = "{dim:its other items are not known, and a removed or edited item's old text is cut at 80 characters: the conversation does not keep this call's items}";
const RULE = `{dim,1row:${'─'.repeat(64)}}`;

describe('callRow: what a handoff_compaction call draws in place of its arguments and result', () => {
  it.each<[string, CallProps, CallMeasure | undefined, string[]]>([
    ['a stored call draws its next step, each list with what it holds and each change by number where this process holds no item to name it by, the lists that hold nothing on one line, what comes with it, and its sizes', call({ output: STORED }), { output: 2080, context: 218_300, skills: { drops: ['ultimate', 'dataviz'], carries: ['god-speed', 'pfm'], kept: ['pfm'] } }, [
      '',
      '{success:● }{bold:handoff_compaction}{success:  frontier stored}{dim: · compacts at the end of this turn}',
      '{dim:  ⎿  }{dim:  next       }{warning:~ }{max3:x}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           <orders>{1row:{dim:▸ }{dim:orders     }18 }</>',
      '           <goals>{1row:{dim:▸ }{dim:goals      }1    {error:- the docs — merged}}</>',
      '           <decisions>{1row:{dim:▸ }{dim:decisions  }2    {success:+ [2] · [3]}}</>',
      '           <done>{1row:{dim:▸ }{dim:done       }1    {warning:~ [1]}}</>',
      '           <remaining>{1row:{dim:▸ }{dim:remaining  }1    {error:- [3]}}</>',
      '           <findings>{1row:{dim:▸ }{dim:findings   }6    {warning:~ [7]}  {error:- [6]}}</>',
      '           {dim:  empty      }{dim:blocked}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  storage    }2 files  {success:+ map.md}  {warning:~ notes.md}  {error:- old.md}',
      '           {dim:  skills     }{error:dropped ultimate · dataviz}  {success:kept god-speed · pfm (keep_skills)}',
      '           {dim:  load       }2 files',
      '           {dim:  size       }{dim:frontier }{suggestion:9,321}{dim: chars in }{suggestion:29}{dim: items}{dim: · }{dim:call }{bold:12}{dim: chars}{dim:, }{bold:2,080}{dim: tokens}{dim: · }{dim:context }{bold:218k}',
    ]],
    ['a call below its notice point says nothing compacts; one that sent the next step it held draws it unmarked, and draws no line for what does not come with it', call({ output: UPDATED }), undefined, [
      '',
      '{success:● }{bold:handoff_compaction}{warning:  frontier updated}{dim: · compacts from 71k, the context is at 41k}',
      '{dim:  ⎿  }{dim:  next       }{max3:x}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           <done>{1row:{dim:▸ }{dim:done       }1  }</>',
      '           {dim:  empty      }{dim:orders · goals · decisions · remaining · blocked · findings}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  size       }{dim:frontier }{suggestion:40}{dim: chars in }{suggestion:1}{dim: item}{dim: · }{dim:call }{bold:12}{dim: chars}',
    ]],
    ['a call that left the next step out draws the one the frontier kept', call({ input: { done: { add: ['a'] } }, output: UPDATED.replace('next unchanged', 'next kept: Run the gate') }), undefined, [
      '',
      '{success:● }{bold:handoff_compaction}{warning:  frontier updated}{dim: · compacts from 71k, the context is at 41k}',
      '{dim:  ⎿  }{dim:  next       }{max3:Run the gate}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           <done>{1row:{dim:▸ }{dim:done       }1  }</>',
      '           {dim:  empty      }{dim:orders · goals · decisions · remaining · blocked · findings}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  size       }{dim:frontier }{suggestion:40}{dim: chars in }{suggestion:1}{dim: item}{dim: · }{dim:call }{bold:22}{dim: chars}',
    ]],
    ['a call with reply draws its length and that it is the final message below, never its text', call({ input: { next: 'x', reply: 'All done: three parsers ship.' }, output: REPLIED }), undefined, [
      '',
      '{success:● }{bold:handoff_compaction}{success:  frontier stored}{dim: · compacts before the next request}',
      '{dim:  ⎿  }{dim:  next       }{max3:x}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           <done>{1row:{dim:▸ }{dim:done       }1  }</>',
      '           {dim:  empty      }{dim:orders · goals · decisions · remaining · blocked · findings}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  reply      }29 chars, the final message below',
      '           {dim:  size       }{dim:frontier }{suggestion:40}{dim: chars in }{suggestion:1}{dim: item}{dim: · }{dim:call }{bold:52}{dim: chars}',
    ]],
    ['each closed goal draws as a removed goal, the number in its text never read as one', call({ output: CLOSED }), undefined, [
      '',
      '{success:● }{bold:handoff_compaction}{success:  frontier stored}{dim: · compacts at the end of this turn}',
      '{dim:  ⎿  }{dim:  next       }{max3:x}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           <goals>{1row:{dim:▸ }{dim:goals      }{dim:0  }  {error:- ship [9] — merged · docs — dropped}}</>',
      '           <done>{1row:{dim:▸ }{dim:done       }1  }</>',
      '           {dim:  empty      }{dim:orders · decisions · remaining · blocked · findings}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  size       }{dim:frontier }{suggestion:40}{dim: chars in }{suggestion:1}{dim: item}{dim: · }{dim:call }{bold:12}{dim: chars}',
    ]],
    ['a model and a cache length that change draw green with when', call({ output: CHANGING }), undefined, [
      '',
      '{success:● }{bold:handoff_compaction}{success:  frontier stored}{dim: · compacts at the end of this turn}',
      '{dim:  ⎿  }{dim:  next       }{max3:x}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           <done>{1row:{dim:▸ }{dim:done       }1  }</>',
      '           {dim:  empty      }{dim:orders · goals · decisions · remaining · blocked · findings}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  model      }{success:opus}{dim: from the first request after this compaction}',
      '           {dim:  cache      }{success:1 hour}{dim: from this compaction on}',
      '           {dim:  size       }{dim:frontier }{suggestion:40}{dim: chars in }{suggestion:1}{dim: item}{dim: · }{dim:call }{bold:12}{dim: chars}',
    ]],
    ['a model that waits draws yellow, a cache length a forced 5 minutes keeps draws red with why', call({ output: WAITS }), undefined, [
      '',
      '{success:● }{bold:handoff_compaction}{success:  frontier stored}{dim: · compacts at the end of this turn}',
      '{dim:  ⎿  }{dim:  next       }{max3:x}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           <done>{1row:{dim:▸ }{dim:done       }1  }</>',
      '           {dim:  empty      }{dim:orders · goals · decisions · remaining · blocked · findings}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  model      }{warning:opus}{dim: waits for main\'s next compaction}',
      '           {dim:  cache      }{error:1 hour not taken}{dim: FORCE_PROMPT_CACHING_5M=1 keeps 5 minutes}',
      '           {dim:  size       }{dim:frontier }{suggestion:40}{dim: chars in }{suggestion:1}{dim: item}{dim: · }{dim:call }{bold:12}{dim: chars}',
    ]],
    ['a model not taken draws red with why, a cache length already so draws dim', call({ output: REFUSED }), undefined, [
      '',
      '{success:● }{bold:handoff_compaction}{success:  frontier stored}{dim: · compacts at the end of this turn}',
      '{dim:  ⎿  }{dim:  next       }{max3:x}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           <done>{1row:{dim:▸ }{dim:done       }1  }</>',
      '           {dim:  empty      }{dim:orders · goals · decisions · remaining · blocked · findings}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  model      }{error:no-such-model not taken}{dim: model_not_found, status 404}',
      '           {dim:  cache      }{dim:5 minutes already so}',
      '           {dim:  size       }{dim:frontier }{suggestion:40}{dim: chars in }{suggestion:1}{dim: item}{dim: · }{dim:call }{bold:12}{dim: chars}',
    ]],
    ["a sub-agent's cache length is the main chat's", call({ output: SUBAGENT }), undefined, [
      '',
      '{success:● }{bold:handoff_compaction}{success:  frontier stored}{dim: · compacts at the end of this turn}',
      '{dim:  ⎿  }{dim:  next       }{max3:x}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           <done>{1row:{dim:▸ }{dim:done       }1  }</>',
      '           {dim:  empty      }{dim:orders · goals · decisions · remaining · blocked · findings}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  model      }{success:opus}{dim: from the first request after this compaction}',
      '           {dim:  cache      }{dim:the main chat\'s process-wide length}',
      '           {dim:  size       }{dim:frontier }{suggestion:40}{dim: chars in }{suggestion:1}{dim: item}{dim: · }{dim:call }{bold:12}{dim: chars}',
    ]],
    ['a first call with no goal says so in its head and draws goals as missing; a result with no storage line draws no storage', call({ output: WAITING }), undefined, [
      '',
      '{success:● }{bold:handoff_compaction}{success:  frontier stored}{dim: · compacts at Claude Code\'s next ask}{warning: · without goals}',
      '{dim:  ⎿  }{dim:  next       }{success:+ }{max3:x}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  goals      }{error:missing}',
      '           {dim:  empty      }{dim:orders · decisions · done · remaining · blocked · findings}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  size       }{dim:frontier }{suggestion:4}{dim: chars in }{suggestion:0}{dim: items}{dim: · }{dim:call }{bold:12}{dim: chars}',
    ]],
    ['a call one step below its notice point, both sizes rounding alike, says it is just under', call({ output: UPDATED.replace('your context is at 41k', 'your context is just under that') }), undefined, [
      '',
      '{success:● }{bold:handoff_compaction}{warning:  frontier updated}{dim: · compacts from 71k, the context is just under that}',
      '{dim:  ⎿  }{dim:  next       }{max3:x}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           <done>{1row:{dim:▸ }{dim:done       }1  }</>',
      '           {dim:  empty      }{dim:orders · goals · decisions · remaining · blocked · findings}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  size       }{dim:frontier }{suggestion:40}{dim: chars in }{suggestion:1}{dim: item}{dim: · }{dim:call }{bold:12}{dim: chars}',
    ]],
    ['a call with places counts them and names the keys it set and removed', call({ input: { next: 'x', places: { parser: 'a.ts:1', old: null } }, output: UPDATED.replace('(done 1)', '(done 1, places 3)') + '\nPlaces: 1 set, 1 removed' }), undefined, [
      '',
      '{success:● }{bold:handoff_compaction}{warning:  frontier updated}{dim: · compacts from 71k, the context is at 41k}',
      '{dim:  ⎿  }{dim:  next       }{max3:x}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           <done>{1row:{dim:▸ }{dim:done       }1  }</>',
      '           <places>{1row:{dim:▸ }{dim:places     }3    {success:+ parser}  {error:- old}}</>',
      '           {dim:  empty      }{dim:orders · goals · decisions · remaining · blocked · findings}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  size       }{dim:frontier }{suggestion:40}{dim: chars in }{suggestion:1}{dim: item}{dim: · }{dim:call }{bold:52}{dim: chars}',
    ]],
    ['a call still running draws its name alone', call({ isRunning: true }), undefined, [
      '',
      '{dim:● }{bold:handoff_compaction}{dim:  writing the frontier}',
    ]],
    ['a failed call stays whole', call({ output: FAILED }), undefined, ['(the engine draws it)']],
    ['a result that is no text stays whole', call({ output: { content: STORED } }), undefined, ['(the engine draws it)']],
    ['the expanded view keeps the arguments and the result whole', call({ output: STORED, isExpanded: true }), undefined, ['(the engine draws it)']],
    ['a call that errored stays whole', call({ output: STORED, isErrored: true }), undefined, ['(the engine draws it)']],
    ['a call an abort cut stays whole', call({ isInterrupted: true }), undefined, ['(the engine draws it)']],
    ["another tool's call stays whole", call({ tool: 'Bash', output: STORED }), undefined, ['(the engine draws it)']],
  ])('%s', (_name, props, measure, lines) => {
    expect(paint(callRow(props, measure))).toEqual(lines);
  });

  /** The items a process holds of the STORED call: titled ones, one named by the label its text opens with, untitled ones short and long, a step that waits, an edited and a removed one. */
  const HELD: CallItems = {
    goals: [{ id: 1, text: 'Speed up the importer' }, { id: 2, text: 'the docs' }],
    decisions: [{ id: 1, text: 'Batch size stays 1,000.', title: 'Batch size' }, { id: 2, text: 'Tests live in tests/; run `npm test` first. Never push.', title: 'Test home' }, { id: 3, text: 'Cause found: the cache held ten minutes' }],
    done: [{ id: 1, text: 'Cause found and fixed in cache.go', was: 'Cause found', title: 'Cache fix' }],
    remaining: [{ id: 2, text: 'Ask about the batch size', title: 'Ask', waits: 'user' }, { id: 3, text: 'the old step, which named [9] and [12]', title: 'Old step' }, { id: 4, text: 'An untitled step whose text runs well past the words its toggle holds' }],
    findings: [{ id: 6, text: 'a wrong finding' }, { id: 7, text: 'new', was: 'old' }, { id: 8, text: 'short' }],
  };
  const input = { next: 'Run the gate; then land.' };
  const under = (list: string, opened: string[], measure: CallMeasure | undefined = { items: HELD }, of: unknown = input): string[] => {
    const lines = paint(callRow(call({ input: of, output: STORED }), measure, new Set(opened))), from = lines.findIndex((line) => line.includes(`<${list}>`)), to = lines.findIndex((line, i) => i > from && /^ {11}\S/.test(line));
    return lines.slice(from, to).map((line) => line.slice(11));
  };

  it('names each change on a folded line by its item\'s title, its label, a goal\'s own text or its number, and a list the call left alone by what it holds', () => {
    const lines = paint(callRow(call({ input, output: STORED }), { items: { ...HELD, orders: [{ id: 1, text: 'Never push.', title: 'No push' }, { id: 2, text: 'untitled order' }, { id: 3, text: 'Scope: this repo only' }] } }));
    expect(lines.filter((line) => line.includes('</>'))).toEqual([
      '           <orders>{1row:{dim:▸ }{dim:orders     }18   {dim:No push · Scope · +1 more}}</>',
      '           <goals>{1row:{dim:▸ }{dim:goals      }1    {error:- the docs}}</>',
      '           <decisions>{1row:{dim:▸ }{dim:decisions  }2    {success:+ Test home · Cause found}}</>',
      '           <done>{1row:{dim:▸ }{dim:done       }1    {warning:~ Cache fix}}</>',
      '           <remaining>{1row:{dim:▸ }{dim:remaining  }1    {error:- Old step}}</>',
      '           <findings>{1row:{dim:▸ }{dim:findings   }6    {warning:~ [7]}  {error:- [6]}}</>',
    ]);
  });

  it('cuts a folded line\'s names once they pass 56 characters, at least one drawn, and counts the rest', () => {
    const many = (n: number, title: (i: number) => string): CallItems => ({ orders: Array.from({ length: n }, (_, i) => ({ id: i + 1, text: 't', title: title(i) })) });
    const orders = (items: CallItems): string => paint(callRow(call({ input, output: STORED }), { items })).find((line) => line.includes('<orders>'))!;
    expect([orders(many(3, () => 'x'.repeat(17))), orders(many(4, () => 'x'.repeat(17))), orders(many(2, () => 'y'.repeat(32)))]).toEqual([
      '           <orders>{1row:{dim:▸ }{dim:orders     }18   {dim:xxxxxxxxxxxxxxxxx · xxxxxxxxxxxxxxxxx · +1 more}}</>',
      '           <orders>{1row:{dim:▸ }{dim:orders     }18   {dim:xxxxxxxxxxxxxxxxx · xxxxxxxxxxxxxxxxx · +2 more}}</>',
      '           <orders>{1row:{dim:▸ }{dim:orders     }18   {dim:yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy · +1 more}}</>',
    ]);
  });

  it('draws an opened list as an index, one row an item: a bar in its change\'s colour, its number, its name in one column, who a step waits on, the start of its text; an untitled item\'s opening words in the name\'s place; then the line that opens them all', () => {
    expect([under('decisions', [foldKey(input, 'decisions')]), under('remaining', [foldKey(input, 'remaining')]), under('findings', [foldKey(input, 'findings')]), under('done', [foldKey(input, 'done')])]).toEqual([
      [
        '<decisions>{1row:{dim:▾ }{dim:decisions  }2    {success:+ Test home · Cause found}}</>',
        '   <decisions:1>{dim:▌}{dim: 1  }{bold:Batch size }</>{1row:  {dim:Batch size stays 1,000.}}',
        '   <decisions:2>{success:▌}{dim: 2  }{bold:Test home  }</>{1row:  {dim:Tests live in tests/; run `npm test` first. Never push.}}',
        '   <decisions:3>{success:▌}{dim: 3  }{bold:Cause found}</>{1row:  {dim:the cache held ten minutes}}',
        '   <decisions:all>{dim,underline:open all 3}</>',
      ],
      [
        '<remaining>{1row:{dim:▾ }{dim:remaining  }1    {error:- Old step}}</>',
        '   <remaining:2>{dim:▌}{dim: 2  }{bold:Ask     }</>{1row:  {warning:⧖ user  }{dim:Ask about the batch size}}',
        '   <remaining:3>{error:▌}{dim: 3  }{dim:Old step}</>{1row:  {dim:the old step, which named [9] and [12]}}',
        '   <remaining:4>{dim:▌}{dim: 4  }An untitled step whose text</>{1row: runs well past the words its toggle holds}',
        '   <remaining:all>{dim,underline:open all 3}</>',
      ],
      [
        '<findings>{1row:{dim:▾ }{dim:findings   }6    {warning:~ [7]}  {error:- [6]}}</>',
        '   <findings:6>{error:▌}{dim: 6  }{dim:a wrong finding}</>',
        '   <findings:7>{warning:▌}{dim: 7  }new</>',
        '   <findings:8>{dim:▌}{dim: 8  }short</>',
        '   <findings:all>{dim,underline:open all 3}</>',
      ],
      [
        '<done>{1row:{dim:▾ }{dim:done       }1    {warning:~ Cache fix}}</>',
        '   <done:1>{warning:▌}{dim: 1  }{bold:Cache fix}</>{1row:  {dim:Cause found and fixed in cache.go}}',
      ],
    ]);
  });

  it('draws under an edited item\'s change the text it had, whole and dim, a row a clause', () => {
    const was = `The first rule was long: ${'w'.repeat(150)}. Run \`npm test\` after it.`;
    const card = under('findings', [foldKey(input, 'findings'), itemKey(input, 'findings', 7)], { items: { findings: [{ id: 7, text: 'Shorter now.', was }] } });
    expect(card.slice(card.indexOf('   │ {dim:before}'), card.indexOf('   ╰'))).toEqual([
      '   │ {dim:before}',
      `   │ {dim:The first rule was long: ${'w'.repeat(150)}.}`,
      '   │ {dim:Run npm test after it.}',
    ]);
  });

  it('draws an opened item as a card bordered in its change\'s colour: its number, name and what the call did, who it waits on, its text a row a clause with code coloured, an edited one\'s change; a removed one dim; the turn-over line opens every item but one clicked since', () => {
    const open = (list: 'decisions' | 'done' | 'remaining' | 'findings' | 'goals', ...ids: (number | 'all')[]): string[] => under(list, [foldKey(input, list), ...ids.map((id) => (id === 'all' ? allKey(input, list) : itemKey(input, list, id)))]);
    expect([open('decisions', 2), open('done', 1), open('remaining', 'all', 4), open('findings', 8), open('goals', 2)]).toEqual([
      [
        '<decisions>{1row:{dim:▾ }{dim:decisions  }2    {success:+ Test home · Cause found}}</>',
        '   <decisions:1>{dim:▌}{dim: 1  }{bold:Batch size }</>{1row:  {dim:Batch size stays 1,000.}}',
        '   ╭ {"paddingX":1,"width":100,"borderColor":"success"}',
        '   │ <decisions:2>{1row:{dim:2}  {bold:Test home}  {success:added}}</>',
        '   │ Tests live in tests/',
        '   │ {dim:· }run {suggestion:npm test} first.',
        '   │ Never push.',
        '   ╰',
        '   <decisions:3>{success:▌}{dim: 3  }{bold:Cause found}</>{1row:  {dim:the cache held ten minutes}}',
        '   <decisions:all>{dim,underline:open all 3}</>',
      ],
      [
        '<done>{1row:{dim:▾ }{dim:done       }1    {warning:~ Cache fix}}</>',
        '   ╭ {"paddingX":1,"width":100,"borderColor":"warning"}',
        '   │ <done:1>{1row:{dim:1}  {bold:Cache fix}  {warning:edited}}</>',
        '   │ Cause found and fixed in cache.go',
        '   │ {dim:Cause found}{success: and fixed in cache.go}',
        '   │ {dim:before}',
        '   │ {dim:Cause found}',
        '   ╰',
      ],
      [
        '<remaining>{1row:{dim:▾ }{dim:remaining  }1    {error:- Old step}}</>',
        '   ╭ {"paddingX":1,"width":100,"borderDimColor":true}',
        '   │ <remaining:2>{1row:{dim:2}  {bold:Ask}}</>',
        '   │ {warning:⧖ waits on user}',
        '   │ Ask about the batch size',
        '   ╰',
        '   ╭ {"paddingX":1,"width":100,"borderColor":"error"}',
        '   │ <remaining:3>{1row:{dim:3}  {dim:Old step}  {error:removed}}</>',
        '   │ {dim:the old step, which named [9] and [12]}',
        '   ╰',
        '   <remaining:4>{dim:▌}{dim: 4  }An untitled step whose text</>{1row: runs well past the words its toggle holds}',
        '   <remaining:all>{dim,underline:close all 3}</>',
      ],
      [
        '<findings>{1row:{dim:▾ }{dim:findings   }6    {warning:~ [7]}  {error:- [6]}}</>',
        '   <findings:6>{error:▌}{dim: 6  }{dim:a wrong finding}</>',
        '   <findings:7>{warning:▌}{dim: 7  }new</>',
        '   ╭ {"paddingX":1,"width":100,"borderDimColor":true}',
        '   │ <findings:8>{1row:{dim:8}}</>',
        '   │ short',
        '   ╰',
        '   <findings:all>{dim,underline:open all 3}</>',
      ],
      [
        '<goals>{1row:{dim:▾ }{dim:goals      }1    {error:- the docs}}</>',
        '   <goals:1>{dim:▌}{dim: 1  }Speed up the importer</>',
        '   ╭ {"paddingX":1,"width":100,"borderColor":"error"}',
        '   │ <goals:2>{1row:{dim:2}  {error:closed}}</>',
        '   │ {dim:the docs}',
        '   ╰',
        '   <goals:all>{dim,underline:open all 2}</>',
      ],
    ]);
  });

  it('draws the opened list of a call whose items this process no longer holds from its arguments and result: each added item with the title and waits it was sent with, by the result\'s numbers, an edited one with the text the result says it had, a removed one with the text the result shows, and says the rest is not known', () => {
    const sent = { decisions: { add: [{ title: 'Batch size', text: 'Batch size stays 1,000.' }, 'A plain text'] }, findings: { edit: [{ id: 7, text: 'new' }] }, remaining: { add: [{ title: 'Ask', text: 'Ask about it', waits: ' user ' }, 5] }, next: 'x' };
    expect([under('decisions', [foldKey(sent, 'decisions')], undefined, sent), under('findings', [foldKey(sent, 'findings'), itemKey(sent, 'findings', 7)], undefined, sent), under('remaining', [foldKey(sent, 'remaining'), itemKey(sent, 'remaining', '+0')], undefined, sent)]).toEqual([
      [
        '<decisions>{1row:{dim:▾ }{dim:decisions  }2    {success:+ Test home · Cause found}}</>',
        '   <decisions:1>{dim:▌}{dim: 1  }{bold:Batch size }</>{1row:  {dim:Batch size stays 1,000.}}',
        '   <decisions:2>{success:▌}{dim: 2  }{bold:Test home  }</>{1row:  {dim:Tests live in tests/; run `npm test` first. Never push.}}',
        '   <decisions:3>{success:▌}{dim: 3  }{bold:Cause found}</>{1row:  {dim:the cache held ten minutes}}',
        '   <decisions:all>{dim,underline:open all 3}</>',
      ],
      [
        '<findings>{1row:{dim:▾ }{dim:findings   }6    {warning:~ [7]}  {error:- [6]}}</>',
        '   <findings:6>{error:▌}{dim: 6  }{dim:a wrong finding}</>',
        '   ╭ {"paddingX":1,"width":100,"borderColor":"warning"}',
        '   │ <findings:7>{1row:{dim:7}  {warning:edited}}</>',
        '   │ new',
        '   │ {error:old}{dim: → }{success:new}',
        '   │ {dim:before}',
        '   │ {dim:old}',
        '   ╰',
        '   <findings:8>{dim:▌}{dim: 8  }short</>',
        '   <findings:all>{dim,underline:open all 3}</>',
      ],
      [
        '<remaining>{1row:{dim:▾ }{dim:remaining  }1    {error:- Old step}}</>',
        '   <remaining:2>{dim:▌}{dim: 2  }{bold:Ask     }</>{1row:  {warning:⧖ user  }{dim:Ask about the batch size}}',
        '   <remaining:3>{error:▌}{dim: 3  }{dim:Old step}</>{1row:  {dim:the old step, which named [9] and [12]}}',
        '   <remaining:4>{dim:▌}{dim: 4  }An untitled step whose text</>{1row: runs well past the words its toggle holds}',
        '   <remaining:all>{dim,underline:open all 3}</>',
      ],
    ]);
    const whole = { tool: 'mcp__handoff-compaction__handoff_compaction', input: { rewrite: true, decisions: [{ title: 'Batch size', text: 'Batch size stays 1,000.' }, 'Second'], next: 'x' }, output: STORED };
    expect(paint(callRow(call(whole), undefined, new Set([foldKey(whole.input, 'decisions')]))).filter((line) => line.includes('▌'))).toEqual([
      '              <decisions:1>{dim:▌}{dim: 1  }{bold:Batch size}</>{1row:  {dim:Batch size stays 1,000.}}',
      '              <decisions:2>{dim:▌}{dim: 2  }Second</>',
    ]);
  });

  it('draws a call that sent its changes as lines from those lines, for a process that holds none of its items', () => {
    const sent = { changes: 'next: Run the gate\n## decisions\n+ Batch size: Batch size stays 1,000.\n+ Second\n## done\n[1] Cause fixed\n## remaining\n- 3\n+ Ask about the size (waits on user)\n## places\nparser: src/parser.ts:4\n- old', keep_skills: [] };
    const output = STORED.replace('next replaced', 'Added to remaining: [4]\nnext replaced\nPlaces: 1 set, 1 removed');
    const lines = paint(callRow(call({ input: sent, output }), undefined, new Set([foldKey(sent, 'decisions'), foldKey(sent, 'done'), foldKey(sent, 'remaining')])));
    expect(lines.filter((line) => /▌|\{dim: {2}next|places/.test(line))).toEqual([
      '{dim:  ⎿  }{dim:  next       }{warning:~ }{max3:Run the gate}',
      '              <decisions:2>{success:▌}{dim: 2  }{bold:Batch size}</>{1row:  {dim:Batch size stays 1,000.}}',
      '              <decisions:3>{success:▌}{dim: 3  }Second</>',
      '              <done:1>{warning:▌}{dim: 1  }Cause fixed</>',
      '              <remaining:4>{success:▌}{dim: 4  }Ask about the size</>{1row:{warning: ⧖ user  }}',
      '              <remaining:3>{error:▌}{dim: 3  }{dim:the old step, which named}</>{1row:{dim: [9] and [12]}}',
      '           <places>{1row:{dim:▸ }{dim:places     }{dim:0  }  {success:+ parser}  {error:- old}}</>',
    ]);
  });

  it('draws a running call whose changes are half written as its name alone', () => {
    expect(paint(callRow(call({ input: { changes: '## decisions\n+ Batch si' }, isRunning: true }), undefined))).toEqual(paint(callRow(call({ isRunning: true }), undefined)));
  });

  it('reads a closed goal\'s text and result, and the next step a call kept, from the result\'s lines', () => {
    expect(callStats(STORED)?.lists.goals).toEqual({ added: [], edited: [], removed: [2], was: { 2: 'the docs — merged' } });
    expect(callStats('next kept: Run the gate\nFrontier updated.')?.next).toBe('Run the gate');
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

describe('callItems: each list\'s items as a call left them', () => {
  it('keeps each item\'s title and who it waits on, an edited one with the text it had, and a removed one', () => {
    const before = emptyHeld(), after = emptyHeld();
    before.lists.remaining = listApply('remaining', before.lists.remaining, { add: [{ title: 'Ask', text: 'Ask it', waits: 'user' }, { title: 'Old', text: 'Old step' }, 'Plain'] }).list;
    after.lists.remaining = listApply('remaining', before.lists.remaining, { remove: [2], edit: [{ id: 3, text: 'Plainer' }], add: [{ title: 'New', text: 'New step' }] }).list;
    expect(callItems(before.lists, after.lists).remaining).toEqual([{ id: 1, text: 'Ask it', title: 'Ask', waits: 'user' }, { id: 2, text: 'Old step', title: 'Old' }, { id: 3, text: 'Plainer', was: 'Plain' }, { id: 4, text: 'New step', title: 'New' }]);
    expect([callTitles(before.lists, after.lists), callTitles(emptyHeld().lists, before.lists)]).toEqual([{ added: 1, titled: 1, titleChars: 3, textChars: 8 }, { added: 3, titled: 2, titleChars: 6, textChars: 19 }]); // only the items the call added: a title's cost beside the text it names
  });
});

const UNDER = '           ';
/** The rows of one part of the card: from the line `start` matches to the next line at the block's own margin. */
const part = (lines: string[], start: string): string[] => {
  const from = lines.findIndex((line) => line.includes(start));
  if (from < 0) return [];
  const to = lines.findIndex((line, i) => i > from && /^ {11}\S/.test(line));
  return lines.slice(from, to < 0 ? undefined : to).map((line) => line.slice(UNDER.length));
};
const result = (sizes: string, ...more: string[]): string => ['next unchanged', ...more, `Frontier: 40 characters in 1 items (${sizes})`, 'Frontier stored. It installs at the end of this turn.'].join('\n');
const drawn = (output: string, measure: CallMeasure | undefined, start: string, open: string[] = [], input: Record<string, unknown> = { next: 'x' }): string[] =>
  part(paint(callRow(call({ input, output }), measure, new Set(open.map((name) => foldKey(input, name as 'places'))))), start);
const nodes = (node: RowNode | string): RowNode[] => (typeof node === 'string' ? [] : [node, ...(node.children ?? []).flatMap(nodes)]);

describe('callPlaces', () => {
  it('marks each place the call added, replaced or removed, with the location a removed one had, and leaves the others unmarked', () => {
    expect(callPlaces({ a: '1', b: '2', c: '3' }, { a: '1', b: '22', d: '4' })).toEqual([{ key: 'a', place: '1' }, { key: 'b', place: '22', mark: '~' }, { key: 'd', place: '4', mark: '+' }, { key: 'c', place: '3', mark: '-' }]);
    expect(callPlaces(undefined, undefined)).toEqual([]);
  });
});

describe('the places row', () => {
  const PLACES = { places: [{ key: 'parser', place: 'src/parse.ts:40', mark: '+' as const }, { key: 'gate', place: 'Makefile:3', mark: '~' as const }, { key: 'spec', place: 'docs/spec.md:686' }, { key: 'old spot', place: 'gone.ts:1', mark: '-' as const }] };
  const output = result('places 3', 'Places: 2 set, 1 removed');

  it('folds to its count and what the call added, replaced and removed by name', () => {
    expect(drawn(output, PLACES, '<places>')).toEqual(['<places>{1row:{dim:▸ }{dim:places     }3    {success:+ parser}  {warning:~ gate}  {error:- old spot}}</>']);
  });

  it('opens to one place a row, name and location in two columns', () => {
    expect(drawn(output, PLACES, '<places>', ['places'])).toEqual([
      '<places>{1row:{dim:▾ }{dim:places     }3    {success:+ parser}  {warning:~ gate}  {error:- old spot}}</>',
      '   {success:▌ }{bold:parser    }{suggestion:src/parse.ts:40}',
      '   {warning:▌ }{bold:gate      }{suggestion:Makefile:3}',
      '   {dim:▌ }{bold:spec      }{suggestion:docs/spec.md:686}',
      '   {error:▌ }{dim:old spot  }{dim:gone.ts:1}',
    ]);
  });

  it('names the first places of a call that changed none, then how many more', () => {
    const places = Array.from({ length: 6 }, (_, i) => ({ key: `the place number ${i + 1}`, place: 'a.ts' }));
    expect(drawn(result('places 6'), { places }, '<places>')).toEqual(['<places>{1row:{dim:▸ }{dim:places     }6    {dim:the place number 1 · the place number 2 · +4 more}}</>']);
  });

  it('keeps the two columns at any width: the name column stands fixed and never shrinks, the location wraps under its own', () => {
    const input = { next: 'x' }, tree = callRow(call({ input, output: result('places 1') }), { places: [{ key: 'n'.repeat(60), place: 'l'.repeat(200) }] }, new Set([foldKey(input, 'places')]))!;
    const row = nodes(tree).find((node) => node.type === 'Box' && JSON.stringify(node).includes('lllll') && node.children!.length === 3)!;
    const [, name, location] = row.children as RowNode[];
    expect([name!.props, location!.props]).toEqual([{ flexShrink: 0, width: 30 }, { color: 'suggestion' }]);
  });

  it('draws what the arguments name, and says so, for a call whose places this process does not hold', () => {
    expect(drawn(output, undefined, '<places>', ['places'], { places: { parser: 'src/parse.ts:40', 'old spot': null } })).toEqual([
      '<places>{1row:{dim:▾ }{dim:places     }3    {success:+ parser}  {error:- old spot}}</>',
      '   {success:▌ }{bold:parser    }{suggestion:src/parse.ts:40}',
      '   {error:▌ }{dim:old spot}',
      "   {dim:its other places are not known: the conversation does not keep this call's places}",
    ]);
  });

  it.each([[{ places: ['a'] }], [{ places: 'a' }], [{}]])('counts a frontier\'s places when the arguments %j name none', (input) => {
    expect(drawn(result('places 2'), undefined, '<places>', [], input)).toEqual(['<places>{1row:{dim:▸ }{dim:places     }2  }</>']);
  });

  it('is absent for a frontier that holds none', () => {
    expect(drawn(result('done 1'), { places: [] }, 'places')).toEqual([]);
  });
});

describe('the storage row', () => {
  const output = result('done 1', 'Stored map.md (3 characters, as it is in the folder)', 'Storage no longer lists old.md', 'Storage: 2 files (map.md, notes.md)');
  const held = { storage: [{ name: 'map.md', description: 'where each thing is' }, { name: 'notes.md' }] };

  it('folds to its file count and names, and opens to each name with its description', () => {
    expect(drawn(output, held, '<storage>')).toEqual(['<storage>{1row:{dim:▸ }{dim:storage    }2 files  {success:+ map.md}  {error:- old.md}  {dim:notes.md}}</>']);
    expect(drawn(output, held, '<storage>', ['storage'])).toEqual([
      '<storage>{1row:{dim:▾ }{dim:storage    }2 files  {success:+ map.md}  {error:- old.md}  {dim:notes.md}}</>',
      '   {success:▌ }{bold:map.md    }{suggestion:where each thing is}',
      '   {dim:▌ }{bold:notes.md}',
      '   {error:▌ }{dim:old.md  }',
    ]);
  });

  it('is a plain line with no description at hand, and a toggle once its names are too many for one', () => {
    expect(drawn(output, undefined, 'storage')).toEqual(['{dim:  storage    }2 files  {success:+ map.md}  {error:- old.md}  {dim:notes.md}']);
    const names = Array.from({ length: 5 }, (_, i) => `a-long-file-name-${i + 1}.md`);
    expect(drawn(result('done 1', `Storage: 5 files (${names.join(', ')})`), undefined, '<storage>')).toEqual(['<storage>{1row:{dim:▸ }{dim:storage    }5 files  {dim:a-long-file-name-1.md · a-long-file-name-2.md · +3 more}}</>']);
  });

  it.each([['Storage: none'], ['next set']])('is absent when the result says %s', (line) => {
    expect(drawn(result('done 1', line), { storage: [] }, 'storage')).toEqual([]);
  });
});

describe('the skills row', () => {
  const output = result('done 1');

  it.each<[string, NonNullable<CallMeasure['skills']>, string]>([
    ['dropped alone', { drops: ['dataviz'], carries: [] }, '{dim:  skills     }{error:dropped dataviz}'],
    ['kept alone', { drops: [], carries: ['pfm'], kept: ['pfm'] }, '{dim:  skills     }{success:kept pfm (keep_skills)}'],
  ])('tells a skill %s by colour and word', (_name, skills, line) => {
    expect(drawn(output, { skills }, 'skills')).toEqual([line]);
  });

  it('folds a long list to its first names and opens to one skill a row', () => {
    const skills = { drops: ['ultimate'], carries: ['god-speed', 'law:prompt', 'flights:spec', 'design:api', 'pfm'], kept: ['pfm'] };
    expect(drawn(output, { skills }, '<skills>')).toEqual(['<skills>{1row:{dim:▸ }{dim:skills     }{error:dropped ultimate}  {success:kept god-speed · law:prompt · flights:spec · design:api · +1 more}}</>']);
    expect(drawn(output, { skills }, '<skills>', ['skills']).slice(1)).toEqual([
      '   {error:▌ }{bold:ultimate      }{error:dropped}',
      '   {success:▌ }{bold:god-speed     }{success:kept}',
      '   {success:▌ }{bold:law:prompt    }{success:kept}',
      '   {success:▌ }{bold:flights:spec  }{success:kept}',
      '   {success:▌ }{bold:design:api    }{success:kept}',
      '   {success:▌ }{bold:pfm           }{success:kept (keep_skills)}',
    ]);
  });

  it.each<[string, Partial<CallProps>]>([
    ['the call compacts nothing', { output: UPDATED }],
    ['the call is still running, so what it does is not known', { isRunning: true }],
    ['the call failed to store', { output: FAILED }],
  ])('is absent, short or folded, while %s', (_name, over) => {
    const measure = { skills: { drops: ['ultimate'], carries: ['god-speed', 'law:prompt', 'flights:spec', 'design:api', 'pfm'], kept: ['pfm'] } };
    expect(paint(callRow(call(over), measure, new Set())).filter((line) => line.includes('skills') || line.includes('dropped'))).toEqual([]);
  });

  it.each<[string, CallMeasure | undefined]>([['no measure', undefined], ['no skill either way', { skills: { drops: [], carries: [] } }]])('is absent with %s', (_name, measure) => {
    expect(drawn(output, measure, 'skills')).toEqual([]);
  });
});

describe('a closed row stays on one screen row at any width', () => {
  // The engine draws a toggle's own text wrapping whatever the text asks, so only a box one row high that hides the rest holds the row.
  const clipped = (node: RowNode, inside = false): [string, boolean][] => {
    const here = inside || (node.type === 'Box' && node.props.height === 1 && node.props.overflow === 'hidden');
    if (node.type === 'Button') return [[String(node.props.key).replace(/^handoff-compaction:call:[0-9a-f]{8}:/, ''), here]];
    return (node.children ?? []).flatMap((child) => (typeof child === 'string' ? [] : clipped(child, here)));
  };

  it('holds each folded line, the line that opens every item, and each item row of an opened list', () => {
    const input = { next: 'x', places: { 'a place': 'src/a/really/deeply/nested/directory/render-row.ts:1234' }, done: { add: [{ title: 'Parser merge', text: 'merged' }, { title: 'Schema port', text: 'ported' }] } };
    const items: CallItems = { done: [{ id: 1, title: 'Parser merge', text: 'merged' }, { id: 2, title: 'Schema port', text: 'ported' }] };
    const measure: CallMeasure = { items, places: callPlaces(undefined, input.places), storage: [{ name: 'survey.md', description: 'the survey' }, { name: 'widths.md' }], skills: { drops: ['ultimate'], carries: ['god-speed', 'law:prompt', 'flights:spec', 'design:api', 'pfm'], kept: ['pfm'] } };
    const output = result('done 2, places 1', 'Places: 1 set', 'Stored survey.md (10 characters, as it is in the folder)', 'Storage: 2 files (survey.md, widths.md)');
    const rows = clipped(callRow(call({ input, output }), measure, new Set([foldKey(input, 'done')]))!);
    expect(rows).toEqual([['done', true], ['done:1', true], ['done:2', true], ['done:all', true], ['places', true], ['storage', true], ['skills', true]]);
  });
});

describe('the size row', () => {
  const limit = { warn: 150_000, alarm: 225_000, most: 250_000 };

  it.each<[number, string]>([[149_999, 'success'], [150_000, 'warning'], [224_999, 'warning'], [225_000, 'error']])('colours a context of %d as %s against its limit', (context, color) => {
    expect(drawn(result('done 1'), { context, limit }, 'size')[0]!.split('{dim:context }')[1]).toBe(`{${color}:${Math.round(context / 1000)}k}{dim: of }250k`);
  });

  it('turns where a call compacts, then where no nudge is left before the most a context may reach', () => {
    expect(contextLimit({}, { start: 150_000, every: 25_000, ceiling: 250_000 }, 50_000)).toEqual({ warn: 150_000, alarm: 225_000, most: 250_000 });
  });
});

describe('the adapter draws a handoff_compaction call as what it did', () => {
  let f: ReturnType<typeof fakeEngine> | undefined;
  afterEach(() => { f?.cleanup(); f = undefined; });

  const ENGINE = { type: 'engine', ref: 0 };
  const draw = (component: string, props: Record<string, unknown>): Promise<unknown> => f!.dispatch('ui.render', { surface: 'terminal', component, requestId: 'tu-1', props }, async () => ENGINE);
  const shown = async (props: Record<string, unknown>): Promise<string[]> => paint((await draw('ToolUse', props)) as RowNode);

  it('keeps each call row\'s items with the conversation: a resumed chat opens a list and reads what the call held', async () => {
    const state = new Map<string, { value: unknown; version: number; lasts?: string }>(), input = { goals: { add: ['ship it'] }, done: { add: [{ title: 'Parser merge', text: 'parser merged; 41 tests pass' }] }, next: 'run the gate' };
    f = fakeEngine({ state });
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    const answered = await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-1', ...input }, async () => ({ result: 'not ours' })) as { result: string };
    f.cleanup();
    f = fakeEngine({ state: new Map([...state].filter(([, held]) => held.lasts === 'transcript')) });
    await f.dispatch('session.start', { reason: 'resume' }, async () => ({}));
    const props = { tool_use_id: 'tu-1', tool: FORWARD, input, output: answered.result, isRunning: false, isErrored: false, isInterrupted: false };
    await draw('ToolUse', props);
    f.presses.get(foldKey(input, 'done'))!();
    expect((await shown(props)).filter((line) => line.startsWith('             '))).toEqual([
      '              <done:1>{success:▌}{dim: 1  }{bold:Parser merge}</>{1row:  {dim:parser merged; 41 tests pass}}',
    ]);
  });

  it('draws the real result of a call with the skills its wake drops as of the call, then the tokens its request wrote once Claude Code measured them, opens a list and an item on a click and folds them on a second, draws a call this process never answered from its arguments, and leaves every other row to the engine', async () => {
    let window = 1_000_000;
    f = fakeEngine({ window: () => window });
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    await f.dispatch('tool.call', { tool: 'Skill', tool_use_id: 'tu-s', skill: 'dataviz' }, async () => {
      await f!.dispatch('skill.prompt', { skill: 'dataviz', text: 'DATAVIZ BODY', frontmatter: {} }, async () => ({ text: 'DATAVIZ BODY' }));
      return { result: 'loaded' };
    });
    const input = { goals: { add: ['ship it'] }, next: 'run the gate', done: { add: [{ title: 'Parser merge', text: 'parser merged; 41 tests pass' }] } };
    const answered = await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-1', ...input }, async () => ({ result: 'not ours' })) as { result: string };
    const props = { tool_use_id: 'tu-1', tool: FORWARD, input, output: answered.result, isRunning: false, isErrored: false, isInterrupted: false };
    expect(callKey(input)).toBe('a71de5f7'); // FNV-1a of the input's JSON (wake-row.ts `rowKey`)
    expect(foldKey(input, 'goals')).toBe('handoff-compaction:call:a71de5f7:goals');
    expect(await shown(props)).toEqual([
      '',
      '{success:● }{bold:handoff_compaction}{success:  frontier stored}{dim: · compacts at the end of this turn}',
      '{dim:  ⎿  }{dim:  next       }{success:+ }{max3:run the gate}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           <goals>{1row:{dim:▸ }{dim:goals      }1    {success:+ ship it}}</>',
      '           <done>{1row:{dim:▸ }{dim:done       }1    {success:+ Parser merge}}</>',
      '           {dim:  empty      }{dim:orders · decisions · remaining · blocked · findings}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  skills     }{error:dropped dataviz}',
      '           {dim:  size       }{dim:frontier }{suggestion:47}{dim: chars in }{suggestion:2}{dim: items}{dim: · }{dim:call }{bold:131}{dim: chars}',
    ]);
    expect(f.invalidated).toEqual([]);
    f.presses.get(foldKey(input, 'done'))!(); // a click on a list's line opens its index and redraws
    expect(f.invalidated).toEqual(['ui.render']);
    expect((await shown(props)).filter((line) => line.startsWith('             '))).toEqual([
      '              <done:1>{success:▌}{dim: 1  }{bold:Parser merge}</>{1row:  {dim:parser merged; 41 tests pass}}',
    ]);
    f.presses.get(itemKey(input, 'done', 1))!(); // a click on an item's row opens its card
    expect((await shown(props)).filter((line) => line.startsWith('             '))).toEqual([
      '              ╭ {"paddingX":1,"width":100,"borderColor":"success"}',
      '              │ <done:1>{1row:{dim:1}  {bold:Parser merge}  {success:added}}</>',
      '              │ parser merged',
      '              │ {dim:· }41 tests pass',
      '              ╰',
    ]);

    await f.dispatch('turn.step', { turnId: 't1', index: 0, model: 'claude-sonnet-4-5', messageCount: 4 }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [{ name: 'Read', input: { file_path: '/x' } }, { name: FORWARD, input }], stopReason: 'tool_use', ...usage(50_000, 812) }));
    expect(f.invalidated).toEqual(['ui.render', 'ui.render', 'ui.render', 'ui.render']);
    expect((await shown(props)).at(-1)).toBe('           {dim:  size       }{dim:frontier }{suggestion:47}{dim: chars in }{suggestion:2}{dim: items}{dim: · }{dim:call }{bold:131}{dim: chars}{dim:, }{bold:812}{dim: tokens}{dim: · }{dim:context }{success:51k}{dim: of }250k');

    const later = { ...input, next: 'a call made before a reload' };
    await draw('ToolUse', { ...props, input: later });
    f.presses.get(foldKey(later, 'done'))!(); // a call this process never answered holds no items: its opened list draws what its arguments name
    expect((await shown({ ...props, input: later })).filter((line) => line.startsWith('             '))).toEqual([
      '              <done:1>{success:▌}{dim: 1  }{bold:Parser merge}</>{1row:  {dim:parser merged; 41 tests pass}}',
      '              {dim:its other items are not known, and a removed or edited item\'s old text is cut at 80 characters: the conversation does not keep this call\'s items}',
    ]);
    f.presses.get(itemKey(input, 'done', 1))!(), f.presses.get(foldKey(input, 'done'))!(); // a second click closes the card, then the list
    expect((await shown(props)).filter((line) => line.startsWith('             '))).toEqual([]);
    const opensDone = async (tool_use_id: string, next: Record<string, unknown>): Promise<string[]> => { // a later call's `done`, opened with its item: what the adapter held of it
      const said = await f!.dispatch('tool.call', { tool: FORWARD, tool_use_id, ...next }, async () => ({ result: 'not ours' })) as { result: string }, row = { ...props, tool_use_id, input: next, output: said.result };
      await draw('ToolUse', row); f!.presses.get(foldKey(next, 'done'))!();
      await draw('ToolUse', row); f!.presses.get(itemKey(next, 'done', 1))!();
      return (await shown(row)).filter((line) => line.startsWith('             '));
    };
    expect(await opensDone('tu-2', { done: { edit: [{ id: 1, text: 'parser merged; 44 tests pass' }] }, next: 'run the gate' })).toEqual([
      '              ╭ {"paddingX":1,"width":100,"borderColor":"warning"}',
      '              │ <done:1>{1row:{dim:1}  {bold:Parser merge}  {warning:edited}}</>',
      '              │ parser merged',
      '              │ {dim:· }44 tests pass',
      '              │ {dim:parser merged; }{error:41}{dim: → }{success:44}{dim: tests pass}',
      '              │ {dim:before}',
      '              │ {dim:parser merged}',
      '              │ {dim:· }{dim:41 tests pass}',
      '              ╰',
    ]);
    expect(await opensDone('tu-3', { done: { remove: [1] }, next: 'run the gate' })).toEqual([
      '              ╭ {"paddingX":1,"width":100,"borderColor":"error"}',
      '              │ <done:1>{1row:{dim:1}  {dim:Parser merge}  {error:removed}}</>',
      '              │ {dim:parser merged}',
      '              │ {dim:· }{dim:44 tests pass}',
      '              ╰',
    ]);
    expect(await draw('ToolResult', props)).toEqual(NOTHING);
    expect(await draw('ToolUse', { ...props, isExpanded: true })).toBe(ENGINE);
    expect(await draw('ToolResult', { ...props, isExpanded: true })).toBe(ENGINE);
    expect(await draw('ToolUse', { ...props, tool: 'Read' })).toBe(ENGINE);
    window = 200_000; // /model to a smaller window: the first request's call is drawn against it, not the window last read
    await f.dispatch('turn.step', { turnId: 't2', index: 0, model: 'claude-opus-4-1', messageCount: 6 }, async () => ({ turnId: 't2', index: 0, answer: '', toolUses: [{ name: FORWARD, input }], stopReason: 'tool_use', ...usage(50_000, 812) }));
    expect((await shown(props)).at(-1)!.split('{dim:context }')[1]).toBe('{success:51k}{dim: of }120k');
    expect(f.unscripted).toEqual([]);
    const log = (await rows(f)).filter((row) => row.party === 'main'); // the decision log holds what each call's titles cost and what Claude Code measured of its request
    expect(log.filter((row) => row.event === 'stored').map((row) => row.titles)).toEqual([{ added: 2, titled: 1, titleChars: 12, textChars: 35 }, { added: 0, titled: 0, titleChars: 0, textChars: 0 }, { added: 0, titled: 0, titleChars: 0, textChars: 0 }]);
    expect(log.filter((row) => row.event === 'measured').map(({ ts, version, ...row }) => row)).toEqual([{ event: 'measured', party: 'main', call: 'a71de5f7', argChars: 131, output: 812, context: 50_812 }, { event: 'measured', party: 'main', call: 'a71de5f7', argChars: 131, output: 812, context: 50_812 }]); // one a request: the second after the /model switch

    const kept = { next: 'run the gate', places: { parser: 'src/a.ts:1' }, storage: { add: [{ name: 'map.md', description: 'where things are', value: 'x' }] } };
    const stored = await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-4', ...kept }, async () => ({ result: 'not ours' })) as { result: string }, row = { ...props, tool_use_id: 'tu-4', input: kept, output: stored.result };
    await draw('ToolUse', row); f.presses.get(foldKey(kept, 'places'))!(); f.presses.get(foldKey(kept, 'storage'))!();
    expect((await shown(row)).filter((line) => line.startsWith('              {'))).toEqual([
      '              {success:▌ }{bold:parser  }{suggestion:src/a.ts:1}',
      '              {success:▌ }{bold:map.md  }{suggestion:where things are}',
    ]);
  });
});
