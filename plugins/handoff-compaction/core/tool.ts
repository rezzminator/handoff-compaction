// What the handoff_compaction tool says of itself in both engines: what each shared field takes, and the parts of its
// description that hold in any engine. A field one engine alone has, or says otherwise, is worded in its adapter.

/** `changes`: how a call writes the frontier's changes (`readPatch`), and what belongs in each part. Every sentence was tried live: change none unmeasured. */
const CHANGES = `Your frontier's changes, as plain lines, part by part in this order: orders, places, each thread, next. A thread is one piece of the user's work with steps of its own, that could wait or end while the others go on. A further ask on the same work is a goal in its thread; a question you answered, an order or one step more is no thread. Every part has its heading, and a thread that anything happened to has its five lists under it, one where nothing changed too: go through what you hold in each against all that happened since, and write behind its name what of it no longer holds, by number and letter: an item's sentences are its \`a\`, \`b\`, \`c\`. Its changes follow right under it. \`next\` comes last, as it follows from what you wrote above it:

## orders: all hold
## places: 4 deleted, 6 moved
- 4
[6] src/parse/index.ts:40 parseAll
+ Bench log: /tmp/bench.log
## T1 Log parser
goals: 7 open
todo: 12 done, 16 answered
x 12: merged as 4f2c, 41 tests pass
- 16
+ before 13: Read the index once: src/parse/index.ts:88, done when \`make bench\` is under 1 s
+ Old format: keep \`--plain\` or drop it? I recommend dropping it, nothing calls it (waits on user)
done: 9b the server runs 2.4 now
[9b] The server runs 2.4.
rulings: all hold
+ Log format: "just JSON lines" (undo: --plain)
known: 15 wrong, 8 has a second figure
- 15
[8] += words put behind item 8
+ Slow start: 3.1 s on a cold cache (\`make bench\`), since the index is read twice
## T2 Docs site: nothing happened to it, all holds
## T3 Login bug: he called it finished
closed: cookie path fixed in 81ad, live since 3 pm
## new Invoice export
goals:
+ CSV: "can I get last month's invoices as a CSV"
todo:
+ Find the query: src/billing/
next: T1, run the gate

\`+\` adds an item to the list it stands under, a title of two or three words before it. \`x\` ticks a step or a goal off, and its text becomes what came out of it. \`-\` removes an item, or with a letter one sentence of it. \`[8]\` or \`[9b]\` with a text puts it in the place of the old one.

What goes where: what still matters once its thread is over is an order or a place, all else stands in its thread.
orders: rules of the user's that bind the rest of the work (a prohibition, a limit), in his words; an instruction for one part of the work is a todo there. Edit one he changes. One he lifts leaves whole, with no note that it was lifted. You lift only a rule given for work now closed.
places: where things are, so you open them instead of searching again, with the way to open one that needs a special way. A place whose way failed or moved gets its line again, new.
goals: what the user asks of this work, in his words. A new ask is a new goal, never written over another. Tick one off when he calls it finished or dropped: what came out of it keeps every value, name and path he may ask for again, and the thread's ticked steps leave with it.
todo: every step left, in the order you will do them, one action a line, with the file or thing it starts from and what will show it done. What you told the user you will do, or that it is worth doing, is a step of its own, however small, and so is what a known leaves open, before the step that rests on it; a check stands before the step it guards, a new step goes \`+ before\` the held one it comes ahead of. A step that waits ends in \`(waits on ...)\`: an agent's id or name, or user. What is open between you and the user waits on him here. Read again what you put to him (questions, choices, recommendations, texts to approve): each point his words pass over or did not understand is a step, with what you recommended and why.
done: the steps ticked off and other finished pieces, each with how it was verified and each figure with its command. One item of it holds what the user has been told already, so that you neither repeat nor promise it again.
rulings: how something gets done, the user's in his words, a word of his that this chat had to work out with what it came to mean behind it, each with its undo. One that is carried out stays, as the rule for whoever touches the thing next, in the words that hold now; it goes only when it is overruled or the thing is gone.
known: what the work found out, while it is still acted on, each with its value, its condition and its reason: causes, measurements with figure and source, your own choices with why, errors verbatim, commands you will run again, and what this chat left different on the machine, as it stands at this moment: a program running, a thing installed, switched off or not yet put back. One that no run has shown yet opens with \`?\`: tried only smaller, assumed, read but not run, and what you told the user is not certain.
next: every call, the thread to go on with and the first concrete action after the wake.`;

export const FIELDS = {
  changes: CHANGES,
  load_files: 'Files put into the new context: [{"path": "/absolute/path", "lines": "10-40,60-85", "why": "one line"}], 250 lines each at most.',
  keep_skills: 'Every call: the loaded skills and commands the work ahead still follows, by name; [] for none. Only these keep their text and their rules: keep a mode the user switched on until he lifts it, drop a manual whose step is finished.',
  now: 'true only when the user asks to compact now: this call compacts at any context size.',
  rewrite: 'true when a notice says your frontier is over-sized, or when the user asks you to rewrite it: this one call then holds the whole frontier, every item with `+`, whatever it leaves out is gone, and it compacts at once at any context size. Merge duplicates, drop what is lifted or wrong, copy orders and todo word for word.',
} as const;

/** When to call: the description's paragraph on the context's size, up to what each engine adds about a call that compacts. */
export const WHEN_TO_CALL =
  "You keep your own context small: every request re-sends all of it. A line such as `[Context-size: 152k of 250k]` after a tool result gives its size and the most it may reach, and means a call now compacts; before that a call only updates the frontier. When a notice asks for the call, make it between two steps, at the end of the edit or check in hand, never of the whole work: the last result saved, nothing read yet for the next, an unfinished step left in its thread's todo.";

/** What to send. */
export const WHAT_TO_SEND =
  'Send only changes. Every call also removes what is finished, lifted, wrong or of no more use, edits what changed, and records the outcome of every message of the user or your parent. One fact or step an item.';
