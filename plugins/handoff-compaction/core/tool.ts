// What the handoff_compaction tool says of itself in both engines: what each shared field takes, and the parts of its
// description that hold in any engine. A field one engine alone has, or says otherwise, is worded in its adapter.

/** `changes`: how a call writes the frontier's changes (`readPatch`), and what belongs in each list. Every sentence was tried live: change none unmeasured. */
const CHANGES = `Your frontier's changes, as plain lines, list by list in this order. Every list has its heading, one where nothing changed too: go through what you hold in it against all that happened since, and write behind the heading what of it no longer holds, by number and letter: an item's sentences are its \`a\`, \`b\`, \`c\`. Its changes follow right under it. The steps and \`next\` come last, as they follow from what you wrote above them:

## goals: 1 open, 2 he called it finished
[2] closed: merged as 4f2c, 41 tests pass
## orders: all hold
## decisions: 1 is built, its rule holds
+ Log format: "just JSON lines" (undo: --plain)
## done: 1c is carried out, 2b the server runs 2.4 now
- 1c
[2b] The server runs 2.4.
## blocked: 1 answered
- 1
## findings: 3 wrong, 4 has a second figure
- 3
[4] += words put behind item 4
+ Slow start: 3.1 s on a cold cache (\`make bench\`), since the index is read twice
## places: old log deleted
- old log
parser entry: src/parse/index.ts:40 parseAll
## remaining: 1 done
- 1
+ before 2: Port the tests (waits on user)
next: Run the gate

\`+\` adds an item, a title of two or three words before it. \`-\` removes an item, or with a letter one sentence of it. \`[4]\` or \`[2b]\` with a text puts it in the place of the old one.

The lists:
goals: the separate pieces of work the user asked for, a short name each. A new ask is a new goal, never written over another. Close one when the user calls it finished or dropped: the result keeps every value, name and path he may ask for again, and what only that goal needed leaves in the same call.
orders: rules of the user's that bind the rest of the work (a prohibition, a limit), in his words; an instruction for one part of the work is a step in remaining. Edit one he changes. One he lifts leaves whole, with no note that it was lifted. You lift only a rule given for a goal now closed.
decisions: rulings on how something gets done, the user's in his words, a word of his that this chat had to work out with what it came to mean behind it, each with its undo. One that is carried out stays, as the rule for whoever touches the thing next, in the words that hold now; it goes only when it is overruled or the thing is gone.
done: finished pieces, each with how it was verified and each figure with its command. One item of it holds what the user has been told already, so that you neither repeat nor promise it again.
findings: what the work found out, while it is still acted on, each with its value, its condition and its reason: causes, measurements with figure and source, your own choices with why, errors verbatim, commands you will run again, and what this chat left different on the machine, as it stands at this moment: a program running, a thing installed, switched off or not yet put back. Among them what no run has shown yet: tried only smaller, assumed, read but not run, and what you told the user is not certain.
places: where things are, so you open them instead of searching again, with the way to open one that needs a special way. A place whose way failed or moved gets its line again, new.
blocked: what is open between you and the user. Read again what you put to him (questions, choices, recommendations, texts to approve): each point his words pass over or did not understand is an item, with what you recommended and why.
remaining: every step left, in the order you will do them, one action a line, with the file or thing it starts from and what will show it done. What you told the user you will do, or that it is worth doing, is a step of its own, however small, and so is what a finding leaves open, before the step that rests on it; a check stands before the step it guards, a new step goes \`+ before\` the held one it comes ahead of. A step that waits ends in \`(waits on ...)\`: an agent's id or name, or user.
next: every call, the first concrete action after the wake.`;

export const FIELDS = {
  changes: CHANGES,
  load_files: 'Files put into the new context: [{"path": "/absolute/path", "lines": "10-40,60-85", "why": "one line"}], 250 lines each at most.',
  keep_skills: 'Every call: the loaded skills and commands the work ahead still follows, by name; [] for none. Only these keep their text and their rules: keep a mode the user switched on until he lifts it, drop a manual whose step is finished.',
  now: 'true only when the user asks to compact now: this call compacts at any context size.',
  rewrite: 'true when a notice says your frontier is over-sized, or when the user asks you to rewrite it: this one call then holds the whole frontier, every item with `+`, whatever it leaves out is gone, and it compacts at once at any context size. Merge duplicates, drop what is lifted or wrong, copy orders and remaining word for word.',
} as const;

/** When to call: the description's paragraph on the context's size, up to what each engine adds about a call that compacts. */
export const WHEN_TO_CALL =
  'You keep your own context small: every request re-sends all of it. A line such as `[Context-size: 152k of 250k]` after a tool result gives its size and the most it may reach, and means a call now compacts; before that a call only updates the frontier. When a notice asks for the call, make it between two steps, at the end of the edit or check in hand, never of the whole work: the last result saved, nothing read yet for the next, an unfinished step left in `remaining`.';

/** What to send. */
export const WHAT_TO_SEND =
  'Send only changes. Every call also removes what is finished, lifted, wrong or of no more use, edits what changed, and records the outcome of every message of the user or your parent. One fact or step an item.';
