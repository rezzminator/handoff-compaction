import { parseLineRanges } from '../plugins/handoff-compaction/core/ranges.ts';
import { describe, expect, it } from 'vitest';
import {
  WHY_MAX_CHARS,
  applyCall,
  loadFileNote,
  parseCall,
  experimental,
  receipt,
  sliceFile,
  toolInput,
  type ParsedCall,
} from '../plugins/handoff-compaction/src/frontier.ts';
import { held as heldBy } from './fakes/held.ts';
import { emptyHeld } from '../plugins/handoff-compaction/src/lists.ts';

// The call contract: the model sends changes, never a whole frontier; nothing is refused, whatever cannot be read is one note.

const notes = (input: unknown, cwd?: string): string[] => parseCall(input, cwd).notes;
/** A call's input as Claude Code hands it over when the JSON the model wrote for the whole call did not parse. */
const unparsed = (raw: string): unknown => ({ __unparsedToolInput: { raw, len: raw.length } });
const UNPARSED_NOTE = "This call's arguments arrived as JSON that did not parse: repaired and read, this result's lines show what they changed.";

describe('parseCall passes each change on as sent and names every argument it reads another way', () => {
  it('passes changes, storage, model and rewrite on untouched, and has no load files when the call sends none', () => {
    const changes = 'next: wire the hook\n## T1\n+ done Parser: built';
    expect(parseCall({ changes, storage: { add: [{ name: 'a.md' }] }, model: 'opus', rewrite: true })).toEqual({ changes, storage: { add: [{ name: 'a.md' }] }, model: 'opus', rewrite: true, loadAt: [], notes: [] });
    expect(parseCall({ load_files: [] })).toMatchObject({ loadFiles: [], notes: [] });
    for (const input of ['## Objective', undefined, null]) expect(parseCall(input)).toEqual({ loadAt: [], notes: [] });
  });

  // A field of an older call, or one never there: what it held can still be sent, so the call waits one request.
  it.each<[unknown, string[], boolean]>([
    [{ notes: 'keep the cache warm' }, ['notes is no field: ignored. Send what it holds as lines of changes.'], true],
    [{ goals: { add: ['ship it'] }, next: 'wire the hook' }, ['goals and next are no fields: ignored. Send what they hold as lines of changes.'], true],
    [{ standing_orders: [{ order: 'never push' }], done: [] }, ['standing_orders and done are no fields: ignored. Send what it holds as lines of changes.'], true],
    [{ drop_skills: [] }, ['drop_skills is no field: ignored.'], false],
    [{ note: ' ' }, ['note is no field: ignored.'], false],
    [unparsed('{"done": {"add": ["parser", oops'), ["This call's arguments arrived as JSON no repair could read: nothing changed. Send them again."], true],
    [{ __unparsedToolInput: { len: 3 } }, ['__unparsedToolInput is no field: ignored. Send what it holds as lines of changes.'], true],
  ])('ignores %j with one note, and waits when it held something', (input, want, waits) => {
    const call = parseCall(input);
    expect([call.changes, call.notes, call.endedBroken === true]).toEqual([undefined, want, waits]);
  });

  it.each<[string, unknown, ParsedCall['keepSkills'], string[], Partial<ParsedCall>]>([
    ['an array of names, an entry that is no name skipped by its place', ['notes', 3, ' '], [{ name: 'notes', at: 0 }], ['keep_skills[1] must be a non-blank string; got number: skipped.', 'keep_skills[2] must be a non-blank string; got string: skipped.'], {}],
    ['one name sent as a string', ' notes ', [{ name: 'notes' }], [], {}],
    ['the text of its JSON', '["notes"]', [{ name: 'notes', at: 0 }], ['keep_skills arrived as the text of its JSON: read as JSON.'], {}],
    ['the text of its broken JSON, repaired as a list is', '["notes"', [{ name: 'notes', at: 0 }], ["keep_skills arrived as text whose JSON was broken: repaired and read, this result's lines show what it changed."], { endedBroken: true }],
    ['null', null, [], ['keep_skills must be an array of skill or command names; got null: none kept.'], {}],
    ['an empty array', [], [], [], {}],
  ])('reads keep_skills sent as %s', (_name, value, keepSkills, notes, more) => {
    const call = parseCall({ changes: 'next: go', keep_skills: value });
    expect([call.keepSkills, call.notes, call.endedBroken]).toEqual([keepSkills, notes, more.endedBroken]);
  });

  it('reads keep_skills from a whole input that arrived unparsed, cut inside its array', () => {
    const call = parseCall(unparsed('{"changes": "next: go", "keep_skills": ["notes", "plans"'));
    expect([call.keepSkills, call.notes, call.endedBroken]).toEqual([[{ name: 'notes', at: 0 }, { name: 'plans', at: 1 }], ["This call's arguments arrived as JSON that did not parse: repaired and read, this result's lines show what they changed."], true]);
  });

  it.each<[string, unknown, Partial<ParsedCall>, string[]]>([
    ['storage and load_files sent as the text of their JSON', { storage: '{"add": [{"name": "a.md"}]}', load_files: '[{"path": "/a"}]' }, { storage: { add: [{ name: 'a.md' }] }, loadFiles: [{ path: '/a' }] }, ['storage arrived as the text of its JSON: read as JSON.', 'load_files arrived as the text of its JSON: read as JSON.']],
    ['a load_files text that holds no array, left to its own note', { load_files: '{"path": "/a"}' }, {}, ['load_files must be an array of {path, lines?, why}: none carried.']],
    ['the changes written after a storage value closed early, as a real call sent it', { storage: '{"add":[{"name":"ledger.md","value":"P216 · FIXED\\n"}]},"changes":"## T1\\n- 3"}' }, { storage: { add: [{ name: 'ledger.md', value: 'P216 · FIXED\n' }] }, changes: '## T1\n- 3', endedBroken: true }, [`storage arrived as text whose JSON was broken: repaired and read, this result's lines show what it changed, and changes inside it taken out as its own field.`]],
    ['a storage text holding a field the call also sent, which stays one text', { changes: 'next: go', storage: '{"add":[]},"changes":"- 1"}' }, { changes: 'next: go', storage: '{"add":[]},"changes":"- 1"}' }, []],
    ['a storage text holding a name that is no field, which stays one text', { storage: '{"add":[]},"status":"ok"}' }, { storage: '{"add":[]},"status":"ok"}' }, []],
    ['storage operations written bare', { storage: 'add: [{"name": "a, remove: b"}], remove: ["c"]' }, { storage: { add: [{ name: 'a, remove: b' }], remove: ['c'] }, endedBroken: true }, [`storage arrived as text whose JSON was broken: repaired and read, this result's lines show what it changed.`]],
    ['storage operations named by a leaked tool-call tag, the form that ended a real call early', { changes: 'next: go', storage: '\n<parameter name="remove">["a.md"]' }, { changes: 'next: go', storage: { remove: ['a.md'] }, endedBroken: true }, [`storage arrived as text whose JSON was broken: repaired and read, this result's lines show what it changed.`]],
    ['a load_files text whose array closes before its last object', { load_files: '[{"path": "/a"}, {"path": "/b [c]"]' }, { loadFiles: [{ path: '/a' }, { path: '/b [c]' }], endedBroken: true }, [`load_files arrived as text whose JSON was broken: repaired and read, this result's lines show what it changed.`]],
    ['a broken storage text no repair reads as one text', { storage: '{"add": [{"name", oops' }, { storage: '{"add": [{"name", oops' }, []],
    ['a whole call whose JSON did not parse', unparsed('{"changes": "next: go", "storage": {"remove": ["a.md"}'), { changes: 'next: go', storage: { remove: ['a.md'] }, endedBroken: true }, [UNPARSED_NOTE]],
  ])('reads %s', (_name, input, want, notes) => {
    const { notes: got, loadAt: _at, ...call } = parseCall(input);
    expect([call, got]).toEqual([want, notes]);
  });

  it.each([
    ['the last argument', { changes: 'next: go', storage: 'remove: ["a"]' }, true],
    ['followed by another argument', { storage: 'remove: ["a"]', changes: 'next: go' }, false],
    ['the last argument, written inside the text before it after its markup closed that text early', { changes: 'next: go</changes>\n<parameter name="reply">Done.</reply>\n<parameter name="storage">{"remove":["a"]}' }, false],
    ['a whole unparsed call whose text closes its own object', unparsed('{"storage": {"remove": ["a"}, "changes": "next: go"}'), false],
    ['a whole unparsed call one closer short', unparsed('{"changes": "next: go", "storage": {"remove": ["a"]}'), true],
    ['a whole unparsed call cut inside a string', unparsed('{"storage": {}, "changes": "next: g'), true],
  ])('tells whether a broken field ended its call: %s', (_name, input, ended) => {
    expect(parseCall(input).endedBroken ?? false).toBe(ended);
  });

  it.each([
    ['a text', { reply: 'Done: 3 files changed.' }, 'Done: 3 files changed.', []],
    ['a text with its spaces and blank lines, kept byte for byte', { reply: '  Line one\n\nLine two  \n' }, '  Line one\n\nLine two  \n', []],
    ['a blank text', { reply: ' \n ' }, undefined, ['reply held no text: ignored, so nothing is delivered and your turn goes on.']],
    ['a number', { reply: 1 }, undefined, ['reply must be text; got number: ignored, so nothing is delivered and your turn goes on.']],
    ['null', { reply: null }, undefined, ['reply must be text; got null: ignored, so nothing is delivered and your turn goes on.']],
    ['the text a whole unparsed call was cut inside, its end perhaps missing', unparsed('{"changes": "next: go", "reply": "All three parsers sh'), undefined, [UNPARSED_NOTE, 'reply arrived cut off where the call ended: ignored, so nothing is delivered and your turn goes on.']],
    ['a text closed before a later argument the call was cut inside', unparsed('{"reply": "Done.", "changes": "next: go'), 'Done.', [UNPARSED_NOTE]],
    ['written inside the text before it after its markup closed that text early', { changes: 'next: go</changes>\n<parameter name="reply">Done.' }, 'Done.', ['reply arrived inside changes, after "</changes>": your call\'s markup closed changes early; taken back out as its own field.']],
  ])('reads reply sent as %s', (_name, input, reply, notes) => {
    const call = parseCall(input);
    expect([call.reply, call.notes]).toEqual([reply, notes]);
  });

  it.each([
    ['true', { cache_1h: true }, true, []],
    ['false', { cache_1h: false }, false, []],
    ['the text of true', { cache_1h: 'true' }, true, ['cache_1h arrived as the text "true": read as true.']],
    ['a number', { cache_1h: 1 }, undefined, ['cache_1h must be true or false; got number: ignored.']],
    ['null', { cache_1h: null }, undefined, ['cache_1h must be true or false; got null: ignored.']],
  ])('reads cache_1h sent as %s', (_name, input, on, notes) => {
    const call = parseCall(input);
    expect([call.cache1h, call.notes]).toEqual([on, notes]);
  });

  it('takes back out the parameters a broken call folded into a text after its closing tag, naming each', () => {
    const out = parseCall({ changes: 'next: go</changes>\n<parameter name="storage">{"remove": ["a.md"]}</storage>\n<parameter name="reply">Done.' });
    expect([out.changes, out.storage, out.reply, out.notes]).toEqual(['next: go', { remove: ['a.md'] }, 'Done.', [
      'storage arrived inside changes, after "</changes>": your call\'s markup closed changes early; taken back out as its own field.',
      'reply arrived inside changes, after "</changes>": your call\'s markup closed changes early; taken back out as its own field.',
    ]]);
    const sent = parseCall({ changes: 'next: a</changes>\n<parameter name="reply">other', reply: 'mine' });
    expect([sent.changes, sent.reply, sent.notes]).toEqual(['next: a\n\n[reply, as it arrived inside changes]\nother', 'mine', ['reply arrived inside changes, after "</changes>", but the call also sent reply: kept in changes as it arrived.']]);
    const unknown = parseCall({ changes: 'next: a</changes>\n<parameter name="notes">keep this' });
    expect([unknown.changes, unknown.notes]).toEqual(['next: a\n\n[notes, as it arrived inside changes]\nkeep this', ['notes arrived inside changes, after "</changes>", but notes is no field: kept in changes as it arrived.']]);
    const broken = parseCall({ changes: 'next: a</changes>\n<parameter name="storage">[{"name": "x"</storage>' });
    expect(broken.notes).toEqual([`storage arrived inside changes, after "</changes>", but it is not JSON (${(() => { try { JSON.parse('[{"name": "x"'); } catch (e) { return (e as Error).message; } })()}): kept in changes as it arrived.`]);
    expect(parseCall({ changes: 'next: a </b> <parameter name="reply">x' }).changes).toBe('next: a </b> <parameter name="reply">x');
  });

  it('V7 load_files that is not an array carries no file, and the earlier call\'s stay', () => {
    for (const bad of ['a', {}, null, 3]) expect(parseCall({ load_files: bad })).toEqual({ loadAt: [], notes: ['load_files must be an array of {path, lines?, why}: none carried.'] });
  });

  it('V8 has no count cap: every well-formed entry is carried, none named', () => {
    const twenty = Array.from({ length: 20 }, (_, i) => ({ path: `/f${i}`, why: 'w' }));
    expect(parseCall({ load_files: twenty })).toMatchObject({ loadFiles: twenty, notes: [] });
  });

  it('V9 a relative path is carried resolved against the session directory; a missing one skips that entry only (R15)', () => {
    const rel = parseCall({ load_files: [{ path: 'src/a.ts', why: 'x' }, { path: './b.ts' }] }, '/work/');
    expect([rel.loadFiles, rel.notes]).toEqual([[{ path: '/work/src/a.ts', why: 'x' }, { path: '/work/b.ts' }], ['load_files[0].path "src/a.ts" is relative: carried as /work/src/a.ts, in the session\'s directory.', 'load_files[1].path "./b.ts" is relative: carried as /work/b.ts, in the session\'s directory.']]);
    const unknown = parseCall({ load_files: [{ path: 'src/a.ts', why: 'x' }] });
    expect([unknown.loadFiles, unknown.notes]).toEqual([[{ path: 'src/a.ts', why: 'x' }], ['load_files[0].path "src/a.ts" is relative and the session\'s directory is unknown: carried as given.']]);
    const out = parseCall({ load_files: [{ path: '/ok', why: 'x' }, { why: 'x' }, '/ok', { path: ' ' }] });
    expect([out.loadFiles, out.loadAt, out.notes]).toEqual([[{ path: '/ok', why: 'x' }], [0], ['load_files[1].path must be a non-blank string; got undefined: skipped.', 'load_files[2].path must be a non-blank string; got undefined: skipped.', 'load_files[3].path must be a non-blank string; got string: skipped.']]);
  });

  it('V10 a why that is missing or blank carries the file without it, one over 200 is cut, one not a string is named', () => {
    expect(parseCall({ load_files: [{ path: '/a' }, { path: '/b', why: '   ' }] })).toMatchObject({ loadFiles: [{ path: '/a' }, { path: '/b' }], notes: [] });
    expect(parseCall({ load_files: [{ path: '/a', why: 'w'.repeat(200) }] })).toMatchObject({ loadFiles: [{ path: '/a', why: 'w'.repeat(200) }], notes: [] });
    expect(parseCall({ load_files: [{ path: '/a', why: 'w'.repeat(201) }] })).toMatchObject({ loadFiles: [{ path: '/a', why: 'w'.repeat(200) }], notes: ['load_files[0].why is 201 characters, over 200: cut to its first 200.'] });
    expect(parseCall({ load_files: [{ path: '/a', why: 3 }] })).toMatchObject({ loadFiles: [{ path: '/a' }], notes: ['load_files[0].why must be a string; got number: /a carried without it.'] });
  });

  it('V11 lines that are not a range list carry that file from line 1, naming the bad range (R15)', () => {
    expect(parseCall({ load_files: [{ path: '/a', why: 'x', lines: '10-' }] })).toMatchObject({ loadFiles: [{ path: '/a', why: 'x' }], notes: ['load_files[0].lines "10-" is not a range like "10-40" or "1-60,160-185": /a carried from line 1.'] });
    expect(notes({ load_files: [{ path: '/a', lines: '' }] })).toEqual(['load_files[0].lines "" is not a range like "10-40" or "1-60,160-185": /a carried from line 1.']);
    expect(notes({ load_files: [{ path: '/a', lines: 5 }] })).toEqual(['load_files[0].lines "5" is not a range like "10-40" or "1-60,160-185": /a carried from line 1.']);
  });

  it('a load file\'s later is read as no field, and the file is carried', () => {
    expect(parseCall({ load_files: [{ path: '/a', why: 'w', later: true }] })).toMatchObject({ loadFiles: [{ path: '/a', why: 'w' }], notes: ['load_files[0].later is no field: /a is carried.'] });
  });
});

describe('applyCall answers a call with what it changed', () => {
  const first = applyCall(emptyHeld(), parseCall({ changes: '## T1 Hook\ngoals:\n+ ship it\ntodo:\n+ adapter\n+ docs\ndone:\n+ parser\nnext: wire the hook', storage: { remove: ['a'] } }));

  it('a first call: the thread opened, each item numbered, next last', () => {
    expect([first.lines, first.notes, first.left, first.missing]).toEqual([['Opened T1 Hook', 'Added to T1 goals: [1]', 'Added to T1 todo: [2], [3]', 'Added to T1 done: [4]', 'next set'], [], [], []]);
    expect([first.counts, first.storage, first.rewrote]).toEqual([{ open: 1, add: 4, next: 1 }, { remove: ['a'] }, false]);
  });

  it('a second call: each change, what left for the history, the next that stays, and the frontier before it untouched', () => {
    const before = structuredClone(first.held), second = applyCall(first.held, parseCall({ changes: '## T1\n- 2\n[3] docs and README\ntodo:\n+ gate' }));
    expect(second.lines).toEqual(['Removed from T1 todo: [2] adapter', 'Edited in T1 todo: [3], was: docs', 'Added to T1 todo: [5]', 'next kept: wire the hook']);
    expect(second.left.map(({ id, text, left }) => [id, text, left])).toEqual([[2, 'adapter', 'removed'], [3, 'docs', 'edited']]);
    expect([second.counts, first.held]).toEqual([{ add: 1, edit: 1, remove: 1 }, before]);
  });

  it("gives every item a call adds the call's time in ISO 8601 UTC, and an edit keeps it", () => {
    const at = Date.UTC(2026, 9, 27, 14, 53), stamped = applyCall(emptyHeld(), parseCall({ changes: '## orders\n+ never push\n## T1 Work\ndone:\n+ parser' }), at);
    const edited = applyCall(stamped.held, parseCall({ changes: '## T1\n[2] parser merged' }), at + 60_000);
    expect([stamped.held.orders[0]!.added, edited.held.threads[0]!.items[0]]).toMatchObject(['2026-10-27T14:53:00.000Z', { text: 'parser merged', added: '2026-10-27T14:53:00.000Z' }]);
  });

  it('names an open goal and next as missing while the frontier lacks them, and a replaced next leaves its old value', () => {
    expect(applyCall(emptyHeld(), parseCall({ changes: '## T1 Work\ndone:\n+ x' })).missing).toEqual(['goals', 'next']);
    expect(applyCall(first.held, parseCall({ changes: 'next: run the gate' })).left).toEqual([{ at: 'next', text: 'wire the hook', left: 'edited' }]);
  });
});

describe('receipt says what was stored and when it installs, per party (R16)', () => {
  const MAIN = " It installs at the end of this turn, or at Claude Code's next compaction ask if one comes first. The newest messages after this call that fit are kept verbatim behind it, the rest named as not carried, so finish the step in hand; you need not stop.";
  const DUE = " It installs at Claude Code's next compaction ask, before your next request. The newest messages after this call that fit are kept verbatim behind it, the rest named as not carried.";
  const INSIDE = ' It installs before your next request, inside this turn: what you have read is gone then, and the rest of the turn, your reply to the user included, is written from the frontier. The newest messages after this call that fit are kept verbatim behind it, the rest named as not carried.';
  const NOTHING = (at: string) => ` Nothing compacts: a call compacts from 150k and your context is at ${at}. Carry on; a handoff-compaction notice asks for the call once it has grown enough.`;
  const BELOW = " Claude Code has not asked to compact you yet: it installs at Claude Code's next ask, from about 67k context. The newest messages after this call that fit are kept verbatim behind it, the rest named as not carried. Carry on with your work.";
  const MAIN_WAITS = " It installs at the end of this turn, or at Claude Code's second compaction ask from here if that comes first. The newest messages after this call that fit are kept verbatim behind it, the rest named as not carried, so finish the step in hand; you need not stop.";
  const EARLY = ' A broken field can end a call early: if the lines above lack something you meant to send, send it before it installs.';
  const BEHIND = ' The newest messages after this call that fit are kept verbatim behind it, the rest named as not carried.';
  const REPLY = '\nYour reply is delivered word for word as your final message to the user, and your turn ends with it: write nothing after this call.';
  const REPORT = '\nYour message is delivered word for word as your final message to your parent, and your run ends with it: write nothing after this call.';
  // A call with reply sends nothing after it: its sentences ask for nothing more.
  const REPLY_MAIN = " It installs at Claude Code's compaction ask before your reply is delivered, or when the turn ends if no ask comes first." + BEHIND;
  const REPLY_SUB = " It installs at Claude Code's compaction ask before your message is delivered, or at its next ask if a later message resumes you." + BEHIND;
  const SMALL = (at: string) => ` Nothing compacts: a call compacts from 150k and your context is at ${at}.`;
  it.each([
    [{ party: 'main' as const, files: 0, tokens: 70_000, askPoint: 67_000, reply: true }, `Frontier stored.${REPLY_MAIN}${REPLY}`],
    [{ party: 'main' as const, files: 1, tokens: 50_000, askPoint: 67_000, reply: true, replaced: true }, `Frontier stored with 1 file to load.${REPLY_MAIN} This call applied on top of your earlier one since the last wake.${REPLY}`],
    [{ party: 'main' as const, files: 0, tokens: 86_000, askPoint: 67_000, reply: true, compacts: false, from: 150_000 }, `Frontier updated.${SMALL('86k')}${REPLY}`],
    [{ party: 'main' as const, files: 0, reply: true, missing: ['next'], endedBroken: true }, `Frontier stored, without next: the wake names it missing. A broken field can end a call early: the lines above show what was stored.${REPLY_MAIN}${REPLY}`],
    [{ party: 'main' as const, files: 0, tokens: 70_000, askPoint: 67_000, reply: false }, `Frontier stored.${INSIDE}`],
    [{ party: 'subagent' as const, files: 0, tokens: 70_000, askPoint: 67_000, reply: true }, `Frontier stored.${REPLY_SUB}${REPORT}`],
    [{ party: 'subagent' as const, files: 0, tokens: 66_999, askPoint: 67_000, reply: true }, `Frontier stored.${REPLY_SUB}${REPORT}`],
    [{ party: 'subagent' as const, files: 0, tokens: 120_000, askPoint: 67_000, reply: true, compacts: false, from: 150_000 }, `Frontier updated.${SMALL('120k')}${REPORT}`],
    [{ party: 'main' as const, files: 0, tokens: 149_499, compacts: false, from: 150_000 }, `Frontier updated.${NOTHING('149k')}`],
    [{ party: 'main' as const, files: 0, tokens: 149_999, compacts: false, from: 150_000 }, `Frontier updated. Nothing compacts: a call compacts from 150k and your context is just under that. Carry on; a handoff-compaction notice asks for the call once it has grown enough.`],
    [{ party: 'subagent' as const, files: 0, tokens: 70_000, askPoint: 67_000 }, `Frontier stored.${DUE}`],
    [{ party: 'subagent' as const, files: 0, tokens: 41_200, askPoint: 67_000 }, `Frontier stored.${BELOW}`],
    [{ party: 'subagent' as const, files: 0, askPoint: 67_000 }, `Frontier stored.${BELOW}`],
    [{ party: 'subagent' as const, files: 2, tokens: 66_999, askPoint: 67_000 }, `Frontier stored with 2 files to load.${BELOW}`],
    [{ party: 'subagent' as const, files: 2, tokens: 67_000, askPoint: 67_000 }, `Frontier stored with 2 files to load.${DUE}`],
    [{ party: 'subagent' as const, files: 1, tokens: 90_000, askPoint: 67_000, replaced: true }, `Frontier stored with 1 file to load.${DUE} This call applied on top of your earlier one since the last wake.`],
    [{ party: 'main' as const, files: 3 }, `Frontier stored with 3 files to load.${MAIN}`],
    [{ party: 'main' as const, files: 0, missing: ['next'] }, `Frontier stored, without next: send it before it installs, or the wake names it missing.${MAIN_WAITS}`],
    [{ party: 'main' as const, files: 0, missing: ['objective', 'next'], replaced: true }, `Frontier stored, without objective and next: send them before it installs, or the wake names them missing.${MAIN_WAITS} This call applied on top of your earlier one since the last wake.`],
    [{ party: 'main' as const, files: 0, tokens: 66_999, askPoint: 67_000 }, `Frontier stored.${MAIN}`],
    [{ party: 'main' as const, files: 0, tokens: 67_000, askPoint: 67_000 }, `Frontier stored.${INSIDE}`],
    [{ party: 'main' as const, files: 2, tokens: 150_000, askPoint: 67_000, replaced: true }, `Frontier stored with 2 files to load.${INSIDE} This call applied on top of your earlier one since the last wake.`],
    [{ party: 'main' as const, files: 0, tokens: 86_000, askPoint: 67_000, compacts: false, from: 150_000 }, `Frontier updated.${NOTHING('86k')}`],
    [{ party: 'main' as const, files: 0, missing: ['next'], compacts: false, from: 150_000 }, `Frontier updated, without next: send it before it installs, or the wake names it missing.${NOTHING('a size not measured since its last compaction')}`],
    [{ party: 'subagent' as const, files: 2, tokens: 120_000, askPoint: 67_000, compacts: false, from: 150_000, replaced: true }, `Frontier updated with 2 files to load.${NOTHING('120k')} This call applied on top of your earlier one since the last wake.`],
    [{ party: 'subagent' as const, files: 0, tokens: 201_373, askPoint: 67_000, missing: ['next'], endedBroken: true }, `Frontier stored, without next: send it before it installs, or the wake names it missing.${EARLY} It installs after your next request.${BEHIND}`],
    [{ party: 'subagent' as const, files: 0, tokens: 209_322, askPoint: 67_000, endedBroken: true }, `Frontier stored.${EARLY} It installs after your next request.${BEHIND}`],
    [{ party: 'subagent' as const, files: 0, askPoint: 67_000, endedBroken: true }, `Frontier stored.${EARLY} Claude Code has not asked to compact you yet: it installs at Claude Code's second ask, from about 67k context.${BEHIND} Carry on with your work.`],
    [{ party: 'main' as const, files: 0, tokens: 150_000, askPoint: 67_000, endedBroken: true }, `Frontier stored.${EARLY} It installs after your next request, inside this turn: what you have read is gone then, and the rest of the turn, your reply to the user included, is written from the frontier.${BEHIND}`],
    [{ party: 'main' as const, files: 0, tokens: 86_000, askPoint: 67_000, compacts: false, from: 150_000, endedBroken: true }, `Frontier updated.${NOTHING('86k')}`],
  ])('%j', (input, want) => {
    expect(receipt(input)).toBe(want);
  });
});

describe('loadFileNote judges what $.fs.stat found', () => {
  it('accepts a regular file', () => {
    expect(loadFileNote(0, '/a', { kind: 'file', size: 0 })).toBeUndefined();
    expect(loadFileNote(0, '/a', { kind: 'file', size: 1_048_576 })).toBeUndefined();
  });

  it('V12 absent', () => {
    expect(loadFileNote(2, '/a/b.ts', { absent: true })).toBe('load_files[2] /a/b.ts: no such file: skipped.');
  });

  it('V13 not a regular file', () => {
    expect(loadFileNote(0, '/a', { kind: 'dir', size: 4096 })).toBe('load_files[0] /a is not a regular file: skipped.');
    expect(loadFileNote(1, '/a', { kind: 'other', size: 0 })).toBe('load_files[1] /a is not a regular file: skipped.');
  });

  it('L6 never skips a file for its size: the wake fits it or names it', () => {
    expect(loadFileNote(0, '/big', { kind: 'file', size: 50_000_000 })).toBeUndefined();
  });

  it('V15 a stat that threw is "could not be checked", never "no such file"', () => {
    const out = loadFileNote(0, '/a', { error: 'EACCES: permission denied' });
    expect(out).toBe('load_files[0] /a could not be checked: EACCES: permission denied: skipped.');
    expect(out).not.toContain('no such file');
  });
});


describe('parseLineRanges and sliceFile (copied from the old carry module)', () => {
  it('honours a line range exactly', () => {
    expect(parseLineRanges('10-20')).toEqual([{ from: 10, to: 20 }]);
    expect(parseLineRanges('10:20')).toEqual([{ from: 10, to: 20 }]);
    expect(parseLineRanges('7')).toEqual([{ from: 7, to: 7 }]);
    expect(parseLineRanges('20-10')).toBeUndefined();
    expect(parseLineRanges('abc')).toBeUndefined();
    expect(parseLineRanges('10-')).toBeUndefined();
    expect(sliceFile('/f', 'a\nb\nc\nd\ne', [{ from: 2, to: 4 }])).toEqual({ body: 'b\nc\nd', shown: '2-4' });
  });

  it('takes several ranges, each loaded in order with the lines between them named as not loaded', () => {
    expect(parseLineRanges('1-60,160-185')).toEqual([{ from: 1, to: 60 }, { from: 160, to: 185 }]);
    expect(parseLineRanges(' 3 , 5-6 ')).toEqual([{ from: 3, to: 3 }, { from: 5, to: 6 }]);
    expect(parseLineRanges('1-3,,5')).toBeUndefined();
    expect(parseLineRanges('1-3,x')).toBeUndefined();
    expect(sliceFile('/f', 'a\nb\nc\nd\ne\nf', [{ from: 1, to: 2 }, { from: 5, to: 6 }])).toEqual({ body: 'a\nb\n[lines 3-4 not loaded]\ne\nf', shown: '1-2,5-6' });
  });

  it('names a range past the end of the file, never loading it as nothing', () => {
    const file = Array.from({ length: 149 }, (_, n) => `line ${n + 1}`).join('\n') + '\n';
    expect(sliceFile('/f', file, [{ from: 150, to: 200 }])).toEqual({ problem: 'lines 150-200: past the end of the file, which has 149 lines' });
    expect(sliceFile('/f', file, [{ from: 148, to: 200 }])).toEqual({ body: 'line 148\nline 149', shown: '148-149', problem: 'lines 148-200: the file ends at line 149' });
    expect(sliceFile('/f', file, [{ from: 1, to: 1 }, { from: 160, to: 170 }])).toEqual({ body: 'line 1', shown: '1', problem: 'lines 160-170: past the end of the file, which has 149 lines' });
    expect(sliceFile('/f', '', undefined)).toEqual({ problem: 'the file is empty' });
    expect(sliceFile('/f.png', 'PNG\u0000IHDR', undefined)).toEqual({ problem: 'not a text file' });
    expect(sliceFile('/f', 'x'.repeat(40_000), undefined, 40_000)).toEqual({ body: 'x'.repeat(40_000), shown: '' });
    expect(sliceFile('/f', 'x'.repeat(40_001), undefined)).toEqual({ body: 'x'.repeat(40_001), shown: '' });
    expect(sliceFile('/f', 'x'.repeat(40_001), undefined, 40_000)).toEqual({ body: `${'x'.repeat(40_000)}\n[cut at 40000 characters: Read /f for the rest]`, shown: '' });
    expect(sliceFile('/f', 'a\nb\nc\nd\ne', undefined, undefined, 2)).toEqual({ body: 'a\nb\n[3 more lines not carried: Read /f from line 3]', shown: '1-2' }); // a cap of its own in place of LOAD_FILE_MAX_LINES
    expect(sliceFile('/f', 'a\nb\nc\nd\ne', [{ from: 2, to: 5 }], undefined, 2)).toEqual({ body: 'b\nc\n[2 more lines not carried: Read /f from line 4]', shown: '2-3' });
    expect(sliceFile('/f', 'a\nb', undefined, undefined, 2)).toEqual({ body: 'a\nb', shown: '' });
    expect(sliceFile('/f', `a\n${'x'.repeat(40_001)}`, [{ from: 2, to: 2 }], 40_000)).toEqual({ body: `${'x'.repeat(40_000)}\n[cut at 40000 characters: Read /f for the rest]`, shown: '2' });
    expect(sliceFile('/f', 'x\n', undefined)).toEqual({ body: 'x\n', shown: '' });
  });

  it('names a range of only blank lines, never loading it as a block that says nothing', () => {
    expect(sliceFile('/f', 'a\n\n\nd\n', [{ from: 2, to: 3 }])).toEqual({ problem: 'lines 2-3: only blank lines' });
    expect(sliceFile('/f', 'a\n\n', [{ from: 2, to: 5 }])).toEqual({ problem: 'lines 2-5: the file ends at line 2; lines 2: only blank lines' });
  });

  it('loads ranges in file order, an overlap once', () => {
    const file = 'a\nb\nc\nd\ne\nf\ng\n';
    expect(sliceFile('/f', file, [{ from: 6, to: 7 }, { from: 1, to: 2 }])).toEqual({ body: 'a\nb\n[lines 3-5 not loaded]\nf\ng', shown: '1-2,6-7' });
    expect(sliceFile('/f', file, [{ from: 1, to: 3 }, { from: 2, to: 4 }, { from: 5, to: 5 }])).toEqual({ body: 'a\nb\nc\nd\ne', shown: '1-5' });
  });

  it('carries at most 250 lines of a file, from line 1, and names where to Read the rest', () => {
    const file = (n: number): string => Array.from({ length: n }, (_, i) => `l${i + 1}`).join('\n') + '\n';
    expect(sliceFile('/f', file(250), undefined)).toEqual({ body: file(250), shown: '' });
    const first = Array.from({ length: 250 }, (_, i) => `l${i + 1}`).join('\n');
    expect(sliceFile('/f', file(400), undefined)).toEqual({ body: `${first}\n[150 more lines not carried: Read /f from line 251]`, shown: '1-250' });
  });

  it('carries at most 250 lines of the ranges asked, counting the lines left in the ranges, and names the next one to Read', () => {
    const file = Array.from({ length: 1000 }, (_, i) => `l${i + 1}`).join('\n');
    const body = (from: number, to: number): string => Array.from({ length: to - from + 1 }, (_, i) => `l${from + i}`).join('\n');
    expect(sliceFile('/f', file, [{ from: 101, to: 600 }])).toEqual({ body: `${body(101, 350)}\n[250 more lines not carried: Read /f from line 351]`, shown: '101-350' });
    // 200 from the first range, 50 of the second, then 50 left of it and 100 of the third
    expect(sliceFile('/f', file, [{ from: 1, to: 200 }, { from: 301, to: 400 }, { from: 801, to: 900 }])).toEqual({
      body: `${body(1, 200)}\n[lines 201-300 not loaded]\n${body(301, 350)}\n[150 more lines not carried: Read /f from line 351]`,
      shown: '1-200,301-350',
    });
    expect(sliceFile('/f', file, [{ from: 1, to: 250 }, { from: 900, to: 1200 }])).toEqual({
      body: `${body(1, 250)}\n[101 more lines not carried: Read /f from line 900]`,
      shown: '1-250',
      problem: 'lines 900-1200: the file ends at line 1000',
    });
  });
});

describe('every answer ends with the experimental line', () => {
  it('names the issues file in the level-log directory', () => {
    expect(experimental('Frontier stored (1 characters, 0 files).', '/logs/handoff-compaction')).toBe(
      'Frontier stored (1 characters, 0 files).\nhandoff-compaction is experimental. If it gave you any trouble, append a short note of what happened to /logs/handoff-compaction/issues.md; it will be taken care of later.',
    );
    expect(experimental('x', '/logs/handoff-compaction/')).toContain('to /logs/handoff-compaction/issues.md;');
  });

  it('asks for the note in the reply when no directory resolves', () => {
    expect(experimental('refused', undefined)).toBe('refused\nhandoff-compaction is experimental. If it gave you any trouble, append a short note of what happened to your reply.');
  });
});

describe('toolInput keeps the event envelope out of the arguments', () => {
  it('drops every reserved key the tool.call event declares', () => {
    const e = { tool: 'mcp__x__y', tool_use_id: 't1', agentId: 'a1', requestMeta: { k: 1 }, consent: { ok: true }, objective: 'ship it' };
    expect(toolInput(e)).toEqual({ objective: 'ship it' });
  });
});

describe('changes: the one text a call sends', () => {
  it('reads changes sent as the text of its JSON, and names one that is no text', () => {
    expect(parseCall({ changes: '"## T1\\n- 1"' }).changes).toBe('## T1\n- 1');
    expect(parseCall({ changes: '"a"\n+ "x"' }).changes).toBe('"a"\n+ "x"'); // quotes of its own, no JSON
    const held = heldBy('## T1 Work\ngoals:\n+ x'), out = applyCall(held, parseCall({ changes: { done: ['x'] } }));
    expect([out.held, out.notes]).toEqual([held, ['changes must be a text; got object: nothing changed.']]);
  });

  const cut = (changes: string, before = '') => unparsed(`{${before}"keep_skills": [], "changes": ${JSON.stringify(changes).slice(0, -1)}`);
  it.each<[string, string, string]>([
    ['half an edit', '## T1\n+ kept\n[1] One. Tw', '## T1\n+ kept'],
    ['half an edit on its second line', '## T1\n+ kept\n[1] One.\nTw', '## T1\n+ kept'],
    ['half a number of an edit', '## T1\n+ kept\n[1', '## T1\n+ kept'],
    ['a removal whose number may go on', '## T1\n+ kept\n- 1', '## T1\n+ kept'],
    ['half a heading', '## T1\n+ kept\n## fin', '## T1\n+ kept'],
    ['half a place', '## T1\n+ kept\n## places\ngate: b.t', '## T1\n+ kept\n## places'],
    ['a new item with its place and no text yet', '## T1\n+ kept\n+ before 2', '## T1\n+ kept'],
    ['a new item, which keeps what arrived', '## T1\n+ half a te', '## T1\n+ half a te'],
    ['half a tick', '## T1\n+ kept\nx 4: bui', '## T1\n+ kept'],
    ['half a move', '## T1\n+ kept\n> 4, 1', '## T1\n+ kept'],
    ['half a result of a closed thread', '## T1\n+ kept\n## T2\nclosed: mer', '## T1\n+ kept\n## T2'],
    ['a next, which keeps what arrived', '## T1\n+ kept\nnext: Run the g', '## T1\n+ kept\nnext: Run the g'],
    ['nothing: it ended with its line', '## T1\n- 1\n', '## T1\n- 1\n'],
  ])('a call cut off inside changes leaves out %s', (_name, sent, read) => {
    const call = parseCall(cut(sent));
    expect([call.changes, call.endedBroken]).toEqual([read, true]);
  });

  it('a rewrite cut off inside a numbered item keeps what arrived of it: there it is a new item', () => {
    expect(parseCall(cut('## goals\n[1] ship it\n## T1\n[1] half a te', '"rewrite": true, ')).changes).toBe('## goals\n[1] ship it\n## T1\n[1] half a te');
  });

  it('a call whose JSON lacks only its last brace loses none of its changes', () => {
    expect(parseCall(unparsed('{"keep_skills": [], "changes": "## T1\\n- 1"')).changes).toBe('## T1\n- 1');
  });
});
