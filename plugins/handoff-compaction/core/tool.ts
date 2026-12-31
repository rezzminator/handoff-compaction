// What the handoff_compaction tool says of itself in both engines: what each shared field takes, and the parts of its
// description that hold in any engine. A field one engine alone has, or says otherwise, is worded in its adapter.

export const FIELDS = {
  goals: 'The separate pieces of work the user asked for, a short name each: `add` ["Price increase"]. A new ask is a new goal, never written over another. `close` [{"id": 2, "result": "merged as 4f2c, 41 tests pass"}] when the user calls it finished or dropped: the result keeps every value, name and path he may ask for again, and what only that goal needed leaves in the same call.',
  next: 'Every call: the first concrete action after the wake.',
  decisions: "Rulings on how something gets done, the user's in his words, each with its undo.",
  done: 'Finished pieces, each with how it was verified and each figure with its command.',
  remaining: 'Every step left, in order. A step may add "before": 4, its place, and "waits": an agent\'s id or name, or "user".',
  blocked: 'Questions and choices on hold until the user answers, in his words.',
  findings: 'What the work found out, while it is still acted on: causes, measurements with figure and source, your own choices with why, errors verbatim, commands you will run again.',
  orders: "Rules of the user's that bind the rest of the work (a prohibition, a limit), in his words; an instruction for one part of the work is a step in remaining. Edit one he changes. One he lifts leaves whole, with no note that it was lifted. You lift only a rule given for a goal now closed.",
  places: 'Where things are, so you open them instead of searching again: {"what you had to look for": "path:line name"}. A key sent again replaces its place, null removes it.',
  load_files: 'Files put into the new context: [{"path": "/absolute/path", "lines": "10-40,60-85", "why": "one line"}], 250 lines each at most.',
  keep_skills: 'Every call: the loaded skills and commands the work ahead still follows, by name; [] for none. Only these keep their text and their rules: keep a mode the user switched on until he lifts it, drop a manual whose step is finished.',
  now: 'true only when the user asks to compact now: this call compacts at any context size.',
  rewrite: 'true when a notice says your frontier is over-sized, or when the user asks you to rewrite it: this one call then holds the whole frontier, every item sent with `add`, whatever it leaves out is gone, and it compacts at once at any context size. Merge duplicates, drop what is lifted or wrong, copy orders and remaining word for word.',
} as const;

/** When to call: the description's paragraph on the context's size, up to what each engine adds about a call that compacts. */
export const WHEN_TO_CALL =
  'You keep your own context small: every request re-sends all of it. A line such as `[Context-size: 152k of 250k]` after a tool result gives its size and the most it may reach, and means a call now compacts; before that a call only updates the frontier. When a notice asks for the call, make it between two steps, at the end of the edit or check in hand, never of the whole work: the last result saved, nothing read yet for the next, an unfinished step left in `remaining`.';

/** What to send. */
export const WHAT_TO_SEND =
  'Send only changes. Every call also removes what is finished, lifted, wrong or of no more use, edits what changed, and records the outcome of every message of the user or your parent. One fact or step an item.';
