// The handoff_compaction tool as the model sees it: its name, description and input schema, each field's description
// the model-facing contract (core/tool.ts words the fields both engines have). frontier.ts reads what a call sends against it.

import { FIELDS } from '../core/tool';
import { BASE_PROMPT } from './base-prompt';

/** The tool's name as registered; the model sees `mcp__handoff-compaction__handoff_compaction`. */
export const FORWARD_TOOL = 'handoff_compaction';

/** The base prompt, nothing appended. */
export const FORWARD_TOOL_DESCRIPTION = BASE_PROMPT;

export const FORWARD_INPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  // Required so every call goes through what it holds and weighs the loaded skills (an empty list is an answer); Claude Code refuses no plugin-tool call that lacks one, and frontier.ts stores one that does, changing no list and keeping no skill.
  required: ['changes', 'keep_skills'],
  properties: {
    reply: { type: 'string', description: "Your final message of this turn, whole: the reply to the user, or a sub-agent's message to its parent. Only when no tool call is left: the call delivers it and ends your turn." },
    changes: { type: 'string', description: FIELDS.changes },
    storage: {
      type: 'object',
      additionalProperties: false,
      description: 'Files that outlive every compaction, listed in each wake: `add` [{"name": "survey.md", "description": "one line the wake shows", "value": "the whole text"}], without value to list a file you wrote there yourself; `remove` ["survey.md"].',
      properties: {
        add: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name'], properties: { name: { type: 'string' }, description: { type: 'string' }, value: { type: 'string' } } } },
        remove: { type: 'array', items: { type: 'string' } },
      },
    },
    load_files: {
      type: 'array',
      description: FIELDS.load_files,
      items: { type: 'object', additionalProperties: false, required: ['path'], properties: { path: { type: 'string' }, lines: { type: 'string' }, why: { type: 'string' } } },
    },
    keep_skills: { type: 'array', items: { type: 'string' }, description: FIELDS.keep_skills },
    model: { type: 'string', description: 'The model to continue on, as the user names it, only when he asks for it (a sub-agent: when its brief does); never /model or a reload.' },
    cache_1h: { type: 'boolean', description: "true: the main chat's prompt cache lasts 1 hour from this compaction on; false: 5 minutes. Leave it out to keep it as it is." },
    now: { type: 'boolean', description: FIELDS.now },
    rewrite: { type: 'boolean', description: FIELDS.rewrite },
  },
} as const;
