import { configuredMost, k } from './nudge';

// What each party offered handoff_compaction is told of handoff-compaction before its first message. Wording only, each
// text the same bytes in every request, so it is read from the prompt cache.

/** The context size the base prompt's example line shows; held to the most it names. */
const EXAMPLE_SIZE = 152_000;

/**
 * What every party reads: handoff_compaction's whole description. The tool list goes out ahead of the system
 * prompt and every message, to the parties offered the tool and to no other, so no compaction rewrites it. A
 * `prompt.compose` section does not do: Claude Code (2.1.354) runs that hook for no sub-agent, and leaves its section out
 * of a chat on its own `--system-prompt-file`. It holds no line meant for main or for a sub-agent alone. `most` is the
 * size its example line names, the configured one (nudge.ts `configuredMost`).
 */
export const basePrompt = (most: number): string => [
  "handoff-compaction replaces Claude Code's own compaction here. Your frontier, the numbered lists you write with this tool, is all you keep once a compaction drops what you have read: you wake to it and the recorded facts, and go on from its `next`, within its `orders`. look_back finds an exact old detail; which agents still run stands in the wake alone.",
  `You keep your own context small: every request re-sends all of it. \`[Context-size: ${k(Math.min(EXAMPLE_SIZE, most))} of ${k(most)}]\` after a tool result gives its size and the most it may reach, and means a call now compacts; before that a call only updates the frontier. When a notice asks for the call, make it between two steps, at the end of the edit or check in hand, never of the whole work: the last result saved, nothing read yet for the next, an unfinished step left in \`remaining\`. With \`model\`, when the user asks for another one, or with \`rewrite\`, it always compacts.`,
  'Send only changes. Every call also removes what is finished, lifted, wrong or of no more use, edits what changed, and records the outcome of every message of the user or your parent. One fact or step an item.',
  'Example: {"next": "Run the gate", "done": {"add": [{"title": "Parser merge", "text": "Parser merged, 41 tests pass"}]}, "findings": {"edit": [{"id": 4, "text": "..."}]}, "remaining": {"remove": [3]}, "places": {"parser entry": "src/parse/index.ts:40 parseAll"}, "keep_skills": []}',
].join('\n\n');

/** The base prompt under the shipped sizes. */
export const BASE_PROMPT = basePrompt(configuredMost([]));

/** What a sub-agent reads besides: one note in its first request, sent as its tool list is first offered the tool (the `tool.offer` hook, whose `agentId` tells it from main). True of every wake: the brief stays while the frontier does not hold the task (lists.ts `holdsTask`). */
export const SUBAGENT_SUFFIX =
  'Your brief is gone once your frontier holds a goal and a next: put its rules in orders, in its words, and edit them when your parent changes them.';
