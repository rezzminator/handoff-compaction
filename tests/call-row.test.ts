import { afterEach, describe, expect, it } from 'vitest';
import { fakeEngine, usage } from './fakes/engine.ts';
import { held } from './fakes/held.ts';
import { rows } from './fakes/session.ts';
import { allKey, callKey, callTitles, callResultRow, callRow, callSight, callStats, foldKey, itemKey, type CallMeasure, type CallProps } from '../plugins/handoff-compaction/src/call-row.ts';
import { contextLimit } from '../plugins/handoff-compaction/src/nudge.ts';
import { applyCall, parseCall } from '../plugins/handoff-compaction/src/frontier.ts';
import { emptyHeld, type Held } from '../plugins/handoff-compaction/src/lists.ts';
import type { RowNode } from '../plugins/handoff-compaction/src/wake-row.ts';

const FORWARD = 'mcp__handoff-compaction__handoff_compaction';
const END = 'handoff-compaction is experimental. If it gave you any trouble, append a short note of what happened to your reply.';
const BEHIND = 'The newest messages after this call that fit are kept verbatim behind it, the rest named as not carried';

/** A frontier of two threads, and a call that did every kind of change to it: it added, edited, ticked, moved and removed items, closed a thread and opened another, set a place, replaced one and removed one, and replaced next. */
const BEFORE = held([
  '## orders', '+ No push: Never push.', '+ untitled order', '+ Scope: this repo only',
  '## T1 Importer', 'goals:', '+ Speed up the importer', 'todo:', '+ Ask: Ask about the batch size (waits on user)', '+ Old step: the old step, which named [9] and [12]', '+ An untitled step whose text runs well past the words its toggle holds', '+ Measure: time it', 'done:', '+ Cache fix: Cause found', 'rulings:', '+ Batch size: Batch size stays 1,000.', 'known:', '+ a wrong finding', '+ old', '+ short',
  '## T2 Docs', 'goals:', '+ the docs', 'known:', '+ Server: it runs 2.4',
  '## T3 Parked', 'goals:', '+ the site', 'todo:', '+ Draw it',
  '## places', '+ gate: Makefile:2', '+ spec: docs/spec.md:686', '+ old spot: gone.ts:1',
  'next: T1: Measure first.',
].join('\n'));
const CHANGES = [
  '## T1 Importer', 'todo:', '- 6', 'x 8: 3 s, was 9 s', '> 15', 'done:', '[9] Cause found and fixed in cache.go', 'rulings:', '+ Test home: Tests live in tests/; run `npm test` first. Never push.', '+ Cause found: the cache held ten minutes', 'known:', '- 11', '[12] new',
  '## T2 Docs: finished', 'closed: merged',
  '## new Release', 'goals:', '+ Ship it',
  '## places', '+ parser: src/parse.ts:40', '+ gate: Makefile:3', '- 20',
  'next: T1: Run the gate; then land.',
].join('\n');
/** A call's frontier and changes as its row draws them, and its result's own lines on them. */
const made = (before: Held, changes: string) => { const a = applyCall(before, parseCall({ changes })); return { sight: callSight(a.held, a.changes), lines: a.lines, notes: a.notes, changes: a.changes, held: a.held }; };
const DID_ALL = made(BEFORE, CHANGES);
/** Its result, as a main chat past its notice point reads it, with two files to load and what it did to the storage. */
const STORED = [
  ...DID_ALL.lines,
  'Stored map.md (9,320 characters, as it is in the folder)',
  'Described notes.md',
  'Storage no longer lists old.md',
  'Frontier: 9,321 characters in 29 items (orders 18, T1 Importer 11)',
  'Storage: 2 files (map.md, notes.md)',
  `Frontier stored with 2 files to load. It installs at the end of this turn, or at Claude Code's next compaction ask if one comes first. ${BEHIND}, so finish the step in hand; you need not stop.`,
  END,
].join('\n');
/** A call below its notice point that changed nothing. */
const UPDATED = ['next kept: x', 'Frontier: 40 characters in 1 items (done 1)', 'Storage: none', 'Frontier updated. Nothing compacts: a call compacts from 71k and your context is at 41k. Carry on; a handoff-compaction notice asks for the call once it has grown enough.', END].join('\n');
/** Results carrying the call's model and cache_1h lines: both changing at the compaction the call makes; a result written before such a call compacted, with a forced 5-minute cache; a name not taken, with the length already set; a sub-agent's, its length the main chat's. */
const SETS = (model: string, cache: string): string => ['next kept: x', 'Frontier: 40 characters in 1 items (done 1)', 'Storage: none', `Frontier stored. It installs at the end of this turn, or at Claude Code's next compaction ask if one comes first. ${BEHIND}, so finish the step in hand; you need not stop.`, model, cache, END].join('\n');
const CHANGING = SETS('model opus: you continue on it from the first request after this compaction.', "cache_1h true: main's prompt cache lasts 1 hour from this compaction on.");
const WAITS = SETS('model opus: taken; you continue on it from the first request after your next compaction, and stay on claude-sonnet-5-5 until then.', "cache_1h true: FORCE_PROMPT_CACHING_5M=1 keeps main's prompt cache at 5 minutes, so this call changes nothing.");
const REFUSED = SETS('model no-such-model: not taken (model_not_found, status 404); you stay on claude-sonnet-5-5.', "cache_1h false: main's prompt cache already lasts 5 minutes; nothing changes.");
const SUBAGENT = SETS('model opus: you continue on it from the first request after this compaction.', 'cache_1h: the prompt-cache length is one per Claude Code process, set by the main chat and shared by every sub-agent; a sub-agent cannot set its own, so nothing changes.');
/** A main chat's call with reply past its ask point: it installs inside the turn, and its reply is delivered as the final message. */
const REPLIED = ['next kept: x', 'Frontier: 40 characters in 1 items (done 1)', 'Storage: none', `Frontier stored. It installs before your next request, inside this turn: what you have read is gone then, and the rest of the turn, your reply to the user included, is written from the frontier. ${BEHIND}.`, 'Your reply is delivered word for word as your final message to the user, and your turn ends with it: write nothing after this call.', END].join('\n');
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
    ['a stored call draws its next step, the orders, each thread with its lists and what the call did by name, the closed threads, the places, what comes with it, and its sizes', call({ output: STORED }), { output: 2080, context: 218_300, skills: { drops: ['ultimate', 'dataviz'], carries: ['god-speed', 'pfm'], kept: ['pfm'] }, sight: DID_ALL.sight }, [
      '',
      '{success:● }{bold:handoff_compaction}{success:  frontier stored}{dim: · compacts at the end of this turn}',
      '{dim:  ⎿  }{dim:  next       }{warning:~ }{max3:T1: Run the gate; then land.}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           <orders>{1row:{dim:▸ }{dim:orders     }3    {dim:No push · Scope · +1 more}}</>',
      '           {dim:  T1         }{bold:Importer}',
      '             <T1 goals>{1row:{dim:▸ }{dim:goals      }1    {dim:Speed up the importer}}</>',
      '             <T1 todo>{1row:{dim:▸ }{dim:todo       }2    {error:− Old step}}</>',
      '             <T1 done>{1row:{dim:▸ }{dim:done       }2    {warning:~ Cache fix}  {suggestion:✓ Measure}}</>',
      '             <T1 rulings>{1row:{dim:▸ }{dim:rulings    }3    {success:+ Test home · Cause found}}</>',
      '             <T1 known>{1row:{dim:▸ }{dim:known      }3    {warning:~ [12]}  {suggestion:→ Server}  {error:− [11]}}</>',
      '           <T3>{1row:{dim:▸ }{dim:T3         }{bold:Parked}  {dim:goals 1 · todo 1}}</>',
      '           {dim:  T4         }{bold:Release}  {success:+ opened}',
      '             <T4 goals>{1row:{dim:▸ }{dim:goals      }1    {success:+ Ship it}}</>',
      '           <closed>{1row:{dim:▸ }{dim:closed     }1    {suggestion:✓ Docs}}</>',
      '           <places>{1row:{dim:▸ }{dim:places     }3    {success:+ parser}  {warning:~ gate}  {error:− old spot}}</>',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  storage    }2 files  {success:+ map.md}  {warning:~ notes.md}  {error:− old.md}',
      '           {dim:  skills     }{error:dropped ultimate · dataviz}  {success:kept god-speed · pfm (keep_skills)}',
      '           {dim:  load       }2 files',
      '           {dim:  size       }{dim:frontier }{suggestion:9,321}{dim: chars in }{suggestion:29}{dim: items}{dim: · }{dim:call }{bold:12}{dim: chars}{dim:, }{bold:2,080}{dim: tokens}{dim: · }{dim:context }{bold:218k}',
    ]],
    ["a call whose frontier the conversation does not keep draws what its result says it changed, one line a row", call({ output: STORED }), undefined, [
      '',
      '{success:● }{bold:handoff_compaction}{success:  frontier stored}{dim: · compacts at the end of this turn}',
      '{dim:  ⎿  }{dim:  next       }{dim:as the call says}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim,1row:  Removed from places: [20] gone.ts:1}',
      '           {dim,1row:  Edited in places: [18], was: Makefile:2}',
      '           {dim,1row:  Added to places: [24]}',
      '           {dim,1row:  Closed T2 Docs: merged. Remove or edit each order given only for it.}',
      '           {dim,1row:  Removed from T1 todo: [6] the old step, which named [9] and [12]}',
      '           {dim,1row:  Removed from T1 known: [11] a wrong finding}',
      '           {dim,1row:  Ticked off in T1: [8]}',
      '           {dim,1row:  Edited in T1 done: [9], was: Cause found}',
      '           {dim,1row:  Edited in T1 known: [12], was: old}',
      '           {dim,1row:  Moved to T1: [15]}',
      '           {dim,1row:  Added to T1 rulings: [21], [22]}',
      '           {dim,1row:  Opened T4 Release}',
      '           {dim,1row:  Added to T4 goals: [23]}',
      '           {dim,1row:  next replaced}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  storage    }2 files  {success:+ map.md}  {warning:~ notes.md}  {error:− old.md}',
      '           {dim:  load       }2 files',
      '           {dim:  size       }{dim:frontier }{suggestion:9,321}{dim: chars in }{suggestion:29}{dim: items}{dim: · }{dim:call }{bold:12}{dim: chars}',
    ]],
    ['a call below its notice point says nothing compacts; one that sent the next step it held draws it unmarked, and draws no line for what does not come with it', call({ output: UPDATED }), undefined, [
      '',
      '{success:● }{bold:handoff_compaction}{warning:  frontier updated}{dim: · compacts from 71k, the context is at 41k}',
      '{dim:  ⎿  }{dim:  next       }{max3:x}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  size       }{dim:frontier }{suggestion:40}{dim: chars in }{suggestion:1}{dim: item}{dim: · }{dim:call }{bold:12}{dim: chars}',
    ]],
    ['a call with reply draws its length and that it is the final message below, never its text', call({ input: { next: 'x', reply: 'All done: three parsers ship.' }, output: REPLIED }), undefined, [
      '',
      '{success:● }{bold:handoff_compaction}{success:  frontier stored}{dim: · compacts before the next request}',
      '{dim:  ⎿  }{dim:  next       }{max3:x}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  reply      }29 chars, the final message below',
      '           {dim:  size       }{dim:frontier }{suggestion:40}{dim: chars in }{suggestion:1}{dim: item}{dim: · }{dim:call }{bold:52}{dim: chars}',
    ]],
    ['a model and a cache length that change draw green with when', call({ output: CHANGING }), undefined, [
      '',
      '{success:● }{bold:handoff_compaction}{success:  frontier stored}{dim: · compacts at the end of this turn}',
      '{dim:  ⎿  }{dim:  next       }{max3:x}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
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
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  model      }{success:opus}{dim: from the first request after this compaction}',
      '           {dim:  cache      }{dim:the main chat\'s process-wide length}',
      '           {dim:  size       }{dim:frontier }{suggestion:40}{dim: chars in }{suggestion:1}{dim: item}{dim: · }{dim:call }{bold:12}{dim: chars}',
    ]],
    ['a first call with no goal says so in its head and draws goals as missing; a result with no storage line draws no storage', call({ output: WAITING }), undefined, [
      '',
      '{success:● }{bold:handoff_compaction}{success:  frontier stored}{dim: · compacts at Claude Code\'s next ask}{warning: · without goals}',
      '{dim:  ⎿  }{dim:  next       }{dim:as the call says}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  goals      }{error:missing}',
      '           {dim,1row:  next set}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  size       }{dim:frontier }{suggestion:4}{dim: chars in }{suggestion:0}{dim: items}{dim: · }{dim:call }{bold:12}{dim: chars}',
    ]],
    ['a call one step below its notice point, both sizes rounding alike, says it is just under', call({ output: UPDATED.replace('your context is at 41k', 'your context is just under that') }), undefined, [
      '',
      '{success:● }{bold:handoff_compaction}{warning:  frontier updated}{dim: · compacts from 71k, the context is just under that}',
      '{dim:  ⎿  }{dim:  next       }{max3:x}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  size       }{dim:frontier }{suggestion:40}{dim: chars in }{suggestion:1}{dim: item}{dim: · }{dim:call }{bold:12}{dim: chars}',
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

  const input = { next: 'Run the gate; then land.' };
  const under = (list: string, opened: string[], measure: CallMeasure = { sight: DID_ALL.sight }): string[] => {
    const lines = paint(callRow(call({ input, output: STORED }), measure, new Set(opened))), from = lines.findIndex((line) => line.includes(`<${list}>`)), margin = /^ */.exec(lines[from]!)![0].length, to = lines.findIndex((line, i) => i > from && /^ */.exec(line)![0].length <= margin);
    return lines.slice(from, to).map((line) => line.slice(margin));
  };
  const open = (list: string, ...ids: (number | 'all')[]): string[] => under(list, [foldKey(input, list), ...ids.map((id) => (id === 'all' ? allKey(input, list) : itemKey(input, list, id)))]);

  it('cuts a folded line\'s names once they pass 56 characters, at least one drawn, and counts the rest', () => {
    const orders = (...titles: string[]): string => paint(callRow(call({ input, output: STORED }), { sight: callSight(held(`## orders\n${titles.map((t, i) => `+ ${t}: t${i}`).join('\n')}`), []) })).find((line) => line.includes('<orders>'))!;
    const x = (i: number) => `${i}`.padEnd(17, 'x'), y = (i: number) => `${i}`.padEnd(32, 'y');
    expect([orders(x(1), x(2), x(3)), orders(x(1), x(2), x(3), x(4)), orders(y(1), y(2))]).toEqual([
      '           <orders>{1row:{dim:▸ }{dim:orders     }3    {dim:1xxxxxxxxxxxxxxxx · 2xxxxxxxxxxxxxxxx · +1 more}}</>',
      '           <orders>{1row:{dim:▸ }{dim:orders     }4    {dim:1xxxxxxxxxxxxxxxx · 2xxxxxxxxxxxxxxxx · +2 more}}</>',
      '           <orders>{1row:{dim:▸ }{dim:orders     }2    {dim:1yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy · +1 more}}</>',
    ]);
  });

  it('draws an opened list as an index, one row an item: a bar in its change\'s colour, a tick for a finished one, its number, its name in one column, who a step waits on, the start of its text; an untitled item\'s opening words in the name\'s place; then the line that opens them all', () => {
    expect([open('T1 todo'), open('T1 done'), open('T1 rulings'), open('T1 known')]).toEqual([
      [
        '<T1 todo>{1row:{dim:▾ }{dim:todo       }2    {error:− Old step}}</>',
        '   <T1 todo:5>{dim:▌}{dim: 5  }{bold:Ask     }</>{1row:  {warning:⧖ user  }{dim:Ask about the batch size}}',
        '   <T1 todo:7>{dim:▌}{dim: 7  }An untitled step whose text</>{1row: runs well past the words its toggle holds}',
        '   <T1 todo:6>{error:▌}{dim: 6  }{dim:Old step}</>{1row:  {dim:the old step, which named [9] and [12]}}',
        '   <T1 todo:all>{dim,underline:open all 3}</>',
      ],
      [
        '<T1 done>{1row:{dim:▾ }{dim:done       }2    {warning:~ Cache fix}  {suggestion:✓ Measure}}</>',
        '   <T1 done:8>{suggestion:✓}{dim: 8  }{bold:Measure  }</>{1row:  {dim:3 s, was 9 s}}',
        '   <T1 done:9>{warning:✓}{dim: 9  }{bold:Cache fix}</>{1row:  {dim:Cause found and fixed in cache.go}}',
        '   <T1 done:all>{dim,underline:open all 2}</>',
      ],
      [
        '<T1 rulings>{1row:{dim:▾ }{dim:rulings    }3    {success:+ Test home · Cause found}}</>',
        '   <T1 rulings:10>{dim:▌}{dim: 10  }{bold:Batch size }</>{1row:  {dim:Batch size stays 1,000.}}',
        '   <T1 rulings:21>{success:▌}{dim: 21  }{bold:Test home  }</>{1row:  {dim:Tests live in tests/; run `npm test` first. Never push.}}',
        '   <T1 rulings:22>{success:▌}{dim: 22  }{bold:Cause found}</>{1row:  {dim:the cache held ten minutes}}',
        '   <T1 rulings:all>{dim,underline:open all 3}</>',
      ],
      [
        '<T1 known>{1row:{dim:▾ }{dim:known      }3    {warning:~ [12]}  {suggestion:→ Server}  {error:− [11]}}</>',
        '   <T1 known:12>{warning:▌}{dim: 12  }new</>',
        '   <T1 known:13>{dim:▌}{dim: 13  }short</>',
        '   <T1 known:15>{suggestion:▌}{dim: 15  }{bold:Server}</>{1row:  {dim:it runs 2.4}}',
        '   <T1 known:11>{error:▌}{dim: 11  }{dim:a wrong finding}</>',
        '   <T1 known:all>{dim,underline:open all 4}</>',
      ],
    ]);
  });

  it('opens a parked thread to its lists, and the closed threads to what each came to', () => {
    expect([open('T3'), open('closed')]).toEqual([
      [
        '<T3>{1row:{dim:▾ }{dim:T3         }{bold:Parked}  {dim:goals 1 · todo 1}}</>',
        '   <T3 goals>{1row:{dim:▸ }{dim:goals      }1    {dim:the site}}</>',
        '   <T3 todo>{1row:{dim:▸ }{dim:todo       }1  }</>',
      ],
      [
        '<closed>{1row:{dim:▾ }{dim:closed     }1    {suggestion:✓ Docs}}</>',
        '   <closed:2>{suggestion:▌}{dim: T2  }{bold:Docs}</>{1row:  {dim:merged}}',
      ],
    ]);
  });

  it('draws under an edited item\'s change the text it had, whole and dim, a row a clause', () => {
    const was = `The first rule was long: ${'w'.repeat(150)}. Run \`npm test\` after it.`, edited = made(held(`## T1 Importer\ngoals:\n+ g\nknown:\n+ ${was}`), '## T1\nknown:\n[2] Shorter now.');
    const card = under('T1 known', [foldKey(input, 'T1 known'), itemKey(input, 'T1 known', 2)], { sight: edited.sight });
    expect(card.slice(card.indexOf('   │ {dim:before}'), card.indexOf('   ╰'))).toEqual([
      '   │ {dim:before}',
      '   │ {dim:The first rule was long: wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww.}',
      '   │ {dim:Run npm test after it.}',
    ]);
  });

  it('draws an opened item as a card bordered in its change\'s colour: its number, name and what the call did, who it waits on, its text a row a clause with code coloured, an edited one\'s change; a removed one dim; the turn-over line opens every item but one clicked since', () => {
    expect([open('T1 rulings', 21), open('T1 done', 9), open('T1 todo', 'all', 7), open('T1 known', 13)]).toEqual([
      [
        '<T1 rulings>{1row:{dim:▾ }{dim:rulings    }3    {success:+ Test home · Cause found}}</>',
        '   <T1 rulings:10>{dim:▌}{dim: 10  }{bold:Batch size }</>{1row:  {dim:Batch size stays 1,000.}}',
        '   ╭ {"paddingX":1,"width":100,"borderColor":"success"}',
        '   │ <T1 rulings:21>{1row:{dim:21}  {bold:Test home}  {success:added}}</>',
        '   │ Tests live in tests/',
        '   │ {dim:· }run {suggestion:npm test} first.',
        '   │ Never push.',
        '   ╰',
        '   <T1 rulings:22>{success:▌}{dim: 22  }{bold:Cause found}</>{1row:  {dim:the cache held ten minutes}}',
        '   <T1 rulings:all>{dim,underline:open all 3}</>',
      ],
      [
        '<T1 done>{1row:{dim:▾ }{dim:done       }2    {warning:~ Cache fix}  {suggestion:✓ Measure}}</>',
        '   <T1 done:8>{suggestion:✓}{dim: 8  }{bold:Measure  }</>{1row:  {dim:3 s, was 9 s}}',
        '   ╭ {"paddingX":1,"width":100,"borderColor":"warning"}',
        '   │ <T1 done:9>{1row:{dim:9}  {bold:Cache fix}  {warning:edited}}</>',
        '   │ Cause found and fixed in cache.go',
        '   │ {dim:Cause found}{success: and fixed in cache.go}',
        '   │ {dim:before}',
        '   │ {dim:Cause found}',
        '   ╰',
        '   <T1 done:all>{dim,underline:open all 2}</>',
      ],
      [
        '<T1 todo>{1row:{dim:▾ }{dim:todo       }2    {error:− Old step}}</>',
        '   ╭ {"paddingX":1,"width":100,"borderDimColor":true}',
        '   │ <T1 todo:5>{1row:{dim:5}  {bold:Ask}}</>',
        '   │ {warning:⧖ waits on user}',
        '   │ Ask about the batch size',
        '   ╰',
        '   <T1 todo:7>{dim:▌}{dim: 7  }An untitled step whose text</>{1row: runs well past the words its toggle holds}',
        '   ╭ {"paddingX":1,"width":100,"borderColor":"error"}',
        '   │ <T1 todo:6>{1row:{dim:6}  {dim:Old step}  {error:removed}}</>',
        '   │ {dim:the old step, which named [9] and [12]}',
        '   ╰',
        '   <T1 todo:all>{dim,underline:close all 3}</>',
      ],
      [
        '<T1 known>{1row:{dim:▾ }{dim:known      }3    {warning:~ [12]}  {suggestion:→ Server}  {error:− [11]}}</>',
        '   <T1 known:12>{warning:▌}{dim: 12  }new</>',
        '   ╭ {"paddingX":1,"width":100,"borderDimColor":true}',
        '   │ <T1 known:13>{1row:{dim:13}}</>',
        '   │ short',
        '   ╰',
        '   <T1 known:15>{suggestion:▌}{dim: 15  }{bold:Server}</>{1row:  {dim:it runs 2.4}}',
        '   <T1 known:11>{error:▌}{dim: 11  }{dim:a wrong finding}</>',
        '   <T1 known:all>{dim,underline:open all 4}</>',
      ],
    ]);
  });

  it('draws a running call whose changes are half written as its name alone', () => {
    expect(paint(callRow(call({ input: { changes: '## decisions\n+ Batch si' }, isRunning: true }), undefined))).toEqual(paint(callRow(call({ isRunning: true }), undefined)));
  });

  it('reads the next step a call kept, and the lines on what it changed, those of results from before threads among them, from the result', () => {
    expect(callStats('next kept: Run the gate\nFrontier updated.')).toMatchObject({ next: 'Run the gate', changes: [] });
    const old = ['Added to decisions: [2], [3]', 'Edited in done: [1], was: Cause found', 'Removed from findings: [6] a wrong finding', 'Closed goal [2]: the docs — merged. Remove or edit every item only it needed.', 'Places: 2 set, 1 removed', 'next replaced'];
    expect(callStats([...old, 'remaining.add[2] must be a text; got a number: skipped.', 'Frontier updated.'].join('\n'))?.changes).toEqual(old);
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

describe('callTitles', () => {
  it('counts the items a call added, those with a title, and the characters of both', () => {
    expect(callTitles(made(emptyHeld(), '## T1 P\ntodo:\n+ New: New step\n+ Plain').changes)).toEqual({ added: 2, titled: 1, titleChars: 3, textChars: 13 });
    expect(callTitles(made(BEFORE, '## T1\nx 8: done').changes)).toEqual({ added: 0, titled: 0, titleChars: 0, textChars: 0 });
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
const result = (sizes: string, ...more: string[]): string => ['next kept: x', ...more, `Frontier: 40 characters in 1 items (${sizes})`, 'Frontier stored. It installs at the end of this turn.'].join('\n');
const drawn = (output: string, measure: CallMeasure | undefined, start: string, open: string[] = [], input: Record<string, unknown> = { next: 'x' }): string[] =>
  part(paint(callRow(call({ input, output }), measure, new Set(open.map((name) => foldKey(input, name))))), start);
const nodes = (node: RowNode | string): RowNode[] => (typeof node === 'string' ? [] : [node, ...(node.children ?? []).flatMap(nodes)]);

describe('the places row', () => {
  const output = result('places 3'), PLACES = { sight: DID_ALL.sight };
  const places = (changes: string): CallMeasure => ({ sight: callSight(held(changes), []) });

  it('folds to its count and what the call added, replaced and removed by name', () => {
    expect(drawn(output, PLACES, '<places>')).toEqual(['<places>{1row:{dim:▸ }{dim:places     }3    {success:+ parser}  {warning:~ gate}  {error:− old spot}}</>']);
  });

  it('opens to one place a row, name and location in two columns', () => {
    expect(drawn(output, PLACES, '<places>', ['places'])).toEqual([
      '<places>{1row:{dim:▾ }{dim:places     }3    {success:+ parser}  {warning:~ gate}  {error:− old spot}}</>',
      '   {warning:▌ }{bold:gate      }{suggestion:Makefile:3}',
      '   {dim:▌ }{bold:spec      }{suggestion:docs/spec.md:686}',
      '   {success:▌ }{bold:parser    }{suggestion:src/parse.ts:40}',
      '   {error:▌ }{dim:old spot  }{dim:gone.ts:1}',
    ]);
  });

  it('names the first places of a call that changed none, then how many more', () => {
    expect(drawn(output, places(`## places\n${Array.from({ length: 6 }, (_, i) => `+ the place number ${i + 1}: a.ts`).join('\n')}`), '<places>')).toEqual(['<places>{1row:{dim:▸ }{dim:places     }6    {dim:the place number 1 · the place number 2 · +4 more}}</>']);
  });

  it('keeps the two columns at any width: the name column stands fixed and never shrinks, the location wraps under its own', () => {
    const input = { next: 'x' }, tree = callRow(call({ input, output }), places(`## places\n+ ${'n'.repeat(60)}: ${'l'.repeat(200)}`), new Set([foldKey(input, 'places')]))!;
    const row = nodes(tree).find((node) => node.type === 'Box' && JSON.stringify(node).includes('lllll') && node.children!.length === 3)!;
    const [, name, location] = row.children as RowNode[];
    expect([name!.props, location!.props]).toEqual([{ flexShrink: 0, width: 30 }, { color: 'suggestion' }]);
  });

  it('is absent for a frontier that holds none, and for a call whose frontier the conversation does not keep', () => {
    expect([drawn(result('done 1'), places('## orders\n+ a'), 'places'), drawn(output, undefined, 'places')]).toEqual([[], []]);
  });
});

describe('the storage row', () => {
  const output = result('done 1', 'Stored map.md (3 characters, as it is in the folder)', 'Storage no longer lists old.md', 'Storage: 2 files (map.md, notes.md)');
  const held = { storage: [{ name: 'map.md', description: 'where each thing is' }, { name: 'notes.md' }] };

  it('folds to its file count and names, and opens to each name with its description', () => {
    expect(drawn(output, held, '<storage>')).toEqual(['<storage>{1row:{dim:▸ }{dim:storage    }2 files  {success:+ map.md}  {error:− old.md}  {dim:notes.md}}</>']);
    expect(drawn(output, held, '<storage>', ['storage'])).toEqual([
      '<storage>{1row:{dim:▾ }{dim:storage    }2 files  {success:+ map.md}  {error:− old.md}  {dim:notes.md}}</>',
      '   {success:▌ }{bold:map.md    }{suggestion:where each thing is}',
      '   {dim:▌ }{bold:notes.md}',
      '   {error:▌ }{dim:old.md  }',
    ]);
  });

  it('is a plain line with no description at hand, and a toggle once its names are too many for one', () => {
    expect(drawn(output, undefined, 'storage')).toEqual(['{dim:  storage    }2 files  {success:+ map.md}  {error:− old.md}  {dim:notes.md}']);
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
    const input = { next: 'x' }, { sight } = made(emptyHeld(), '## T1 P\ndone:\n+ Parser merge: merged\n+ Schema port: ported\n## T2 Q\ngoals:\n+ g\n## places\n+ a place: src/a/really/deeply/nested/directory/render-row.ts:1234\nnext: T1: x');
    const measure: CallMeasure = { sight, storage: [{ name: 'survey.md', description: 'the survey' }, { name: 'widths.md' }], skills: { drops: ['ultimate'], carries: ['god-speed', 'law:prompt', 'flights:spec', 'design:api', 'pfm'], kept: ['pfm'] } };
    const output = result('done 2, places 1', 'Stored survey.md (10 characters, as it is in the folder)', 'Storage: 2 files (survey.md, widths.md)');
    const rows = clipped(callRow(call({ input, output }), measure, new Set([foldKey(input, 'T1 done')]))!);
    expect(rows).toEqual([['T1 done', true], ['T1 done:1', true], ['T1 done:2', true], ['T1 done:all', true], ['T2 goals', true], ['places', true], ['storage', true], ['skills', true]]);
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
    const state = new Map<string, { value: unknown; version: number; lasts?: string }>(), input = { changes: '## T1 Parser\ngoals:\n+ ship it\ndone:\n+ Parser merge: parser merged; 41 tests pass\nnext: run the gate' };
    f = fakeEngine({ state });
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    const answered = await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-1', ...input }, async () => ({ result: 'not ours' })) as { result: string };
    f.cleanup();
    f = fakeEngine({ state: new Map([...state].filter(([, held]) => held.lasts === 'transcript')) });
    await f.dispatch('session.start', { reason: 'resume' }, async () => ({}));
    const props = { tool_use_id: 'tu-1', tool: FORWARD, input, output: answered.result, isRunning: false, isErrored: false, isInterrupted: false };
    await draw('ToolUse', props);
    f.presses.get(foldKey(input, 'T1 done'))!();
    expect((await shown(props)).filter((line) => line.startsWith('                '))).toEqual([
      '                <T1 done:2>{success:✓}{dim: 2  }{bold:Parser merge}</>{1row:  {dim:parser merged; 41 tests pass}}',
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
    const input = { changes: '## T1 Parser\ngoals:\n+ ship it\ndone:\n+ Parser merge: parser merged; 41 tests pass\nnext: run the gate' };
    const answered = await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-1', ...input }, async () => ({ result: 'not ours' })) as { result: string };
    const props = { tool_use_id: 'tu-1', tool: FORWARD, input, output: answered.result, isRunning: false, isErrored: false, isInterrupted: false };
    expect(callKey(input)).toBe('9b636dd5'); // FNV-1a of the input's JSON (wake-row.ts `rowKey`)
    expect(foldKey(input, 'T1 goals')).toBe('handoff-compaction:call:9b636dd5:T1 goals');
    expect(await shown(props)).toEqual([
      '',
      '{success:● }{bold:handoff_compaction}{success:  frontier stored}{dim: · compacts at the end of this turn}',
      '{dim:  ⎿  }{dim:  next       }{success:+ }{max3:run the gate}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  T1         }{bold:Parser}  {success:+ opened}',
      '             <T1 goals>{1row:{dim:▸ }{dim:goals      }1    {success:+ ship it}}</>',
      '             <T1 done>{1row:{dim:▸ }{dim:done       }1    {success:+ Parser merge}}</>',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  skills     }{error:dropped dataviz}',
      '           {dim:  size       }{dim:frontier }{suggestion:47}{dim: chars in }{suggestion:2}{dim: items}{dim: · }{dim:call }{bold:118}{dim: chars}',
    ]);
    expect(f.invalidated).toEqual([]);
    f.presses.get(foldKey(input, 'T1 done'))!(); // a click on a list's line opens its index and redraws
    expect(f.invalidated).toEqual(['ui.render']);
    expect((await shown(props)).filter((line) => line.startsWith('                '))).toEqual([
      '                <T1 done:2>{success:✓}{dim: 2  }{bold:Parser merge}</>{1row:  {dim:parser merged; 41 tests pass}}',
    ]);
    f.presses.get(itemKey(input, 'T1 done', 2))!(); // a click on an item's row opens its card
    expect((await shown(props)).filter((line) => line.startsWith('                '))).toEqual([
      '                ╭ {"paddingX":1,"width":100,"borderColor":"success"}',
      '                │ <T1 done:2>{1row:{dim:2}  {bold:Parser merge}  {success:added}}</>',
      '                │ parser merged',
      '                │ {dim:· }41 tests pass',
      '                ╰',
    ]);

    await f.dispatch('turn.step', { turnId: 't1', index: 0, model: 'claude-sonnet-4-5', messageCount: 4 }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [{ name: 'Read', input: { file_path: '/x' } }, { name: FORWARD, input }], stopReason: 'tool_use', ...usage(50_000, 812) }));
    expect(f.invalidated).toEqual(['ui.render', 'ui.render', 'ui.render', 'ui.render']);
    expect((await shown(props)).at(-1)).toBe('           {dim:  size       }{dim:frontier }{suggestion:47}{dim: chars in }{suggestion:2}{dim: items}{dim: · }{dim:call }{bold:118}{dim: chars}{dim:, }{bold:812}{dim: tokens}{dim: · }{dim:context }{success:51k}{dim: of }250k');

    const later = { ...input, keep_skills: [] };
    await draw('ToolUse', { ...props, input: later });
    expect((await shown({ ...props, input: later }))).toEqual([
      '',
      '{success:● }{bold:handoff_compaction}{success:  frontier stored}{dim: · compacts at the end of this turn}',
      '{dim:  ⎿  }{dim:  next       }{dim:as the call says}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim,1row:  Opened T1 Parser}',
      '           {dim,1row:  Added to T1 goals: [1]}',
      '           {dim,1row:  Added to T1 done: [2]}',
      '           {dim,1row:  next set}',
      '           {dim,1row:────────────────────────────────────────────────────────────────}',
      '           {dim:  size       }{dim:frontier }{suggestion:47}{dim: chars in }{suggestion:2}{dim: items}{dim: · }{dim:call }{bold:135}{dim: chars}',
    ]); // a call this process never answered: what its result says it changed
    f.presses.get(itemKey(input, 'T1 done', 2))!(), f.presses.get(foldKey(input, 'T1 done'))!(); // a second click closes the card, then the list
    expect((await shown(props)).filter((line) => line.startsWith('                '))).toEqual([]);
    const opensDone = async (tool_use_id: string, next: Record<string, unknown>): Promise<string[]> => { // a later call's `done`, opened with its item: what the adapter held of it
      const said = await f!.dispatch('tool.call', { tool: FORWARD, tool_use_id, ...next }, async () => ({ result: 'not ours' })) as { result: string }, row = { ...props, tool_use_id, input: next, output: said.result };
      await draw('ToolUse', row); f!.presses.get(foldKey(next, 'T1 done'))!();
      await draw('ToolUse', row); f!.presses.get(itemKey(next, 'T1 done', 2))!();
      return (await shown(row)).filter((line) => line.startsWith('                '));
    };
    expect(await opensDone('tu-2', { changes: '## T1\ndone:\n[2] parser merged; 44 tests pass' })).toEqual([
      '                ╭ {"paddingX":1,"width":100,"borderColor":"warning"}',
      '                │ <T1 done:2>{1row:{dim:2}  {bold:Parser merge}  {warning:edited}}</>',
      '                │ parser merged',
      '                │ {dim:· }44 tests pass',
      '                │ {dim:parser merged; }{error:41}{dim: → }{success:44}{dim: tests pass}',
      '                │ {dim:before}',
      '                │ {dim:parser merged}',
      '                │ {dim:· }{dim:41 tests pass}',
      '                ╰',
    ]);
    expect(await opensDone('tu-3', { changes: '## T1\ndone:\n- 2' })).toEqual([
      '                ╭ {"paddingX":1,"width":100,"borderColor":"error"}',
      '                │ <T1 done:2>{1row:{dim:2}  {dim:Parser merge}  {error:removed}}</>',
      '                │ {dim:parser merged}',
      '                │ {dim:· }{dim:44 tests pass}',
      '                ╰',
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
    expect(log.filter((row) => row.event === 'measured').map(({ ts, version, ...row }) => row)).toEqual([{ event: 'measured', party: 'main', call: '9b636dd5', argChars: 118, output: 812, context: 50_812 }, { event: 'measured', party: 'main', call: '9b636dd5', argChars: 118, output: 812, context: 50_812 }]); // one a request: the second after the /model switch

    const kept = { changes: '## places\n+ parser: src/a.ts:1', storage: { add: [{ name: 'map.md', description: 'where things are', value: 'x' }] } };
    const stored = await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-4', ...kept }, async () => ({ result: 'not ours' })) as { result: string }, row = { ...props, tool_use_id: 'tu-4', input: kept, output: stored.result };
    await draw('ToolUse', row); f.presses.get(foldKey(kept, 'places'))!(); f.presses.get(foldKey(kept, 'storage'))!();
    expect((await shown(row)).filter((line) => line.startsWith('              {'))).toEqual([
      '              {success:▌ }{bold:parser  }{suggestion:src/a.ts:1}',
      '              {success:▌ }{bold:map.md  }{suggestion:where things are}',
    ]);
  });
});
