// The handoff_compaction tool as registered (frontier-schema.ts): its name, and every field's schema and description, exact.
import { describe, expect, it } from 'vitest';
import { FORWARD_INPUT_SCHEMA, FORWARD_TOOL, FORWARD_TOOL_DESCRIPTION } from '../plugins/handoff-compaction/src/frontier-schema.ts';
import { LOAD_FILE_MAX_LINES } from '../plugins/handoff-compaction/core/limits.ts';
import { WHY_MAX_CHARS } from '../plugins/handoff-compaction/src/frontier.ts';

const list = (description: string) => ({ type: 'object', additionalProperties: false, description, properties: { add: { type: 'array' }, remove: { type: 'array', items: { type: 'integer' } }, edit: { type: 'array', items: { type: 'object', required: ['id'] } } } });
const WORDS = {
  reply: "Your final message of this turn, whole: the reply to the user, or a sub-agent's message to its parent. Only when no tool call is left: the call delivers it and ends your turn.",
  goals: "The separate pieces of work the user asked for, a short name each: `add` [\"Price increase\"]. A new ask is a new goal, never written over another. `close` [{\"id\": 2, \"result\": \"merged as 4f2c, 41 tests pass\"}] when the user calls it finished or dropped: the result keeps every value, name and path he may ask for again, and what only that goal needed leaves in the same call.",
  next: "Every call: the first concrete action after the wake.",
  decisions: "Rulings on how something gets done, the user's in his words, each with its undo.",
  done: "Finished pieces, each with how it was verified and each figure with its command.",
  remaining: "Every step left, in order. A step may add \"before\": 4, its place, and \"waits\": an agent's id or name, or \"user\".",
  blocked: "Questions and choices on hold until the user answers, in his words.",
  findings: "What the work found out, while it is still acted on: causes, measurements with figure and source, your own choices with why, errors verbatim, commands you will run again.",
  orders: "Rules of the user's that bind the rest of the work (a prohibition, a limit), in his words; an instruction for one part of the work is a step in remaining. Edit one he changes. One he lifts leaves whole, with no note that it was lifted. You lift only a rule given for a goal now closed.",
  places: "Where things are, so you open them instead of searching again: {\"what you had to look for\": \"path:line name\"}. A key sent again replaces its place, null removes it.",
  storage: "Files that outlive every compaction, listed in each wake: `add` [{\"name\": \"survey.md\", \"description\": \"one line the wake shows\", \"value\": \"the whole text\"}], without value to list a file you wrote there yourself; `remove` [\"survey.md\"].",
  load_files: "Files put into the new context: [{\"path\": \"/absolute/path\", \"lines\": \"10-40,60-85\", \"why\": \"one line\"}], 250 lines each at most.",
  keep_skills: "Every call: the loaded skills and commands the work ahead still follows, by name; [] for none. Only these keep their text and their rules: keep a mode the user switched on until he lifts it, drop a manual whose step is finished.",
  model: "The model to continue on, as the user names it, only when he asks for it (a sub-agent: when its brief does); never /model or a reload.",
  cache_1h: "true: the main chat's prompt cache lasts 1 hour from this compaction on; false: 5 minutes. Leave it out to keep it as it is.",
  now: "true only when the user asks to compact now: this call compacts at any context size.",
  rewrite: "true when a notice says your frontier is over-sized, or when the user asks you to rewrite it: this one call then holds the whole frontier, every item sent with `add`, whatever it leaves out is gone, and it compacts at once at any context size. Merge duplicates, drop what is lifted or wrong, copy orders and remaining word for word.",
};

describe('the handoff_compaction tool as registered', () => {
  it('is named handoff_compaction and takes exactly these fields, keep_skills alone required, each described as written and no other inner field described', () => {
    expect(FORWARD_TOOL).toBe('handoff_compaction');
    expect(Object.keys(FORWARD_INPUT_SCHEMA.properties)).toEqual(Object.keys(WORDS));
    expect(FORWARD_INPUT_SCHEMA).toEqual({
      type: 'object',
      additionalProperties: false,
      required: ['keep_skills'],
      properties: {
        reply: { type: 'string', description: WORDS.reply },
        goals: { type: 'object', additionalProperties: false, description: WORDS.goals, properties: { add: { type: 'array', items: { type: 'string' } }, edit: { type: 'array', items: { type: 'object', required: ['id'] } }, close: { type: 'array', items: { type: 'object', required: ['id'] } } } },
        next: { type: 'string', description: WORDS.next },
        decisions: list(WORDS.decisions),
        done: list(WORDS.done),
        remaining: list(WORDS.remaining),
        blocked: list(WORDS.blocked),
        findings: list(WORDS.findings),
        orders: list(WORDS.orders),
        places: { type: 'object', additionalProperties: { type: ['string', 'null'] }, description: WORDS.places },
        storage: {
          type: 'object',
          additionalProperties: false,
          description: WORDS.storage,
          properties: {
            add: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name'], properties: { name: { type: 'string' }, description: { type: 'string' }, value: { type: 'string' } } } },
            remove: { type: 'array', items: { type: 'string' } },
          },
        },
        load_files: { type: 'array', description: WORDS.load_files, items: { type: 'object', additionalProperties: false, required: ['path'], properties: { path: { type: 'string' }, lines: { type: 'string' }, why: { type: 'string' } } } },
        keep_skills: { type: 'array', items: { type: 'string' }, description: WORDS.keep_skills },
        model: { type: 'string', description: WORDS.model },
        cache_1h: { type: 'boolean', description: WORDS.cache_1h },
        now: { type: 'boolean', description: WORDS.now },
        rewrite: { type: 'boolean', description: WORDS.rewrite },
      },
    });
    expect([LOAD_FILE_MAX_LINES, WHY_MAX_CHARS]).toEqual([250, 200]);
  });

  // The definition as the model reads it, its description and its input schema as JSON: what it costs in every request.
  it('stays within its size', () => {
    expect(FORWARD_TOOL_DESCRIPTION.length + JSON.stringify(FORWARD_INPUT_SCHEMA).length).toBeLessThanOrEqual(7_200);
  });
});
