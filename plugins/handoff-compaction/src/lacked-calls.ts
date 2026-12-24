import type { Fs } from './disk';

/** The `$.fs` calls the first Claude Code with function hooks lacked (in its type file of 2.1.325 neither is there), and what the plugin does without each. */
const LATER_CALLS = { rename: 'its files are written in place, a copy beside each record file in case a write is cut short', remove: 'a failed write leaves its temporary file behind' } as const;
export type LaterCall = keyof typeof LATER_CALLS;

/**
 * Which of LATER_CALLS this Claude Code lacks. Each is called once, on a path in `folder` that is never there: the adapter
 * cannot ask `typeof $.fs.remove`, which reads `$.fs` as a value and Claude Code's static check refuses. A call that is not
 * there is a TypeError; any other failure is the call answering.
 */
export async function lackedCalls(files: Required<Pick<Fs, LaterCall>>, folder: string): Promise<Set<LaterCall>> {
  const none = `${folder}/.never-there`, lacking = new Set<LaterCall>();
  const tried: Record<LaterCall, () => Promise<void>> = { rename: () => files.rename(none, `${none}-moved`), remove: () => files.remove(none) };
  for (const name of Object.keys(tried) as LaterCall[]) await tried[name]().catch((error: unknown) => { if (error instanceof TypeError && /is not a function/.test(error.message)) lacking.add(name); });
  return lacking;
}

/** The one warning a start says for the calls it lacks; undefined when it lacks none. */
export function lackedWarning(lacking: ReadonlySet<LaterCall>): { line: string; row: Record<string, unknown> } | undefined {
  const names = [...lacking], first = names[0];
  return first === undefined ? undefined : { line: `handoff-compaction: this Claude Code's plugin API has ${names.map((name) => `no fs.${name}`).join(' and ')}, which the plugin needs: ${LATER_CALLS[first]}. Update Claude Code.`, row: { event: 'api-missing', calls: names } };
}
