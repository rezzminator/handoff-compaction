import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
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

const notRunning = (window: string): string => `handoff-compaction is installed but not running in this chat: Claude Code did not load its hooks module, or keeps it out of compaction, as on a Team or Enterprise account or a machine with managed settings, so no handoff is installed and Claude Code's own summary compacts every chat${window}. Update Claude Code and start a new chat. If this line comes back, start one with claude --debug-file and a path: the file's "hooks module handoff-compaction" line says why it did not load, a "bypassed by cc-plugin-sec-default" line that it is kept out.`;

describe('a chat in which Claude Code did not load the hooks module says so at its start', () => {
  it.each<[string, Record<string, string>, string]>([
    ['no compaction window set', {}, ''],
    ['the recommended window set, which then only compacts the chat early', { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000' }, ', early, at the CLAUDE_CODE_AUTO_COMPACT_WINDOW you set (100000): remove that variable until the plugin runs'],
    ['a window that is no number, never put in the JSON', { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '1"0' }, ''],
    ["the mark of the chat that started this one, whose module ran", { HANDOFF_PLUGIN_RUNNING_IN: 'parent-chat' }, ''],
  ])('%s', (_name, env, window) => {
    expect(sessionStartHook('chat-1', env)).toEqual({ status: 0, stderr: '', shown: notRunning(window) });
  });

  it('says nothing where the module runs: it marks the chat before the settings hook starts', async () => {
    const marks: Record<string, string> = {};
    const f = fakeEngine({ envSet: (name, value) => { if (value !== undefined) marks[name] = value; return undefined; } });
    fakes.push(f);
    const result = await f.dispatch('classic.SessionStart', { session_id: 'chat-1', source: 'startup' }, async () => sessionStartHook('chat-1', { ...marks, CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000' }));
    expect(result).toEqual({ status: 0, stderr: '', shown: undefined });
  });

  it('a refused mark is said and the session start goes on', async () => {
    const f = fakeEngine({ envSet: () => 'launch-only' });
    fakes.push(f);
    expect(await f.dispatch('classic.SessionStart', { session_id: 'chat-1', source: 'startup' }, async () => ({ additionalContext: ['kept'] }))).toEqual({ additionalContext: ['kept'] });
    expect(f.texts()).toEqual(['marking this chat as running failed: launch-only; its start may say the plugin is not running, though it is']);
  });
});
