import { describe, expect, it } from 'vitest';
import { emptyFrontier, itemsOf, upgrade, type Frontier, type Item } from '../plugins/handoff-compaction/core/frontier.ts';
import { applyPatch, letteredFrontier, sentences, type Rules } from '../plugins/handoff-compaction/core/patch.ts';

const THREE = 'First part is long enough here.\nSecond part is long enough too. Delete /tmp/x when it is done.';
const opened = applyPatch(`## orders
+ No push: "never push without my word"
## new Log parser
+ goal Parser: "make the parser fast"
+ todo Cut reads: src/a.ts:88, done under 1 s. Then run the whole suite again.
+ todo Ask format: keep or drop? (waits on user)
+ known Server: The server runs version 2.3 today. Its config is in /etc/x.conf here.
## new Docs: his second ask
+ goal Docs: "write docs"
+ todo Write page one
next: T1, cut reads
## places
+ old log: /tmp/old.log`, emptyFrontier());
const H = opened.frontier;

const line = (i: Item): string => `${i.id}${i.kind === 'goal' || i.kind === 'todo' ? (i.done ? ' x' : '') : ` ${i.kind}`}${i.title ? ` <${i.title}>` : ''} ${i.text}${i.waits ? ` @${i.waits}` : ''}`;
/** The items a call leaves, by thread, and its notes. */
function after(patch: string, rules: Rules = {}, from: Frontier = H) {
  const before = structuredClone(from), { frontier: f, notes, rewrote } = applyPatch(patch, from, rules);
  expect(from).toEqual(before);
  const t = (id: number) => f.threads.find((x) => x.id === id)?.items.map(line);
  const item = (id: number) => itemsOf(f).filter((i) => i.id === id).map(line)[0];
  return { f, notes, rewrote, t, item, orders: f.orders.map(line), places: f.places.map((i) => `${i.id} ${i.title}: ${i.text}`) };
}

describe('a call\'s changes, read from plain lines', () => {
  it('opens threads, each with its items, numbered once through the whole frontier', () => {
    expect(opened.notes).toEqual([]);
    expect(H.threads.map((t) => `T${t.id} ${t.name}`)).toEqual(['T1 Log parser', 'T2 Docs']);
    expect(after('').t(1)).toEqual(['2 <Parser> "make the parser fast"', '3 <Cut reads> src/a.ts:88, done under 1 s. Then run the whole suite again.', '4 <Ask format> keep or drop? @user', '5 known <Server> The server runs version 2.3 today. Its config is in /etc/x.conf here.']);
    expect([H.next, after('').orders, after('').places]).toEqual(['T1, cut reads', ['1 order <No push> "never push without my word"'], ['8 old log: /tmp/old.log']]);
  });

  it('takes a new thread under an open one\'s name as that one', () => {
    const out = after('## new docs: again\n+ goal Docs: "write docs"\n+ todo Page two: write it');
    expect(out.f.threads.map((t) => t.name)).toEqual(['Log parser', 'Docs']);
    expect(out.t(2)).toEqual(['6 <Docs> "write docs"', '7 Write page one', '9 <Page two> write it']);
  });

  it('ticks an open step said again under done, and adds a finished one said again as a step', () => {
    const before = after('## T1\ntodo:\n+ Run the gate').f;
    const ticked = after('## T1\ndone:\n+ Run the gate', {}, before), repeated = after('## T1\ntodo:\n+ Run the gate', {}, ticked.f);
    const steps = (f: typeof before) => f.threads[0]!.items.filter((i) => i.text === 'Run the gate').map((i) => [i.id, i.text, i.done === true]);
    expect([steps(ticked.f), ticked.notes, steps(repeated.f), repeated.notes]).toEqual([[[9, 'Run the gate', true]], [], [[9, 'Run the gate', true], [10, 'Run the gate', false]], []]);
  });

  it('reads the example of the tool\'s own text: five lists under a thread, each with what no longer holds', () => {
    const out = after('## T1 Log parser\ngoals: 2 open\ntodo: 4 answered\n- 4: he said drop\n+ before 3: Gate: run it\ndone: all hold\n+ Port: moved, 3 tests pass\nrulings: new\n+ Form: "plain"\nknown: 5a wrong\n[5a] It runs 2.4.\n## T2 Docs: all holds');
    expect([out.notes, out.t(1)]).toEqual([[], ['2 <Parser> "make the parser fast"', '9 <Gate> run it', '3 <Cut reads> src/a.ts:88, done under 1 s. Then run the whole suite again.', '5 known <Server> It runs 2.4. Its config is in /etc/x.conf here.', '10 x <Port> moved, 3 tests pass', '11 ruling <Form> "plain"']]);
  });

  it('ticks a step: it keeps its title, its text becomes what came of it, its wait ends', () => {
    const out = after('## T1 Log parser: 3 done\nx 3: merged as 4f2c, 41 tests pass\n- [x] 4 dropped');
    expect([out.notes, out.item(3), out.item(4)]).toEqual([[], '3 x <Cut reads> merged as 4f2c, 41 tests pass', '4 x <Ask format> dropped']);
    expect(after('## T1\nx 3 41 tests pass').item(3)).toBe('3 x <Cut reads> 41 tests pass');
    expect(after('## T1\nx 3a: cut').item(3)).toBe('3 x <Cut reads> cut');
    expect(after('## T1\nx 3, 4').t(1)?.filter((i) => / x /.test(i))).toEqual(['3 x <Cut reads> src/a.ts:88, done under 1 s. Then run the whole suite again.', '4 x <Ask format> keep or drop?']);
  });

  it('ticks a goal: it keeps his words, and its ticked steps leave, but for those this call wrote or another open goal needs', () => {
    const ticked = after('## T1\nx 3: ok').f;
    expect(after('## T1\nx 2: fast now, 0.8 s\n+ done Tag: v2', {}, ticked).t(1)).toEqual(['2 x <Parser> "make the parser fast" — fast now, 0.8 s', '4 <Ask format> keep or drop? @user', '5 known <Server> The server runs version 2.3 today. Its config is in /etc/x.conf here.', '9 x <Tag> v2']);
    const two = after('## T1\n+ goal Flag: "add a flag"', {}, ticked).f;
    expect(after('## T1\nx 2: fast', {}, two).item(3)).toBe('3 x <Cut reads> ok');
    expect(after('## T1\n[2] closed: fast').item(2)).toBe('2 x <Parser> "make the parser fast" — fast');
  });

  it('closes a thread into one line, and takes that line out', () => {
    const out = after('## T2 Docs: finished\nclosed: three pages live');
    expect([out.f.closed, out.f.threads.map((t) => t.id)]).toEqual([[{ id: 2, name: 'Docs', text: 'three pages live' }], [1]]);
    expect(after('## T2 Docs: three pages live\nclosed:').f.closed[0]?.text).toBe('three pages live');
    expect(after('## closed\nT2 Docs: four pages live', {}, out.f).f.closed).toEqual([{ id: 2, name: 'Docs', text: 'four pages live' }]);
    expect(after('## closed\n- T2', {}, out.f).f.closed).toEqual([]);
  });

  it('never gives a closed thread\'s number to a new one', () => {
    expect(after('## new Third\n+ goal G: g', {}, after('## T2\nclosed: done').f).f.threads.map((t) => t.id)).toEqual([1, 3]);
  });

  it('changes one sentence by its letter and leaves the rest, its line breaks too', () => {
    const held = after(`## T1\nknown:\n+ Parts: ${THREE}`).f;
    expect(after('## T1\n[9b] New second.\n- 9c\n[9] += And one more.', {}, held).item(9)).toBe('9 known <Parts> First part is long enough here.\nNew second. And one more.');
    expect(after('## T1\n[9a] Fresh: a new first. [9b] A new second.', {}, held).item(9)).toBe('9 known <Fresh> a new first.\nA new second. Delete /tmp/x when it is done.');
    expect(after('## T1\n[9b] += (seen)', {}, held).item(9)).toContain('too. (seen) Delete');
    expect(after('## T1\n- 9a, 9b [9c]', {}, held).item(9)).toBeUndefined();
    expect(after('## T1\n- 9f', {}, held).notes).toEqual(['[9f] is not a live item: skipped.']);
    expect(after('## T1\n- 9c\n[9] whole', {}, held).item(9)).toBe('9 known <Parts> whole');
  });

  it('reaches an item under another thread\'s heading, as numbers are one row', () => {
    expect(after('## T2 Docs\n[5b] Moved.').item(5)).toBe('5 known <Server> The server runs version 2.3 today. Moved.');
  });

  it('puts a step before or after another, with its plus or without, in a list or none', () => {
    const ids = (patch: string) => after(patch).f.threads[0]!.items.map((i) => `${i.id}${i.kind === 'todo' && !i.done ? '' : ` ${i.kind}`}`);
    expect(ids('## T1\ntodo:\nbefore 3: Gate: run it\n+ after 3: Next: this')).toEqual(['2 goal', '9', '3', '10', '4', '5 known']);
    expect(ids('## T1\n+ todo before 3: Gate\ndone:\n+ before 3: Second: run two')).toEqual(['2 goal', '9', '10', '3', '4', '5 known']);
    expect(after('## T1\ntodo:\n+ before 77: Gate')).toMatchObject({ notes: ['[77] is not a live step: added last.'] });
  });

  it('moves items into another thread, whole and under their numbers', () => {
    const out = after('## new Config\n+ goal Config: "one file"\n> 5, 3\n## orders\n> 4: he means always');
    expect([out.notes, out.t(1), out.t(3)?.slice(1).map((i) => i.slice(0, 9)), out.orders[1]]).toEqual([[], ['2 <Parser> "make the parser fast"'], ['5 known <', '3 <Cut re'], '4 order <Ask format> keep or drop? @user']);
  });

  it('keeps an open goal taken out as ticked, with what its heading says of it', () => {
    const kept = after('## T1\ngoals: 2 done and told; the rest holds\n- 2');
    expect([kept.notes, kept.item(2)]).toEqual([[], '2 x <Parser> "make the parser fast" — 2 done and told']);
    expect(after('## T1\ngoals:\n- 2').item(2)).toBeUndefined();
  });
  it('takes a range of numbers: moves of it what a thread holds, removes and ticks what stands where the line does', () => {
    const moved = after('## new All\n> 1-4, 7-8');
    expect([moved.notes, moved.t(3)?.map((i) => i.split(' ')[0]), moved.orders.length, moved.places.length]).toEqual([[], ['2', '3', '4', '7'], 1, 1]);
    const cut = after('## T1\ntodo:\n- 1-7: all answered');
    expect([cut.notes, cut.t(1)?.map((i) => i.split(' ')[0]), cut.t(2)?.length, cut.orders.length]).toEqual([[], ['2', '5'], 2, 1]);
    expect(after('## T1\nx 2-5: merged').t(1)?.map((i) => i.slice(0, 3))).toEqual(['2 <', '3 x', '4 x', '5 k']);
    expect(after('## T2\n- 3-4').notes).toEqual(['[3-4] is not a live item: skipped.']);
    expect(after('## T1\n- 3-5 files are left').item(3)).toBeDefined();
  });

  it('ends a step\'s wait when its last words are written anew without it', () => {
    expect(after('## T1\n[4] Ask format: drop it, he said').item(4)).toBe('4 <Ask format> drop it, he said');
    expect(after('## T1\n[4] += He is away.').item(4)).toBe('4 <Ask format> keep or drop? He is away. @user');
    expect(after('## T1\n[3] Cut reads: again (waits on Ex)').item(3)).toBe('3 <Cut reads> again @Ex');
  });

  it('keeps what stands in a line that only looks like a mark', () => {
    const before = after('').t(1);
    for (const words of ['- 41 tests pass', 'x86 build fails', 'xargs fails']) expect(after(`## T1\n${words}`)).toMatchObject({ notes: [`T1 "${words}" is not a change: skipped.`] });
    expect(after('## T1\n- 41 tests pass').t(1)).toEqual(before);
    expect(after('## T1\n+ known Ab: b\nx86 fails\n- a bullet').item(9)).toBe('9 known <Ab> b\nx86 fails\n- a bullet');
  });

  it('reads a reason behind removed numbers, and notes a number that is not held', () => {
    expect(after('## T1\n- 3, 4 (answered by him), 5').t(1)).toEqual(['2 <Parser> "make the parser fast"']);
    expect(after('## T1\n- 3: dropped, see 5').t(1)?.length).toBe(3);
    expect(after('## T1\n- 77\nx 78\n> 79').notes).toEqual(['[77] is not a live item: skipped.', '[78] is not a live item: skipped.', '[79] is not a live item: skipped.']);
  });

  it('loses no words written for a number that is not held', () => {
    expect(after('## T1\nknown:\n[77] Numbered by itself.\nx 78: built').t(1)?.slice(-2)).toEqual(['9 known Numbered by itself.', '10 x built']);
  });

  it('keeps places by their key, numbered, with or without a plus', () => {
    expect(after('## places: 8 gone\n- 8 (deleted)\nnew log: /tmp/b: c').places).toEqual(['9 new log: /tmp/b: c']);
    expect(after('## places:\n+ Old log: /tmp/b').places).toEqual(['8 old log: /tmp/b']);
    expect(after('## places\nDrafts (he said: good): /tmp/d').places[1]).toBe('9 Drafts (he said: good): /tmp/d');
    expect(after('## places\n- old log').places).toEqual([]);
    expect(after('## places\n[8] /tmp/c: d').places).toEqual(['8 old log: /tmp/c: d']);
  });

  it('notes an item already held, one of no list, and what stands under none', () => {
    expect(after('## T1\nknown:\n+ The server runs version 2.3 today. Its config is in /etc/x.conf here.').notes).toEqual(['Skipped: already [5].']);
    expect(after('## T1\n+ Odd: no kind')).toMatchObject({ notes: ['"+ Odd: no kind" is not under a list of its thread: added to known.'] });
    expect(after('hello\n## T1\nwords').notes).toEqual(['"hello" is not under a list: skipped.', 'T1 "words" is not a change: skipped.']);
    expect(after('## next\nFirst this,\nthen that').f.next).toBe('First this,\nthen that');
  });

  it('reads a kind\'s word inside a list as the item\'s own title', () => {
    expect(after('## T1\nknown:\n+ Goal: speed is what counts').item(9)).toBe('9 known <Goal> speed is what counts');
  });

  it('moves the round of an item only when it reads differently', () => {
    const f = { ...structuredClone(H), rounds: 4 };
    expect(itemsOf(after('## T1\n[5a] The server runs version 2.3 today.\n[3] += Now.', {}, f).f).filter((i) => i.round === 4).map((i) => i.id)).toEqual([3]);
  });
});

describe('the frontier as a call is shown it', () => {
  it('is written in the form a call\'s changes are read in', () => {
    const ticked = after('## T1\nx 3: ok\n## new Old\n+ goal G: g').f, text = letteredFrontier(after('## T3\nx 9: ok', {}, ticked).f);
    expect(text).toContain('[9] ✓ G: g — ok');
    expect(text.split('\n').slice(0, 8)).toEqual(['next: T1, cut reads', '## orders', '[1] No push: "never push without my word"', '## places', '[8] old log: /tmp/old.log', '## T1 Log parser', 'goals:', '[2] "make the parser fast"']);
    expect(text).toContain('[5a] The server runs version 2.3 today. [5b] Its config is in /etc/x.conf here.');
    const from = after('## T3\nx 9: ok', {}, ticked).f;
    expect(after(text, {}, from)).toMatchObject({ f: { ...from }, notes: [] });
  });

  it('gives a letter to each sentence, and none to one too short to stand alone', () => {
    expect(sentences(THREE).join('')).toBe(THREE);
    expect(sentences('Yes. No. It is a sentence of its own.')).toHaveLength(1);
    expect(sentences(Array.from({ length: 40 }, (_, i) => `Sentence number ${i} is here.`).join(' '))).toHaveLength(26);
  });
});

describe('a frontier from before threads', () => {
  const old = upgrade({ rounds: 3, lists: { goals: [{ id: 2, text: 'Ship it', title: 'Ship' }], remaining: [{ id: 3, text: 'Run the tests' }, { id: 7, text: 'Merge' }], blocked: [{ id: 3, text: 'Which name?' }], findings: [{ id: 3, text: 'It is slow' }] }, places: { log: '/tmp/a' } });

  it('reads the headings and the numbers a model still has of it', () => {
    const out = after('## remaining: 3 done\n- 3\n+ before 7: Gate\n## findings\n[3] It is fast\n## blocked\n- 3\n## decisions\n+ Name: pfm\n## goals: 2 open', { was: true }, old);
    expect([out.notes, out.t(1)]).toEqual([[], ['2 <Ship> Ship it', '7 Gate', '4 Merge', '6 known It is fast', '8 ruling <Name> pfm']]);
  });

  it('takes a range of the numbers a model still has of it', () => {
    expect(itemsOf(after('## remaining\n- 1-9', { was: true }, old).f).filter((i) => i.kind === 'todo' && !i.done && i.waits === undefined)).toEqual([]);
  });

  it('closes a goal the way it was closed then', () => {
    expect(after('## goals: 2 he called it finished\n- 2: merged', { was: true }, old).item(2)).toBe('2 x <Ship> Ship it — merged');
  });

  it('takes the numbers as they are now once the model was shown them', () => {
    expect(after('## remaining\n- 3', {}, old).t(1)).toEqual(['2 <Ship> Ship it', '4 Merge', '5 Which name? @user', '6 known It is slow'].filter((i) => !i.startsWith('3')));
  });
});

describe('a rewrite', () => {
  const rewrite = (patch: string, cut = false) => after(patch, { rewrite: true, cut });

  it('keeps of each part it writes items for those alone, an item sent word for word or by its number under that number', () => {
    const out = rewrite('## orders: all hold\n## T1 Log parser\ngoals:\n[2] Parser: "make the parser fast"\nknown:\n+ The server runs version 2.3 today. Its config is in /etc/x.conf here.\n+ New: fact\nnext: go');
    expect([out.rewrote, out.orders.length, out.t(1), out.t(2), out.f.next, out.places.length]).toEqual([true, 1, ['2 <Parser> "make the parser fast"', '5 known <Server> The server runs version 2.3 today. Its config is in /etc/x.conf here.', '9 known <New> fact'], undefined, 'go', 1]);
  });

  it('keeps a part it only mends or says holds, and empties one it says is none', () => {
    const out = rewrite('## orders: none\n## T1 Log parser\ngoals: 2 open\ntodo:\n+ Only: step\nknown: 5a changed\n[5a] It runs 2.4.\n## T2 Docs: all holds\nnext: go');
    expect([out.orders, out.t(1)?.map((i) => i.split(' ')[0]), out.t(2)?.length]).toEqual([[], ['2', '9', '5'], 2]);
  });

  it('keeps what a call cut off never reached', () => {
    const out = rewrite('## orders\n+ Only: this\n## T1 Log parser\ntodo:\n+ Only: step', true);
    expect([out.orders, out.t(1)?.map((i) => i.split(' ')[0]).sort(), out.t(2)?.length, out.f.next]).toEqual([['9 order <Only> this'], ['10', '2', '5'], 2, 'T1, cut reads']);
  });

  it('that holds no item changes only what its lines say', () => {
    const out = rewrite('## T1\n- 4');
    expect([out.rewrote, out.t(1)?.length, out.t(2)?.length, out.f.next, out.notes]).toEqual([false, 3, 2, 'T1, cut reads', ['rewrite held no item: your frontier stays, changed only as the lines here say.']]);
  });
});
