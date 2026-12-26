import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeEngine, usage } from './fakes/engine.ts';
import { HookAborted } from '../plugins/handoff-compaction/src/bounded.ts';
import { ABORT_FOLD_MS, AbortFold, HookRuns } from '../plugins/handoff-compaction/src/hook-run.ts';
import { register } from '../plugins/handoff-compaction/hooks/handoff-compaction.ts';

// Claude Code ends the hooks worker every plugin shares once a hook runs on past its abort twice in a row, and the
// plugin stays out until a reload. So each registration, whatever it waits on, settles at its abort. The registrations
// are read from the plugin's own `register`: one with no row in EVENTS fails, so none added later escapes this.

type Fn = (...args: any[]) => any;
type Fake = ReturnType<typeof fakeEngine>;
const A = 'a5f844a014cdd3a21';
const FORWARD = 'mcp__handoff-compaction__handoff_compaction';
const answered = { turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(60_000) };
const delivered = { door: 'delivery', origin: { kind: 'task-notification' }, uuid: 'u-1', message: { type: 'attachment', name: 'queued_command', role: 'user', content: [{ type: 'text', text: 'child done' }] } };

const COMPACT = 'session.compact {"messages":{"role":["user","assistant"]}}';

/** Every registration by its event and matcher: an event it runs its own work on, and what `next` answers. */
const EVENTS: Record<string, { e: unknown; below: unknown }> = {
  'session.start': { e: { reason: 'startup' }, below: {} },
  'tool.call': { e: { tool: 'Write', tool_use_id: 'tu-w', file_path: '/x', content: 'x' }, below: { result: 'written' } },
  [COMPACT]: { e: { trigger: 'manual', messages: [{ role: 'user', text: 'go', toolUses: [], handle: 'h0' }] }, below: { skip: 'native ran' } },
  'turn.step': { e: { turnId: 't1', index: 0, model: 'claude-sonnet-4-5', messageCount: 4 }, below: answered },
  'ui.render {"component":"UserMessage"}': { e: { component: 'UserMessage', requestId: 'r1', props: { text: 'hi', origin: { kind: 'composer' } } }, below: { type: 'Text', props: {} } },
  'ui.render {"component":"ToolUse"}': { e: { component: 'ToolUse', requestId: 'r1', props: { tool: 'Read', input: {} } }, below: { type: 'Text', props: {} } },
  'ui.render {"component":"ToolResult"}': { e: { component: 'ToolResult', requestId: 'r1', props: { tool: 'Read', input: {} } }, below: { type: 'Text', props: {} } },
  'ui.render {"component":"AssistantMessage"}': { e: { component: 'AssistantMessage', requestId: 'r1', props: { text: 'hi', origin: { kind: 'composer' } } }, below: { type: 'Text', props: {} } },
  'turn.start': { e: { turnId: 't1', text: 'go' }, below: {} },
  'turn.complete': { e: { reason: 'answer', answer: 'done', durationMs: 1, isAborted: false, turnId: 't1' }, below: { text: 'done' } },
  'prompt.submit': { e: { text: 'hi', origin: { kind: 'composer' } }, below: { text: 'hi' } },
  'session.append {"door":["delivery","prompt","command","note"]}': { e: delivered, below: delivered },
  'prompt.attachment': { e: { type: 'plan_mode', text: 'plan' }, below: { text: 'plan' } },
  'prompt.section': { e: { name: 'environment' }, below: { text: 'You are powered by a model.' } },
  'tool.offer': { e: { for: 'list', tool: FORWARD }, below: { isOffered: true } },
  'skill.prompt': { e: { skill: 'dataviz', text: 'BODY', frontmatter: {} }, below: { text: 'BODY' } },
  'agent.spawn': { e: { tool_use_id: 'tu-s', prompt: 'Brief', description: 'one', subagentType: 'general-purpose', provider: { kind: 'local' } }, below: { model: 'haiku', agentId: A } },
  'classic.SessionStart': { e: { session_id: 'session-1', source: 'startup' }, below: {} },
  'classic.Stop': { e: { background_tasks: [], session_crons: [] }, below: {} },
  'classic.SubagentStop': { e: { agent_id: A, background_tasks: [], session_crons: [] }, below: {} },
  'session.end': { e: { reason: 'clear' }, below: {} },
};

const fakes: Fake[] = [];
afterEach(() => { for (const f of fakes.splice(0)) f.cleanup(); });

/** `$` calls that answer at once whatever the host does: they return no promise. */
const SYNC = ['ui.log', 'ui.invalidate', 'ui.resolve', 'clock.after'];
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
const turns = async (n = 40) => { for (let i = 0; i < n; i++) await turn(); };

/** The plugin registered over a fake `$` whose every asynchronous call is held, neither answered nor refused, while `host.held` is an array; `refuse` ends each held call as an aborted dispatch's ends. */
function plugin() {
  const files: Record<string, { content: string }> = {}, f = fakeEngine({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000' }, files });
  fakes.push(f);
  const host: { held?: { path: string; refuse: () => void }[]; calls: string[] } = { calls: [] };
  const wrap = (target: any, path: string): any => new Proxy(target, {
    get(obj, prop) {
      const value = obj[prop];
      if (typeof prop === 'symbol') return value;
      const at = path === '' ? prop : `${path}.${prop}`;
      if (value !== null && typeof value === 'object') return wrap(value, at);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        host.calls.push(at);
        if (host.held === undefined || SYNC.includes(at)) return value(...args);
        return new Promise((_, reject) => void host.held!.push({ path: at, refuse: () => reject(new Error(at === 'process.run' ? '$.process.run(/bin/sh) aborted' : `$.${at}: aborted`)) }));
      };
    },
  });
  const $ = wrap(f.$, ''), hooks = new Map<string, Fn>();
  register(((name: string, a: Fn | object, b?: Fn) => void hooks.set(b === undefined ? name : `${name} ${JSON.stringify(a)}`, b ?? (a as Fn))) as never, {} as never);
  /** One dispatch of a registration, `below` standing for everything beneath it. */
  const dispatch = (key: string, e: unknown, below: () => Promise<unknown>, signal: AbortSignal = new AbortController().signal): Promise<unknown> => {
    const hook = hooks.get(key)!;
    if (key !== 'turn.step') return Promise.resolve(hook($, e, Object.assign(async () => below(), { signal })));
    const stream = hook($, e, Object.assign(async function* () { return await below(); }, { signal })) as AsyncGenerator;
    return (async () => { for (;;) { const step = await stream.next(); if (step.done) return step.value; } })();
  };
  /** A session under way: started, a prompt and a request behind it. */
  const warm = async () => {
    for (const key of ['session.start', 'prompt.submit', 'turn.start', 'turn.step']) await dispatch(key, EVENTS[key]!.e, async () => EVENTS[key]!.below);
    await turns();
  };
  const refuse = () => { const held = host.held ?? []; host.held = undefined; for (const call of held) call.refuse(); };
  return { f, files, host, hooks, dispatch, warm, refuse };
}

const rows = (f: Fake): Record<string, any>[] => {
  const dir = join(f.home, '.local/state/handoff-compaction/logs/decisions');
  return !existsSync(dir) ? [] : readdirSync(dir).filter((n) => n.endsWith('.jsonl')).flatMap((n) => readFileSync(join(dir, n), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
};
const abortRows = (f: Fake) => rows(f).filter((r) => r.event === 'hook-aborted' && r.hook !== undefined);

/** Whether the dispatch settled, answered or refused, within a fixed count of event-loop turns: no clock, so a slow machine is no failure. */
async function settles(run: Promise<unknown>): Promise<boolean> {
  let done = false;
  run.then(() => (done = true), () => (done = true));
  await turns();
  return done;
}

describe('every hook the plugin registers', () => {
  it('has a row here, and every row a registration', () => {
    expect([...plugin().hooks.keys()].sort()).toEqual(Object.keys(EVENTS).sort());
  });

  const never = () => new Promise<never>(() => {});
  it.each(Object.keys(EVENTS).flatMap((key) => [
    [key, 'as the first hook of the process, no $ call answering', false, true],
    [key, 'in a session under way, no $ call answering', true, true],
    [key, 'in a session under way, neither a $ call nor next answering', true, false],
  ] as const))('%s settles at its abort %s', async (key, _name, isWarm, answers) => {
    const p = plugin(), { e, below } = EVENTS[key]!, stop = new AbortController();
    if (isWarm) await p.warm();
    p.host.held = [];
    const run = p.dispatch(key, e, answers ? async () => below : never, stop.signal);
    await turns(3);
    stop.abort();
    expect(await settles(run), `held $ calls: ${p.host.held.map((c) => c.path).join(', ')}`).toBe(true);
    p.refuse();
    await turns(3);
  });

  it.each(Object.keys(EVENTS).filter((key) => key !== 'session.end'))('%s cut short by an abort leaves one row naming the hook', async (key) => {
    const p = plugin(), { e } = EVENTS[key]!, stop = new AbortController();
    await p.warm();
    p.host.held = [];
    const run = p.dispatch(key, e, never, stop.signal);
    await turns(3);
    stop.abort();
    expect(await settles(run)).toBe(true);
    p.refuse();
    await p.dispatch('turn.complete', EVENTS['turn.complete']!.e, async () => ({ text: 'done' }));
    await p.dispatch(COMPACT, EVENTS[COMPACT]!.e, async () => ({ skip: 'native ran' })); // a live hook's row carries the held ones to the file
    await turns();
    expect(abortRows(p.f).map((r) => r.hook), JSON.stringify(rows(p.f).map((r) => [r.event, r.hook, r.where]))).toEqual([key.split(' ')[0]]);
  });

  it('folds a storm of aborts of one hook into its first row and a count, written at the session end', async () => {
    const p = plugin();
    await p.warm();
    for (let i = 0; i < 50; i++) {
      const stop = new AbortController(), run = p.dispatch('prompt.submit', EVENTS['prompt.submit']!.e, never, stop.signal);
      await turn();
      stop.abort();
      expect(await settles(run)).toBe(true);
    }
    await p.dispatch('session.end', { reason: 'other' }, async () => ({}));
    expect(abortRows(p.f).map((r) => [r.hook, r.folded])).toEqual([['prompt.submit', undefined], ['prompt.submit', 49]]);
  });
});

describe('the runs of hooks', () => {
  const doors = () => { const said: unknown[] = []; return { said, aborted: (where: string) => void said.push(['aborted', where]), late: (error: unknown) => void said.push(['late', (error as Error).message]) }; };
  const nextOf = <R,>(signal: AbortSignal, below: () => Promise<R>) => Object.assign(async (_e: string) => below(), { signal });

  it('answers as the body does, with no row, while nothing aborts', async () => {
    const d = doors();
    expect(await new HookRuns().run('turn.start', nextOf(new AbortController().signal, async () => 'below'), async (pass) => `${await pass('e')} above`, d)).toBe('below above');
    await expect(new HookRuns().run('turn.start', nextOf(new AbortController().signal, async () => 'below'), async () => { throw new Error('its own'); }, d)).rejects.toThrow('its own');
    expect(d.said).toEqual([]);
  });

  it.each<[string, ((pass: (e: string) => Promise<string>) => Promise<string>), (() => string) | undefined, string]>([
    ['its own answer to the abort', async (pass) => pass('e'), undefined, 'below'],
    ["the given cut's", () => new Promise<never>(() => {}), () => 'cut', 'cut'],
    ['what the event last brought', async (pass) => { await pass('e'); return new Promise<never>(() => {}); }, undefined, 'below'],
    ['the abort itself, nothing else known', () => new Promise<never>(() => {}), undefined, "turn.start: the hook's dispatch was aborted while it waited"],
  ])('an aborted hook answers %s, and says so once', async (_name, body, cut, want) => {
    const d = doors();
    expect(await new HookRuns().run('turn.start', nextOf(AbortSignal.abort(), async () => 'below'), body, d, cut).catch((error: Error) => error.message)).toBe(want);
    expect(d.said).toEqual([['aborted', 'turn.start']]);
  });

  it("names a failure of the work a cut left running, but never the abort's own", async () => {
    const d = doors(), fail: ((error: Error) => void)[] = [];
    for (let i = 0; i < 2; i++) await new HookRuns().run('turn.start', nextOf(AbortSignal.abort(), async () => 'below'), () => new Promise<never>((_, reject) => void fail.push(reject)), d, () => 'cut' as never);
    fail[0]!(new Error('disk full'));
    fail[1]!(new HookAborted('a later wait'));
    await turn();
    expect(d.said).toEqual([['aborted', 'turn.start'], ['aborted', 'turn.start'], ['late', 'disk full']]);
  });

  it('a stream passes its pieces and its result on, and closes the body Claude Code leaves at a piece', async () => {
    const closed: string[] = [], d = doors();
    const body = async function* () { try { yield 'a'; yield 'b'; return 'end'; } finally { closed.push('closed'); } };
    const whole = new HookRuns().stream('turn.step', new AbortController().signal, body(), d);
    expect([await whole.next(), await whole.next(), await whole.next()]).toEqual([{ done: false, value: 'a' }, { done: false, value: 'b' }, { done: true, value: 'end' }]);
    const left = new HookRuns().stream('turn.step', new AbortController().signal, body(), d);
    await left.next();
    await left.return('left');
    expect([closed, d.said]).toEqual([['closed', 'closed'], []]);
  });
});

describe('the fold of abort rows', () => {
  it('writes the first at once and counts the rest up to a minute, each hook apart, the count on its next row or at the end', () => {
    const fold = new AbortFold(), t = 1_000;
    expect([fold.add('turn.step', t), fold.add('turn.step', t + 1), fold.add('tool.call', t + 1), fold.add('turn.step', t + ABORT_FOLD_MS - 1), fold.add('turn.step', t + ABORT_FOLD_MS), fold.add('turn.step', t + ABORT_FOLD_MS + 1)]).toEqual([0, undefined, 0, undefined, 2, undefined]);
    expect([fold.drain(), fold.drain()]).toEqual([[{ hook: 'turn.step', folded: 1 }], []]);
  });
});

describe('an aborted hook starts no new work', () => {
  it('turn.complete: no turn-end compaction begins once its dispatch aborted, and the frontier installs at a later one', async () => {
    const p = plugin();
    await p.warm();
    await p.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-f', goals: { add: ['Ship it.'] }, next: 'Run the gate.' }, async () => ({ result: 'not ours' }));
    for (const tokens of [60_000, 650_000]) await p.dispatch('turn.step', EVENTS['turn.step']!.e, async () => ({ ...answered, ...usage(tokens) }));
    await p.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-g', next: 'Run the whole gate.' }, async () => ({ result: 'not ours' }));
    const { e, below } = EVENTS['turn.complete']!;
    await p.dispatch('turn.complete', e, async () => below, AbortSignal.abort());
    await turns();
    expect(p.f.compactCalls).toEqual([]);
    await p.dispatch('turn.complete', e, async () => below);
    expect(p.f.compactCalls).toEqual([[]]);
  });

  it('a hook cut before it passed its event on never passes it on later', async () => {
    const p = plugin(), stop = new AbortController();
    let passed = 0;
    await p.warm();
    p.host.held = [];
    const run = p.dispatch('classic.SessionStart', EVENTS['classic.SessionStart']!.e, async () => (passed++, {}), stop.signal);
    await turns(3);
    expect(p.host.held.map((c) => c.path)).toEqual(['env.set']);
    stop.abort();
    expect(await settles(run)).toBe(true);
    p.refuse();
    await turns();
    expect(passed).toBe(0);
    expect(p.f.texts()).toEqual([]);
  });
});

describe('what an aborted hook recorded is not lost', () => {
  it('a file a call touched, its hook cut while the host answered nothing, is in the facts the next hook writes', async () => {
    const p = plugin(), stop = new AbortController();
    await p.warm();
    const write = (path: string, signal?: AbortSignal) => p.dispatch('tool.call', { tool: 'Write', tool_use_id: `tu-${path}`, file_path: path, content: 'x' }, async () => ({ result: 'written' }), signal);
    p.host.held = [];
    const run = write('/kept.ts', stop.signal);
    await turns(3);
    stop.abort();
    expect(await settles(run)).toBe(true);
    p.refuse();
    await turns();
    await write('/later.ts');
    const facts = Object.entries(p.files).filter(([path]) => path.endsWith('/facts/0001.jsonl')).flatMap(([, file]) => file.content.split('\n').filter(Boolean).map((line) => JSON.parse(line)));
    expect(facts.filter((fact) => fact.kind === 'work').map((fact) => fact.fact.path)).toEqual(['/kept.ts', '/later.ts']);
  });
});
