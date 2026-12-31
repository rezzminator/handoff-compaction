// What each party offered handoff_compaction is told of handoff-compaction before its first message. Wording only, each
// text the same bytes in every request, so it is read from the prompt cache.

import { WHAT_TO_SEND, WHEN_TO_CALL } from '../core/tool';

/**
 * What every party reads: handoff_compaction's whole description. The tool list goes out ahead of the system
 * prompt and every message, to the parties offered the tool and to no other, so no compaction rewrites it. A
 * `prompt.compose` section does not do: Claude Code (2.1.354) runs that hook for no sub-agent, and leaves its section out
 * of a chat on its own `--system-prompt-file`. It holds no line meant for main or for a sub-agent alone, and no size
 * of the run's: its example line is one.
 */
export const BASE_PROMPT = [
  "handoff-compaction replaces Claude Code's own compaction here. Your frontier, the numbered lists you write with this tool, is all you keep once a compaction drops what you have read: you wake to it and the recorded facts, and go on from its `next`, within its `orders`. look_back finds an exact old detail; which agents still run stands in the wake alone.",
  `${WHEN_TO_CALL} With \`model\`, when the user asks for another one, or with \`rewrite\`, it always compacts. A call that compacts is the last thing you write in that message: no text and no other call after it. A final reply goes in the call as \`reply\`; otherwise you go on from the wake.`,
  WHAT_TO_SEND,
  'Example: {"next": "Run the gate", "done": {"add": [{"title": "Parser merge", "text": "Parser merged, 41 tests pass"}]}, "findings": {"edit": [{"id": 4, "text": "..."}]}, "remaining": {"remove": [3]}, "places": {"parser entry": "src/parse/index.ts:40 parseAll"}, "keep_skills": []}',
].join('\n\n');

/** What a sub-agent reads besides: one note in its first request, sent as its tool list is first offered the tool (the `tool.offer` hook, whose `agentId` tells it from main). True of every wake: the brief stays while the frontier does not hold the task (lists.ts `holdsTask`). */
export const SUBAGENT_SUFFIX =
  'Your brief is gone once your frontier holds a goal and a next: put its rules in orders, in its words, and edit them when your parent changes them.';
