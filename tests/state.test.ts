import { describe, expect, it } from 'vitest';
import { newState } from '../plugins/handoff-compaction/src/state.ts';

describe('the state a process begins with', () => {
  it.each<[string, unknown, string[]]>([
    ['options handed to register are named, their values unread', { ceiling: '1', debug: true }, ['ceiling', 'debug']],
    ['no options', undefined, []],
    ['a null', null, []],
  ])('%s', (_name, options, ignored) => {
    expect(newState(options).ignoredOptions).toEqual(ignored);
  });

  it('holds its own once-a-process reads and tries, none shared with another', async () => {
    const one = newState({}), two = newState({});
    one.toolTries.look_back = 3;
    expect(two.toolTries.look_back).toBe(0);
    expect(await one.sessionId.get(async () => 'session-1')).toBe('session-1');
    expect(await one.sessionId.get(async () => 'session-2')).toBe('session-1');
    expect(await two.sessionId.get(async () => 'session-2')).toBe('session-2');
  });
});
