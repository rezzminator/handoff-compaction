// The adapter end to end on a call's `changes`, the lines a model writes: what the call stores, what its wake shows, and
// the frontier behind the notice that asks for the next call.
import { afterEach, describe, expect, it } from 'vitest';
import { heldBlock } from '../plugins/handoff-compaction/core/notice.ts';
import { A1, FORWARD, begin, cleanup, spawn, step, transcript, type Fake } from './fakes/session.ts';

afterEach(cleanup);

const call = async (f: Fake, changes: string, agentId?: string, id = 'tu-h', more: Record<string, unknown> = {}): Promise<string[]> =>
  String((await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: id, ...(agentId ? { agentId } : {}), changes, keep_skills: [], ...more }, async () => ({ result: 'not ours' }))).result).split('\n');
const notice = async (f: Fake, agentId?: string): Promise<string> =>
  (await f.dispatch('tool.call', { tool: 'Read', tool_use_id: 'tu-r', ...(agentId ? { agentId } : {}), file_path: '/x' }, async () => ({ result: 'file' }))).context?.at(-1) ?? '';

const FIRST = ['next: Wire the hook.', '## goals', '+ Ship U5.', '## remaining', '+ Coverage: Write the tests of the hook. Run them twice on node 22.', '+ Ask about the size. (waits on user)', '## places', 'hook: src/hook.ts:4'].join('\n');
const LETTERED = ['next: Wire the hook.', '## goals', '[1] Ship U5.', '## orders: none', '## decisions: none', '## done: none', '## remaining', '[1a] Coverage: Write the tests of the hook. [1b] Run them twice on node 22.', '[2] Ask about the size. (waits on user)', '## blocked: none', '## findings: none', '## places', 'hook: src/hook.ts:4'].join('\n');

describe('a call that sends its changes as lines', () => {
  it('stores each line, a later call changes the items by number, and the wake shows the frontier they left', async () => {
    const f = await begin();
    await step(f, 51_000);
    expect(await call(f, FIRST, undefined, 'tu-1')).toEqual(expect.arrayContaining(['Added to goals: [1]', 'Added to remaining: [1], [2]', 'next set']));
    const second = await call(f, '## remaining\n- 2\n[1b] Run them once on node 24.\n## done\n+ Hook wired.');
    expect(second).toEqual(expect.arrayContaining(['Added to done: [1]']));
    expect(second.some((line) => line.startsWith('Edited in remaining: [1]')) && second.some((line) => line.startsWith('Removed from remaining: [2]'))).toBe(true);
    const wake = await f.dispatch('session.compact', { trigger: 'auto', messages: transcript() }, async () => ({ skip: 'native ran' }));
    const shown = wake.messages.map((m: { text: string }) => m.text).join('\n');
    for (const text of ['Ship U5.', 'Write the tests of the hook. Run them once on node 24.', 'Hook wired.', 'src/hook.ts:4', 'Wire the hook.']) expect(shown).toContain(text);
    for (const text of ['Run them twice', 'Ask about the size.']) expect(shown).not.toContain(text);
  });

  it("a sub-agent's notice ends with its frontier, each sentence lettered, and no block of the user's prompts", async () => {
    const f = await begin();
    await spawn(f);
    await step(f, 20_000, A1);
    await call(f, FIRST, A1);
    await step(f, 51_000, A1);
    const text = await notice(f, A1);
    expect(text.endsWith(`\n\n${heldBlock(LETTERED)}`)).toBe(true);
    expect(text).not.toContain("The user's messages since");
  });

  it('a notice that asks for the whole frontier anew does not show the held one', async () => {
    const f = await begin({ env: { HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS: '1' } });
    await step(f, 20_000);
    await call(f, FIRST);
    await step(f, 51_000);
    const text = await notice(f);
    expect(text).toContain('rewrite');
    expect(text).not.toContain('[1] Ship U5.');
  });
});
