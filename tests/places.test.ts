// The places a frontier keeps (core/frontier.ts `placesApply`, worded by lists.ts): where things are, by the key the model looked them up under.
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeEngine, usage, type FileEntry } from './fakes/engine.ts';
import { PartyFiles, type Fs } from '../plugins/handoff-compaction/src/disk.ts';
import { forkPrompt } from '../plugins/handoff-compaction/src/fork.ts';
import { applyCall, parseCall } from '../plugins/handoff-compaction/src/frontier.ts';
import { renderFrontier } from '../plugins/handoff-compaction/src/goals.ts';
import { emptyHeld, frontierSize, sizeLines, type Held } from '../plugins/handoff-compaction/src/lists.ts';

describe('applyCall: one call on the held map', () => {
  const held = { parser: 'a.ts:1' };
  it.each<[string, unknown, Record<string, string> | undefined, string[], string[]]>([
    ['sets a new key, trimmed', { ' gate ': 'b.ts:2' }, { parser: 'a.ts:1', gate: 'b.ts:2' }, ['Places: 1 set'], []],
    ['replaces a key sent again', { parser: 'c.ts:3' }, { parser: 'c.ts:3' }, ['Places: 1 set'], []],
    ['says nothing of a place sent as it was', { parser: 'a.ts:1' }, held, [], []],
    ['removes a key sent null', { parser: null }, undefined, ['Places: 1 removed'], []],
    ['sets and removes in one call', { parser: null, gate: 'b.ts:2' }, { gate: 'b.ts:2' }, ['Places: 1 set, 1 removed'], []],
    ['names an unknown key to remove', { gate: null }, held, [], ['places["gate"] is not held: nothing removed.']],
    ['skips an empty key, a number and a blank', { ' ': 'x', gate: 7, lint: ' ' }, held, [], ['places holds an empty key: skipped.', 'places["gate"] must be a text or null; got number: skipped.', 'places["lint"] is blank: skipped.']],
    ['changes nothing for a value that is no object', ['x'], held, [], ['places must be an object of {key: place}; got array: nothing changed.']],
  ])('%s', (_name, sent, places, lines, notes) => {
    const out = applyCall({ ...emptyHeld(), places: held }, parseCall({ places: sent }));
    expect([out.held.places, out.lines, out.notes, out.changed.length > 0]).toEqual([places, lines, notes, lines.length > 0]);
  });

  it('reads a map sent as the text of its JSON, counts it in the size line, and keeps it on a call that sends none', () => {
    const first = applyCall(emptyHeld(), parseCall({ places: '{"gate": "b.ts:2"}' }));
    expect([first.held.places, first.lines]).toEqual([{ gate: 'b.ts:2' }, ['Places: 1 set']]);
    expect(sizeLines(frontierSize(first.held), 1_000)).toEqual(['Frontier: 10 characters in 1 items (places 1)']);
    expect(applyCall(first.held, parseCall({ next: 'x' })).held.places).toEqual({ gate: 'b.ts:2' });
  });
});

describe('places as shown', () => {
  const held: Held = { ...emptyHeld(), places: { 'parser entry': 'src/parse/index.ts:40 parseAll' }, lists: { ...emptyHeld().lists, findings: { next_id: 2, items: [{ id: 1, text: 'Slow.' }] }, done: { next_id: 2, items: [{ id: 1, text: 'Built.' }] } } };
  const SHOWN = '## Places\n- parser entry: src/parse/index.ts:40 parseAll';
  it('stands after the findings in the wake, and in the fork prompt after the lists; no line while empty', () => {
    expect(renderFrontier(held)).toBe(`## Findings\n[1] Slow.\n\n${SHOWN}\n\n## Done\n[1] Built.`);
    expect(forkPrompt({ held, storage: [], tool: 't' }).text.endsWith('## findings\n[1] Slow.\n## places\nparser entry: src/parse/index.ts:40 parseAll')).toBe(true);
    const none = { ...held, places: undefined };
    expect([renderFrontier(none).includes('## Places'), forkPrompt({ held: none, storage: [], tool: 't' }).text.endsWith('\n## places')]).toEqual([false, true]);
  });
});

describe('places on disk', () => {
  const load = async (frontier: string) => {
    const fs = { read: async (p: string) => (p === '/s/frontier.json' ? frontier : Promise.reject(new Error('ENOENT'))), mtime: async (p: string) => (p === '/s/frontier.json' ? 1 : Promise.reject(new Error('ENOENT'))), exists: async () => false } as unknown as Fs;
    const { held, problems } = await new PartyFiles('/s').load(fs);
    return [held.places, problems.map((p) => p.error)];
  };
  it('reads a map of texts, none from a file written before places, and names a value that is no such map', async () => {
    expect([await load('{"places": {"a": "b"}}'), await load('{"next": "x"}'), await load('{"places": {"a": 1}}')]).toEqual([[{ a: 'b' }, []], [undefined, []], [undefined, ['places is not a map of texts']]]);
  });
});

describe('places through the adapter', () => {
  const FORWARD = 'mcp__handoff-compaction__handoff_compaction', A1 = 'a1b2c3d4e5';
  const fakes: ReturnType<typeof fakeEngine>[] = [];
  afterEach(() => { for (const f of fakes.splice(0)) f.cleanup(); });

  it('keeps each party its own map, in its wake and its file, across two compactions', async () => {
    const files: Record<string, FileEntry> = {}, f = fakeEngine({ window: 1_000_000, files, env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000', HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT: '1m', HANDOFF_COMPACTION_SUBAGENT_CEILING: '120000', HANDOFF_COMPACTION_MAIN_CEILING: '120000', HANDOFF_COMPACTION_MAIN_NUDGE_START: '30000', HANDOFF_COMPACTION_SUBAGENT_NUDGE_START: '30000' } });
    fakes.push(f);
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    await f.dispatch('agent.spawn', { tool_use_id: 'tu-s', prompt: 'Brief', description: 'one', subagentType: 'general-purpose', provider: { kind: 'local' } }, async () => ({ model: 'sonnet', agentId: A1 }));
    const run = async (agentId: string | undefined, id: string, input: Record<string, unknown>): Promise<string> => {
      const party = agentId ? { agentId } : {};
      for (const tokens of [20_000, 20_000, 110_000]) await f.dispatch('turn.step', { turnId: 't1', index: 0, model: 'claude-sonnet-4-5', messageCount: 4, ...party }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(tokens) })); // a floor well under the reading the call is made at
      await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: id, keep_skills: [], ...party, ...input }, async () => ({ result: 'not ours' }));
      const messages = [{ role: 'user', text: 'Brief', toolUses: [], handle: 'h0' }, { role: 'assistant', text: 'storing', toolUses: [{ tool_use_id: id, tool: FORWARD, input }], handle: 'h1' }, { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: id, text: 'Frontier stored' }], handle: 'h2' }];
      const out = await f.dispatch('session.compact', { trigger: 'auto', messages, ...party }, async () => ({ skip: 'native ran' }));
      return (out.messages as { text: string }[]).map((m) => m.text).join('\n');
    };
    const shown = (wake: string) => /## Places\n((?:- .*\n?)+)/.exec(wake)?.[1]?.trim();
    const frontier = { goals: { add: ['Ship.'] }, next: 'Go.' };
    expect(shown(await run(undefined, 'tu-1', { ...frontier, places: { main: 'm.ts:1' } }))).toBe('- main: m.ts:1');
    expect(shown(await run(A1, 'tu-2', { ...frontier, places: { agent: 'a.ts:2' } }))).toBe('- agent: a.ts:2');
    expect(shown(await run(undefined, 'tu-3', { next: 'Again.' }))).toBe('- main: m.ts:1');
    expect(shown(await run(A1, 'tu-4', { next: 'Again.' }))).toBe('- agent: a.ts:2');
    const root = join(f.home, '.local/state/handoff-compaction', basename(f.home), 'session-1');
    expect([JSON.parse(files[join(root, 'frontier.json')]!.content).places, JSON.parse(files[join(root, 'agents', A1, 'frontier.json')]!.content).places]).toEqual([{ main: 'm.ts:1' }, { agent: 'a.ts:2' }]);
  });
});
