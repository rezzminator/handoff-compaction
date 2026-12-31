/** One prompt a party received, as the build before the facts journal kept it for a session: the user's message, the brief or a coordinator's message; read once to fill a party folder with no journal (restart.ts `restartFacts`), nothing writes it any more. */
export type HandoffCompactionPrompt = { kind: 'user' | 'received' | 'brief'; at: number; text: string; command?: string; origin?: string; description?: string; subagentType?: string; spawnedBy?: string };

/** One skill a party loaded, as the build before the facts journal kept it for a session: its latest text; read once like the prompts, nothing writes it any more. */
export type HandoffCompactionSkill = { at: number; skill: string; text: string; how: 'skill-tool' | 'typed-command' | 'preload' | 'ambiguous'; source?: string; path?: string; keep?: true; description?: string };

/** One standing order the previous build kept for a party, read once to seed its numbered orders (orders.ts `keptOrders`); nothing writes it any more. */
export type HandoffCompactionOrder = { order: string };

/** What Claude Code measured of one handoff_compaction call's request, the skills its coming wake drops and carries, where its context number turns colour, and its places and storage files (call-row.ts `CallMeasure`). */
export type HandoffCompactionCall = { output?: number; context?: number; skills?: { drops: string[]; carries: string[]; kept?: string[] }; limit?: { warn: number; alarm: number; most: number }; places?: { key: string; place?: string; mark?: '+' | '~' | '-' }[]; storage?: { name: string; description?: string }[] };

/** The session's call rows as kept with the conversation (call-tables.ts): what each draws by its key, its lists' items as numbers into `items`, where each item stands once. */
export type HandoffCompactionCalls = { items: { id: number; text: string; was?: string; title?: string; waits?: string }[]; rows: Record<string, HandoffCompactionCall & { items?: Record<string, number[]> }> };

/** One install's card (wake-row.ts `WakeCard`). */
export type HandoffCompactionCard = { before?: number; after?: number; window?: number; items?: number; chars?: number; facts: number; storage: number; skills: string[] };

/** The messages the session's installs kept by handle (kept.ts `KeptCopiesTable`). */
export type HandoffCompactionCopies = { kept: [string, string[]][]; waiting: string[]; entries: string[] };

/** The newest Stop event's background shells and crons (ledger.ts `ShellsEntry`), kept for a plugin reload alone (restart.ts `restartShells`). */
export type HandoffCompactionShells = { at: number; tasks: { id: string; type: string; status: string; description: string; command?: string }[]; crons: { id: string; schedule: string; recurring: boolean; prompt: string }[] };

/** The background commands of this process (tasks.ts `TaskLog`, less `unsaved`), kept for a plugin reload alone: each open one with its id when its call was answered with one, its party (`unknown`: the caller could not be named) and whether it dies with its caller; the ids known ended; `unread` when earlier ones may be missing. */
export type HandoffCompactionTasks = { open: { id?: string; type: 'shell' | 'monitor'; at: number; party: 'main' | 'unknown' | `agent:${string}` | `spawn:${string}`; command: string; endsWithOwner?: true }[]; ended: string[]; unread?: true };

declare module 'claude-code' {
  interface PluginState {
    /** Each party's newest prompts the build before the facts journal kept, by `{session id}/{party}`. */
    /** Each party's loaded skills that build kept, latest text per skill, by the same id. */
    /** The standing orders the previous build kept for each party, by the same id, read once to seed its numbered orders. */
    /** What each handoff_compaction call's row draws beside its own props, the session's newest calls, kept with the conversation. */
    /** Each install's card, by its wake row's key (wake-row.ts `rowKey`), the session's newest installs. */
    /** The messages the session's installs kept by handle, so a kept copy draws nothing after a plugin reload too. */
    /** The newest background shells snapshot, set with no `lasts`: a plugin reload reads it back, a new process does not. */
    /** The background commands' record, set as the snapshot is. */
    'handoff-compaction': { prompts: StateFamily<HandoffCompactionPrompt[]>; skills: StateFamily<HandoffCompactionSkill[]>; orders: StateFamily<HandoffCompactionOrder[]>; calls: HandoffCompactionCalls; cards: Record<string, HandoffCompactionCard>; copies: HandoffCompactionCopies; shells: HandoffCompactionShells; tasks: HandoffCompactionTasks; /** By session id: the renamed variables were said. */ renamedSaid: StateFamily<boolean> };
  }
}
