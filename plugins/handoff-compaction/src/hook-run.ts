// How every hook runs: it settles at its dispatch's abort, whatever it waits on. Claude Code ends the hooks worker every
// plugin shares once a hook of one plugin runs on past its abort twice in a row ("ignored its signal 2 times in a row"),
// and that plugin stays out until a reload. Pure: the adapter's `hooked` and `hookedStream` are its only callers, and
// tests/hook-run.test.ts holds every registration to them.

import { hookAborted, HookAborted, unlessAborted } from './bounded';

/** How long the aborts of one hook fold into the row its first one wrote. */
export const ABORT_FOLD_MS = 60_000;

/** Aborts fold by hook: the first writes its row at once, those within `ABORT_FOLD_MS` of it are counted, and the count goes on the hook's next row, or on one of its own at session end, so an overloaded machine that aborts every hook never floods the log. */
export class AbortFold {
  private readonly open = new Map<string, { since: number; folded: number }>();
  /** The aborts to count on the row this one writes, or undefined: counted, no row. */
  add(hook: string, now: number): number | undefined {
    const streak = this.open.get(hook);
    if (streak !== undefined && now - streak.since < ABORT_FOLD_MS) return void streak.folded++;
    this.open.set(hook, { since: now, folded: 0 });
    return streak?.folded ?? 0;
  }
  /** Each hook's count no row carried yet: the session is ending. */
  drain(): { hook: string; folded: number }[] {
    const out = [...this.open].filter(([, streak]) => streak.folded > 0).map(([hook, streak]) => ({ hook, folded: streak.folded }));
    this.open.clear();
    return out;
  }
}

/** How many microtask turns an aborted hook's own answer to its abort gets before it is cut: that answer is code and shared
 * promises already settled, never a host's answer, so turns bound it and no clock does, which on a starved machine would. */
export const ABORT_TURNS = 500;

/** A row an aborted hook leaves: `hook` its event, `where` the wait or function the abort ended. */
export type AbortRow = Record<string, unknown> & { event: 'hook-aborted'; hook: string; where: string };
/** One dispatch: the hook's event, whether its abort already left a row, and whether it was cut, after which its work passes the event on no more. */
type Dispatch = { hook: string; said: boolean; cut: boolean };
/** Where a run writes: `aborted` once at its abort (`HookRuns.row` turns it into a row), `late` a failure of the work the cut left running. */
export type HookDoors = { aborted: (where: string, error: string) => void; late: (error: unknown) => void };
type Next<E, R> = ((e: E) => Promise<R>) & { readonly signal: AbortSignal };

/** The dispatches running, each known by its signal, and the rows their aborts leave. */
export class HookRuns {
  private readonly dispatches = new WeakMap<AbortSignal, Dispatch>();
  private readonly aborts = new AbortFold();

  /** The row an abort leaves, or none: one a dispatch, the first and most exact, the aborts of one hook folded (`AbortFold`). No signal: work of no dispatch, named by `where`. */
  row(signal: AbortSignal | undefined, row: Record<string, unknown> & { where: string }, now: number): AbortRow | undefined {
    const dispatch = signal === undefined ? undefined : this.dispatches.get(signal), hook = dispatch?.hook ?? row.where;
    if (dispatch?.said) return undefined;
    if (dispatch !== undefined) dispatch.said = true;
    const folded = this.aborts.add(hook, now);
    return folded === undefined ? undefined : { event: 'hook-aborted', hook, ...row, ...(folded > 0 ? { folded } : {}) };
  }

  /** The counts no row carried yet, one row a hook: the session is ending. */
  drain(): AbortRow[] {
    return this.aborts.drain().map(({ hook, folded }) => ({ event: 'hook-aborted', hook, where: hook, folded }));
  }

  /**
   * Runs one hook's `body`. `pass` passes the event on, and passes nothing once the hook was cut, as Claude Code went on
   * without it. A cut hook answers `cut`'s, else what `pass` last brought, else rejects with the abort (a redraw draws nothing); its work goes on detached.
   */
  async run<E, R, T>(hook: string, next: Next<E, R>, body: (pass: (e: E) => Promise<R>) => Promise<T>, doors: HookDoors, cut?: () => NoInfer<T>): Promise<T | R> {
    const dispatch = this.begin(hook, next.signal);
    let passed: { value: R } | undefined;
    const pass = (e: E): Promise<R> => (dispatch.cut ? Promise.reject(new HookAborted(hook)) : next(e).then((value) => (passed = { value }).value));
    const run = this.held<T | R>(dispatch, body(pass), next.signal, doors, () => {
      if (cut !== undefined) return cut();
      if (passed !== undefined) return passed.value;
      throw new HookAborted(hook);
    });
    // Claude Code cuts a redraw whenever it redraws again, and prints a render hook that throws then as a rejected call:
    // a cut one with nothing to answer draws nothing, quietly. Its abort's row is written; any other error stays the hook's.
    if (hook !== 'ui.render') return run;
    return run.catch((error: unknown) => {
      if (next.signal.aborted && hookAborted(error)) return { type: 'Box', props: { display: 'none' } } as R;
      throw error;
    });
  }

  /** `run` for a streaming hook: each pull of `body` is held to the abort. A pull cut goes on detached, so the reading of a response that still lands is kept, and no piece after it is asked for. */
  async *stream<P, T>(hook: string, signal: AbortSignal, body: AsyncGenerator<P, T>, doors: HookDoors): AsyncGenerator<P, T> {
    const dispatch = this.begin(hook, signal);
    let ended = false;
    try {
      for (;;) {
        const step = await this.held(dispatch, body.next(), signal, doors, (): never => { throw new HookAborted(hook); });
        ended = step.done === true;
        if (step.done) return step.value;
        yield step.value;
      }
    } catch (error) {
      ended = !dispatch.cut; // a body that threw is over
      throw error;
    } finally {
      if (!ended) { // left by Claude Code at a piece, or cut: the body is closed once its pull returns
        const closed = body.return(undefined as never).catch((error: unknown) => void (hookAborted(error) || doors.late(error)));
        if (!dispatch.cut) await unlessAborted(closed, signal);
      }
    }
  }

  private begin(hook: string, signal: AbortSignal): Dispatch {
    const dispatch = { hook, said: false, cut: false };
    this.dispatches.set(signal, dispatch);
    return dispatch;
  }

  /** The answer while `signal` stands; once it aborts, the one the hook gives to that within `ABORT_TURNS`, else `cut`'s. */
  private async held<T>(dispatch: Dispatch, answer: Promise<T>, signal: AbortSignal, doors: HookDoors, cut: () => T): Promise<T> {
    const first = await unlessAborted(answer, signal);
    if (first !== undefined) return first.value;
    let own: (() => T) | undefined;
    answer.then((value) => (own = () => value), (error: unknown) => (own = () => { throw error; }));
    for (let turn = 0; turn < ABORT_TURNS && own === undefined; turn++) await undefined;
    doors.aborted(dispatch.hook, new HookAborted(dispatch.hook).message);
    if (own !== undefined) return own();
    dispatch.cut = true;
    answer.catch((error: unknown) => void (hookAborted(error) || doors.late(error)));
    return cut();
  }
}
