// The handoff_compaction tool as the model sees it: its name, description and input schema, each field's description
// the model-facing contract. frontier.ts reads what a call sends against it.

import { BASE_PROMPT } from './base-prompt';

/** The tool's name as registered; the model sees `mcp__handoff-compaction__handoff_compaction`. */
export const FORWARD_TOOL = 'handoff_compaction';

/** The base prompt, nothing appended. */
export const FORWARD_TOOL_DESCRIPTION = BASE_PROMPT;

/** An edit entry: the number, and the text or waits it replaces. */
const EDIT = { type: 'array', items: { type: 'object', required: ['id'] } } as const;

/** One list field: its three operations, each optional; an added item is an object with its title and text, a step's waits and place too, or a plain text. */
const listSchema = (description: string) => ({
  type: 'object',
  additionalProperties: false,
  description,
  properties: {
    add: { type: 'array' }, // an item is an object or a text
    remove: { type: 'array', items: { type: 'integer' } },
    edit: EDIT,
  },
});

export const FORWARD_INPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  // Required so every call weighs the loaded skills (an empty list is an answer); Claude Code refuses no plugin-tool call that lacks it, and frontier.ts stores one that does, keeping none.
  required: ['keep_skills'],
  properties: {
    reply: { type: 'string', description: "Your final message of this turn, whole: the reply to the user, or a sub-agent's message to its parent. Only when no tool call is left: the call delivers it and ends your turn." },
    goals: {
      type: 'object',
      additionalProperties: false,
      description: 'The separate pieces of work the user asked for, a short name each: `add` ["Price increase"]. A new ask is a new goal, never written over another. `close` [{"id": 2, "result": "merged as 4f2c, 41 tests pass"}] when the user calls it finished or dropped: the result keeps every value, name and path he may ask for again, and what only that goal needed leaves in the same call.',
      properties: {
        add: { type: 'array', items: { type: 'string' } },
        edit: EDIT,
        close: { type: 'array', items: { type: 'object', required: ['id'] } },
      },
    },
    next: { type: 'string', description: 'Every call: the first concrete action after the wake.' },
    decisions: listSchema("Rulings on how something gets done, the user's in his words, each with its undo."),
    done: listSchema('Finished pieces, each with how it was verified and each figure with its command.'),
    remaining: listSchema('Every step left, in order. A step may add "before": 4, its place, and "waits": an agent\'s id or name, or "user".'),
    blocked: listSchema('Questions and choices on hold until the user answers, in his words.'),
    findings: listSchema('What the work found out, while it is still acted on: causes, measurements with figure and source, your own choices with why, errors verbatim, commands you will run again.'),
    orders: listSchema("Rules of the user's that bind the rest of the work (a prohibition, a limit), in his words; an instruction for one part of the work is a step in remaining. Edit one he changes. One he lifts leaves whole, with no note that it was lifted. You lift only a rule given for a goal now closed."),
    places: { type: 'object', additionalProperties: { type: ['string', 'null'] }, description: 'Where things are, so you open them instead of searching again: {"what you had to look for": "path:line name"}. A key sent again replaces its place, null removes it.' },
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
      description: 'Files put into the new context: [{"path": "/absolute/path", "lines": "10-40,60-85", "why": "one line"}], 250 lines each at most.',
      items: { type: 'object', additionalProperties: false, required: ['path'], properties: { path: { type: 'string' }, lines: { type: 'string' }, why: { type: 'string' } } },
    },
    keep_skills: { type: 'array', items: { type: 'string' }, description: 'Every call: the loaded skills and commands the work ahead still follows, by name; [] for none. Only these keep their text and their rules: keep a mode the user switched on until he lifts it, drop a manual whose step is finished.' },
    model: { type: 'string', description: 'The model to continue on, as the user names it, only when he asks for it (a sub-agent: when its brief does); never /model or a reload.' },
    cache_1h: { type: 'boolean', description: "true: the main chat's prompt cache lasts 1 hour from this compaction on; false: 5 minutes. Leave it out to keep it as it is." },
    now: { type: 'boolean', description: 'true only when the user asks to compact now: this call compacts at any context size.' },
    rewrite: { type: 'boolean', description: 'true when a notice says your frontier is over-sized, or when the user asks you to rewrite it: this one call then holds the whole frontier, every item sent with `add`, whatever it leaves out is gone, and it compacts at once at any context size. Merge duplicates, drop what is lifted or wrong, copy orders and remaining word for word.' },
  },
} as const;
