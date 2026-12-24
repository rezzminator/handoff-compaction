// Main's model switch (model-switch.ts): each decision as a table row; the adapter's turn.step hook is model-switch-hook.test.ts.
import { describe, expect, it } from 'vitest';
import { switchAnswered, switchAsk, switchAtStake, switchCompacted, switchCompacts, switchFollow, switchFollowed, switchForkModel, switchMissed, switchOn, switchPassed, switchPicked, switchRead, switchStep, switchUnrestored, switchWakeLine, switchIdentity, type ModelSwitch, type SwitchCall, type SwitchFollow } from '../plugins/handoff-compaction/src/model-switch.ts';
import { level, rows } from './fakes/session.ts';

import { SONNET, OPUS, row, agentRow, active, ANSWERED, NOT_FOUND, EMPTY, TIMED_OUT, REFUSED } from './fakes/model-switch.ts';

describe('switchAsk: what a call carrying model does', () => {
  const answered = { ms: 640, result: ANSWERED };
  it.each<[string, ModelSwitch | undefined, SwitchCall, ModelSwitch | undefined, boolean, string, unknown[], unknown]>([
    ['a sub-agent\'s name its trial answered is active at once, its rows naming it', undefined, { party: 'agent:a1', asked: 'opus', given: SONNET, tried: answered }, { active: { model: 'opus', from: SONNET } }, true, 'model opus: you continue on it from your next request.', [agentRow('tried', { asked: 'opus', outcome: 'answered', ms: 640 })], { text: `agent a1 switches to opus from its next request; Claude Code's header and /model still show ${SONNET}.`, level: 'info', row: agentRow('begin', { asked: 'opus', from: SONNET, was: null }) }],
    ['a sub-agent\'s name begun over its own switch that took records the model answering it as was', { active: { model: 'opus', from: SONNET, took: true, answered: OPUS } }, { party: 'agent:a1', asked: 'fable', given: SONNET, tried: answered }, { active: { model: 'fable', from: SONNET, was: OPUS } }, true, 'model fable: you continue on it from your next request.', [agentRow('tried', { asked: 'fable', outcome: 'answered', ms: 640 })], { text: `agent a1 switches to fable from its next request; Claude Code's header and /model still show ${SONNET}.`, level: 'info', row: agentRow('begin', { asked: 'fable', from: SONNET, was: OPUS }) }],
    ['a sub-agent\'s name begun over a switch that took with no answered records its asked model as was', { active: { model: 'opus', from: SONNET, took: true } }, { party: 'agent:a1', asked: 'fable', given: SONNET, tried: answered }, { active: { model: 'fable', from: SONNET, was: 'opus' } }, true, 'model fable: you continue on it from your next request.', [agentRow('tried', { asked: 'fable', outcome: 'answered', ms: 640 })], { text: `agent a1 switches to fable from its next request; Claude Code's header and /model still show ${SONNET}.`, level: 'info', row: agentRow('begin', { asked: 'fable', from: SONNET, was: 'opus' }) }],
    ['a sub-agent\'s name begun over a switch that never took records no was', active, { party: 'agent:a1', asked: 'fable', given: SONNET, tried: answered }, { active: { model: 'fable', from: SONNET } }, true, 'model fable: you continue on it from your next request.', [agentRow('tried', { asked: 'fable', outcome: 'answered', ms: 640 })], { text: `agent a1 switches to fable from its next request; Claude Code's header and /model still show ${SONNET}.`, level: 'info', row: agentRow('begin', { asked: 'fable', from: SONNET, was: null }) }],
    ['a sub-agent\'s name replaces its own pending switch and keeps its forks', { pending: { model: 'haiku', from: SONNET }, forks: { f1: { model: 'opus', from: SONNET } } }, { party: 'agent:a1', asked: 'opus', given: SONNET, tried: answered }, { active: { model: 'opus', from: SONNET }, forks: { f1: { model: 'opus', from: SONNET } } }, true, 'model opus: you continue on it from your next request.', [agentRow('tried', { asked: 'opus', outcome: 'answered', ms: 640 })], { text: `agent a1 switches to opus from its next request; Claude Code's header and /model still show ${SONNET}.`, level: 'info', row: agentRow('begin', { asked: 'opus', from: SONNET, was: null }) }],
    ['a sub-agent before any request is read waits for its compaction', undefined, { party: 'agent:a1', asked: 'opus', tried: answered }, { pending: { model: 'opus' } }, true, 'model opus: you continue on it from the first request after this compaction.', [agentRow('tried', { asked: 'opus', outcome: 'answered', ms: 640 }), agentRow('pending', { asked: 'opus', from: null })], undefined],
    ['a sub-agent naming the model it is on changes nothing', undefined, { party: 'agent:a1', asked: SONNET, given: SONNET }, undefined, false, `model ${SONNET}: you are already on it; nothing changes.`, [agentRow('already-on', { asked: SONNET, dropped: null })], undefined],
    ['a sub-agent\'s name its trial got an API error for is said with the agent named', undefined, { party: 'agent:a1', asked: 'no-such-model-zz', given: SONNET, tried: { ms: 190, result: NOT_FOUND } }, undefined, false, `model no-such-model-zz: not taken (model_not_found, status 404); you stay on ${SONNET}.`, [], { text: `agent a1 stays on ${SONNET}: a trial request naming no-such-model-zz was not answered (model_not_found, status 404).`, level: 'warning', row: agentRow('tried', { asked: 'no-such-model-zz', outcome: 'api-error', why: 'model_not_found, status 404', ms: 190 }) }],
    ['a fork naming the model its follow of main\'s puts it on is already on it, no trial', undefined, { party: 'agent:f1', asked: 'opus', given: SONNET, on: 'opus' }, undefined, false, 'model opus: you are already on it; nothing changes.', [agentRow('already-on', { asked: 'opus', dropped: null }, 'f1')], undefined],
    ['a fork naming Claude Code\'s own model over its follow is active at once, no trial', undefined, { party: 'agent:f1', asked: SONNET, given: SONNET, on: 'opus' }, { active: { model: SONNET, from: SONNET } }, true, `model ${SONNET}: you continue on it from your next request.`, [agentRow('begin', { asked: SONNET, from: SONNET, was: null }, 'f1')], undefined],
    ['a number is no name', undefined, { party: 'main', asked: 4, given: SONNET }, undefined, false, 'model must be a model name; got number: ignored.', [row('ignored', { why: 'no-name', sent: 'number' })], undefined],
    ['a blank text is no name', active, { party: 'main', asked: '  ', given: SONNET }, active, false, 'model must be a model name; got a blank text: ignored.', [row('ignored', { why: 'no-name', sent: 'string' })], undefined],
    ['below its notice point a name its trial answered waits for main\'s next compaction', undefined, { party: 'main', asked: ' opus ', given: SONNET, tried: answered }, { pending: { model: 'opus', from: SONNET } }, true, `model opus: you continue on it from the first request after this compaction.`, [row('tried', { asked: 'opus', outcome: 'answered', ms: 640 }), row('pending', { asked: 'opus', from: SONNET })], undefined],
    ['a call that compacts begins after the compaction', undefined, { party: 'main', asked: 'opus', given: SONNET, tried: answered }, { pending: { model: 'opus', from: SONNET } }, true, 'model opus: you continue on it from the first request after this compaction.', [row('tried', { asked: 'opus', outcome: 'answered', ms: 640 }), row('pending', { asked: 'opus', from: SONNET })], undefined],
    ['before any request is read, from is left to the begin', undefined, { party: 'main', asked: 'opus', tried: answered }, { pending: { model: 'opus' } }, true, 'model opus: you continue on it from the first request after this compaction.', [row('tried', { asked: 'opus', outcome: 'answered', ms: 640 }), row('pending', { asked: 'opus', from: null })], undefined],
    ['the model main is on is a no-op', undefined, { party: 'main', asked: SONNET, given: SONNET }, undefined, false, `model ${SONNET}: you are already on it; nothing changes.`, [row('already-on', { asked: SONNET, dropped: null })], undefined],
    ['the switched-to model is a no-op that drops a later ask still pending', { ...active, pending: { model: 'haiku', from: SONNET } }, { party: 'main', asked: 'opus', given: SONNET }, active, true, 'model opus: you are already on it; nothing changes.', [row('already-on', { asked: 'opus', dropped: 'haiku' })], undefined],
    ['the model main is on drops a pending switch, the forks that follow kept', { pending: { model: 'haiku', from: SONNET }, forks: { f1: { model: 'opus', from: SONNET } } }, { party: 'main', asked: SONNET, given: SONNET }, { forks: { f1: { model: 'opus', from: SONNET } } }, true, `model ${SONNET}: you are already on it; nothing changes.`, [row('already-on', { asked: SONNET, dropped: 'haiku' })], undefined],
    ['the model Claude Code names while switched asks main back, untried, from the first request after the next compaction', active, { party: 'main', asked: SONNET, given: SONNET }, { ...active, pending: { model: SONNET, from: SONNET } }, true, `model ${SONNET}: you continue on it from the first request after this compaction.`, [row('pending', { asked: SONNET, from: SONNET })], undefined],
    ['a name its trial got an API error for switches nothing', undefined, { party: 'main', asked: 'no-such-model-zz', given: SONNET, tried: { ms: 190, result: NOT_FOUND } }, undefined, false, `model no-such-model-zz: not taken (model_not_found, status 404); you stay on ${SONNET}.`, [], { text: `main stays on ${SONNET}: a trial request naming no-such-model-zz was not answered (model_not_found, status 404).`, level: 'warning', row: row('tried', { asked: 'no-such-model-zz', outcome: 'api-error', why: 'model_not_found, status 404', ms: 190 }) }],
    ['a name Claude Code refused to try leaves a pending switch as it was', { pending: { model: 'haiku', from: SONNET } }, { party: 'main', asked: 'no-such-model-zz', given: SONNET, tried: { ms: 2, rejected: REFUSED('no-such-model-zz') } }, { pending: { model: 'haiku', from: SONNET } }, false, `model no-such-model-zz: not taken (model "no-such-model-zz" is not in this organization's allowlist); you stay on ${SONNET}.`, [], { text: `main stays on ${SONNET}: a trial request naming no-such-model-zz was not answered (model "no-such-model-zz" is not in this organization's allowlist).`, level: 'warning', row: row('tried', { asked: 'no-such-model-zz', outcome: 'rejected', why: 'model "no-such-model-zz" is not in this organization\'s allowlist', ms: 2 }) }],
    ['a trial with no answer within its limit leaves main on its switch', active, { party: 'main', asked: 'haiku', given: SONNET, tried: { ms: 30_000, result: TIMED_OUT } }, active, false, 'model haiku: not taken (no answer within 30 s); you stay on opus.', [], { text: 'main stays on opus: a trial request naming haiku was not answered (no answer within 30 s).', level: 'warning', row: row('tried', { asked: 'haiku', outcome: 'aborted', why: 'no answer within 30 s', ms: 30_000 }) }],
    ['a rejection over several lines is said on one', undefined, { party: 'main', asked: 'opus', given: SONNET, tried: { ms: 3, rejected: 'handoff-compaction: $.model.complete: model "opus"\n  is refused ' } }, undefined, false, `model opus: not taken (model "opus" is refused); you stay on ${SONNET}.`, [], { text: `main stays on ${SONNET}: a trial request naming opus was not answered (model "opus" is refused).`, level: 'warning', row: row('tried', { asked: 'opus', outcome: 'rejected', why: 'model "opus" is refused', ms: 3 }) }],
    ['a rejection with no message says so', undefined, { party: 'main', asked: 'opus', given: SONNET, tried: { ms: 3, rejected: ' ' } }, undefined, false, `model opus: not taken (no message given); you stay on ${SONNET}.`, [], { text: `main stays on ${SONNET}: a trial request naming opus was not answered (no message given).`, level: 'warning', row: row('tried', { asked: 'opus', outcome: 'rejected', why: 'no message given', ms: 3 }) }],
    ['a reply with no text before any request is read is no answer either', undefined, { party: 'main', asked: 'opus', tried: { ms: 700, result: EMPTY } }, undefined, false, 'model opus: not taken (empty-reply); you stay on your model.', [], { text: 'main stays on its model: a trial request naming opus was not answered (empty-reply).', level: 'warning', row: row('tried', { asked: 'opus', outcome: 'empty-reply', why: 'empty-reply', ms: 700 }) }],
  ])('%s', (_, held, call, modelSwitch, changed, result, logged, line) => {
    expect(switchAsk(held, call)).toEqual({ modelSwitch, changed, rows: logged, result, ...(line !== undefined ? { line } : {}) });
  });

  it('hands back a name main is not on, trimmed, to be tried before anything changes', () => {
    expect([switchAsk(undefined, { party: 'main', asked: ' opus ', given: SONNET }), switchAsk(active, { party: 'main', asked: 'haiku' })]).toEqual([{ trial: 'opus' }, { trial: 'haiku' }]);
  });
});

describe('switchCompacted: a compaction of main arms a waiting switch only when known before main\'s next request', () => {
  const waiting: ModelSwitch = { pending: { model: 'opus', from: SONNET } }, armed: ModelSwitch = { pending: { model: 'opus', from: SONNET, armed: true } };
  it.each<[string, ModelSwitch | undefined, 'before' | 'late', ModelSwitch | undefined, boolean, unknown[]]>([
    ['known before the request, a waiting switch is armed', waiting, 'before', armed, true, [row('armed', { asked: 'opus' })]],
    ['an armed one stays armed', armed, 'before', armed, false, []],
    ['seen late, by its fall, it starts nothing and says why', waiting, 'late', waiting, false, [row('passed', { asked: 'opus', why: 'seen-late' })]],
    ['an active switch alone is left as it is', active, 'before', active, false, []],
    ['no switch, nothing moves', undefined, 'late', undefined, false, []],
  ])('%s', (_, held, seen, modelSwitch, changed, rows) => {
    expect(switchCompacted(held, seen)).toEqual({ modelSwitch, changed, rows });
  });

  it("arms a sub-agent's own waiting switch at its compaction, the row naming it", () => {
    expect(switchCompacted(waiting, 'before', 'agent:a1')).toEqual({ modelSwitch: armed, changed: true, rows: [agentRow('armed', { asked: 'opus' })] });
  });
});

describe("switchMissed: each party whose request went out unswitched past the restore's bound stays on that model", () => {
  const follow: SwitchFollow = { model: 'opus', from: SONNET };
  const suspended = (asked: string) => ({ text: `the switch to ${asked} waits for main's next compaction: a request went out on ${SONNET} while restoring what main kept ran past 2 s.`, level: 'warning', row: row('suspended', { asked, from: SONNET, why: 'unrestored' }) });
  const unfollow = (id: string) => ({ event: 'model-switch', party: `agent:${id}`, phase: 'unfollow', asked: 'opus', from: SONNET, why: 'unrestored' });
  it.each<[string, ModelSwitch | undefined, string[], ModelSwitch | undefined, unknown[], unknown]>([
    ["main's armed switch waits for the next compaction again", { pending: { model: 'haiku', from: SONNET, armed: true } }, ['main'], { pending: { model: 'haiku', from: SONNET } }, [row('passed', { asked: 'haiku', why: 'unrestored' })], undefined],
    ["main's active switch waits again for main's next compaction, took dropped, said once", { active: { model: 'opus', from: SONNET, took: true } }, ['main'], { pending: { model: 'opus', from: SONNET } }, [], suspended('opus')],
    ['a newer ask still waiting takes the suspended switch\'s place, its arm spent', { ...active, pending: { model: 'haiku', from: SONNET, armed: true } }, ['main'], { pending: { model: 'haiku', from: SONNET } }, [row('passed', { asked: 'haiku', why: 'unrestored' })], suspended('haiku')],
    ['a waiting one stays waiting', { pending: { model: 'opus' } }, ['main'], { pending: { model: 'opus' } }, [], undefined],
    ['a followed fork stops following for good; main\'s other forks keep theirs', { ...active, forks: { f1: follow, f2: follow } }, ['agent:f1'], { ...active, forks: { f2: follow } }, [unfollow('f1')], undefined],
    ['an agent that follows nothing changes nothing', { ...active, forks: { f1: follow } }, ['agent:f9'], { ...active, forks: { f1: follow } }, [], undefined],
    ['several parties at once: main suspended, its last follow dropped', { ...active, forks: { f1: follow } }, ['agent:f1', 'main', 'agent:f9'], { pending: { model: 'opus', from: SONNET } }, [unfollow('f1')], suspended('opus')],
    ['no switch, nothing moves', undefined, ['main', 'agent:f1'], undefined, [], undefined],
  ])('%s', (_, held, parties, modelSwitch, rows, line) => {
    expect(switchMissed(held, parties)).toEqual({ modelSwitch, changed: rows.length > 0 || line !== undefined, rows, ...(line !== undefined ? { line } : {}) });
  });
});

describe("switchMissed: a sub-agent's own switch, missed by its request past the bound, as main's", () => {
  it.each<[string, ModelSwitch, ModelSwitch, unknown[], unknown]>([
    ['its armed switch waits for its next compaction again', { pending: { model: 'haiku', from: SONNET, armed: true } }, { pending: { model: 'haiku', from: SONNET } }, [agentRow('passed', { asked: 'haiku', why: 'unrestored' })], undefined],
    ['its active switch waits again for its next compaction, said once naming it', { active: { model: 'opus', from: SONNET, took: true } }, { pending: { model: 'opus', from: SONNET } }, [], { text: `the switch to opus waits for agent a1's next compaction: a request went out on ${SONNET} while restoring what agent a1 kept ran past 2 s.`, level: 'warning', row: agentRow('suspended', { asked: 'opus', from: SONNET, why: 'unrestored' }) }],
  ])('%s', (_, held, modelSwitch, rows, line) => {
    expect(switchMissed(held, ['agent:a1'], 'agent:a1')).toEqual({ modelSwitch, changed: true, rows, ...(line !== undefined ? { line } : {}) });
  });
});

describe("switchPassed: Claude Code's own summary arms a waiting switch only once it replaced main's context", () => {
  const waiting: ModelSwitch = { pending: { model: 'opus', from: SONNET } };
  it.each<[string, ModelSwitch | undefined, { messages?: unknown; skip?: string }, boolean, ModelSwitch | undefined, boolean, unknown[]]>([
    ['a summary that stands arms it', waiting, { messages: [] }, false, { pending: { model: 'opus', from: SONNET, armed: true } }, true, [row('armed', { asked: 'opus' })]],
    ['a skipped summary compacted nothing', waiting, { skip: 'cancelled' }, false, waiting, false, [row('passed', { asked: 'opus', why: 'skipped' })]],
    ['an aborted one is no proof', waiting, { messages: [] }, true, waiting, false, [row('passed', { asked: 'opus', why: 'aborted' })]],
    ['no switch waiting, nothing to say', active, { skip: 'cancelled' }, false, active, false, []],
  ])('%s', (_, held, result, aborted, modelSwitch, changed, rows) => {
    expect(switchPassed(held, result, aborted)).toEqual({ modelSwitch, changed, rows });
  });
});

describe("switchStep: the model main's request is given", () => {
  const changedLine = (asked: string) => ({ text: `the switch to ${asked} ended: Claude Code now gives main claude-haiku-5-5.`, level: 'info', row: row('ended', { reason: 'model-changed', asked, from: SONNET, given: 'claude-haiku-5-5' }) });
  it.each<[string, ModelSwitch | undefined, string, string, ModelSwitch | undefined, unknown[], unknown]>([
    ['no switch: the model Claude Code named', undefined, SONNET, SONNET, undefined, [], undefined],
    ['a switch armed by a compaction begins, from the model named', { pending: { model: 'opus', from: SONNET, armed: true } }, SONNET, 'opus', active, [], { text: `main switches to opus from this request; Claude Code's header and /model still show ${SONNET}.`, level: 'info', row: row('begin', { asked: 'opus', from: SONNET, was: null }) }],
    ['one asked before any request was read begins the same', { pending: { model: 'opus', armed: true } }, SONNET, 'opus', active, [], { text: `main switches to opus from this request; Claude Code's header and /model still show ${SONNET}.`, level: 'info', row: row('begin', { asked: 'opus', from: SONNET, was: null }) }],
    ['a switch still waiting for a compaction leaves the request as named', { pending: { model: 'opus', from: SONNET } }, SONNET, SONNET, { pending: { model: 'opus', from: SONNET } }, [], undefined],
    ['an active switch holds while Claude Code names its from', active, SONNET, 'opus', active, [], undefined],
    ['a switch waiting for a compaction leaves the active one in force', { ...active, pending: { model: 'haiku', from: SONNET } }, SONNET, 'opus', { ...active, pending: { model: 'haiku', from: SONNET } }, [], undefined],
    ['another model named (/model, a relaunch, a fallback) ends an active switch for good', active, 'claude-haiku-5-5', 'claude-haiku-5-5', undefined, [], changedLine('opus')],
    ['another model named ends a pending switch too, said once', { ...active, pending: { model: 'fable', from: SONNET } }, 'claude-haiku-5-5', 'claude-haiku-5-5', undefined, [row('ended', { reason: 'model-changed', asked: 'fable', from: SONNET, given: 'claude-haiku-5-5' })], changedLine('opus')],
    ['an armed switch naming the model named takes main back', { ...active, pending: { model: SONNET, from: SONNET, armed: true } }, SONNET, SONNET, undefined, [], { text: `main is back on ${SONNET}: the switch to opus ended.`, level: 'info', row: row('ended', { reason: 'asked-back', asked: 'opus', from: SONNET, given: SONNET }) }],
    ['an armed switch naming the model named, none active, is dropped', { pending: { model: SONNET, armed: true } }, SONNET, SONNET, undefined, [row('already-on', { asked: SONNET, given: SONNET })], undefined],
    ['the forks that follow outlive the switch\'s end', { ...active, forks: { f1: { model: 'opus', from: SONNET } } }, 'claude-haiku-5-5', 'claude-haiku-5-5', { forks: { f1: { model: 'opus', from: SONNET } } }, [], changedLine('opus')],
    ['a switch armed over an active one that took begins with the model answering main as was', { active: { model: 'opus', from: SONNET, took: true, answered: OPUS }, pending: { model: 'fable', from: SONNET, armed: true } }, SONNET, 'fable', { active: { model: 'fable', from: SONNET, was: OPUS } }, [], { text: `main switches to fable from this request; Claude Code's header and /model still show ${SONNET}.`, level: 'info', row: row('begin', { asked: 'fable', from: SONNET, was: OPUS }) }],
    ['a switch armed over an active one that never took begins with no was', { ...active, pending: { model: 'fable', from: SONNET, armed: true } }, SONNET, 'fable', { active: { model: 'fable', from: SONNET } }, [], { text: `main switches to fable from this request; Claude Code's header and /model still show ${SONNET}.`, level: 'info', row: row('begin', { asked: 'fable', from: SONNET, was: null }) }],
    ['a switch armed over an active one that took, while Claude Code names another model, ends the old and begins with no was', { active: { model: 'opus', from: SONNET, took: true, answered: OPUS }, pending: { model: 'fable', from: 'claude-haiku-5-5', armed: true } }, 'claude-haiku-5-5', 'fable', { active: { model: 'fable', from: 'claude-haiku-5-5' } }, [changedLine('opus').row], { text: `main switches to fable from this request; Claude Code's header and /model still show claude-haiku-5-5.`, level: 'info', row: row('begin', { asked: 'fable', from: 'claude-haiku-5-5', was: null }) }],
    ['a begin carries the forks that follow', { pending: { model: 'opus', armed: true }, forks: { f1: { model: 'fable', from: SONNET } } }, SONNET, 'opus', { ...active, forks: { f1: { model: 'fable', from: SONNET } } }, [], { text: `main switches to opus from this request; Claude Code's header and /model still show ${SONNET}.`, level: 'info', row: row('begin', { asked: 'opus', from: SONNET, was: null }) }],
  ])('%s', (_, held, given, model, modelSwitch, rows, line) => {
    const out = switchStep(held, given);
    expect(out).toEqual({ modelSwitch, changed: rows.length > 0 || line !== undefined, rows, model, ...(line !== undefined ? { line } : {}) });
  });
});

describe("switchPicked: the user's /model pick ends the switch, whatever model it names", () => {
  const forks = { f1: { model: 'opus', from: SONNET } };
  const pickedLine = (asked: string, from: string) => ({ text: `the switch to ${asked} ended: the user picked a model with /model.`, level: 'info', row: row('ended', { reason: 'user-picked', asked, from, given: from }) });
  it.each<[string, ModelSwitch | undefined, ModelSwitch | undefined, boolean, unknown[], unknown]>([
    ['an active switch ends with its line', active, undefined, true, [], pickedLine('opus', SONNET)],
    ['a pending switch ends too', { pending: { model: 'fable', from: SONNET } }, undefined, true, [], pickedLine('fable', SONNET)],
    ['a pending switch asked before any request was read has no from', { pending: { model: 'fable' } }, undefined, true, [], { ...pickedLine('fable', ''), row: row('ended', { reason: 'user-picked', asked: 'fable', from: null, given: '' }) }],
    ['both end: the active one is said, the pending one a row', { ...active, pending: { model: 'fable', from: SONNET } }, undefined, true, [row('ended', { reason: 'user-picked', asked: 'fable', from: SONNET, given: SONNET })], pickedLine('opus', SONNET)],
    ['the forks that follow outlive it', { ...active, forks }, { forks }, true, [], pickedLine('opus', SONNET)],
    ['forks alone change nothing', { forks }, { forks }, false, [], undefined],
    ['no switch changes nothing', undefined, undefined, false, [], undefined],
  ])('%s', (_, held, modelSwitch, changed, rows, line) => {
    expect(switchPicked(held)).toEqual({ modelSwitch: changed ? modelSwitch : held, changed, rows, ...(line !== undefined ? { line } : {}) });
  });
});

describe("switchStep: a sub-agent's request is given its follow's model, read from main's switch", () => {
  const held: ModelSwitch = { pending: { model: 'haiku', from: SONNET }, forks: { f1: { model: 'opus', from: SONNET } } };
  it.each<[string, ModelSwitch | undefined, string, string, string]>([
    ['a followed fork named its from is given the switched model', held, 'f1', SONNET, 'opus'],
    ['a followed fork named another model keeps it', held, 'f1', 'claude-haiku-5-5', 'claude-haiku-5-5'],
    ['an agent that follows nothing keeps its model', held, 'f9', SONNET, SONNET],
    ['no switch: as named', undefined, 'f1', SONNET, SONNET],
  ])('%s', (_, h, agentId, given, model) => {
    expect(switchStep(h, given, agentId)).toEqual({ modelSwitch: h, changed: false, rows: [], model });
  });
});

describe("switchStep: a sub-agent's own switch, taken over any follow of main's", () => {
  const follow: ModelSwitch = { forks: { f1: { model: 'opus', from: SONNET } } };
  it.each<[string, ModelSwitch | undefined, string, string, ModelSwitch | undefined, unknown[], unknown]>([
    ['its own switch armed by its compaction begins, over the follow', { pending: { model: 'fable', from: SONNET, armed: true } }, SONNET, 'fable', { active: { model: 'fable', from: SONNET } }, [], { text: `agent f1 switches to fable from this request; Claude Code's header and /model still show ${SONNET}.`, level: 'info', row: agentRow('begin', { asked: 'fable', from: SONNET, was: null }, 'f1') }],
    ['its own active switch holds while Claude Code names its from', { active: { model: 'fable', from: SONNET } }, SONNET, 'fable', { active: { model: 'fable', from: SONNET } }, [], undefined],
    ['its own switch still waiting leaves it on the follow', { pending: { model: 'fable', from: SONNET } }, SONNET, 'opus', { pending: { model: 'fable', from: SONNET } }, [], undefined],
    ['another model named ends its own switch, the agent named', { active: { model: 'fable', from: SONNET } }, 'claude-haiku-5-5', 'claude-haiku-5-5', undefined, [], { text: 'the switch to fable ended: Claude Code now gives agent f1 claude-haiku-5-5.', level: 'info', row: agentRow('ended', { reason: 'model-changed', asked: 'fable', from: SONNET, given: 'claude-haiku-5-5' }, 'f1') }],
    ['Claude Code\'s own model asked over the follow begins a switch to it', { pending: { model: SONNET, from: SONNET, armed: true } }, SONNET, SONNET, { active: { model: SONNET, from: SONNET } }, [agentRow('begin', { asked: SONNET, from: SONNET, was: null }, 'f1')], undefined],
    ['the followed model asked back ends its own switch, back on the follow', { active: { model: 'fable', from: SONNET }, pending: { model: 'opus', from: SONNET, armed: true } }, SONNET, 'opus', undefined, [], { text: 'agent f1 is back on opus: the switch to fable ended.', level: 'info', row: agentRow('ended', { reason: 'asked-back', asked: 'fable', from: SONNET, given: SONNET }, 'f1') }],
    ['none of its own: the follow, main\'s switch handed back unmoved', undefined, SONNET, 'opus', follow, [], undefined],
  ])('%s', (_, own, given, model, modelSwitch, rows, line) => {
    expect(switchStep(follow, given, 'f1', own)).toEqual({ modelSwitch, changed: rows.length > 0 || line !== undefined, rows, model, ...(line !== undefined ? { line } : {}) });
  });

  it('a step of its own switch leaves main\'s untouched, and main\'s step ignores every agent\'s', () => {
    expect(switchStep(active, SONNET, 'a1', { pending: { model: 'fable', from: SONNET, armed: true } }).model).toBe('fable');
    expect(switchStep(active, SONNET).model).toBe('opus');
  });
});

describe("switchOn: the model a sub-agent's requests go out on by its own switch, what its ignore judgement reads", () => {
  it.each<[string, ModelSwitch | undefined, string, string]>([
    ['no switch: as named', undefined, SONNET, SONNET],
    ['a waiting switch: as named', { pending: { model: 'claude-haiku-5-5', from: SONNET } }, SONNET, SONNET],
    ['an active one not yet answered: its asked name', { active: { model: 'claude-haiku-5-5', from: SONNET } }, SONNET, 'claude-haiku-5-5'],
    ['one answered: the answering id', { active: { model: 'haiku', from: SONNET, took: true, answered: 'claude-haiku-5-5' } }, SONNET, 'claude-haiku-5-5'],
    ['another model named: as named', { active: { model: 'haiku', from: SONNET } }, OPUS, OPUS],
  ])('%s', (_, held, given, on) => {
    expect(switchOn(held, given)).toBe(on);
  });
});

describe("switchAnswered: the first answer settles whether the name was taken, and each later one by another model is kept as answered", () => {
  const step = (answered: string | null, given = SONNET) => row('step', { given, sent: 'opus', answered });
  const took = { model: 'opus', from: SONNET, took: true as const };
  it.each<[string, ModelSwitch | undefined, string, ModelSwitch | undefined, boolean]>([
    ['nothing held', undefined, 'main', undefined, false],
    ['main waiting', { pending: { model: 'opus' } }, 'main', undefined, true],
    ['main active, seen by a sub-agent', active, 'agent:a1', undefined, true],
    ["another fork's follow alone", { forks: { f2: { model: 'opus', from: SONNET } } }, 'agent:a1', undefined, false],
    ['its own follow', { forks: { a1: { model: 'opus', from: SONNET } } }, 'agent:a1', undefined, true],
    ['its own switch', undefined, 'agent:a1', active, true],
    ['an emptied switch', {}, 'agent:a1', {}, false],
  ])('a request past the bound had something to miss: %s', (_name, held, party, own, expected) => {
    expect(switchAtStake(held, party, own)).toBe(expected);
  });

  it.each<[string, ModelSwitch | undefined, string | undefined, ModelSwitch | undefined, boolean, unknown[], unknown]>([
    ['answered by another model: it took, its id kept as answered, a row only', active, OPUS, { active: { ...took, answered: OPUS } }, true, [step(OPUS), row('took', { asked: 'opus', from: SONNET, answered: OPUS })], undefined],
    ['answered by from: not taken, the switch ends with a warning', { ...active, pending: { model: 'haiku', from: SONNET } }, SONNET, { pending: { model: 'haiku', from: SONNET } }, true, [step(SONNET)], { text: `main stays on ${SONNET}: its request named opus and was answered by ${SONNET}; the switch ended.`, level: 'warning', row: row('ended', { reason: 'not-taken', asked: 'opus', from: SONNET, given: SONNET }) }],
    ['from with its [1m] marker and a dated answer are one model', { active: { model: 'opus', from: `${SONNET}[1m]` } }, `${SONNET}-20261001`, undefined, true, [step(`${SONNET}-20261001`, `${SONNET}[1m]`)], { text: `main stays on ${SONNET}-20261001: its request named opus and was answered by ${SONNET}-20261001; the switch ended.`, level: 'warning', row: row('ended', { reason: 'not-taken', asked: 'opus', from: `${SONNET}[1m]`, given: `${SONNET}[1m]` }) }],
    ['once taken, a later answer by another model replaces answered, the switch kept', { active: { ...took, answered: OPUS } }, SONNET, { active: { ...took, answered: SONNET } }, true, [step(SONNET), row('answered', { asked: 'opus', answered: SONNET, was: OPUS })], undefined],
    ['once taken, the same model answering, dated, changes nothing', { active: { ...took, answered: OPUS } }, `${OPUS}-20261001`, { active: { ...took, answered: OPUS } }, false, [step(`${OPUS}-20261001`)], undefined],
    ['a switch that took, read from a file without answered, gains it at the next answer', { active: took }, OPUS, { active: { ...took, answered: OPUS } }, true, [step(OPUS), row('answered', { asked: 'opus', answered: OPUS, was: null })], undefined],
    ['a switch begun over one that took, answered by another model: it took, was dropped', { active: { model: 'opus', from: SONNET, was: OPUS } }, 'claude-haiku-5-5', { active: { ...took, answered: 'claude-haiku-5-5' } }, true, [step('claude-haiku-5-5'), row('took', { asked: 'opus', from: SONNET, answered: 'claude-haiku-5-5' })], undefined],
    ['a switch begun over one that took, answered by from itself: main is back, said at info as asked back', { active: { model: 'opus', from: SONNET, was: OPUS }, pending: { model: 'haiku', from: SONNET } }, SONNET, { pending: { model: 'haiku', from: SONNET } }, true, [step(SONNET)], { text: `main is back on ${SONNET}: the switch to ${OPUS} ended.`, level: 'info', row: row('ended', { reason: 'asked-back', asked: 'opus', from: SONNET, given: SONNET }) }],
    ['no usage settles nothing', active, undefined, active, false, [step(null)], undefined],
    ['a fork that asked back Claude Code\'s own model over its follow stays on it when that model answers', { active: { model: SONNET, from: SONNET } }, SONNET, { active: { model: SONNET, from: SONNET } }, false, [row('step', { given: SONNET, sent: SONNET, answered: SONNET })], undefined],
    ['no switch, no row', undefined, OPUS, undefined, false, [], undefined],
    ['not taken, the forks that follow are kept', { ...active, forks: { f1: { model: 'opus', from: SONNET } } }, SONNET, { forks: { f1: { model: 'opus', from: SONNET } } }, true, [step(SONNET)], { text: `main stays on ${SONNET}: its request named opus and was answered by ${SONNET}; the switch ended.`, level: 'warning', row: row('ended', { reason: 'not-taken', asked: 'opus', from: SONNET, given: SONNET }) }],
  ])('%s', (_, held, answered, modelSwitch, changed, rows, line) => {
    const given = held?.active?.from ?? SONNET;
    expect(switchAnswered(held, given, answered)).toEqual({ modelSwitch, changed, rows, ...(line !== undefined ? { line } : {}) });
  });

  it("names the sub-agent whose own switch took", () => {
    expect(switchAnswered(active, SONNET, OPUS, 'agent:a1')).toEqual({ modelSwitch: { active: { model: 'opus', from: SONNET, took: true, answered: OPUS } }, changed: true, rows: [agentRow('step', { given: SONNET, sent: 'opus', answered: OPUS }), agentRow('took', { asked: 'opus', from: SONNET, answered: OPUS })] });
  });
});

describe("switchCompacts: main's call compacts at any size while a switch waits unarmed, whichever call asked for it", () => {
  it.each<[string, ModelSwitch | undefined, string | undefined]>([
    ['pending, not armed: compacts, named in the asking call\'s words', { pending: { model: 'opus', from: SONNET } }, 'model opus: you continue on it from the first request after this compaction.'],
    ['pending with no from', { pending: { model: 'opus' } }, 'model opus: you continue on it from the first request after this compaction.'],
    ['armed: the compaction it waits for is known, nothing forced', { pending: { model: 'opus', from: SONNET, armed: true } }, undefined],
    ['active alone: nothing forced', active, undefined],
    ['no switch: nothing forced', undefined, undefined],
  ])('%s', (_, held, line) => {
    expect(switchCompacts(held)).toEqual(line);
  });
});

describe("switchWakeLine: main's wake names the model its requests go out on", () => {
  it.each<[string, ModelSwitch | undefined, string | undefined]>([
    ['active and answered: the id that answered', { active: { model: 'sonnet', from: OPUS, took: true, answered: SONNET } }, `Your requests go out on ${SONNET}. Claude Code's header, /model and any of its text still naming ${OPUS} name the session's setting, not the model answering you.`],
    ['active, no answer yet: the asked name', { active: { model: 'sonnet', from: OPUS } }, `Your requests go out on sonnet. Claude Code's header, /model and any of its text still naming ${OPUS} name the session's setting, not the model answering you.`],
    ['pending and armed: from the next request, not yet confirmed', { pending: { model: 'sonnet', from: OPUS, armed: true } }, `Your requests go out on sonnet from your next request on, not yet confirmed by an answer. Claude Code's header, /model and any of its text still naming ${OPUS} name the session's setting, not the model answering you.`],
    ['pending and armed with no from', { pending: { model: 'sonnet', armed: true } }, "Your requests go out on sonnet from your next request on, not yet confirmed by an answer. Claude Code's header, /model and any of its text naming another model name the session's setting, not the model answering you."],
    ['pending, not armed: no line', { pending: { model: 'sonnet', from: OPUS } }, undefined],
    ['active, answered by from itself (a fallback): Claude Code\'s text is right, no line', { active: { model: 'sonnet', from: OPUS, took: true, answered: `${OPUS}-20261001` } }, undefined],
    ['a second switch armed while one is active: the armed one, which begins at the next request', { active: { model: 'sonnet', from: OPUS, took: true, answered: SONNET }, pending: { model: 'haiku', from: OPUS, armed: true } }, `Your requests go out on haiku from your next request on, not yet confirmed by an answer. Claude Code's header, /model and any of its text still naming ${OPUS} name the session's setting, not the model answering you.`],
    ['from asked back and armed while a switch is active: the switch ends at the next request, no line', { active: { model: 'sonnet', from: OPUS, took: true, answered: SONNET }, pending: { model: OPUS, from: OPUS, armed: true } }, undefined],
    ['forks alone, the switch ended: no line', { forks: { f1: { model: 'sonnet', from: OPUS } } }, undefined],
    ['no switch: no line', undefined, undefined],
  ])('%s', (_, held, line) => {
    expect(switchWakeLine(held)).toEqual(line);
  });
});

/** Claude Code's identity text as recorded live: its environment section (one line in a sub-agent's prompt, its own paragraph in main's) and the `model` attachment it injects after a compaction. */
const SAID = `You are powered by the model named Opus 5.5. The exact model ID is ${OPUS}.`, ENV_LINE = `Platform: darwin\n\n${SAID} Assistant knowledge cutoff is June 2026.\n\nToday's date is 2026-12-16.`, ENV_PARAGRAPHS = `<env>\nPlatform: darwin\n</env>\n${SAID}\n\nAssistant knowledge cutoff is June 2026.\n\n<claude_background_info>\nThe most recent frontier Claude model is Opus 5.5.\n</claude_background_info>`, ATTACHMENT = `${SAID} Assistant knowledge cutoff is June 2026.`;
const FABLE = 'claude-fable-5-2', CONFIRMED = `You are powered by the model with the exact model ID ${FABLE}.`, ASKED = (name: string) => `You are powered by the model named ${name}, as requested; its exact model ID is not confirmed yet.`;

describe("switchIdentity: Claude Code's own text names the model answering, not the session's setting", () => {
  it.each<[string, ModelSwitch | undefined, string, string | undefined, ModelSwitch | undefined, string | undefined]>([
    ['no switch: left as it is', undefined, ATTACHMENT, undefined, undefined, undefined],
    ['pending, not armed: left as it is', { pending: { model: 'fable', from: OPUS } }, ATTACHMENT, undefined, undefined, undefined],
    ['armed, not begun: the name main\'s next request goes out on, unconfirmed, the cutoff dropped', { pending: { model: 'fable', from: OPUS, armed: true } }, ATTACHMENT, undefined, undefined, ASKED('fable')],
    ['active and took: the id that answered, the cutoff dropped', { active: { model: 'fable', from: OPUS, took: true, answered: FABLE } }, ATTACHMENT, undefined, undefined, CONFIRMED],
    ['active, answered by from itself (a fallback): left as it is', { active: { model: 'fable', from: OPUS, took: true, answered: `${OPUS}-20261001` } }, ATTACHMENT, undefined, undefined, undefined],
    ['active on an alias, no answer yet: the alias, unconfirmed', { active: { model: 'fable', from: OPUS } }, ATTACHMENT, undefined, undefined, ASKED('fable')],
    ['from asked back and armed over an active switch: left as it is', { active: { model: 'fable', from: OPUS, took: true, answered: FABLE }, pending: { model: OPUS, from: OPUS, armed: true } }, ATTACHMENT, undefined, undefined, undefined],
    ['the environment line: only the two sentences change', { active: { model: 'fable', from: OPUS, took: true, answered: FABLE } }, ENV_LINE, undefined, undefined, `Platform: darwin\n\n${CONFIRMED}\n\nToday's date is 2026-12-16.`],
    ['the environment paragraphs: the cutoff paragraph goes, the rest verbatim', { active: { model: 'fable', from: OPUS, took: true, answered: FABLE } }, ENV_PARAGRAPHS, undefined, undefined, `<env>\nPlatform: darwin\n</env>\n${CONFIRMED}\n\n<claude_background_info>\nThe most recent frontier Claude model is Opus 5.5.\n</claude_background_info>`],
    ['a text without the identity sentence: left as it is', { active: { model: 'fable', from: OPUS, took: true, answered: FABLE } }, 'Assistant knowledge cutoff is June 2026.', undefined, undefined, undefined],
    ['a text naming a model other than from (an agent on its own model): left as it is', { active: { model: 'fable', from: OPUS, took: true, answered: FABLE } }, `You are powered by the model named Sonnet 5.5. The exact model ID is ${SONNET}.`, undefined, undefined, undefined],
    ['a fork following main\'s switch: the followed name, unconfirmed', { active: { model: 'fable', from: OPUS, took: true, answered: FABLE }, forks: { f1: { model: 'fable', from: OPUS } } }, ATTACHMENT, 'f1', undefined, ASKED('fable')],
    ['an agent following nothing, main switched: left as it is', { active: { model: 'fable', from: OPUS, took: true, answered: FABLE } }, ATTACHMENT, 'a1', undefined, undefined],
    ['an agent\'s own switch that took: its answered id', undefined, ATTACHMENT, 'a1', { active: { model: 'fable', from: OPUS, took: true, answered: FABLE } }, CONFIRMED],
  ])('%s', (_, held, text, agentId, own, out) => {
    expect(switchIdentity(held, text, agentId, own)).toEqual(out);
  });
});

describe('switchRead: model-switch.json as kept', () => {
  it.each<[string, unknown, ReturnType<typeof switchRead>]>([
    ['a switch both pending and active', { pending: { model: 'haiku', from: SONNET }, active: { model: 'opus', from: SONNET, took: true } }, { modelSwitch: { pending: { model: 'haiku', from: SONNET }, active: { model: 'opus', from: SONNET, took: true } } }],
    ['an empty object is no switch', {}, {}],
    ['a pending one with no from', { pending: { model: 'opus' } }, { modelSwitch: { pending: { model: 'opus' } } }],
    ["an arm is kept: main's next request after a restart is still the first after that compaction", { pending: { model: 'opus', from: SONNET, armed: true } }, { modelSwitch: { pending: { model: 'opus', from: SONNET, armed: true } } }],
    ['an earlier file due at the next request waits for a compaction', { pending: { model: 'opus', at: 'request', from: SONNET } }, { modelSwitch: { pending: { model: 'opus', from: SONNET } } }],
    ['an earlier file waiting for a compaction still waits', { pending: { model: 'opus', at: 'compaction' } }, { modelSwitch: { pending: { model: 'opus' } } }],
    ['an unknown at holds no switch', { pending: { model: 'opus', at: 'later' } }, undefined],
    ['an arm that is not true holds no switch', { pending: { model: 'opus', armed: 'yes' } }, undefined],
    ['an active one with no from holds no switch', { active: { model: 'opus' } }, undefined],
    ['null holds no switch', null, undefined],
    ['an active one that took keeps the id that answered', { active: { model: 'opus', from: SONNET, took: true, answered: OPUS } }, { modelSwitch: { active: { model: 'opus', from: SONNET, took: true, answered: OPUS } } }],
    ['an answered that is no text holds no switch', { active: { model: 'opus', from: SONNET, took: true, answered: 7 } }, undefined],
    ['an active one begun over one that took keeps the model that was answering', { active: { model: 'fable', from: SONNET, was: OPUS } }, { modelSwitch: { active: { model: 'fable', from: SONNET, was: OPUS } } }],
    ['a was that is no text holds no switch', { active: { model: 'fable', from: SONNET, was: 7 } }, undefined],
    ['a blank was holds no switch', { active: { model: 'fable', from: SONNET, was: ' ' } }, undefined],
    ['the forks that follow, alone', { forks: { f1: { model: 'opus', from: SONNET } } }, { modelSwitch: { forks: { f1: { model: 'opus', from: SONNET } } } }],
    ['no fork follows in an empty forks', { forks: {} }, {}],
    ['a follow with no from holds no switch', { active: { model: 'opus', from: SONNET }, forks: { f1: { model: 'opus' } } }, undefined],
    ['forks that are a list hold no switch', { forks: [{ model: 'opus', from: SONNET }] }, undefined],
  ])('%s', (_, value, read) => {
    expect(switchRead(value)).toEqual(read);
  });
});

describe("switchUnrestored: main's request when the restore of main's kept switch did not settle in time", () => {
  it.each<[string, string, Parameters<typeof switchUnrestored>[2], ReturnType<typeof switchUnrestored>]>([
    ['settled, restored or failed: the request is switched as held', 'main', { timedOut: false, value: undefined }, undefined],
    ['past its bound: out as named, one warning', 'main', { timedOut: true }, { line: { text: `main's request goes out on ${SONNET}, unswitched: restoring what main kept did not finish within 2 s.`, level: 'warning', row: row('unrestored', { given: SONNET, why: 'timed-out', waitMs: 2_000 }) } }],
    ["a sub-agent's past its bound names it", 'agent:f1', { timedOut: true }, { line: { text: `agent f1's request goes out on ${SONNET}, unswitched: restoring what main and agent f1 kept did not finish within 2 s.`, level: 'warning', row: { ...row('unrestored', { given: SONNET, why: 'timed-out', waitMs: 2_000 }), party: 'agent:f1' } } }],
    ['aborted: out as named, nothing said', 'main', { timedOut: true, aborted: true }, {}],
  ])('%s', (_, party, waited, out) => {
    expect(switchUnrestored(party, SONNET, waited)).toEqual(out);
  });
});

describe("switchFollow: a fork of main's switched context follows its model", () => {
  const follow: SwitchFollow = { model: 'opus', from: SONNET };
  const forks = { f1: follow };
  it.each<[string, ModelSwitch | undefined, { fork: boolean; parentAgentId?: string; resume?: string }, SwitchFollow | undefined]>([
    ["main's fork while its switch is active follows it", { ...active, pending: { model: 'haiku', from: SONNET } }, { fork: true }, follow],
    ["main's fork while its switch only waits keeps its model", { pending: { model: 'opus', from: SONNET, armed: true } }, { fork: true }, undefined],
    ["main's fork with no switch keeps its model", undefined, { fork: true }, undefined],
    ['an agent that is no fork keeps its model', active, { fork: false }, undefined],
    ['a fork of a followed fork follows its parent, past the switch\'s end', { forks }, { fork: true, parentAgentId: 'f1' }, follow],
    ['a fork of a fork that does not follow keeps its model', { ...active, forks }, { fork: true, parentAgentId: 'f9' }, undefined],
    ['a resumed fork starts no follow: one it had is still in forks', { ...active, forks }, { fork: true, resume: 'f2' }, undefined],
  ])('%s', (_, held, spawn, out) => {
    expect(switchFollow(held, spawn)).toEqual(out);
  });

  it.each<[string, ModelSwitch | undefined, string | undefined, ModelSwitch]>([
    ["main's fork is kept in the switch's forks", active, undefined, { ...active, forks: { f2: follow } }],
    ["a fork's fork joins the forks already kept", { forks }, 'f1', { forks: { f1: follow, f2: follow } }],
  ])('switchFollowed: %s', (_, held, parent, modelSwitch) => {
    expect(switchFollowed(held, 'f2', follow, parent)).toEqual({ modelSwitch, changed: true, rows: [{ event: 'model-switch', party: 'agent:f2', phase: 'follow', asked: 'opus', from: SONNET, parent: parent ?? 'main' }] });
  });

  it.each<[string, SwitchFollow | undefined, string, string]>([
    ['a followed fork named from is given the switched model', follow, SONNET, 'opus'],
    ['a followed fork named another model keeps it', follow, 'claude-haiku-5-5', 'claude-haiku-5-5'],
    ['an agent that follows nothing keeps its model', undefined, SONNET, SONNET],
  ])('%s', (_, f, given, model) => {
    expect(switchForkModel(f, given)).toBe(model);
  });
});
