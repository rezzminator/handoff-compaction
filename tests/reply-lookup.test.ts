import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type Script } from './fakes/engine.ts';
import { begin, cleanup, rows, step, store, transcript, type Fake } from './fakes/session.ts';

afterEach(cleanup);

/** A session whose main holds a stored frontier, then asked to compact. */
async function installed(script: Script = {}): Promise<Fake> {
  const f = await begin(script);
  await step(f, 64_000);
  await store(f);
  await f.dispatch('session.compact', { trigger: 'auto', messages: transcript() }, async () => ({ skip: 'native ran' }));
  return f;
}

describe("main's reply lookup at its install", () => {
  it('writes one row with its time, the bytes it read and the rows it returned', async () => {
    const f = await installed();
    await rows(f);
    const debug = readFileSync(join(f.home, '.local/state/handoff-compaction/logs/debug.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    expect(debug.filter((r) => r.event === 'reply-lookup').map((r) => r.detail)).toEqual([{ party: 'main', ms: expect.any(Number), bytes: 0, rows: 0 }]); // a session with no transcript yet
  });

  it('installs the frontier without reply entries when the lookup fails before its read', async () => {
    const f = await installed({ beforeNow: async () => { if (new Error().stack!.includes('replyEntries')) throw new Error('no clock'); } });
    const logged = await rows(f);
    expect(logged.filter((r) => r.event === 'landed')).toHaveLength(1);
    expect(logged.filter((r) => r.event === 'reply-entries-failed').map((r) => r.error)).toEqual(['no clock']);
  });
});
