// What each chat offered handoff_compaction is told of it (base-prompt.ts): the base in the tool's description, a sub-agent's suffix in its first request.
import { afterEach, describe, expect, it } from 'vitest';
import { FORWARD_TOOL_DESCRIPTION } from '../plugins/handoff-compaction/src/frontier-schema.ts';
import { fakeEngine, type Script } from './fakes/engine.ts';
import { A1, logged, spawn } from './fakes/session.ts';

const FORWARD = 'mcp__handoff-compaction__handoff_compaction';
const SUFFIX = 'Your brief is gone once your frontier holds a goal and a next: put its rules in orders, in its words, and edit them when your parent changes them.';

type Fake = Awaited<ReturnType<typeof fakeEngine>>;
const fakes: Fake[] = [];
const begin = async (script: Script = {}): Promise<Fake> => {
  const f = await fakeEngine(script);
  fakes.push(f);
  await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
  return f;
};
afterEach(() => { for (const f of fakes.splice(0)) f.cleanup(); });
const offer = (f: Fake, agentId?: string, isOffered = true, tool = FORWARD) => f.dispatch('tool.offer', { for: 'list', tool, ...(agentId ? { agentId } : {}) }, async () => ({ isOffered }));

describe('the base prompt', () => {
  it('is the whole description of handoff_compaction, for main and sub-agents alike', () => {
    expect(FORWARD_TOOL_DESCRIPTION.split('\n\n')).toEqual([
      "handoff-compaction replaces Claude Code's own compaction here. Your frontier, the numbered lists you write with this tool, is all you keep once a compaction drops what you have read: you wake to it and the recorded facts, and go on from its `next`, within its `orders`. look_back finds an exact old detail; which agents still run stands in the wake alone.",
      'You keep your own context small: every request re-sends all of it. A line such as `[Context-size: 152k of 250k]` after a tool result gives its size and the most it may reach, and means a call now compacts; before that a call only updates the frontier. When a notice asks for the call, make it between two steps, at the end of the edit or check in hand, never of the whole work: the last result saved, nothing read yet for the next, an unfinished step left in `remaining`. With `model`, when the user asks for another one, or with `rewrite`, it always compacts. A call that compacts is the last thing you write in that message: no text and no other call after it. A final reply goes in the call as `reply`; otherwise you go on from the wake.',
      'Send only changes. Every call also removes what is finished, lifted, wrong or of no more use, edits what changed, and records the outcome of every message of the user or your parent. One fact or step an item.',
      'Example: {"next": "Run the gate", "done": {"add": [{"title": "Parser merge", "text": "Parser merged, 41 tests pass"}]}, "findings": {"edit": [{"id": 4, "text": "..."}]}, "remaining": {"remove": [3]}, "places": {"parser entry": "src/parse/index.ts:40 parseAll"}, "keep_skills": []}',
    ]);
    expect(FORWARD_TOOL_DESCRIPTION.length).toBeLessThanOrEqual(2_048); // past it Claude Code cuts a tool's description
  });
});

describe("the sub-agent's suffix", () => {
  const told = (agentId: string) => ({ agentId, message: { type: 'user', content: [{ type: 'text', text: SUFFIX }] } });

  it('goes once to each spawned sub-agent whose tool list is offered handoff_compaction, and never to main', async () => {
    const f = await begin();
    await spawn(f), await spawn(f, 'b2');
    expect([await offer(f), await offer(f, A1, true, 'mcp__handoff-compaction__look_back'), f.appends]).toEqual([{ isOffered: true }, { isOffered: true }, []]);
    for (const id of [A1, A1, 'b2']) expect(await offer(f, id)).toEqual({ isOffered: true });
    expect(f.appends).toEqual([told(A1), told('b2')]);
  });

  it('is sent again at the next offer when its append was refused', async () => {
    let refused = 0;
    const f = await begin({ append: (args) => (refused++ === 0 ? { deny: 'busy' } : { message: (args as { message: unknown }).message, uuid: 'u-1' }) });
    await spawn(f);
    await offer(f, A1), await offer(f, A1), await offer(f, A1);
    expect(f.appends).toEqual([told(A1), told(A1)]);
  });

  it.each<[string, (f: Fake) => Promise<unknown>, boolean]>([
    ['a sub-agent on an ignored model', (f) => f.dispatch('agent.spawn', { tool_use_id: 'tu-h', prompt: 'p', description: 'd', subagentType: 'Explore', provider: { kind: 'local' } }, async () => ({ model: 'claude-haiku-4-5', agentId: A1 })), true],
    ['a sub-agent another plugin keeps the tool from', (f) => spawn(f), false],
    ['a resumed sub-agent, told at its first run', (f) => f.dispatch('agent.spawn', { tool_use_id: 'tu-r', prompt: 'go on', description: 'd', subagentType: 'general-purpose', provider: { kind: 'local' }, resume: { agentId: A1 } }, async () => ({ model: 'sonnet', agentId: A1 })), true],
    ["an agent of Claude Code's own, never spawned here", async () => undefined, true],
  ])('never goes to %s', async (_name, come, isOffered) => {
    const f = await begin();
    await come(f);
    await offer(f, A1, isOffered);
    await spawn(f, 'b2'), await offer(f, 'b2');
    expect(f.appends).toEqual([told('b2')]);
  });

  it.each<[string, () => unknown, string]>([
    ['refused', () => ({ deny: 'a policy' }), 'a policy'],
    ['failed', () => { throw new Error('no loop'); }, 'no loop'],
  ])('%s: the offer stands, and errors.jsonl says why', async (_name, append, why) => {
    const f = await begin({ append });
    await spawn(f);
    expect(await offer(f, A1)).toEqual({ isOffered: true });
    expect(await logged(f, 'errors', 'hook-error')).toEqual([`tool.offer failed: ${why}`]);
  });
});
