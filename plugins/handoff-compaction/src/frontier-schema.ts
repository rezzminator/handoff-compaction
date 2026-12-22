// The handoff_compaction tool as the model sees it: its name, description and input schema, each field's description
// the model-facing contract. frontier.ts reads what a call sends against it.

import { REWRITE_LIST_DESCRIPTION, REWRITE_NEXT_DESCRIPTION } from './frontier-rewrite-text';
import { ADD_DESCRIPTION, EDIT_DESCRIPTION, GOALS_ADD, GOALS_CLOSE, GOALS_DESCRIPTION, ORDERS_DESCRIPTION, REMOVE_DESCRIPTION, REWRITE_GOALS_DESCRIPTION } from './goals-text';
import type { ListName } from './lists';

/** The lists whose items are texts the model numbers by item: every list but goals. */
type ItemList = Exclude<ListName, 'goals'>;

/** The tool's name as registered; the model sees `mcp__handoff-compaction__handoff_compaction`. */
export const FORWARD_TOOL = 'handoff_compaction';

export const FORWARD_TOOL_DESCRIPTION =
  'Compacts your context — call it when a handoff-compaction notice asks, and when the user asks for another model ("change the model", "jump into opus"): a call with `model` is the switch and always compacts; any other call on a small context only updates your frontier. A compaction drops what you have read; the frontier stays: numbered lists, so send only changes: add items, remove or edit by number; what you leave out stays. One fact or step per item, each added with a title of two or three words: the user reads the frontier by its titles. MANDATORY: keep it clean: each call removes what is finished, lifted or wrong, edits what changed. Always stores. Example: handoff_compaction({"next": "Run the gate", "done": {"add": [{"title": "Parser merge", "text": "Parser merged, 41 tests pass"}]}, "remaining": {"remove": [3]}}). Exact text you stored → Read its storage file; one you did not foresee → look_back.';

/** What each list holds, as its field's description says it. */
const LIST_DESCRIPTION: Record<ItemList, string> = {
  decisions: "Every ruling the user gave on how something gets done, in the user's words, each with its undo when one exists. A question the user put on hold goes to blocked.",
  done: 'Finished pieces, each with how it was verified; every figure with the command that produced it.',
  remaining: 'Every step left, in order. An added step lands last, or before a step it names: {"before": 4, "text": "..."}.',
  blocked: "Every question or choice on hold until the user answers, in the user's words; removed once answered.",
  findings: 'Everything the work found out: each cause, measurement and result of an investigation, audit or test, one per item with its figure and where it came from, kept until it is acted on or disproved; then your own choices with why, errors verbatim, the commands and recipes you will need again.',
  orders: ORDERS_DESCRIPTION,
};

/** An edit entry: the number, and the text or waits it replaces (goals-text.ts `EDIT_DESCRIPTION`). */
const EDIT = { type: 'array', description: EDIT_DESCRIPTION, items: { type: 'object', required: ['id'] } } as const;

/** One list field: its three operations, each optional; an added item is an object with its title and text, a step's waits and place too, or a plain text (goals-text.ts `ADD_DESCRIPTION`). */
const listSchema = (name: ItemList) => ({
  type: 'object',
  additionalProperties: false,
  description: LIST_DESCRIPTION[name],
  properties: {
    add: { type: 'array', description: ADD_DESCRIPTION[name] }, // an item is an object or a text: its description says which
    remove: { type: 'array', description: REMOVE_DESCRIPTION, items: { type: 'integer' } },
    edit: EDIT,
  },
});

export const FORWARD_INPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  // Required so every call weighs the loaded skills (an empty list is an answer); Claude Code refuses no plugin-tool call that lacks it, and frontier.ts stores one that does, keeping none.
  required: ['keep_skills'],
  properties: {
    reply: { type: 'string', description: "Your final message of this turn, whole and word for word: the main chat's reply to the user (a final report, a question, a wait on agents) or a sub-agent's message to its parent. Pass it only when no tool call is left this turn: the call ends your turn and delivers this text as your message, so write nothing after it. next then names what follows the reply, never the reply itself." },
    goals: {
      type: 'object',
      additionalProperties: false,
      description: GOALS_DESCRIPTION,
      properties: {
        add: { type: 'array', description: GOALS_ADD, items: { type: 'string' } },
        edit: EDIT,
        close: { type: 'array', description: GOALS_CLOSE, items: { type: 'object', required: ['id'] } },
      },
    },
    next: { type: 'string', description: 'Every call: the first concrete action after the wake.' },
    decisions: listSchema('decisions'),
    done: listSchema('done'),
    remaining: listSchema('remaining'),
    blocked: listSchema('blocked'),
    findings: listSchema('findings'),
    orders: listSchema('orders'),
    storage: {
      type: 'object',
      additionalProperties: false,
      description: 'Files that outlive every compaction, for text you will need again word for word and that is too long for a findings item: a brief or prompt you sent to an agent and may send again or check, a command recipe, a result table, a report you still act on. Write each once (name, description, value) and Read it when needed; the wake lists each by name and description.',
      properties: {
        add: {
          type: 'array',
          description: '[{"name": "survey.md", "description": "one line the wake shows", "value": "the whole content"}] writes the file; without value it lists a file you wrote in the storage folder, or changes a listed entry\'s description.',
          items: { type: 'object', additionalProperties: false, required: ['name'], properties: { name: { type: 'string' }, description: { type: 'string' }, value: { type: 'string' } } },
        },
        remove: { type: 'array', description: 'Names to stop listing: ["survey.md"].', items: { type: 'string' } },
      },
    },
    load_files: {
      type: 'array',
      description: 'Files read into the new context when it installs: each up to 250 lines; a longer file or range carries its first 250 and names where to Read the rest.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['path'],
        properties: {
          path: { type: 'string', description: 'Absolute path.' },
          lines: { type: 'string', description: 'Line ranges, like "10-40" or "1-60,160-185".' },
          why: { type: 'string', description: "One line, shown as the caption above the file's content." },
        },
      },
    },
    keep_skills: { type: 'array', items: { type: 'string' }, description: 'Every call: the loaded skills and commands the work ahead still follows, by name; [] when none. Each named one is carried whole. One left out is gone from your context, only its name stays, and its rules stop applying unless you load it again: keep a mode the user switched on until they lift it and a manual for a step still ahead, drop a manual whose step is finished.' },
    model: { type: 'string', description: 'The model you continue on, as the user names it (opus, sonnet, haiku or a full id): send it whenever the user asks for another model ("change the model", "jump into opus", "switch to sonnet"), a sub-agent only when its brief asks; this call is the only model switch, never /model or a reload. Never on your own judgment.' },
    cache_1h: { type: 'boolean', description: "True: the main chat's prompt cache lasts 1 hour from the compaction this call feeds; false: 5 minutes. The compaction rewrites the cache anyway, so the change adds only the system-and-tools prefix written once. Omit to leave it as it is." },
  },
} as const;

/** The frontier_rewrite tool's input: the same fields as handoff_compaction's, goals, next and each list sent whole (goals a plain array of texts, every other list's items a text or one with its title, a step's with its waits); its words are frontier-rewrite-text.ts's and goals-text.ts's. */
const rewriteList = (name: ItemList) => ({ type: 'array', description: REWRITE_LIST_DESCRIPTION[name] });
export const REWRITE_INPUT_SCHEMA = {
  ...FORWARD_INPUT_SCHEMA,
  properties: {
    ...FORWARD_INPUT_SCHEMA.properties,
    goals: { type: 'array', description: REWRITE_GOALS_DESCRIPTION, items: { type: 'string' } },
    next: { type: 'string', description: REWRITE_NEXT_DESCRIPTION },
    decisions: rewriteList('decisions'),
    done: rewriteList('done'),
    remaining: rewriteList('remaining'),
    blocked: rewriteList('blocked'),
    findings: rewriteList('findings'),
    orders: rewriteList('orders'),
  },
} as const;
