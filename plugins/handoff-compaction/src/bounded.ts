/** `$.clock.after`: the hooks' environment has no `setTimeout`, so the wait is passed in. */
export type After = (ms: number, fn: () => void) => { cancel: () => void };

/** `aborted`: the wait ended because the hook's signal aborted, not because the time ran out. */
export type Bounded<T> = { timedOut: true; aborted?: true } | { timedOut: false; value: T };

/**
 * The promise's value if it settles within `ms` (not finite: no time bound), else `{ timedOut: true }`.
 * A rejection passes on. The timer is cancelled whichever way it ends; the
 * promise itself is not cancelled and may settle later.
 *
 * With a `signal`, its abort ends the wait at once as `{ timedOut: true, aborted: true }`:
 * the timer belongs to the dispatch that was aborted and may never fire, and a
 * hook that waits on past its abort is a runaway to the hooks worker.
 */
export async function bounded<T>(promise: Promise<T>, ms: number, after: After, signal?: AbortSignal): Promise<Bounded<T>> {
  let timer: { cancel: () => void } | undefined;
  let onAbort: (() => void) | undefined;
  const limit = new Promise<{ timedOut: true; aborted?: true }>((resolve) => {
    if (signal !== undefined) {
      onAbort = () => resolve({ timedOut: true, aborted: true });
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    if (signal?.aborted !== true && Number.isFinite(ms)) timer = after(ms, () => resolve({ timedOut: true })); // no finite bound: only the abort ends the wait
  });
  try {
    return await Promise.race([promise.then((value) => ({ timedOut: false as const, value })), limit]);
  } finally {
    timer?.cancel();
    if (onAbort !== undefined) signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * The promise's value, or `undefined` once `signal` aborts first (at once when it already has). A rejection passes on;
 * the promise itself is not cancelled and may settle later. No timer: this is for a hook's hot path, where a wait
 * past the dispatch's abort is a runaway to the hooks worker.
 */
export async function unlessAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<{ value: T } | undefined> {
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<undefined>((resolve) => {
    onAbort = () => resolve(undefined);
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([promise.then((value) => ({ value })), aborted]);
  } finally {
    if (onAbort !== undefined) signal.removeEventListener('abort', onAbort);
  }
}

/** A wait a hook gave up because its dispatch aborted: the hook settles at once, and the work after the wait never runs. */
export class HookAborted extends Error {
  constructor(what: string) {
    super(`${what}: the hook's dispatch was aborted while it waited`);
    this.name = 'HookAborted';
  }
}

export const hookAborted = (error: unknown): error is HookAborted => error instanceof HookAborted;

/** Any `$` call its hook's dispatch aborted, "$.session.id: aborted" or "$.process.run(/bin/sh) aborted" (a run its timeout killed says more): nothing failed. shortcut: as `fsAborted`'s. */
export const callAborted = (cause: string): boolean => /\$\.(?:[\w.]+:|process\.run\(.*\)) aborted$/.test(cause);

/** A `$.fs` call its hook's dispatch aborted: Claude Code went on without the hook, so the write is held and retried like any failed one, but nothing failed.
 * shortcut: Claude Code says so only in the message, "$.fs.rename: aborted"; match a typed abort once it has one. */
export const fsAborted = (cause: string): boolean => /\$\.fs\.\w+: aborted$/.test(cause);

/**
 * The work's value, or a `HookAborted` rejection naming `what` once `signal` aborts first (at once when it already has),
 * for a wait on work another dispatch drives (a shared restore, a queued call): the waiting hook's budget runs on through it.
 * Work passed as a function is never started once `signal` has aborted; work the abort left running goes on detached,
 * and a failure of it after the abort goes to `late`, never to an unhandled rejection. No signal waits on unbounded:
 * the caller is no hook's own path.
 */
export async function untilAborted<T>(work: Promise<T> | (() => T | PromiseLike<T>), signal: AbortSignal | undefined, what: string, late?: (error: unknown) => void): Promise<T> {
  if (typeof work === 'function' && signal?.aborted === true) throw new HookAborted(what);
  const promise = typeof work === 'function' ? Promise.resolve().then(() => { if (signal?.aborted === true) throw new HookAborted(what); return work(); }) : work;
  if (signal === undefined) return promise;
  const out = await unlessAborted(promise, signal);
  if (out !== undefined) return out.value;
  if (late !== undefined) promise.catch((error: unknown) => void (hookAborted(error) || late(error)));
  throw new HookAborted(what);
}

/** A value read once a process and kept. A read that rejects, as an aborted dispatch's `$` call does, is not kept: the next caller reads again. */
export class Once<T> {
  private held: Promise<T> | undefined;
  get(read: () => Promise<T>): Promise<T> {
    if (this.held !== undefined) return this.held;
    const held = (this.held = Promise.resolve(read())); // a `$` call's own promise: no tick is added to it
    held.catch(() => void (this.held === held && (this.held = undefined))); // each caller meets the rejection itself
    return held;
  }
}

/** A file a restore could not read because an abort ended the call is no problem of the file's: the restore is cut. */
export function throwIfAborted(problems: readonly { error: string }[]): void {
  const cut = problems.find((p) => callAborted(p.error));
  if (cut !== undefined) throw new Error(cut.error);
}

/** One run at a time over a queue the caller owns: work asked for while a run is out waits as the one run after it, the
 * newest asked taking the place of an older one, so callers faster than the runs never add up. A run settles its own failures. */
export class OneRun {
  private next: (() => Promise<void>) | undefined;
  private running = false;
  /** Settles once no run is out and none waits. */
  done: Promise<void> = Promise.resolve();
  run(work: () => Promise<void>): void {
    this.next = work;
    if (!this.running) (this.running = true), (this.done = this.drain());
  }
  /** Runs `work` next unless a run asked for since already waits. */
  again(work: () => Promise<void>): void {
    if (this.next === undefined) this.run(work);
  }
  private async drain(): Promise<void> {
    try {
      for (let work = this.next; work !== undefined; work = this.next) (this.next = undefined), await work();
    } finally { this.running = false; }
  }
}

/** Settles once every chain `chains` names has settled with none replaced meanwhile: a write queued while it waits is waited for too. */
export async function chainsSettled(chains: () => readonly Promise<unknown>[]): Promise<void> {
  for (;;) {
    const seen = chains();
    await Promise.all(seen);
    if (chains().every((chain, i) => chain === seen[i])) return;
  }
}
