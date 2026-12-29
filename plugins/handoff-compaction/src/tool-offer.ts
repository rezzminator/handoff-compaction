/** What a loop's `tool.offer` events and its spawn say about whether it has `handoff_compaction`. */
export type ToolFacts = {
  /** A tool list asked for the loop: any tool of a sub-agent's, main's `look_back`. */
  listed?: boolean;
  /** `handoff_compaction` was asked about for the loop: it is in that loop's pool. */
  offered?: boolean;
  /** The loop was seen spawned here, not as a fork or a resume, with `handoff_compaction` registered: its whole list is asked. */
  spawned?: boolean;
};

/** What `Parties.ignored` answers for a loop that has no `handoff_compaction`, where an ignored model's list entry stands. */
export const NOT_OFFERED = 'no handoff_compaction tool';

/** Records one `tool.offer` event on the loop's facts; nothing while `forward`, the registered `handoff_compaction`, has no name yet. */
export function noteOffer(facts: ToolFacts, e: { tool?: string; for: string; agentId?: string }, forward: string | undefined, lookBack: string | undefined): void {
  if (forward === undefined) return;
  if (e.tool === forward) facts.offered = true;
  else if (e.for === 'list' && (e.agentId !== undefined || e.tool === lookBack)) facts.listed = true;
}

/**
 * Whether the loop was never offered `handoff_compaction`: its list was asked for, without it, and it has had a request
 * answered, so the list is complete. A sub-agent must also have been seen spawned here: a fork, a resume and a loop older
 * than a plugin reload are asked only for what joins later, which says nothing of the rest.
 */
export function lacksTool({ key, listed, offered, spawned, requests }: ToolFacts & { key: string; requests: number }): boolean {
  return listed === true && offered !== true && requests > 0 && (key === 'main' || spawned === true);
}
