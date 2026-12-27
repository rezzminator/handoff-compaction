import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { fakeEngine } from './fakes/engine.ts';

const PLUGIN = join(import.meta.dirname, '../plugins/handoff-compaction');
const fakes: ReturnType<typeof fakeEngine>[] = [];
afterEach(() => { for (const f of fakes.splice(0)) f.cleanup(); });

/** Runs the settings hook hooks.json declares for a session start as Claude Code does: its JSON on stdin, `env` inherited. */
function sessionStartHook(session: string, env: Record<string, string>): { status: number | null; stderr: string; shown: string | undefined } {
  const [entry] = JSON.parse(readFileSync(join(PLUGIN, 'hooks/hooks.json'), 'utf8')).hooks.SessionStart;
  const out = spawnSync('/bin/sh', ['-c', entry.hooks[0].command], { encoding: 'utf8', input: JSON.stringify({ session_id: session, hook_event_name: 'SessionStart', source: 'startup' }), env: { PATH: '/usr/bin:/bin', CLAUDE_PLUGIN_ROOT: PLUGIN, ...env } });
  return { status: out.status, stderr: out.stderr, shown: out.stdout === '' ? undefined : JSON.parse(out.stdout).systemMessage };
}

const notRunning = (window: string): string => `handoff-compaction is not running in this chat: Claude Code did not load it, or keeps it out of compaction, as on a Team or Enterprise account. Claude Code's own summary compacts the chat${window}.`;
const OLD_CLAUDE = mkdtempSync(join(tmpdir(), 'handoff-old-claude-'));
writeFileSync(join(OLD_CLAUDE, 'claude'), "#!/bin/sh\necho '2.1.100 (Claude Code)'\n", { mode: 0o755 });
afterAll(() => rmSync(OLD_CLAUDE, { recursive: true, force: true }));
const CURRENT = { AI_AGENT: 'claude-code_2-1-333_harness' };

describe('a chat in which Claude Code did not load the hooks module says so at its start', () => {
  it.each<[string, Record<string, string>, string]>([
    ['no compaction window set', {}, ''],
    ['a window set, which then only compacts the chat early', { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000' }, ', early, at your CLAUDE_CODE_AUTO_COMPACT_WINDOW of 100000'],
    ['a window that is no number, never put in the JSON', { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '1"0' }, ''],
    ["the mark of the chat that started this one, whose module ran", { HANDOFF_PLUGIN_RUNNING_IN: 'parent-chat' }, ''],
  ])('%s', (_name, env, window) => {
    expect(sessionStartHook('chat-1', { ...CURRENT, ...env })).toEqual({ status: 0, stderr: '', shown: notRunning(window) });
  });

  const old = (have: string): string => `handoff-compaction needs Claude Code 2.1.333 or later, this is ${have}: run claude update, then start a new chat.`;
  it.each<[string, Record<string, string>, string, string]>([
    ['one release too old', { AI_AGENT: 'claude-code_2-1-332_harness' }, old('2.1.332'), ''],
    ['too old, though the module put its mark', { AI_AGENT: 'claude-code_2-1-329_harness', HANDOFF_PLUGIN_RUNNING_IN: 'chat-1' }, old('2.1.329'), ''],
    ['an older major with a higher patch', { AI_AGENT: 'claude-code_1-9-999_harness' }, old('1.9.999'), ''],
    ['the minimum itself', { AI_AGENT: 'claude-code_2-1-333_harness' }, notRunning(''), ''],
    ['a newer minor with a lower patch', { AI_AGENT: 'claude-code_2-2-0_harness' }, notRunning(''), ''],
    ['no AI_AGENT, the version printed by claude', { PATH: `${OLD_CLAUDE}:/usr/bin:/bin` }, old('2.1.100'), ''],
    ['no version to read', { AI_AGENT: 'other-agent_2' }, notRunning(''), "handoff-compaction: could not read this Claude Code's version; the plugin needs 2.1.333 or later\n"],
  ])('names the version where it is the cause: %s', (_name, env, shown, stderr) => {
    expect(sessionStartHook('chat-1', env)).toEqual({ status: 0, stderr, shown });
  });

  it('says nothing where the module runs: it marks the chat before the settings hook starts', async () => {
    const marks: Record<string, string> = {};
    const f = fakeEngine({ envSet: (name, value) => { if (value !== undefined) marks[name] = value; return undefined; } });
    fakes.push(f);
    const result = await f.dispatch('classic.SessionStart', { session_id: 'chat-1', source: 'startup' }, async () => sessionStartHook('chat-1', { ...CURRENT, ...marks, CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000' }));
    expect(result).toEqual({ status: 0, stderr: '', shown: undefined });
  });

  it('a refused mark is said and the session start goes on', async () => {
    const f = fakeEngine({ envSet: () => 'launch-only' });
    fakes.push(f);
    expect(await f.dispatch('classic.SessionStart', { session_id: 'chat-1', source: 'startup' }, async () => ({ additionalContext: ['kept'] }))).toEqual({ additionalContext: ['kept'] });
    expect(f.texts()).toEqual(['marking this chat as running failed: launch-only; its start may say the plugin is not running, though it is']);
  });
});
