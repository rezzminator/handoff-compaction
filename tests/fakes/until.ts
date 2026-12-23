/**
 * Polls until `ready` holds. No deadline: a slow machine is no failure, and a wait that never ends is a hang,
 * which CI's `timeout-minutes` catches.
 */
export async function until(ready: () => boolean | Promise<boolean>): Promise<void> {
  while (!(await ready())) await new Promise((resolve) => setTimeout(resolve, 5));
}

/** A promise a test holds open until it calls `release`: a slow read, without the clock. */
export function latch(): { promise: Promise<undefined>; release: () => void } {
  let release: () => void = () => {};
  const promise = new Promise<undefined>((resolve) => (release = () => resolve(undefined)));
  return { promise, release };
}

/** `$.clock.after` under the test's hand: a timer fires only when `fire` names its wait, never because the machine was slow. */
export function manualClock() {
  const timers = new Set<{ ms: number; fn: () => void }>();
  return {
    after: (ms: number, fn: () => void) => {
      const timer = { ms, fn };
      timers.add(timer);
      return { cancel: () => void timers.delete(timer) };
    },
    waiting: (ms: number): boolean => [...timers].some((t) => t.ms === ms),
    fire: (ms: number): void => {
      for (const timer of [...timers]) if (timer.ms === ms) (timers.delete(timer), timer.fn());
    },
  };
}

/**
 * A request begun while a restore is held: once its bound is armed, fires it and returns when the request has gone out.
 * With `first` (that request) and `restore`, the restore then lands and the request ends.
 */
export async function firstPastBound(clock: ReturnType<typeof manualClock>, ms: number, sent: readonly unknown[], first?: Promise<unknown>, restore?: { release: () => void }): Promise<void> {
  await until(() => clock.waiting(ms));
  clock.fire(ms);
  await until(() => sent.length === 1);
  restore?.release();
  await first;
}

/** The restore of what main kept, as a reloaded plugin reads it back: main's `$.state` prompts wait for `restored`; a sub-agent's own restore is not slowed. */
export const slowRestore = (restored: Promise<undefined>) => (ref: { key: string; id?: string }): Promise<undefined> | undefined =>
  ref.key === 'prompts' && ref.id?.endsWith('/main') === true ? restored : undefined;
