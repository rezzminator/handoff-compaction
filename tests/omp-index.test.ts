import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { installedOf } from '../plugins/handoff-compaction/core/installed.ts';
import { leftOf } from '../plugins/handoff-compaction/core/left.ts';
import { drawPanel, shows } from '../plugins/handoff-compaction/omp/panel.ts';
import extension, { applyCall, emptyFrontier, frontierTokens, KEEP, liveOf, marksOf, Rows, saveLeft, settled, upgraded, wakeText, type Entry, type Frontier, type Kit, type Sight, type Stored, type Theme, type Wake } from '../plugins/handoff-compaction/omp/index.ts';

describe('the numbers a frontier had before threads', () => {
  const flat = { frontier: { rounds: 2, lists: { goals: [{ id: 1, text: 'Ship it' }], remaining: [{ id: 3, text: 'Ask' }] }, places: {}, next: 'Ask' }, changes: [] } as unknown as Stored;
  const FACTS = '## Facts\n## T9 a user text\n';
  const wake = (by: string, frontier: string): Entry => ({ type: 'compaction', id: 'c', summary: FACTS + frontier, details: { by, facts: [0, FACTS.length] } }) as unknown as Entry;
  const was = (e: Entry) => marksOf([{ type: 'custom', id: 'k', customType: KEEP, data: flat } as unknown as Entry, e]).held?.was;

  it('stay readable behind a wake that shows them, and no longer behind one that shows the new', () => {
    const old = upgraded(flat).frontier.was;
    expect(old).toMatchObject({ 'remaining 3': expect.any(Number) });
    expect([was(wake(KEEP, '\n## Remaining\n[3] Ask')), was(wake('soft', '## T1 Ship it')), was(wake(KEEP, '\n## T1 Ship it\ntodo:\n[2] Ask'))]).toEqual([old, old, undefined]);
  });
});

const TWO = applyCall(emptyFrontier(), { changes: '## orders\n+ never push\n## new Parser\n+ goal ship it\n+ todo Wire: the hook\n+ known it is slow\n## new Docs\n+ goal write docs\n+ known two pages\n## next\nT1, wire it' }, false).frontier;

describe('the file of what left a frontier', () => {
  const root = mkdtempSync(join(tmpdir(), 'left-'));
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const call = (before: Frontier, changes: string) => {
    const { frontier } = applyCall(before, { changes }, false);
    saveLeft(root, leftOf(before, frontier));
    return frontier;
  };
  const rows = (name = 'left-the-frontier.md') => readFileSync(join(root, name), 'utf8').split('\n').filter((l) => l.startsWith('['));

  it('grows by each item removed, edited, ticked, closed or folded, whole and with its number, and not by a new next', () => {
    let f = call(TWO, '## next\nT2, write');
    expect(() => rows()).toThrow('ENOENT');
    f = call(f, '## orders\n- 1\n## T1\nx 3: wired\n[4] it is fast\n## T2\nclosed: merged');
    expect(rows()).toEqual(['[1] orders, removed: never push', '[3] T1 todo, ticked: Wire: the hook', '[4] T1 known, edited: it is slow', '[5] T2 goals, closed: write docs', '[6] T2 known, closed: two pages']);
    f = call(f, '## T1\nx 2: shipped\n## new Next one\n+ goal go on');
    const last = { ...f, rounds: f.rounds + 1 };
    saveLeft(root, leftOf(last, installedOf(last, true), true));
    expect(rows().slice(5)).toEqual(expect.arrayContaining(['[4] T1 known, folded: it is fast']));
  });

  it("is a sub-agent's own, under its name", () => {
    saveLeft(root, [{ id: 4, at: 'T1 known', text: 'x', left: 'removed' }], 'Main/Builder 1');
    expect(readdirSync(root)).toEqual(['left-the-frontier-Main_Builder_1.md']);
  });
});

describe('a long finished step behind a compaction', () => {
  const f = applyCall(TWO, { changes: `## T1\nx 3: The hook is wired and tried. ${'It logs each call to /tmp/hook.log. '.repeat(8)}` }, false).frontier;
  const REST = (path: string) => `The rest of a done item that ends in … is in ${path}.`;

  it('is named as cut in the wake alone that shows it so, by the file of the agent it belongs to', () => {
    expect(wakeText('Head.', f, '')).not.toContain('The rest of');
    expect(wakeText('Head.', installedOf(f, true), '')).toContain(REST('local://left-the-frontier.md'));
    expect(wakeText('Head.', installedOf(f, true), '', [], '', 'B 1')).toContain(REST('local://left-the-frontier-B_1.md'));
  });

  it('is held cut only behind a wake of ours that cut it: one from before, or of omp, left it whole', () => {
    const texts = (details: object) => marksOf([{ type: 'custom', id: 'k', customType: KEEP, data: { frontier: f, changes: [] } }, { type: 'compaction', id: 'c', summary: '', details }] as unknown as Entry[]).held!.threads[0]!.items.filter((i) => i.done).map((i) => i.text.endsWith(' …'));
    expect([texts({ by: KEEP, facts: [0, 0], short: true }), texts({ by: KEEP, facts: [0, 0] }), texts({ by: 'soft' })]).toEqual([[true], [false], [false]]);
  });
});

const plain = { visibleWidth: (t: string) => t.length, truncate: (t: string, w: number) => t.slice(0, w), wrap: (t: string, w: number) => t.match(new RegExp(`.{1,${w}}`, 'g')) ?? [''] } as unknown as Kit;
const theme: Theme = { style: (_, t) => t, bg: (_, t) => t, symbols: { symbol: () => '' } };

describe('the end of a compaction row', () => {
  const now = frontierTokens(TWO);
  const ends = (more: Partial<Wake>, measured?: number) => {
    const rows = new Rows(plain, theme, 90, () => false);
    const wake: Wake = { why: 'call', compaction: 'c', before: 178_000, after: 41_000, frontier: TWO, changes: [], rewrote: false, unread: [], said: [0, 0], files: [], commands: [], todos: [], jobs: [], kept: [], dropped: [], carried: [], local: [], ...more };
    rows.wake(wake, measured, () => {});
    return rows.lines.slice(-2).map((l) => l.text.trim().split(' · ')[0]);
  };

  it('tells the size of the frontier and of the context, before and now', () => {
    expect(ends({ was: 9_840 }, 42_300)).toEqual([`frontier   9,840 → ${now} tokens`, 'context    178k → 42k tokens']);
  });
  it('tells only the size now on a first compaction, and omp\'s estimate until a request measured the context', () => {
    expect(ends({})).toEqual([`frontier   ${now} tokens`, 'context    178k → ≈41k tokens']);
  });
});

describe('a call being written', () => {
  const drawn = (sight: Sight, at?: string, room?: number) => {
    const rows = new Rows(plain, theme, 90, (_key, kind, changed) => kind !== 'item' || changed);
    rows.writing(sight, false, at, room);
    return rows.lines.map((l) => l.text);
  };

  it('is followed at the line being written, until the next one starts', () => {
    const text = '## orders\n- 1\n## T2\n[6] three pages now\n## T1\nx 3: wired\n+ known Cache: cold is slow\n## next\nT2, write';
    let live: ReturnType<typeof liveOf> | undefined;
    const shown: (string | undefined)[] = [];
    for (let n = 1; n <= text.length; n++) {
      live = liveOf(applyCall(TWO, { changes: text.slice(0, n) }, false), live);
      if (live.key !== shown.at(-1)) shown.push(live.key);
    }
    expect(shown).toEqual(['orders:1', 'T2 known:6', 'T1 done:3', 'T1 known:7', 'next']);
  });

  it('keeps the line being written in view on a frontier taller than the screen', () => {
    const tall = applyCall(emptyFrontier(), { changes: `## new Importer\n${Array.from({ length: 60 }, (_, i) => `+ known Fact ${i + 1}: number ${i + 1}`).join('\n')}` }, false).frontier;
    for (const n of [1, 30, 60]) {
      const sight = applyCall(tall, { changes: `## T1\n[${n}] REWRITTEN` }, false);
      const lines = drawn(sight, liveOf(sight).key, 14);
      expect(lines.length, `item ${n}`).toBeLessThanOrEqual(16);
      expect(lines.join('\n'), `item ${n}`).toContain('REWRITTEN');
    }
  });

  it('does not show as removed what a rewrite has not sent yet', () => {
    const sight = applyCall(TWO, { rewrite: true, changes: '## T1 Parser\n+ goal ship it\n+ known it is very slow' }, false);
    expect(liveOf(sight).key).toMatch(/^T1 known:/);
    const text = drawn(sight).join('\n');
    expect(text).toContain('it is very slow');
    expect(text).not.toContain('never push');
  });

  it('is read from the raw JSON where the parsed arguments lag behind, at any cut', () => {
    const changes = '## T1\n[4] "fast" \\ caf\u00e9 \u{1F600}\ttab';
    const raw = JSON.stringify({ i: 'say "changes": "no"', changes }).replace('\u00e9', '\\u00e9');
    const from = raw.indexOf('"changes":"');
    for (let n = from + '"changes":"'.length; n <= raw.length; n++) {
      const { changes: got } = settled({ changes: '## T1\\', __partialJson: raw.slice(0, n) }) as { changes: string };
      expect(changes.startsWith(got), raw.slice(0, n)).toBe(true);
    }
    expect(settled({ changes: '', __partialJson: raw })).toEqual({ changes });
    expect(settled({ changes: '', __partialJson: '{"changes":"## T1\nx 3: a\n- 1' })).toEqual({ changes: '## T1\nx 3: a' });
    expect(settled({ changes: '## T1\n- 1' })).toEqual({ changes: '## T1' });
  });
});

describe('what the model writes to the user', () => {
  const told = applyCall(TWO, { changes: '', message_for_user: ' It is the cache.\n\nMay I **push**? ' }, false);

  it('is held until the next one takes its place, or an empty one takes it away', () => {
    expect(told).toMatchObject({ unread: [], told: 'It is the cache.\n\nMay I **push**?', frontier: { threads: TWO.threads, message: { text: 'It is the cache.\n\nMay I **push**?' } } });
    const kept = applyCall(told.frontier, { changes: '## T1\nx 3: wired' }, false);
    expect([kept.told, kept.frontier.message]).toEqual([undefined, told.frontier.message]);
    expect(applyCall(kept.frontier, { changes: '', message_for_user: 'Pushed.' }, false).frontier.message?.text).toBe('Pushed.');
    expect(applyCall(kept.frontier, { changes: '', message_for_user: '' }, false).frontier).not.toHaveProperty('message');
    expect(applyCall(kept.frontier, { changes: '', message_for_user: ['x'] }, false)).toMatchObject({ unread: [expect.stringContaining('message_for_user')], frontier: { message: told.frontier.message } });
  });

  it('is in the wake, so that the model knows what still stands there', () => {
    expect(wakeText('Head.', told.frontier, '')).toContain('still shows him\nIt is the cache.');
    expect(wakeText('Head.', TWO, '')).not.toContain('still shows him');
  });
});

describe('the panel', () => {
  const panel = (f: Frontier, height = 50, open: string[] = []) => {
    const rows = new Rows(plain, theme, 90, (key, _kind, first) => open.includes(key) !== first);
    drawPanel(rows, f, height);
    return rows.lines.map((l) => l.text.trim());
  };
  const long = applyCall(TWO, { changes: `## T1\nx 3: wired\n${Array.from({ length: 7 }, (_, i) => `+ todo Step ${i + 1}: do part ${i + 1}`).join('\n')}`, message_for_user: Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n') }, false).frontier;

  it('shows the message, then the thread in hand with its last ticked step and its next five, the others closed', () => {
    const lines = panel(long);
    expect(lines[0]).toMatch(/^FOR YOU/);
    const steps = lines.slice(lines.indexOf('STEPS') + 1);
    expect(steps[0]).toContain('Parser · 1/8');
    expect(steps[1]).toContain('✓ Wire');
    expect(steps.slice(2, 7).map((l) => l.slice(2, 8))).toEqual(['Step 1', 'Step 2', 'Step 3', 'Step 4', 'Step 5']);
    expect(steps[7]).toBe('… 2 more');
    expect(steps[8]).toContain('Docs · 0/0');
    expect(steps).toHaveLength(9);
  });

  it('cuts a long message until it is clicked, and shows less on a low terminal', () => {
    expect(panel(long).filter((l) => l.startsWith('line'))).toHaveLength(12);
    expect(panel(long)).toContain('… 8 more lines, click to read');
    expect(panel(long, 50, ['message']).filter((l) => l.startsWith('line'))).toHaveLength(20);
    const low = panel(long, 20);
    expect([low.filter((l) => l.startsWith('line')).length, low.filter((l) => l.startsWith('☐')).length]).toEqual([5, 2]);
  });

  it('is gone with the last open step and no message', () => {
    expect([shows(undefined), shows(emptyFrontier()), shows(TWO), shows(applyCall(emptyFrontier(), { changes: '', message_for_user: 'Hi' }, false).frontier)]).toEqual([false, false, true, true]);
    expect(shows(applyCall(TWO, { changes: '## T1\nclosed: done\n## T2\nclosed: done' }, false).frontier)).toBe(false);
  });
});

describe("omp's todo tool", () => {
  it('is away while the model has ours, and back with a model that has not', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-'));
    const on: Record<string, ((event: unknown, ctx: unknown) => unknown)[]> = {};
    let active = ['read', 'todo', 'bash'];
    const pi = new Proxy({ pi: { getAgentDir: () => dir }, on: (e: string, h: never) => (on[e] ??= []).push(h), getActiveTools: () => active, setActiveTools: async (names: string[]) => void (active = names) } as Record<string, unknown>, { get: (o, key) => o[key as string] ?? (() => {}) });
    await extension(pi as never);
    const start = async (id: string) => {
      const ctx = { cwd: dir, mode: 'rpc', agent: { kind: 'main', id: 'Main' }, model: { provider: 'anthropic', id, name: id, contextWindow: 1_000_000 }, ui: { notify() {}, setStatus() {} }, sessionManager: { getBranch: () => [] } };
      for (const handler of on.before_agent_start!) await handler({}, ctx);
      return active;
    };
    expect(await start('claude-sonnet-5-6')).toEqual(['read', 'bash', 'handoff_compaction']);
    expect(await start('claude-haiku-4-5')).toEqual(['read', 'bash', 'todo']);
    expect(await start('claude-sonnet-5-6')).toEqual(['read', 'bash', 'handoff_compaction']);
    rmSync(dir, { recursive: true, force: true });
  });
});
