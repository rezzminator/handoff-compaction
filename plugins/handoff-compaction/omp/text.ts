// What the omp adapter puts before a model: `TEXT`, and the small formatting it and the modules share. The sentences
// Claude Code's adapter says too are core/'s (words.ts, tool.ts, notice.ts); the rest is omp's own.
import { FRONTIER_MOST_TOKENS } from "../core/frontier";
import { PROMPT_CHARS } from "../core/limits";
import { attentionLines, FIRST_ARGS, HELD_ARGS, noticeText, oversizedLine, promptLine, PROMPTS_CLOSING, promptsHeading, replacedSavedLine, REWRITE_ARGS, REWRITTEN, rewriteRow, sizeLine } from "../core/notice";
import { WHAT_TO_SEND, WHEN_TO_CALL } from "../core/tool";
import { CARRIED_HEADING, FILES_HEADING, nextKeptLine, NOT_CARRIED_HEADING, ORDERS_HEADING, SKILLS_HEADING, UNCHANGED_NOTE } from "../core/words";

export const NAME = "handoff_compaction";
/** What is read of a carried file, in bytes. */
export const FILE_READ = 8_000_000;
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
	/** The same for every model, size and agent: the omp cache extension (omp/cache.ts) lets main and sub-agents share it. */
	tool: [
		"handoff_compaction replaces omp's own compaction here. Your frontier, the threads and numbered lists you write with this tool, is all you keep once a compaction drops what you have read: you wake to it and the recorded facts, and go on from its `next`, within its `orders`. Which agents and jobs still run stands in the wake alone.",
		`${WHEN_TO_CALL} With \`now\` or \`rewrite\` it always compacts. A call that compacts is the last thing you write: no text and no other call in that message. It is installed at once, and you go on from the wake.`,
		"Your frontier is also the list the user watches. Before work of three steps or more, open its thread with its goals and todo. As each step ends, tick it beside your next tool call: `x 12: what came out of it` under its thread's heading. Such a call holds only the lines that changed; going through every list is for a call that compacts.",
		`${WHAT_TO_SEND} A long text a later step needs goes into a \`local://\` file, named in \`places\`.`,
		"A sub-agent's task message is gone once its frontier holds a goal and a next: it puts the rules in orders, in their words, and edits them when its parent changes them.",
	].join("\n\n"),
	model: "The model to continue on, as the user names it, only when he asks for it (a sub-agent: when its task message does).",

	message: "What the user reads in the panel above his prompt box while you work; your other text and your calls scroll past him too fast to read. In plain words that need nothing of what scrolled past: the answer to each question he asked, then what you need from him, each as a question with what you recommend. Send it as soon as you have it, beside your next tool call. It stays until you send another, which takes its whole place: keep in it what still holds, leave out what he has answered; \"\" empties it. Your final reply still says all of it. A sub-agent leaves it out.",
	/** In the wake: what the panel says. */
	messageHead: "## What your message_for_user still shows him",

	size: (tokens: number, most: number) => sizeLine(k(tokens), k(most)),
	args: (held: boolean, sub: boolean) => held ? HELD_ARGS : `${FIRST_ARGS}${sub ? ", the rules of your task message that still bind in orders, in its words" : ""}`,
	argsRewrite: REWRITE_ARGS,
	notice: (n: number, tokens: number, most: number, args: string, sub: boolean) => {
		const finish = sub ? "Only if your very next step is the final report, send that instead." : "Only if your very next message is the final reply, write that instead: you are asked for the call after it.";
		return `handoff-compaction: ${noticeText(n, k(tokens), k(most), `${NAME} ${args}`, finish)}`;
	},
	last: (tokens: number, ceiling: number, args: string, held: boolean) => `handoff-compaction: context ${k(tokens)}, the limit ${k(ceiling)}. Last notice: call handoff_compaction now, before your next reply or tool call. Without it your context is compacted at ${k(ceiling)} ${held ? "with your frontier as your last call left it: you wake on that and the recorded facts" : "with no frontier from you: you wake on the recorded facts alone"}, and every finding, edit and open question you have not stored is gone. Send it ${args}.`,
	ended: (tokens: number, args: string) => `handoff-compaction: your turn ended at ${k(tokens)}. Call handoff_compaction ${args}. Write nothing else: the user has your reply, and only the call is wanted.`,
	sideTurn: "The user has your reply. Of the tools, only handoff_compaction runs now: call it.",
	typed: (focus: string, args: string) => `The user typed /compact${focus ? `: ${focus}` : ""}. Call handoff_compaction with \`now\`, ${args}.`,
	prompts: (list: string[]) => `\n\n${[promptsHeading(list.length), ...list.map((p) => promptLine(shorten(oneLine(p), PROMPT_CHARS))), PROMPTS_CLOSING].join("\n")}`,

	updated: (start: number, tokens: number) => `Frontier updated. Nothing compacts: a call compacts from ${k(start)} and your context is at ${k(tokens)}.`,
	stored: "Frontier stored. It is installed before your next request.",
	notCompacted: (cause: string) => `Frontier stored, but nothing compacted: ${cause}. Go on with your work.`,
	running: "Frontier stored. Another compaction was already under way: its wake may not show what this call changed.",
	moved: "the user went to another chat or branch",
	nextKept: nextKeptLine,
	unread: (at: string, wanted: string) => `${at} is not ${wanted}: skipped.`,
	noField: (key: string) => `${key} is no field: not stored.`,
	switches: (id: string) => `model: you continue on ${id} from your next compaction on.`,
	alreadyOn: (id: string) => `model: you are already on ${id}: no switch.`,
	noModel: (asked: string) => `model "${asked}": no available model has this name: no switch.`,
	manyModels: (asked: string, ids: readonly string[]) => `model "${asked}" may mean ${ids.slice(0, MODELS_SHOWN).join(", ")}${ids.length > MODELS_SHOWN ? ` and ${ids.length - MODELS_SHOWN} more` : ""}: no switch.`,
	notSwitched: (id: string, cause: string) => `model: the switch to ${id} failed: ${cause}.`,
	badLines: (at: string, lines: string) => `${at}.lines "${lines}" is not a range like "10-40" or "1-60,160-185": carried from line 1.`,
	rewritten: (before: [number, number], after: [number, number]) => rewriteRow(REWRITTEN, { items: before[0], tokens: num(before[1]) }, { items: after[0], tokens: num(after[1]) }),
	saved: replacedSavedLine,
	notSaved: (cause: string) => `The frontier you replaced could not be saved: ${cause}.`,
	leftNotSaved: (cause: string) => `What left your frontier could not be saved: ${cause}.`,
	over: (tokens: number) => oversizedLine(num(tokens), num(FRONTIER_MOST_TOKENS)),

	head: (id: string, orders: boolean, next: boolean) => `[handoff-compaction] Your context was compacted. Below is what this chat's record holds, then your frontier: ${next ? "continue from its ## next" : "go on from it"}${orders ? ", within the standing orders" : ""}. For an exact older detail, grep \`history://${id}?detail=result:full\`.`,
	uninvited: (id: string, tokens: number, held: boolean, next: boolean, sub: boolean) => `[handoff-compaction] Your context reached ${k(tokens)} with no handoff_compaction call, so it was compacted without you. Below is what this chat's record holds${held ? `, then your frontier as your last call left it: what you did since is missing from its ${next ? "threads' todo and done and its ## next" : "threads' todo and done"}, and the files and commands show it` : `; you wrote no frontier, so take the goal from ${sub ? "your task message" : "the user's messages"}`}. Your newest messages follow word for word: continue from where they leave off, and bring the frontier up to date with one call after this step. For an exact older detail, grep \`history://${id}?detail=result:full\`.`,
	switched: (id: string, sub: boolean) => `You continue on ${id} since this compaction, as ${sub ? "your task message" : "the user"} asked: that request is done.`,
	oversized: attentionLines(k(FRONTIER_MOST_TOKENS), [
		"What stays in front of you stays whole: every goal, every order, every step of a todo, what waits on the user too, keep each condition, name, number and path they carry. Orders are copied, never rewritten; only one the user lifted is left out. Done and known items are where the size goes: move what you do not need now into a `local://` file named in `places`. The goal is a frontier clearly under the limit, not the smallest one.",
	]),
	shown: "[handoff-compaction] Old tool output was cut from this chat, your earlier frontier calls with it. This is your frontier with every change they made:",
	unchanged: UNCHANGED_NOTE,

	ordersHead: ORDERS_HEADING,
	task: "## Your task message",
	parentHead: (shown: number, all: number) => `## Your parent's messages since, oldest first (${shown} of ${all})`,
	userHead: (shown: number, all: number) => `## The user's messages, oldest first (${shown} of ${all})`,
	answers: " (his answers to your questions)",
	answer: (question: string, answer?: string) => `Q: ${question}${answer === undefined ? "" : `\nA: ${answer}`}`,
	note: (option: string, text: string, unchosen = false) => `Note on "${option}"${unchosen ? ", which he did not choose" : ""}: ${text}`,
	filesHead: FILES_HEADING,
	commandsHead: "## Commands you ran, newest first",
	image: (path?: string) => `(an image${path ? `: ${path}` : ""})`,
	noIntent: "(no description)",
	todosHead: "## Todos, as last set",
	jobsHead: "## Agents and jobs still running, listed at install",
	none: "(none)",
	carriedHead: CARRIED_HEADING,
	/** Around a carried text, whose own headings would read as the wake's. */
	marked: (tag: string, about: Record<string, string | undefined>, text: string) => `<${tag}${Object.entries(about).map(([key, value]) => (value ? ` ${key}="${value}"` : "")).join("")}>\n${text}\n</${tag}>`,
	notCarriedHead: NOT_CARRIED_HEADING,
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
	skillsHead: SKILLS_HEADING,
	skillsGoneHead: "## Skills not carried\nTheir text is not in your context: load one again before doing work it governs.",
	skillGone: (name: string) => `- ${name}: read \`skill://${name}\``,
	commandGone: (name: string, record: string) => `- /${name}: a command the user typed, its text is in \`${record}\``,
	localHead: "## Files in `local://`",
	unreadHead: "## Not stored from your last call",
};

/** A text cut at `chars`, saying so. */
export const cutAt = (text: string, chars: number) => (text.length > chars ? text.slice(0, chars) + TEXT.cut(chars) : text);
