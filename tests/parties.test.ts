import { describe, expect, it } from 'vitest';
import { compactsFrom } from '../plugins/handoff-compaction/src/nudge.ts';
import { heldShown, Parties, type StoredFrontier } from '../plugins/handoff-compaction/src/parties.ts';
import { PartyFiles } from '../plugins/handoff-compaction/src/disk.ts';
import { held as heldBy } from './fakes/held.ts';
import { emptyHeld } from '../plugins/handoff-compaction/src/lists.ts';

const LANDING = { kind: 'frontier' as const, label: 'main', before: 70_000, chars: 10, facts: 1, kept: 0, dropped: 0 };
const frontier = (toolUseId: string, storedAtTokens = 41_200, compacts = true): Omit<StoredFrontier, 'seq'> => ({
  loadFiles: [],
  toolUseId,
  storedAtTokens,
  since: 0,
  compacts,
});

describe('Parties state', () => {
  it('creates a party on first touch with the defaults', () => {
    const parties = new Parties();
    expect(parties.get('main')).toMatchObject({ key: 'main', label: 'main', absorbNext: false, nudges: 0, installs: 0 });
    expect(parties.get('main').stored).toBeUndefined();
    expect(parties.get('main').reading).toBeUndefined();
    expect(parties.get('agent:a1').label).toBe('agent:a1');
  });

  it('describe sets the label and model, leaving the rest', () => {
    const parties = new Parties();
    parties.read('agent:a1', 12_000);
    parties.describe('agent:a1', { label: 'general-purpose a1b2c3', model: 'sonnet' });
    expect(parties.get('agent:a1')).toMatchObject({ label: 'general-purpose a1b2c3', model: 'sonnet', reading: 12_000 });
  });

  it('keeps each party separate', () => {
    const parties = new Parties();
    parties.read('main', 60_000);
    parties.read('agent:a1', 10_000);
    expect(parties.get('main').reading).toBe(60_000);
    expect(parties.get('agent:a1').reading).toBe(10_000);
  });

  it("keeps a managed party's first reading of the session through its installs, and takes none once its floor came from its file (a reloaded plugin) or for a party not managed, whose floor no file keeps", () => {
    const parties = new Parties();
    for (const [key, judged] of [['main', 'managed'], ['agent:a1', 'managed'], ['agent:a2', 'ignored'], ['agent:a3', 'unknown']] as const) parties.get(key).judged = judged;
    parties.read('main', 32_000);
    parties.installed('main');
    parties.read('main', 30_000);
    parties.get('agent:a1').held = { ...emptyHeld(), floor: 31_000 };
    for (const key of ['agent:a1', 'agent:a2', 'agent:a3']) parties.read(key, 90_000);
    expect(['main', 'agent:a1', 'agent:a2', 'agent:a3'].map((key) => parties.get(key).first)).toEqual([32_000, undefined, undefined, undefined]);
  });
});

describe('ignored and windowUnknown (Ignored models)', () => {
  const ignore = ['haiku'];

  it("names the list entry a party's model matches, once a step named the model", () => {
    const parties = new Parties();
    expect(parties.ignored('agent:a1', ignore)).toBeUndefined(); // model not known yet
    parties.describe('agent:a1', { model: 'claude-haiku-4-5-20251001' });
    expect(parties.ignored('agent:a1', ignore)).toBe('haiku');
    expect(parties.ignored('agent:a1', [])).toBeUndefined();
    parties.describe('main', { model: 'claude-haiku-5-5' });
    expect(parties.ignored('main', ignore)).toBe('haiku');
    parties.describe('agent:a1', { model: 'claude-sonnet-5-5' });
    expect(parties.ignored('agent:a1', ignore)).toBeUndefined();
  });

  it("knows main's max context only once it is set or main's window was read, and a sub-agent's always", () => {
    const parties = new Parties();
    expect(parties.windowUnknown('main', false)).toBe(true);
    expect(parties.windowUnknown('main', true)).toBe(false);
    expect(parties.windowUnknown('agent:a1', false)).toBe(false); // the sub-agent max context, never main's window
    parties.describe('agent:a1', { model: 'claude-haiku-4-5' });
    expect(parties.windowUnknown('agent:a1', false)).toBe(false);
  });
});

describe('store and takeStored', () => {
  it('stores a frontier with a rising seq and returns the one it replaced', () => {
    const parties = new Parties();
    expect(parties.store('main', frontier('t1', 30_500))).toBeUndefined();
    expect(parties.get('main').stored).toMatchObject({ toolUseId: 't1', storedAtTokens: 30_500, seq: 1 });
    const replaced = parties.store('main', frontier('t2'));
    expect(replaced).toMatchObject({ toolUseId: 't1', storedAtTokens: 30_500 });
    expect(parties.get('main').stored).toMatchObject({ toolUseId: 't2', seq: 2 });
  });

  it('takeStored hands it back once and clears it', () => {
    const parties = new Parties();
    parties.store('agent:a1', frontier('t1'));
    expect(parties.takeStored('agent:a1')?.toolUseId).toBe('t1');
    expect(parties.takeStored('agent:a1')).toBeUndefined();
    expect(parties.get('agent:a1').stored).toBeUndefined();
  });

  it('takeStored on a party never seen is undefined and creates none', () => {
    const parties = new Parties();
    expect(parties.takeStored('agent:nope')).toBeUndefined();
  });
});

describe('nudgeDue (R30)', () => {
  it('is true at the first reading asked for, then each time the context has grown by every past the last nudge', () => {
    const parties = new Parties();
    expect([158_000, 177_999, 178_000, 178_001].map((tokens) => parties.nudgeDue('main', tokens, 20_000))).toEqual([true, false, true, false]);
    expect(parties.get('main')).toMatchObject({ nudges: 2, nudgedAt: 178_000 }); // the delivered ones only
  });

  it('ends the one ask a stored call waits for, and touches no party that stored nothing', () => {
    const parties = new Parties();
    parties.waited('main');
    expect(parties.get('main').stored).toBeUndefined();
    parties.store('main', { ...frontier('t1'), waits: true });
    expect(parties.get('main').stored).toMatchObject({ toolUseId: 't1', compacts: true, waits: true });
    parties.waited('main');
    expect(parties.get('main').stored).toMatchObject({ toolUseId: 't1', compacts: true, waits: false });
  });

  it('owes nothing while a frontier waits to install, nor between an install and the next reading', () => {
    const parties = new Parties();
    parties.store('main', frontier('t1'));
    expect(parties.nudgeDue('main', 60_000, 10_000)).toBe(false);
    parties.store('main', frontier('t2', 41_200, false)); // a call that compacts nothing waits for no install
    expect(parties.nudgeDue('main', 60_000, 10_000)).toBe(true);
    parties.installed('main');
    expect(parties.nudgeDue('main', 90_000, 10_000)).toBe(false);
    parties.read('main', 30_000);
    expect(parties.nudgeDue('main', 61_000, 10_000)).toBe(true); // counted from the install, not from the last nudge before it
  });

  it('keeps each party\'s nudges apart, and a held ask owes no extra one', () => {
    const parties = new Parties();
    expect([parties.nudgeDue('main', 60_000, 10_000), parties.nudgeDue('agent:a1', 60_000, 10_000)]).toEqual([true, true]);
    parties.asked('main', 'skip');
    expect([69_999, 70_000].map((tokens) => parties.nudgeDue('main', tokens, 10_000))).toEqual([false, true]);
  });
});

describe('asked, answered and reactive (D8)', () => {
  it('is reactive after a skip until a step completes', () => {
    const parties = new Parties();
    expect(parties.reactive('main')).toBe(false);
    parties.asked('main', 'skip');
    expect(parties.get('main').lastDecision).toBe('skip');
    expect(parties.reactive('main')).toBe(true);
    parties.answered('main');
    expect(parties.reactive('main')).toBe(false);
  });

  it('is cleared by a reading, which only a completed step brings', () => {
    const parties = new Parties();
    parties.asked('agent:a1', 'skip');
    parties.read('agent:a1', 68_000);
    expect(parties.reactive('agent:a1')).toBe(false);
  });

  it('is not reactive when the previous ask was not a skip', () => {
    const parties = new Parties();
    parties.asked('main', 'install');
    expect(parties.reactive('main')).toBe(false);
    parties.asked('main', 'skip');
    parties.asked('main', 'mechanical');
    expect(parties.reactive('main')).toBe(false);
  });

  it('is reactive for the second skip in a row only if no step completed between them', () => {
    const parties = new Parties();
    parties.asked('main', 'skip');
    parties.answered('main');
    parties.asked('main', 'skip');
    expect(parties.reactive('main')).toBe(true);
  });

  it('is cleared by a new turn, so an ask after an idle gap is not a request too long', () => {
    const parties = new Parties();
    parties.asked('main', 'skip');
    parties.newTurn('main');
    expect(parties.reactive('main')).toBe(false);
    parties.asked('main', 'skip');
    expect(parties.reactive('main')).toBe(true); // a second skip inside the new turn, no step between
  });
});

describe('compacts: a call compacts only from where the party\'s nudges start', () => {
  const justWoken = (key = 'main') => { const parties = new Parties(); parties.installed(key); return parties; };
  it.each([
    ['a party with no marks, its window unknown or its model ignored, is not judged', justWoken(), 'main', undefined, undefined, false, true],
    ['a party with no reading yet, a process just started, is not judged', new Parties(), 'main', undefined, 100_000, false, true],
    ['a woken party with no reading since has grown nothing', justWoken(), 'main', undefined, 100_000, false, false],
    ['a party one token under its point', new Parties(), 'main', 99_999, 100_000, false, false],
    ['a party at its point', new Parties(), 'main', 100_000, 100_000, false, true],
    ['a sub-agent of a type the host names, under its point', new Parties(), 'agent:a1', 60_000, 200_000, true, true],
    ['a sub-agent of such a type, woken with no reading since, has grown nothing', justWoken('agent:a1'), 'agent:a1', undefined, 200_000, true, false],
  ] as const)('%s', (_name, parties, key, tokens, from, always, want) => {
    expect(parties.compacts(key, tokens, from, always)).toBe(want);
  });
});

describe('frontierAt', () => {
  it('is the time of the latest frontier call or install, each replacing the one before, and a restart keeps it', () => {
    const parties = new Parties();
    expect(parties.get('main').frontierAt).toBeUndefined();
    parties.store('main', { ...frontier('t1'), at: 1_000 });
    expect(parties.get('main').frontierAt).toBe(1_000);
    parties.store('main', { ...frontier('t2'), at: 2_000 });
    parties.installed('main', undefined, 3_000);
    expect(parties.get('main').frontierAt).toBe(3_000);
    parties.store('main', { ...frontier('t3'), at: 4_000 });
    const restarted = new Parties();
    restarted.restoreKept('main', parties.kept('main', (row) => row)!, () => 0);
    expect(restarted.get('main').frontierAt).toBe(4_000);
  });

  it('promptsShownAt is the time a notice last showed the prompts: a restart keeps it, and the next frontier call or install clears it', () => {
    const parties = new Parties();
    parties.store('main', { ...frontier('t1'), at: 1_000 });
    parties.get('main').promptsShownAt = 1_500;
    const restarted = new Parties();
    restarted.restoreKept('main', parties.kept('main', (row) => row)!, () => 0);
    expect(restarted.get('main').promptsShownAt).toBe(1_500);
    restarted.store('main', { ...frontier('t2'), at: 2_000 });
    expect(restarted.get('main').promptsShownAt).toBeUndefined();
    restarted.get('main').promptsShownAt = 2_500;
    restarted.installed('main', undefined, 3_000);
    expect(restarted.get('main').promptsShownAt).toBeUndefined();
  });
});

describe('installed', () => {
  it('counts one more round for a party holding an item, its count due in its file, and none for a party holding no item', () => {
    const parties = new Parties(), files = new PartyFiles('/r'), held = heldBy('## T1 P\ndone:\n+ a');
    Object.assign(parties.get('main'), { held, files });
    parties.get('agent:a1').held = emptyHeld();
    parties.installed('main'), parties.installed('main'), parties.installed('agent:a1');
    expect([parties.get('main').held?.rounds, [...files.dirty], parties.get('agent:a1').held?.rounds]).toEqual([2, ['rounds'], 0]);
  });

  it('clears the frontier, the nudges and the reading, counts the install and holds the landing', () => {
    const parties = new Parties();
    parties.read('main', 70_000);
    parties.nudgeDue('main', 70_000, 10_000);
    parties.asked('main', 'skip');
    parties.store('main', frontier('t1'));
    expect(parties.installed('main', LANDING)).toBeUndefined();
    expect(parties.get('main')).toMatchObject({ nudges: 0, absorbNext: true, installs: 1, lastDecision: 'install', landing: LANDING });
    expect(parties.get('main').reading).toBeUndefined(); // no estimate stands in for a reading
    expect(parties.get('main').stored).toBeUndefined();
    expect(parties.reactive('main')).toBe(false);
    parties.read('main', 25_000);
    expect(parties.nudgeDue('main', 60_000, 10_000)).toBe(true);
    expect(parties.get('main').nudges).toBe(1); // counted from the install
  });

  it('hands the landing to the first reading after the install, once, and an unread one to its end or to the next install', () => {
    const parties = new Parties();
    parties.installed('main', LANDING);
    expect(parties.read('main', 30_000)).toEqual(LANDING);
    expect(parties.read('main', 31_000)).toBeUndefined();
    parties.installed('main', LANDING);
    const second = { ...LANDING, before: 31_000 };
    expect(parties.installed('main', second)).toEqual(LANDING);
    parties.installed('agent:a1', LANDING);
    expect(parties.takeLanding('agent:a1')).toEqual(LANDING);
    expect(parties.takeLanding('agent:a1')).toBeUndefined();
    expect(parties.takeLanding('agent:never')).toBeUndefined();
    parties.installed('agent:a2', LANDING);
    expect(parties.takeLandings()).toEqual([['main', second], ['agent:a2', LANDING]]);
    expect(parties.takeLandings()).toEqual([]);
  });
});

describe('forget', () => {
  it('starts the party over as if never seen', () => {
    const parties = new Parties();
    parties.describe('agent:a1', { label: 'x', model: 'claude-opus-5-5' });
    parties.read('agent:a1', 5_000);
    parties.store('agent:a1', frontier('t1'));
    parties.forget('agent:a1');
    expect(parties.get('agent:a1')).toMatchObject({ label: 'agent:a1', installs: 0 });
    expect(parties.get('agent:a1').model).toBeUndefined();
    expect(parties.get('agent:a1').stored).toBeUndefined();
    expect(parties.get('agent:a1').reading).toBeUndefined();
  });
});

describe('Parties ignore judgement', () => {
  const read = { mainKnown: true, ignore: ['haiku'] };

  it("judges main unknown until its window is read, then managed, or ignored once its model is on the list", () => {
    const parties = new Parties();
    expect(parties.judgement('main', { ...read, mainKnown: false })).toBe('unknown');
    expect(parties.judgement('main', read)).toBe('unknown'); // no step has named its model yet, as for a sub-agent
    parties.describe('main', { model: 'claude-sonnet-5-5' });
    expect(parties.judgement('main', read)).toBe('managed');
    expect(parties.judgement('main', { ...read, mainKnown: false })).toBe('unknown');
    parties.describe('main', { model: 'claude-haiku-4-5' });
    expect(parties.judgement('main', read)).toBe('ignored');
    expect(parties.judgement('main', { ...read, mainKnown: false })).toBe('ignored'); // the list needs no window
  });

  it('judges a sub-agent unknown until a step names its model, then managed or ignored, whether or not main is known', () => {
    const parties = new Parties();
    expect(parties.judgement('agent:a1', { ...read, mainKnown: false })).toBe('unknown');
    expect(parties.judgement('agent:a1', read)).toBe('unknown');
    parties.describe('agent:a1', { model: 'claude-haiku-4-5' });
    expect(parties.judgement('agent:a1', read)).toBe('ignored');
    expect(parties.judgement('agent:a1', { ...read, ignore: [] })).toBe('managed');
    parties.describe('agent:a1', { model: 'claude-sonnet-5-5' });
    expect(parties.judgement('agent:a1', read)).toBe('managed');
  });

  it('returns the ignore row once per judgement, with the entry matched, and again only when it changes', () => {
    const parties = new Parties();
    parties.describe('agent:a1', { label: 'collector a1b2c3' });
    expect(parties.judged('agent:a1', read)).toEqual({ event: 'ignore', party: 'agent:a1', label: 'collector a1b2c3', model: null, judged: 'unknown', matched: null });
    expect(parties.judged('agent:a1', read)).toBeUndefined();
    parties.describe('agent:a1', { model: 'claude-haiku-5-5' });
    expect(parties.judged('agent:a1', read)).toEqual({ event: 'ignore', party: 'agent:a1', label: 'collector a1b2c3', model: 'claude-haiku-5-5', judged: 'ignored', matched: 'haiku' });
    expect(parties.judged('agent:a1', read)).toBeUndefined();
    parties.describe('agent:a1', { model: 'claude-haiku-4-5' });
    expect(parties.judged('agent:a1', read)).toBeUndefined(); // the model changed, the judgement did not
    parties.describe('agent:a1', { model: 'claude-sonnet-5-5' });
    expect(parties.judged('agent:a1', read)).toMatchObject({ judged: 'managed', matched: null });
    expect(parties.judged('agent:a1', read)).toBeUndefined();
  });

  it("returns a sub-agent's window row once a step has named its model, and again only when its max context, its source or the reason it is unknown changes", () => {
    const parties = new Parties();
    parties.describe('agent:a1', { label: 'collector a1b2c3' });
    const fallback = { maxContext: 200_000, source: 'fallback' as const, unknown: 'the Models API answered 529' };
    expect(parties.windowed('agent:a1', fallback, 160_000)).toBeUndefined(); // no step has named its model
    parties.describe('agent:a1', { model: 'claude-sonnet-5-5' });
    expect(parties.windowed('agent:a1', fallback, 160_000)).toEqual({ event: 'window', party: 'agent:a1', label: 'collector a1b2c3', model: 'claude-sonnet-5-5', maxContext: 200_000, source: 'fallback', ceiling: 160_000, unknown: 'the Models API answered 529' });
    expect(parties.windowed('agent:a1', fallback, 160_000)).toBeUndefined();
    expect(parties.windowed('agent:a1', { ...fallback, unknown: 'the Models API answered 500' }, 160_000)).toEqual({ event: 'window', party: 'agent:a1', label: 'collector a1b2c3', model: 'claude-sonnet-5-5', maxContext: 200_000, source: 'fallback', ceiling: 160_000, unknown: 'the Models API answered 500' });
    const listed = { maxContext: 1_000_000, source: 'models-api' as const };
    expect(parties.windowed('agent:a1', listed, 800_000)).toEqual({ event: 'window', party: 'agent:a1', label: 'collector a1b2c3', model: 'claude-sonnet-5-5', maxContext: 1_000_000, source: 'models-api', ceiling: 800_000 });
    expect(parties.windowed('agent:a1', listed, 800_000)).toBeUndefined();
    expect(parties.windowed('agent:a1', { maxContext: 1_000_000, source: 'main' }, 800_000)).toEqual({ event: 'window', party: 'agent:a1', label: 'collector a1b2c3', model: 'claude-sonnet-5-5', maxContext: 1_000_000, source: 'main', ceiling: 800_000 });
  });

  it('a party that starts over is judged afresh', () => {
    const parties = new Parties();
    parties.describe('main', { model: 'claude-sonnet-5-5' });
    expect(parties.judged('main', read)?.judged).toBe('managed');
    parties.forget('main');
    expect(parties.judged('main', read)?.judged).toBe('unknown');
  });

  it('keeps a known model when a step names none: no judgement falls back to unknown', () => {
    const parties = new Parties();
    parties.describe('agent:a1', { model: 'claude-sonnet-5-5' });
    expect(parties.judged('agent:a1', read)?.judged).toBe('managed');
    parties.describe('agent:a1', { model: undefined });
    expect(parties.get('agent:a1').model).toBe('claude-sonnet-5-5');
    expect(parties.judged('agent:a1', read)).toBeUndefined();
  });

  it('takes back the judgement and model a restart kept, so an unchanged judgement writes no row', () => {
    const before = new Parties();
    before.describe('main', { model: 'claude-sonnet-5-5' });
    before.judged('main', read);
    const kept = before.kept('main', (row) => row)!, parties = new Parties();
    parties.restoreKept('main', { lasting: { judged: 'junk' } }, () => 0);
    expect(parties.get('main').judged).toBeUndefined();
    parties.restoreKept('main', kept, () => 0);
    expect(parties.get('main')).toMatchObject({ judged: 'managed', model: 'claude-sonnet-5-5' });
    expect(parties.judged('main', read)).toBeUndefined();
    parties.describe('agent:a1', { model: 'claude-haiku-4-5' });
    parties.restoreKept('agent:a1', kept, () => 0);
    expect(parties.get('agent:a1').model).toBe('claude-haiku-4-5'); // a model named in this process wins
  });
});

describe('the ratio base (window.ts charsPerToken)', () => {
  it('ends at every compaction of the party, installed or left to Claude Code, and at an unseen one; a skip keeps it', () => {
    const parties = new Parties();
    const base = { chars: 12_000, tokens: 44_800 };
    parties.read('agent:a1', 44_800);
    parties.rebase('agent:a1', base);
    parties.asked('agent:a1', 'skip');
    expect(parties.get('agent:a1').base).toEqual(base);
    parties.installed('agent:a1');
    expect(parties.get('agent:a1').base).toBeUndefined();
    for (const decision of ['native', 'pass'] as const) {
      parties.rebase('agent:a1', base);
      parties.asked('agent:a1', decision);
      expect(parties.get('agent:a1').base, decision).toBeUndefined();
    }
    parties.rebase('agent:a1', base);
    parties.rebase('agent:a1', undefined);
    expect(parties.get('agent:a1').base).toBeUndefined();
  });

  it("takes a smaller reading as the size a compaction left, seen or not, and arms it from Claude Code's summary only once it stood", () => {
    const parties = new Parties(), left = () => parties.get('main').compactedAt;
    parties.read('main', 30_000);
    parties.asked('main', 'native');
    expect(left()).toBeUndefined();
    parties.compacted('main');
    expect(left()).toBe('next');
    for (const [reading, want] of [[70_000, 70_000], [90_000, 70_000], [45_000, 45_000]] as const) expect((parties.read('main', reading), left()), `read ${reading}`).toBe(want);
    parties.get('main').floorSaid = true;
    parties.read('main', 20_000);
    expect([left(), parties.get('main').floorSaid]).toEqual([20_000, undefined]);
  });

  it('gives a party forgotten meanwhile no state', () => {
    const parties = new Parties();
    parties.rebase('agent:gone', { chars: 1, tokens: 1 });
    expect(parties.takeLandings()).toEqual([]);
    expect(parties.get('agent:gone').base).toBeUndefined();
  });
});

describe('the floor a party\'s nudges are timed from', () => {
  it('is its first reading ever, kept as it grows, replaced by any reading below it, and after an install the larger of its first two readings, each change due in its file', () => {
    const parties = new Parties(), files = new PartyFiles('/h/.local/state/handoff-compaction/proj/s1');
    parties.get('main').files = files;
    const floorAt = (tokens: number) => (files.dirty.clear(), parties.read('main', tokens), [parties.get('main').held?.floor, [...files.dirty]]);
    expect(floorAt(42_000)).toEqual([42_000, ['floor']]);
    expect(floorAt(90_000)).toEqual([42_000, []]);
    expect(floorAt(41_999)).toEqual([41_999, ['floor']]);
    const main = parties.get('main');
    parties.installed('main');
    expect([floorAt(58_000), main.held?.settling, main.wokeAt]).toEqual([[58_000, ['floor']], true, 58_000]);
    expect([floorAt(85_000), main.held?.settling, main.wokeAt]).toEqual([[85_000, ['floor']], undefined, 85_000]); // the second request carries what Claude Code sends back after a compaction
    expect([floorAt(86_000), main.wokeAt]).toEqual([[85_000, []], 85_000]); // the third reading settles nothing
    parties.installed('main');
    floorAt(58_000);
    expect([floorAt(57_000), main.held?.settling, main.wokeAt]).toEqual([[58_000, ['floor']], undefined, 58_000]); // a lower second reading keeps the first, and the settled floor is due in its file
  });
});

describe('heldShown: the file of what left the frontier', () => {
  it('is named once something left it, and not before', () => {
    const files = new PartyFiles('/p');
    expect(heldShown({ held: emptyHeld(), files }).storage).not.toHaveProperty('left');
    files.changed('frontier', [{ id: 1, at: 'T1 known', text: 'old', left: 'removed' }]);
    expect(heldShown({ held: emptyHeld(), files }).storage?.left).toBe('/p/history/items.jsonl');
  });
});

describe('heldShown: a long finished step', () => {
  const text = `Wired and tried in both engines. ${'It logs each call to /tmp/hook.log. '.repeat(8)}`.trim();
  const held = { ...emptyHeld(), threads: [{ id: 1, name: 'Hook', items: [{ id: 1, kind: 'todo' as const, done: true as const, text, round: 0 }] }] };
  it('is shown cut with the file of its rest, and whole for a party without files', () => {
    const shown = heldShown({ held, files: new PartyFiles('/p') });
    expect([shown.rest, shown.frontier.includes('/tmp/hook.log'), shown.frontier.includes('[1] Wired and tried in both engines. …') || shown.frontier]).toEqual(['/p/history/items.jsonl', false, true]);
    expect([heldShown({ held }).rest, heldShown({ held }).frontier.includes(text)]).toEqual([undefined, true]);
  });
});

describe('heldShown: a step that waits on an agent or the user', () => {
  const agent = (id: string, status: string, name?: string) => ({ id, type: 'flights:foreman', status, description: 'build', ...(name !== undefined ? { name } : {}) });
  const held = heldBy('## T1 P\n+ todo step 1 (waits on a1)\n+ todo step 2 (waits on builder)\n+ todo step 3 (waits on a9)\n+ todo step 4 (waits on user)\n+ todo step 5\n+ goal ship it');
  const steps = (frontier: string) => frontier.split('\n').filter((l) => l.startsWith('[') && l.includes(' step ')).join('\n');

  it('prints beside each step the live state of the agent it names, by id or name, gone once the list lacks it, and the user', () => {
    expect(steps(heldShown({ held }, [agent('a1', 'running'), agent('b2', 'completed', 'Builder')]).frontier)).toBe([
      '[1] step 1 (waits on a1: running)', '[2] step 2 (waits on builder: completed)', '[3] step 3 (waits on a9: gone, not in the agent list)', '[4] step 4 (waiting on the user)', '[5] step 5',
    ].join('\n'));
  });

  it('says the state is unknown when the agent list could not be read, and shows the waits alone on a wake that lists no agents', () => {
    expect(steps(heldShown({ held }, { error: 'list failed' }).frontier)).toBe([
      '[1] step 1 (waits on a1: state unknown, the agent list could not be read)', '[2] step 2 (waits on builder: state unknown, the agent list could not be read)',
      '[3] step 3 (waits on a9: state unknown, the agent list could not be read)', '[4] step 4 (waiting on the user)', '[5] step 5',
    ].join('\n'));
    expect(steps(heldShown({ held }).frontier)).toBe('[1] step 1 (waits on a1)\n[2] step 2 (waits on builder)\n[3] step 3 (waits on a9)\n[4] step 4 (waiting on the user)\n[5] step 5');
  });
});

describe('the floor a mechanical wake measured stands in for an inflated one', () => {
  const marks = { start: 30_000, every: 10_000, ceiling: 120_000 };
  const woken = (parties: Parties, before: number, after: number) => {
    parties.installed('main', { kind: 'mechanical', label: 'main', ceiling: 120_000, before }, 1);
    parties.read('main', after), parties.read('main', after);
  };
  it.each<[string, (p: Parties) => void, number]>([
    ['the lean floor, and one step above it', () => {}, 55_000],
    ['no lean floor after a model change: the plain nudge start', (p) => p.describe('main', { model: 'claude-opus-5-5' }), 30_000],
    ['no lean floor after the fixed context changed: the plain nudge start', (p) => p.fixedNow('main', 25_000), 30_000],
    ['the floor itself once Claude Code compacted it', (p) => (p.asked('main', 'native'), p.read('main', 90_000)), 100_000],
    ['the floor itself once a reading fell below it', (p) => p.read('main', 80_000), 95_000],
  ])('%s', (_name, after, want) => {
    const parties = new Parties();
    parties.describe('main', { model: 'claude-sonnet-5-5' });
    parties.fixedNow('main', 20_000);
    parties.read('main', 100_000);
    woken(parties, 100_000, 40_000); // below what it replaced: lean
    woken(parties, 40_000, 90_000); // above it: inflated
    after(parties);
    expect(compactsFrom(parties.get('main'), marks, 90_000)).toBe(want);
  });
});

describe('a loop that was not offered handoff_compaction', () => {
  const judged = (key: string, facts: { listed?: true; offered?: true; spawned?: true; requests?: number }) => {
    const parties = new Parties();
    Object.assign(parties.get(key), { model: 'claude-sonnet-5-6', requests: 1, ...facts });
    return [parties.ignored(key, ['haiku']), parties.judgement(key, { mainKnown: true, ignore: ['haiku'] })];
  };
  const LEFT = ['no handoff_compaction tool', 'ignored'], KEPT_ON = [undefined, 'managed'];

  it.each<[string, string, Parameters<typeof judged>[1], unknown[]]>([
    ['a sub-agent spawned here whose tools were listed without it', 'agent:a1', { spawned: true, listed: true }, LEFT],
    ['main, listed look_back and never handoff_compaction', 'main', { listed: true }, LEFT],
    ['a sub-agent that was offered it', 'agent:a1', { spawned: true, listed: true, offered: true }, KEPT_ON],
    ['a fork or resumed run, never seen spawned here', 'agent:a1', { listed: true }, KEPT_ON],
    ['a sub-agent no list was asked for', 'agent:a1', { spawned: true }, KEPT_ON],
    ['a sub-agent with no request answered yet, its list perhaps unfinished', 'agent:a1', { spawned: true, listed: true, requests: 0 }, KEPT_ON],
  ])('%s', (_name, key, facts, want) => {
    expect(judged(key, facts)).toEqual(want);
  });

  it('keeps what it heard across a restart', () => {
    const parties = new Parties(), restarted = new Parties();
    Object.assign(parties.get('agent:a1'), { model: 'claude-sonnet-5-6', requests: 1, spawned: true, listed: true });
    restarted.restoreKept('agent:a1', parties.kept('agent:a1', (row) => row)!, () => 0);
    expect(restarted.ignored('agent:a1', [])).toBe('no handoff_compaction tool');
  });
});
