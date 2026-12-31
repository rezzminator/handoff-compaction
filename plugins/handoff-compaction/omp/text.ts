// What the omp adapter puts before a model: `TEXT`, and the small formatting it and the modules share. The sentences
// Claude Code's adapter says too are core/words.ts's; the rest is omp's own.
import { unchangedTag } from "../core/items.ts";
import { FRONTIER_MOST_TOKENS } from "../core/frontier.ts";
import { addedLine, closedItem, closedLine, editedLine, nextKeptLine, NO_RESULT, ORDERS_HEADING, placedLine, removedLine, skippedLine, UNCHANGED_NOTE } from "../core/words.ts";

export const NAME = "handoff_compaction";
/** What is read of a carried file, in bytes. */
export const FILE_READ = 8_000_000;
/** The most characters of a message of the user's that the call's note quotes. */
const PROMPT_CHARS = 300;
/** The most models a note names for a name that may mean several. */
const MODELS_SHOWN = 10;

export const k = (n: number) => `${Math.round(n / 1000)}k`;
export const num = (n: number) => n.toLocaleString("en-US");
export const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
export const shorten = (text: string, most: number) => (text.length > most ? `${text.slice(0, most).trimEnd()}…` : text);
export const codeOf = (error: unknown) => (error instanceof Error && "code" in error ? error.code : undefined);
export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
export const block = (head: string, rows: readonly string[]): string[] => (rows.length > 0 ? [[head, ...rows].join("\n")] : []);

export const TEXT = {
	/** The same for every model, size and agent: the main chat and its sub-agents read it from one cache (professor-cache.ts). */
	tool: [
		"handoff_compaction replaces omp's own compaction here. Your frontier, the numbered lists you write with this tool, is all you keep once a compaction drops what you have read: you wake to it and the recorded facts, and go on from its `next`, within its `orders`. Which agents and jobs still run stands in the wake alone.",
		'You keep your own context small: every request re-sends all of it. A line such as `[Context-size: 152k of 250k]` after a tool result gives its size and the most it may reach, and means a call now compacts; before that a call only updates the frontier. When a notice asks for the call, make it between two steps, at the end of the edit or check in hand, never of the whole work: the last result saved, nothing read yet for the next, an unfinished step left in `remaining`. With `now` or `rewrite` it always compacts. A call that compacts is the last thing you write: no text and no other call in that message. It is installed at once, and you go on from the wake.',
		"Send only changes. Every call also removes what is finished, lifted, wrong or of no more use, edits what changed, and records the outcome of every message of the user or your parent. One fact or step an item. A long text a later step needs goes into a `local://` file, named in `places`.",
		"A sub-agent's task message is gone once its frontier holds a goal and a next: it puts the rules in orders, in their words, and edits them when its parent changes them.",
		'Example: {"next": "Run the gate", "done": {"add": [{"title": "Parser merge", "text": "Parser merged, 41 tests pass"}]}, "findings": {"edit": [{"id": 4, "text": "..."}]}, "remaining": {"remove": [3]}, "places": {"parser entry": "src/parse/index.ts:40 parseAll"}}',
	].join("\n\n"),
	goals: 'The separate pieces of work the user asked for, a short name each: `add` ["Price increase"]. A new ask is a new goal, never written over another. `close` [{"id": 2, "result": "merged as 4f2c, 41 tests pass"}] when the user calls it finished or dropped: the result keeps every value, name and path he may ask for again, and what only that goal needed leaves in the same call.',
	next: "Every call: the first concrete action after the wake.",
	decisions: "Rulings on how something gets done, the user's in his words, each with its undo.",
	done: "Finished pieces, each with how it was verified and each figure with its command.",
	remaining: 'Every step left, in order. A step may add "before": 4, its place, and "waits": an agent\'s id or name, or "user".',
	blocked: "Questions and choices on hold until the user answers, in his words.",
	findings: "What the work found out, while it is still acted on: causes, measurements with figure and source, your own choices with why, errors verbatim, commands you will run again.",
	orders: "Rules of the user's that bind the rest of the work (a prohibition, a limit), in his words; an instruction for one part of the work is a step in remaining. Edit one he changes. One he lifts leaves whole, with no note that it was lifted. You lift only a rule given for a goal now closed.",
	places: 'Where things are, so you open them instead of searching again: {"what you had to look for": "path:line name"}. A key sent again replaces its place, null removes it.',
	load_files: 'Files put into the new context: [{"path": "/absolute/path", "lines": "10-40,60-85", "why": "one line"}], 250 lines each at most.',
	keep_skills: "Every call: the loaded skills and commands the work ahead still follows, by name; [] for none. Only these keep their text and their rules: keep a mode the user switched on until he lifts it, drop a manual whose step is finished.",
	model: "The model to continue on, as the user names it, only when he asks for it (a sub-agent: when its task message does).",
	now: "true only when the user asks to compact now: this call compacts at any context size.",
	rewrite: "true when a notice says your frontier is over-sized, or when the user asks you to rewrite it: this one call then holds the whole frontier, every item sent with `add`, whatever it leaves out is gone, and it compacts at once at any context size. Merge duplicates, drop what is lifted or wrong, copy orders and remaining word for word.",

	size: (tokens: number, most: number) => `[Context-size: ${k(tokens)} of ${k(most)}]`,
	args: (held: boolean, sub: boolean) => held ? "with only what changed since your last frontier" : `with goals, next and what the rest of the work needs added to orders, decisions, done, remaining and findings${sub ? ", the rules of your task message that still bind in orders, in its words" : ""}`,
	argsRewrite: 'with "rewrite": true and your whole frontier rewritten from scratch: goals, next and every list, each item sent with add, nothing that is still needed left out',
	notice: (n: number, tokens: number, most: number, args: string, sub: boolean) => {
		const open = "what is unfinished goes in remaining, and you go on from it right after";
		const finish = sub ? "Only if your very next step is the final report, send that instead." : "Only if your very next message is the final reply, write that instead: you are asked for the call after it.";
		const call = `${NAME} ${args}`;
		if (n === 1) return `handoff-compaction: context ${k(tokens)}. A context here stays under ${k(most)}. Compact at the end of the step in hand, which is the one edit or check you are in the middle of, never the whole piece of work: then, before you read or start anything else, call ${call}. The work need not be finished: ${open}. ${finish}`;
		if (n === 2) return `handoff-compaction: context ${k(tokens)}, of ${k(most)} at most, and one notice unanswered. Your next call is ${call}. Finish nothing first: ${open}. ${finish}`;
		if (n === 3) return `handoff-compaction: context ${k(tokens)}, of ${k(most)} at most, and 2 notices unanswered. Before any other call or text, call ${call}. That only a few calls are left, or that there is still room, is no reason to wait: ${open}.`;
		return `handoff-compaction: context ${k(tokens)}, of ${k(most)} at most, and ${n - 1} notices unanswered. Stop where you are, finished or not, and call ${call}, and nothing else: all other work waits for the wake.`;
	},
	last: (tokens: number, ceiling: number, args: string, held: boolean) => `handoff-compaction: context ${k(tokens)}, the limit ${k(ceiling)}. Last notice: call handoff_compaction now, before your next reply or tool call. Without it your context is compacted at ${k(ceiling)} ${held ? "with your frontier as your last call left it: you wake on that and the recorded facts" : "with no frontier from you: you wake on the recorded facts alone"}, and every finding, edit and open question you have not stored is gone. Send it ${args}.`,
	ended: (tokens: number, args: string) => `handoff-compaction: your turn ended at ${k(tokens)}. Call handoff_compaction ${args}. Write nothing else: the user has your reply, and only the call is wanted.`,
	sideTurn: "The user has your reply. Of the tools, only handoff_compaction runs now: call it.",
	typed: (focus: string, args: string) => `The user typed /compact${focus ? `: ${focus}` : ""}. Call handoff_compaction with \`now\`, ${args}.`,
	prompts: (list: string[]) => `\n\nThe user's messages since your last frontier call (${list.length}):\n${list.map((p) => `- "${shorten(oneLine(p), PROMPT_CHARS)}"`).join("\n")}\nEach one's outcome goes in this call.`,

	updated: (start: number, tokens: number) => `Frontier updated. Nothing compacts: a call compacts from ${k(start)} and your context is at ${k(tokens)}.`,
	stored: "Frontier stored. It is installed before your next request.",
	notCompacted: (cause: string) => `Frontier stored, but nothing compacted: ${cause}. Go on with your work.`,
	running: "Frontier stored. Another compaction was already under way: its wake may not show what this call changed.",
	moved: "the user went to another chat or branch",
	added: addedLine,
	removed: removedLine,
	edited: editedLine,
	closed: closedLine,
	closedItem,
	noResult: NO_RESULT,
	placed: placedLine,
	next_: { add: "next set", edit: "next replaced", remove: "next removed" },
	nextKept: nextKeptLine,
	already: skippedLine,
	unread: (at: string, wanted: string) => `${at} is not ${wanted}: skipped.`,
	notLive: (at: string, id: number) => `${at}: [${id}] is not a live item: skipped.`,
	alsoGone: (at: string, id: number) => `${at}: [${id}] is also removed: removed.`,
	same: (at: string, id: number) => `${at}: [${id}] already reads so: unchanged.`,
	addedLast: (at: string, id: number) => `${at}.before: [${id}] is not a live step: added last.`,
	goalsRemove: "goals.remove: a goal leaves only by close, with its result: nothing removed.",
	placeGone: (key: string) => `places["${key}"] is not held: nothing removed.`,
	noField: (key: string) => `${key} is no field: not stored.`,
	switches: (id: string) => `model: you continue on ${id} from your next compaction on.`,
	alreadyOn: (id: string) => `model: you are already on ${id}: no switch.`,
	noModel: (asked: string) => `model "${asked}": no available model has this name: no switch.`,
	manyModels: (asked: string, ids: readonly string[]) => `model "${asked}" may mean ${ids.slice(0, MODELS_SHOWN).join(", ")}${ids.length > MODELS_SHOWN ? ` and ${ids.length - MODELS_SHOWN} more` : ""}: no switch.`,
	notSwitched: (id: string, cause: string) => `model: the switch to ${id} failed: ${cause}.`,
	badLines: (at: string, lines: string) => `${at}.lines "${lines}" is not a range like "10-40" or "1-60,160-185": carried from line 1.`,
	rewriteEmpty: "rewrite held no item: your frontier stays, changed only as the lines here say.",
	rewritten: (before: [number, number], after: [number, number]) => `Frontier rewritten: ${before[0]} → ${after[0]} items, ${num(before[1])} → ${num(after[1])} tokens`,
	saved: (path: string) => `The frontier you replaced is saved whole in ${path}.`,
	notSaved: (cause: string) => `The frontier you replaced could not be saved: ${cause}.`,
	over: (tokens: number) => `Your frontier is ${num(tokens)} tokens, over the ${num(FRONTIER_MOST_TOKENS)} limit: your next compaction call is handoff_compaction with "rewrite": true, which rewrites the whole frontier from scratch.`,

	head: (id: string, orders: boolean, next: boolean) => `[handoff-compaction] Your context was compacted. Below is what this chat's record holds, then your frontier: ${next ? "continue from its ## Next" : "go on from it"}${orders ? ", within the standing orders" : ""}. For an exact older detail, grep \`history://${id}?detail=result:full\`.`,
	uninvited: (id: string, tokens: number, held: boolean, next: boolean, sub: boolean) => `[handoff-compaction] Your context reached ${k(tokens)} with no handoff_compaction call, so it was compacted without you. Below is what this chat's record holds${held ? `, then your frontier as your last call left it: what you did since is missing from its ${next ? "## Done, ## Remaining and ## Next" : "## Done and ## Remaining"}, and the files and commands show it` : `; you wrote no frontier, so take the goal from ${sub ? "your task message" : "the user's messages"}`}. Your newest messages follow word for word: continue from where they leave off, and bring the frontier up to date with one call after this step. For an exact older detail, grep \`history://${id}?detail=result:full\`.`,
	switched: (id: string, sub: boolean) => `You continue on ${id} since this compaction, as ${sub ? "your task message" : "the user"} asked: that request is done.`,
	oversized: [
		"===== ATTENTION: FRONTIER OVER-SIZED =====",
		'Your frontier is over 25k tokens. At your next compaction, call handoff_compaction with "rewrite": true and rewrite the frontier from scratch. Look around and gather all the data you need; make sure you miss and forget NOTHING.',
		"Get your shit together: lose no data when you compact the items, sort everything, keep the frontier efficient and clean.",
		"What stays in front of you stays whole: every goal, every order, every remaining step and every question on hold keep each condition, name, number and path they carry. Orders are copied, never rewritten; only one the user lifted is left out. Finished work and findings are where the size goes: move what you do not need now into a `local://` file named in `places`. The goal is a frontier clearly under the limit, not the smallest one.",
		"=====",
	].join("\n"),
	shown: "[handoff-compaction] Old tool output was cut from this chat, your earlier frontier calls with it. This is your frontier with every change they made:",
	unchanged: UNCHANGED_NOTE,
	tag: unchangedTag,
	waits: (on: string) => ` (waits on ${on})`,

	ordersHead: ORDERS_HEADING,
	task: "## Your task message",
	parentHead: (shown: number, all: number) => `## Your parent's messages since, oldest first (${shown} of ${all})`,
	userHead: (shown: number, all: number) => `## The user's messages, oldest first (${shown} of ${all})`,
	answers: " (his answers to your questions)",
	answer: (question: string, answer?: string) => `Q: ${question}${answer === undefined ? "" : `\nA: ${answer}`}`,
	note: (option: string, text: string, unchosen = false) => `Note on "${option}"${unchosen ? ", which he did not choose" : ""}: ${text}`,
	filesHead: "## Files touched, newest first (R read, E edited, W written)",
	commandsHead: "## Commands you ran, newest first",
	image: (path?: string) => `(an image${path ? `: ${path}` : ""})`,
	noIntent: "(no description)",
	todosHead: "## Todos, as last set",
	jobsHead: "## Agents and jobs still running, listed at install",
	none: "(none)",
	carriedHead: "## Files you asked to carry",
	/** Around a carried text, whose own headings would read as the wake's. */
	marked: (tag: string, about: Record<string, string | undefined>, text: string) => `<${tag}${Object.entries(about).map(([key, value]) => (value ? ` ${key}="${value}"` : "")).join("")}>\n${text}\n</${tag}>`,
	notCarriedHead: "## Files not carried",
	gap: (from: number, to: number) => `[lines ${from}-${to} not loaded]`,
	more: (left: number, from: number) => `[${left} more lines not carried: read them from line ${from}]`,
	pastEnd: (from: number, lines: number) => `line ${from} is past the end of the file, which has ${lines} lines`,
	cut: (chars: number) => `\n[cut at ${num(chars)} characters]`,
	pastRead: (from: number) => `line ${from} is past the first ${FILE_READ / 1_000_000} MB of the file, and no more is read here`,
	readPart: `[of this file only the first ${FILE_READ / 1_000_000} MB were read here]`,
	noFile: "no such file",
	notRegular: "not a regular file",
	asksFirst: "omp asks the user before this file is opened: read it yourself if the work needs it",
	denied: "omp's settings forbid reading it",
	noText: "not a text file",
	emptyFile: "the file is empty",
	skillsHead: "## Skills in force, as loaded",
	skillsGoneHead: "## Skills not carried\nTheir text is not in your context: load one again before doing work it governs.",
	skillGone: (name: string) => `- ${name}: read \`skill://${name}\``,
	commandGone: (name: string, record: string) => `- /${name}: a command the user typed, its text is in \`${record}\``,
	localHead: "## Files in `local://`",
	unreadHead: "## Not stored from your last call",
};

/** A text cut at `chars`, saying so. */
export const cutAt = (text: string, chars: number) => (text.length > chars ? text.slice(0, chars) + TEXT.cut(chars) : text);
