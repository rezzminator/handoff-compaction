import { afterEach, describe, expect, it } from 'vitest';
import { fakeEngine, usage, type Script } from './fakes/engine.ts';
import { rows } from './fakes/session.ts';
import { lacksTool, noteOffer, type ToolFacts } from '../plugins/handoff-compaction/src/tool-offer.ts';

const FORWARD = 'mcp__handoff-compaction__handoff_compaction';
const A1 = 'a1b2c3d4e5';

type Fake = ReturnType<typeof fakeEngine>;
const fakes: Fake[] = [];
afterEach(() => {
  for (const f of fakes.splice(0)) {
    expect(f.unscripted, 'every $ call the plugin made was scripted').toEqual([]);
    f.cleanup();
  }
});

/** A session on a 1M main window and a 1M sub-agent max context, every party's sizes held where 60%, 15% and 5% of 200k fall; Claude Code asks at 63k. */
async function begin(script: Script = {}, reason = 'startup'): Promise<Fake> {
  const sizes = (party: string) => ({ [`HANDOFF_COMPACTION_${party}_CEILING`]: '120000', [`HANDOFF_COMPACTION_${party}_NUDGE_START`]: '30000', [`HANDOFF_COMPACTION_${party}_NUDGE_EVERY`]: '10000' });
  const env = { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000', HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT: '1m', ...sizes('MAIN'), ...sizes('SUBAGENT') };
  const f = fakeEngine({ window: 1_000_000, ...script, env: { ...env, ...script.env } });
  fakes.push(f);
  await f.dispatch('session.start', { reason }, async () => ({}));
  return f;
}

const step = (f: Fake, tokens: number, agentId?: string, output?: number, model = 'claude-sonnet-4-5') =>
  f.dispatch('turn.step', { turnId: 't1', index: 0, model, messageCount: 4, ...(agentId ? { agentId } : {}) }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(tokens, output) }));

const spawn = (f: Fake, agentId = A1, prompt = 'Brief for agent one') =>
  f.dispatch('agent.spawn', { tool_use_id: 'tu-spawn', prompt, description: 'one', subagentType: 'general-purpose', provider: { kind: 'local' } }, async () => ({ model: 'sonnet', agentId }));

/** Characters a test transcript carries before its call, of a real transcript's order. */
const PAD = 'p'.repeat(200_000);

/** A transcript holding the handoff_compaction call `id`, its result, and two messages after it. */
function transcript(id = 'tu-h') {
  return [
    { role: 'user', text: 'Brief for agent one', toolUses: [], handle: 'h0' },
    { role: 'assistant', text: `storing ${PAD}`, toolUses: [{ tool_use_id: id, tool: FORWARD, input: {} }], handle: 'h1' },
    { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: id, text: 'Frontier stored' }], handle: 'h2' },
    { role: 'assistant', text: 'reading on after the frontier', toolUses: [], handle: 'h3' },
    { role: 'user', text: 'a later note', toolUses: [], handle: 'h4' },
  ];
}


describe('a loop that was not offered handoff_compaction, on any model', () => {
  const LOOK = 'mcp__handoff-compaction__look_back';
  const unset = { HANDOFF_COMPACTION_SUBAGENT_CEILING: '', HANDOFF_COMPACTION_SUBAGENT_NUDGE_START: '', HANDOFF_COMPACTION_SUBAGENT_NUDGE_EVERY: '' };
  const offer = (f: Fake, tool: string, agentId = A1) => f.dispatch('tool.offer', { for: 'list', tool, agentId }, async () => ({ isOffered: true }));
  const read = async (f: Fake, id: string) => ((await f.dispatch('tool.call', { tool: 'Read', tool_use_id: id, file_path: '/x', agentId: A1 }, async () => ({ result: 'file' }))).context ?? []) as string[];
  const ask = (f: Fake) => f.dispatch('session.compact', { trigger: 'auto', agentId: A1, messages: transcript() }, async () => ({ skip: 'native ran' }));
  const fork = (f: Fake) => f.dispatch('agent.spawn', { tool_use_id: 'tu-f', prompt: 'p', description: 'd', subagentType: 'fork', fork: true, provider: { kind: 'local' } }, async () => ({ model: 'sonnet', agentId: A1 }));
  const at = async (f: Fake, tokens: number) => (await step(f, tokens, A1), read(f, `tu-${tokens}`));

  it("gets no notice and no size line, and Claude Code's own summary compacts it at 250k and not below", async () => {
    const f = await begin({ env: unset });
    await offer(f, LOOK), await spawn(f);
    expect([await at(f, 130_000), await at(f, 200_000)]).toEqual([[], []]);
    await step(f, 249_999, A1);
    expect(await ask(f)).toEqual({ skip: "handoff-compaction: holding Claude Code's compaction for general-purpose a1b2c3: it was not offered handoff_compaction, so Claude Code's own summary compacts it at its ceiling" });
    await step(f, 250_000, A1);
    expect(await ask(f)).toEqual({ skip: 'native ran' });
    expect((await rows(f)).filter((row) => row.event === 'said').at(-1)?.line).toBe("general-purpose a1b2c3 reached its ceiling 250k with no frontier; Claude Code's own summary ran (it was not offered handoff_compaction).");
    expect((await rows(f)).filter((row) => row.event === 'ignore').at(-1)).toMatchObject({ judged: 'ignored', matched: 'no handoff_compaction tool' });
  });

  it.each<[string, (f: Fake) => Promise<unknown>]>([
    ['offered the tool', async (f) => (await offer(f, LOOK), await spawn(f), await offer(f, FORWARD))],
    ['a fork, which keeps its parent\'s list', async (f) => (await offer(f, LOOK), await fork(f))],
    ['of which no list was asked', spawn],
  ])('a sub-agent %s is noticed at 125k as before', async (_name, come) => {
    const f = await begin({ env: unset });
    await come(f);
    const context = await at(f, 130_000);
    expect([context[0], context[1]?.slice(0, 66)]).toEqual(['[Context-size: 130k of 250k]', 'handoff-compaction: context 130k. A context here stays under 250k.']);
  });

  it('hands its lack to a fork of it, which keeps its list', async () => {
    const f = await begin({ env: unset });
    const B = 'b1b2c3d4e5';
    await offer(f, LOOK), await spawn(f), await step(f, 40_000, A1);
    await f.dispatch('agent.spawn', { tool_use_id: 'tu-f', prompt: 'p', description: 'd', subagentType: 'fork', fork: true, parentAgentId: A1, provider: { kind: 'local' } }, async () => ({ model: 'sonnet', agentId: B }));
    await step(f, 130_000, B);
    const context = (await f.dispatch('tool.call', { tool: 'Read', tool_use_id: 'tu-b', file_path: '/x', agentId: B }, async () => ({ result: 'file' }))).context ?? [];
    expect(context).toEqual([]);
    expect((await rows(f)).filter((row) => row.event === 'ignore' && row.party === `agent:${B}`).at(-1)).toMatchObject({ judged: 'ignored' });
  });

  it('is noticed again once the tool joins its list', async () => {
    const f = await begin({ env: unset });
    await offer(f, LOOK), await spawn(f);
    expect(await at(f, 130_000)).toEqual([]);
    await offer(f, FORWARD);
    expect((await at(f, 131_000))[0]).toBe('[Context-size: 131k of 250k]');
  });
});

describe('noteOffer and lacksTool', () => {
  it.each<[string, { tool?: string; for: string; agentId?: string }, string | undefined, ToolFacts]>([
    ['the tool itself asked about', { tool: FORWARD, for: 'list', agentId: A1 }, FORWARD, { offered: true }],
    ["a sub-agent's other tool", { tool: 'Read', for: 'list', agentId: A1 }, FORWARD, { listed: true }],
    ["main's look_back", { tool: 'look', for: 'list' }, FORWARD, { listed: true }],
    ["main's other tool", { tool: 'Read', for: 'list' }, FORWARD, {}],
    ['a call, not a list', { tool: 'Read', for: 'call', agentId: A1 }, FORWARD, {}],
    ['before the tool has a name', { tool: 'Read', for: 'list', agentId: A1 }, undefined, {}],
  ])('records %s', (_name, e, forward, want) => {
    const facts: ToolFacts = {};
    noteOffer(facts, e, forward, 'look');
    expect(facts).toEqual(want);
  });

  it('asks for one answered request before it says the loop lacks the tool', () => {
    const facts = { key: 'agent:a1', listed: true, spawned: true };
    expect([lacksTool({ ...facts, requests: 0 }), lacksTool({ ...facts, requests: 1 })]).toEqual([false, true]);
  });
});
