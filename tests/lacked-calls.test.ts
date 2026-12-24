// A session on a Claude Code whose plugin API lacks calls the plugin uses, driven through the hooks: what reaches the disk, and what the user is told.
import { basename } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { begin, cleanup, level, logged, step, store, type Fake } from './fakes/session.ts';
import type { Script } from './fakes/engine.ts';

afterEach(cleanup);

describe('a Claude Code whose plugin API lacks calls the plugin uses', () => {
  const root = (f: Fake) => `${f.home}/.local/state/handoff-compaction/${basename(f.home)}/session-1`;
  const UPDATE = 'Update Claude Code.';
  it.each<[string, string[], string]>([
    ['neither $.fs.rename nor $.fs.remove', ['fs.rename', 'fs.remove'], `this Claude Code's plugin API has no fs.rename and no fs.remove, which the plugin needs: its files are written in place, a copy beside each record file in case a write is cut short. ${UPDATE}`],
    ['no $.fs.remove', ['fs.remove'], `this Claude Code's plugin API has no fs.remove, which the plugin needs: a failed write leaves its temporary file behind. ${UPDATE}`],
  ])('%s: every save lands, and one warning at the start names what is missing', async (_name, lacks, line) => {
    const files: NonNullable<Script['files']> = {}, f = await begin({ lacks, files });
    expect(f.texts()).toEqual([line]);
    for (const tokens of [40_000, 50_000]) (await step(f, tokens), await store(f));
    expect([await level(f, 'errors'), await logged(f, 'warnings', 'api-missing'), f.texts()]).toEqual([[], [line], [line]]);
    const saved = (name: string) => JSON.parse(files[`${root(f)}/${name}`]!.content);
    expect([saved('frontier.json').next, saved('state.json').floor, Object.keys(files).filter((path) => path.includes('.tmp-'))]).toEqual(['Wire session.compact.', 40_000, []]);
    const copies = ['frontier.json', 'state.json'].map((name) => files[`${root(f)}/${name}.whole`]?.content === files[`${root(f)}/${name}`]!.content);
    expect(copies).toEqual(lacks.includes('fs.rename') ? [true, true] : [false, false]);
  });

  it('says nothing where the API has them all', async () => {
    const f = await begin();
    await step(f, 40_000);
    expect([f.texts(), await logged(f, 'warnings', 'api-missing')]).toEqual([[], []]);
  });
});
