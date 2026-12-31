import { describe, expect, it } from 'vitest';
import { heldBlock } from '../plugins/handoff-compaction/core/notice.ts';
import { FORWARD_INPUT_SCHEMA } from '../plugins/handoff-compaction/src/frontier-schema.ts';
import { forkEndLine, forkFields, forkIdle, forkPrompt, forkReply, forkRow, forkStartLine, forkTrailing, forkTranscript, completeFits, completePrompt, COMPLETE_MAX_TOKENS } from '../plugins/handoff-compaction/src/fork.ts';
import { emptyHeld, type Held } from '../plugins/handoff-compaction/src/lists.ts';
import { assistant, results, user, type Msg } from './fakes/messages.ts';
import { forkWake, type WakeFacts } from '../plugins/handoff-compaction/src/wake.ts';
import type { BuiltMessage } from '../plugins/handoff-compaction/src/kept.ts';

const noFacts: WakeFacts = { user: [], notices: [], received: [], skills: [], unattributedSkills: [] };
// 3.5 characters a token stands in for the ratio the adapter measures (window.ts `charsPerToken`).
const mainInput = (messages: Msg[]) => ({ tokens: 41_200, askPoint: 67_000, now: Date.UTC(2026, 9, 23, 10, 1, 0), charsPerToken: 3.5, messages, party: 'main' as const, facts: () => noFacts });

describe('forkIdle: whether main\'s turn has ended', () => {
  it.each([
    ['the last answer holds no tool call', [user('go'), assistant('one', [{ id: 'a', tool: 'Read' }]), results(['a', 'x']), assistant('done')], true],
    ['a user message after the last answer', [user('go'), assistant('done'), user('local command output')], true],
    ['a tool call without its result', [user('go'), assistant('reading', [{ id: 'a', tool: 'Read' }])], false],
    ['a tool result the model has not answered', [user('go'), assistant('reading', [{ id: 'a', tool: 'Read' }]), results(['a', 'x'])], false],
    ['no assistant message', [user('go')], false],
    ['no message', [], false],
  ] as [string, Msg[], boolean][])('%s', (_name, messages, want) => {
    expect(forkIdle(messages)).toBe(want);
  });
});

describe('forkReply: the reply read as a call', () => {
  const args = { next: 'run the tests', done: { add: ['built {x}'] } };
  it.each([
    ['a bare object', JSON.stringify(args), { ok: true, args, notes: [] }],
    ['a fenced object', '```json\n' + JSON.stringify(args) + '\n```', { ok: true, args, notes: ['fenced'] }],
    ['prose around it', 'Here it is:\n' + JSON.stringify(args) + '\nDone.', { ok: true, args, notes: ['prose-around'] }],
    ['broken JSON, repaired', '{"next": "run the tests", "done": {"add": ["built {x}"]}', { ok: true, args, notes: ['repaired'] }],
    ['no object', 'I cannot do that.', { ok: false, error: 'the reply holds no JSON object' }],
    ['no reading parses', '{next: run}', { ok: false, error: "the reply's JSON does not parse, repaired or not" }],
  ])('%s', (_name, text, want) => {
    expect(forkReply(text)).toEqual(want);
  });
});

describe('forkTrailing: main\'s last assistant run and what follows it', () => {
  it.each([
    ['a turn end: the last answer', [user('go'), assistant('one', [{ id: 'a', tool: 'Read' }]), results(['a', 'old']), assistant('two'), assistant('done')], 2],
    ['a user message after it counts in', [user('go'), assistant('done'), user('later')], 2],
    ['no assistant message: nothing trails', [user('go')], 0],
  ] as [string, Msg[], number][])('%s', (_name, messages, want) => {
    expect(forkTrailing(messages)).toBe(want);
  });
});

describe('forkFields', () => {
  it("renders each described field of the tool's schema, nested ones indented, undescribed ones left out", () => {
    const schema = { properties: { next: { description: 'The next step.' }, done: { description: 'Finished.', properties: { add: { description: 'New items.' } } }, load_files: { description: 'Files.', items: { properties: { path: { description: 'Absolute path.' }, lines: {} } } } } };
    expect(forkFields(schema)).toEqual(['- `next`: The next step.', '- `done`: Finished.', '  - `add`: New items.', '- `load_files`: Files.', '  - `path`: Absolute path.']);
  });
  it("is generated from the registered tool's own schema, neither reply nor rewrite among the fields", () => {
    const fields = forkFields();
    expect(fields[0]).toBe(`- \`changes\`: ${FORWARD_INPUT_SCHEMA.properties.changes.description}`);
    expect(fields.map((line) => line.split('`')[1])).toEqual(['changes', 'storage', 'load_files', 'keep_skills', 'model', 'cache_1h']);
  });
});

const HOW = `## How to write it

- Send changes only, as the lines \`changes\` takes. What you leave out stays as it is.
- Clean as you go: remove each \`remaining\` step that is finished, replaced or listed twice, each \`blocked\` question the user answered, each \`findings\` item the rest of the work no longer needs. A finished step becomes one \`done\` item saying how it was verified.
- \`next\` every time: the first action after the wake, exact enough to take with nothing else in view. When a step was in progress, name it and what it waits for: a running agent or command by its name or id, a file half edited.
- Keep what cannot be found again: a ruling or number the user gave, a decision of your own with its reason, an error text, a command that worked, an id or path the next steps need. For what a file or a command holds, name the path or the command instead of copying it.
- The user's words stay the user's words: a ruling goes to \`decisions\`, a rule that binds the rest of the work to \`orders\`, quoted as given. Add no order the user did not give.
- Write only what the conversation shows: a result not seen is not recorded as done.

The reply is one JSON object, the call's arguments, and nothing else.`;

const REPLY = 'Reply with one JSON object and nothing else: the arguments of one `t` call, as that tool takes them. No tool runs here; the plugin stores your reply as that call.';

describe('forkPrompt (golden)', () => {
  const held: Held = emptyHeld();
  held.lists.goals = { next_id: 2, items: [{ id: 1, text: 'Ship the parser.' }] };
  held.lists.orders.items = [{ id: 1, text: 'Never push.' }];
  held.lists.done.items = [{ id: 1, text: 'Old step.' }, { id: 2, text: 'The parser is merged now. All of its tests pass.', round: 1 }];
  held.lists.remaining.items = [{ id: 3, text: 'Write the docs.', waits: 'docs-writer' }];
  const schema = { properties: { next: { description: 'The next step.' } } };

  it('shows a main that holds no frontier its empty lists, and asks it to go through none', () => {
    const { text } = forkPrompt({ held: { ...emptyHeld(), places: { gate: 'b.ts:2' } }, storage: [], tool: 't', schema });
    expect(text.slice(text.indexOf('## The frontier as stored now'))).toBe('## The frontier as stored now\n\nnext: \n## goals: none\n## orders: none\n## decisions: none\n## done: none\n## remaining: none\n## blocked: none\n## findings: none\n## places\ngate: b.ts:2');
  });

  it('a typed /compact: the turn-end stand, storage listed, the fields from the schema, and last the frontier, each sentence with its letter', () => {
    const { text, sizes } = forkPrompt({ held, storage: [{ name: 'plan.md', description: 'the plan' }], tool: 'handoff_compaction', schema });
    const frontier = heldBlock('next: \n## goals\n[1] Ship the parser.\n## orders\n[1] Never push.\n## decisions: none\n## done\n[1] Old step.\n[2a] The parser is merged now. [2b] All of its tests pass.\n## remaining\n[3] Write the docs. (waits on docs-writer)\n## blocked: none\n## findings: none\n## places');
    expect(text).toBe(`[handoff-compaction: write the frontier]

This conversation is about to be compacted. Everything above this message is dropped except its last assistant message; the work continues from the frontier alone, beside the user's own messages and standing orders, which the plugin carries verbatim. The turn has ended: that last message was sent to the user as it stands, and the next thing to arrive is the user's next message. Bring the frontier below up to this moment, so the work continues with nothing lost.

Reply with one JSON object and nothing else: the arguments of one \`handoff_compaction\` call, as that tool takes them. No tool runs here; the plugin stores your reply as that call.

## Storage files

- plan.md: the plan

## The call's fields

- \`next\`: The next step.

${HOW}

## The frontier as stored now

${frontier}`);
    expect(sizes).toEqual({ chars: text.length, frontier: frontier.length, storage: 19, typed: 0, fields: 24 });
  });

  it.each([
    ['text typed after /compact: one paragraph after the stand', '  keep the parser numbers  ', ['The user typed this with /compact: keep the parser numbers', REPLY]],
    ['blank typed text: nothing added', '  ', [REPLY]],
    ['no typed text: nothing added', undefined, [REPLY]],
  ])('%s', (_name, instructions, after) => {
    const { text, sizes } = forkPrompt({ held: emptyHeld(), storage: [], tool: 't', schema, ...(instructions !== undefined ? { instructions } : {}) });
    const paragraphs = text.split('\n\n');
    expect(paragraphs[1]).toBe("This conversation is about to be compacted. Everything above this message is dropped except its last assistant message; the work continues from the frontier alone, beside the user's own messages and standing orders, which the plugin carries verbatim. The turn has ended: that last message was sent to the user as it stands, and the next thing to arrive is the user's next message. Bring the frontier below up to this moment, so the work continues with nothing lost.");
    expect(paragraphs.slice(2, 2 + after.length)).toEqual(after);
    expect(sizes.typed).toBe(instructions?.trim().length ?? 0);
    expect(text).toContain('## Storage files\n\nnone\n\n## The call\'s fields');
  });
});

describe('forkRow and its lines', () => {
  it("keeps the reply's usage whole and the failure's status and error", () => {
    expect(forkRow({ outcome: 'applied', ms: 4200, effort: 'low', usage: { input_tokens: 3, output_tokens: 900, cache_read_input_tokens: 64_000, cache_creation_input_tokens: 12 }, promptChars: 5000, replyChars: 1800, trailing: 3, notes: ['fenced'] }))
      .toEqual({ event: 'fork', party: 'main', trigger: 'manual', route: 'fork', outcome: 'applied', ms: 4200, effort: 'low', usage: { input: 3, cacheRead: 64_000, cacheWritten: 12, output: 900 }, promptChars: 5000, replyChars: 1800, trailing: 3, notes: ['fenced'] });
    expect(forkRow({ outcome: 'api-error', ms: 10, promptChars: 5000, trailing: 1, status: null, error: 'invalid_request' }))
      .toEqual({ event: 'fork', party: 'main', trigger: 'manual', route: 'fork', outcome: 'api-error', ms: 10, effort: null, usage: null, promptChars: 5000, replyChars: null, trailing: 1, status: null, error: 'invalid_request' });
  });
  it('keeps the route and the refusal of the own request', () => {
    expect(forkRow({ route: 'complete', refused: 'no-fork', outcome: 'too-large', ms: 0, promptChars: 9, trailing: 1, error: 'x' }))
      .toEqual({ event: 'fork', party: 'main', trigger: 'manual', route: 'complete', refused: 'no-fork', outcome: 'too-large', ms: 0, effort: null, usage: null, promptChars: 9, replyChars: null, trailing: 1, error: 'x' });
  });
  it('says when the fork starts and how it ended, naming /compact', () => {
    expect(forkStartLine(64_000)).toBe("handoff-compaction: /compact at 64,000 tokens: a fork is writing main's frontier.");
    expect(forkStartLine(undefined)).toBe("handoff-compaction: /compact: a fork is writing main's frontier.");
    expect(forkEndLine('applied', 4200)).toBe("handoff-compaction: /compact: the fork wrote main's frontier in 4.2 s; it installs now.");
    expect(forkEndLine('no-json', 900)).toBe("handoff-compaction: /compact: the fork wrote no frontier (no-json, 0.9 s); Claude Code's own compaction ran instead.");
    expect(forkStartLine(64_000, 'nothing-to-fork')).toBe("handoff-compaction: /compact at 64,000 tokens: Claude Code refused the fork (nothing-to-fork); the plugin's own request is writing main's frontier.");
    expect(forkEndLine('applied', 4200, false, { refused: 'no-fork', woke: false })).toBe("handoff-compaction: /compact: the plugin's own request (the fork was refused: no-fork) wrote main's frontier in 4.2 s; it installs now.");
    expect(forkEndLine('api-error', 1500, true, { refused: 'no-fork', woke: true })).toBe("handoff-compaction: /compact: the fork was refused (no-fork) and the plugin's own request wrote no frontier (api-error, 1.5 s); main woke on its last stored frontier.");
    expect(forkEndLine('api-error', 1500, true, { refused: 'no-fork', woke: false })).toBe("handoff-compaction: /compact: the fork was refused (no-fork) and the plugin's own request wrote no frontier (api-error, 1.5 s); Claude Code's own compaction ran instead and main's stored frontier was dropped.");
    expect(forkEndLine('api-error', 1500, true)).toBe("handoff-compaction: /compact: the fork wrote no frontier (api-error, 1.5 s); Claude Code's own compaction ran instead and main's stored frontier was dropped.");
  });
});

describe('forkWake: the frontier a fork wrote', () => {
  const frontier = '## Objective\nship\n## Next\nz';
  const opening = '[handoff-compaction: frontier] Below is your frontier, brought up to date by handoff-compaction from the conversation at this compaction: continue from its ## Next.';
  const exp = '\nhandoff-compaction is experimental. If it gave you any trouble, append a short note of what happened to your reply.';
  const tail = (n: number) => Array.from({ length: n }, (_, i) => assistant(`${i}`.repeat(1000), [], `f${i}`));
  const useA = assistant('x'.repeat(4000), [{ id: 'r1', tool: 'Read' }]), answer = results(['r1', 'y'.repeat(4000)]);

  const head = (kept: string) => `${opening}\n\n=== frontier ===\n${frontier}\n=== end of frontier ===\n\n${kept}${exp}`;

  it.each([
    { name: 'a turn end keeps only the final reply', messages: () => [user('a'), ...tail(3), assistant('done')], trailing: 1, askPoint: 67_000, kept: () => [assistant('done')], counts: [1, 4], line: 'The last transcript entry follows, kept verbatim: continue from where it leaves off. 4 older entries are not carried (look_back finds an exact detail).' },
    { name: 'keeps the last assistant message and what follows it', messages: () => [user('a'), ...tail(10), useA, answer], trailing: 2, askPoint: 67_000, kept: () => [useA, answer], counts: [2, 11], line: 'The last 2 transcript entries follow, kept verbatim: continue from where they leave off. 11 older entries are not carried (look_back finds an exact detail).' },
    { name: 'a last message over the budget goes with its results, as after a call', messages: () => [user('a'), ...tail(10), useA, answer], trailing: 2, askPoint: 4000, kept: () => [], counts: [0, 13], line: '13 older entries are not carried (look_back finds an exact detail).\n\nContinue from ## Next.' },
  ])('$name', ({ messages, trailing, askPoint, kept, counts, line }) => {
    const wake = forkWake({ ...mainInput(messages()), askPoint, frontier, trailing });
    expect([wake.kept, wake.dropped]).toEqual(counts);
    expect(wake.messages.slice(2)).toEqual(kept());
    expect((wake.messages[1] as BuiltMessage).text).toBe(head(line));
  });

  it('unmeasured, keeps the last assistant message and what follows it; with none trailing, none', () => {
    const messages = [user('a'), ...tail(3), useA, answer];
    expect(forkWake({ ...mainInput(messages), charsPerToken: undefined, frontier, trailing: 2 }).messages.slice(2)).toEqual([useA, answer]);
    const none = forkWake({ ...mainInput(messages), charsPerToken: undefined, frontier, trailing: 0 });
    expect([none.kept, none.dropped]).toEqual([0, 6]);
    expect((none.messages[1] as BuiltMessage).text).toBe(head('6 older entries are not carried (look_back finds an exact detail).\n\nContinue from ## Next.'));
  });

  it('names a missing objective or next and asks for it in the next call', () => {
    const h = forkWake({ ...mainInput([user('a')]), charsPerToken: undefined, frontier, trailing: 0, missing: ['objective'] }).messages[1] as BuiltMessage;
    expect(h.text).toContain("Your frontier has no objective: re-establish it from the user's messages and the messages below, and send it in your next handoff_compaction call.\n\n");
  });
});

describe("the transcript as text for the plugin's own request", () => {
  const messages = [
    { role: 'user' as const, text: 'go', toolUses: [] },
    { role: 'assistant' as const, text: '', toolUses: [{ tool_use_id: 'a', tool: 'Bash', input: { command: 'ls' } }, { tool_use_id: 'b', text: 'raw' }] },
    { role: 'user' as const, text: '', toolUses: [], toolResults: [{ tool_use_id: 'a', text: 'x' }, { tool_use_id: 'b' }] },
  ];
  it('labels each message by role and keeps tool calls and results whole', () => {
    expect(forkTranscript(messages)).toBe('[handoff-compaction: the conversation so far, as text]\n\n[user]\ngo\n\n[assistant tool call a Bash]\n{"command":"ls"}\n\n[assistant tool call b]\nraw\n\n[user tool result a]\nx\n\n[user tool result b]\n\n\n[end of the conversation]');
    expect(completePrompt([], 'P')).toBe('[handoff-compaction: the conversation so far, as text]\n\n\n\n[end of the conversation]\n\nP');
  });
  it('fits a window by the prompt and the reply cap, a step either side, and an unknown window never refuses', () => {
    const edge = 3 * (100_000 - COMPLETE_MAX_TOKENS);
    expect([completeFits(edge - 1, 100_000), completeFits(edge, 100_000), completeFits(edge + 1, 100_000), completeFits(10 ** 9, undefined)]).toEqual([true, true, false, true]);
  });
});
