// Handoff compaction for omp: the extension. The model holds its frontier, a thread for each piece of its work, and
// sends only changes to it; code builds every text from what is held, so no compaction makes a model write a summary.
// The omp loader starts this entry point beside core/.
//
// The frontier is a custom entry of the session, the newest on the branch wins: branches, resumes and restarts follow it.
// What happened in the chat is read from the raw branch: a shake empties the calls it cut everywhere else.
//
// The rules both engines share are core/; what is here and beside it is omp's own.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { installedOf } from "../core/installed";
import { leftOf } from "../core/left";
import { heldBlock } from "../core/notice";
import { letteredFrontier } from "../core/patch";
import { grown, lastNotice, reaches } from "../core/sizes";
import { FIELDS } from "../core/tool";
import { applyCall, emptyFrontier, frontierTokens, isEmpty, KEEP, mixed, oversized, upgraded, type Applied, type Change, type Frontier, type Stored } from "./apply";
import { COMMANDS_KEPT } from "../core/limits";
import { keptSaid } from "../core/said";
import { CLOCK, factsOf, factsText, sinceClear, textOf, TYPED } from "./facts";
import { localNames, localRoot, readCarried } from "./files";
import { modelId, modelsNamed } from "./models";
import { panel, shows } from "./panel";
import { canvas, fullScreen, keepClicks, keepOrder, liveOf, loadKit, openIn, ROW, Rows, turnIn, WRITING, type Done, type Kit, type Live, type Screen, type Theme, type Wake, type Node } from "./rows";
import { asSize, DEFAULTS, isSetting, readConfig, SIZE_FORMS, sizesFor, sizesText, type Sizes } from "./sizes";
import { k, messageOf, NAME, oneLine, shorten, TEXT } from "./text";
import type { Block, Entry, Job, Message, Model, Typed } from "./types";
import { saveLeft, saveReplaced, wakeText } from "./wake";

// What the chat starter (omp/newchat.ts), the tests and the spike scripts import of this extension.
export { applyCall, emptyFrontier, frontierTokens, holdsTask, isEmpty, KEEP, oversized, upgraded } from "./apply";
export type { Applied, Change, Frontier, Item, LoadFile, Stored } from "./apply";
export { factsOf, factsText, TAKEN, textOf } from "./facts";
export { keptSaid } from "../core/said";
export { localNames, localRoot, readCarried, sliceFile } from "./files";
export { modelsNamed } from "./models";
export { canvas, liveOf, loadKit, openIn, Rows, turnIn } from "./rows";
export type { Done, Kit, Sight, Theme, Wake } from "./rows";
export { asSize, DEFAULTS, sizesFor } from "./sizes";
export type { Config, Sizes } from "./sizes";
export { NAME, TEXT } from "./text";
export type { Block, Carried, Entry, Facts, Job, Message } from "./types";
export { frontierText, saveLeft, saveReplaced, wakeText } from "./wake";

/** Thinking Harder's omp/index.ts writes this entry after a level it set itself: the user's choice is still `auto`. */
export const EFFORT = "thinking-harder";
/** The type of the entry that records what the model was shown of its size: `Shown`. */
const SHOWN = "professor-handoff-shown";
/** omp's own list of steps. */
const TODO = "todo";
/** omp gives a hook 30 seconds, then has a model write a summary. */
const WAKE_MS = 20_000;
/** A model at 40 tokens a second writes 24,000 in this time, its thinking and a frontier. */
export const ASK_MS = 10 * 60_000;

export const PARAMETERS = {
	type: "object",
	properties: {
		changes: { type: "string", description: FIELDS.changes },
		message_for_user: { type: "string", description: TEXT.message },
		load_files: {
			type: "array",
			description: FIELDS.load_files,
			items: { type: "object", properties: { path: { type: "string" }, lines: { type: "string" }, why: { type: "string" } }, required: ["path"] },
		},
		keep_skills: { type: "array", description: FIELDS.keep_skills, items: { type: "string" } },
		model: { type: "string", description: TEXT.model },
		now: { type: "boolean", description: FIELDS.now },
		rewrite: { type: "boolean", description: FIELDS.rewrite },
	},
	required: ["changes", "keep_skills"],
};

/** One showing of its size to the model, with a notice or without. */
type Shown = { tokens: number; notice?: string };
/** The `details` of a compaction this file wrote. `call`: the frontier call it installed. `facts`: where in the wake the facts start, and their length. `short`: the wake shows long finished steps cut, their rest saved. */
type Made = { by: typeof KEEP; call?: string; facts: [number, number]; short?: true };

const has = (e: Entry | undefined, block: (b: Block) => boolean) => e?.message?.role === "assistant" && Array.isArray(e.message.content) && e.message.content.some(block);
/** The context a reply was made from, by its provider's count; 0 for any other entry. */
const sizeOf = ({ message }: Entry) => (message?.usage ? message.usage.input + message.usage.cacheRead + message.usage.cacheWrite : 0);

/** What a branch says to every request and tool result. An index is one into `branch`, -1 for none since the user cleared the chat. */
type Marks = {
	branch: readonly Entry[];
	/** The entries looked at so far. */
	read: number;
	cleared: number;
	compaction: number;
	/** The newest frontier call. */
	called: number;
	/** The frontier: the last call's, with every compaction since counted. */
	held?: Frontier;
	/** The frontier as the newest shake found it, which may have cut the calls that changed it since the wake. */
	cut?: Frontier;
	/** `shakenText` of `cut`, once a request needed it. */
	cutText?: string;
	/** The context at the first request after the compaction. */
	first?: number;
	/** Of the showings since the context last became small, the newest and the newest with a notice. */
	shown?: Shown;
	asked?: Shown;
	/** The notices since the newest call. */
	unanswered: number;
	notices: string[];
};

/** Whether a compaction's wake shows the frontier under its threads' numbers: one written before threads has the numbers of then. */
const wokeOnThreads = ({ summary = "", details }: Entry) => {
	const { by, facts: [from, length] = [0, 0] } = (details ?? {}) as Partial<Made>;
	return by === KEEP && /\n## T\d/.test(summary.slice(from + length));
};

/** Reads what was appended to the branch since `was`. omp keeps one array for a branch as it grows and makes a new one when the user moves to another. */
export function marksOf(branch: readonly Entry[], was?: Marks): Marks {
	const fresh = (): Marks => ({ branch, read: 0, cleared: -1, compaction: -1, called: -1, unanswered: 0, notices: [] });
	let marks = was?.branch === branch ? was : fresh();
	for (let i = marks.read; i < branch.length; i++) {
		const e = branch[i] as Entry;
		const details = e.details as Made | undefined;
		if (e.type === "reset_boundary") marks = { ...fresh(), cleared: i };
		else if (e.type === "compaction") {
			Object.assign(marks, { compaction: i, cut: undefined, cutText: undefined, first: undefined, shown: undefined, asked: undefined, unanswered: 0 });
			if (marks.held) {
				// Our wake shows the frontier folded, under its own numbers, and cut where it says so; one of omp's own methods shows none of it.
				const { files: _files, model, was, ...rest } = details?.by === KEEP ? installedOf(marks.held, details.short === true) : marks.held;
				// Ours went to the model asked for; one of omp's own methods leaves that to the next.
				marks.held = { ...rest, rounds: rest.rounds + 1, ...(model && details?.by !== KEEP ? { model } : {}), ...(was && !wokeOnThreads(e) ? { was } : {}) };
			}
		} else if (e.type === "custom" && e.customType === KEEP) Object.assign(marks, { called: i, held: upgraded(e.data as Stored).frontier, unanswered: 0 });
		else if (e.type === "custom" && e.customType === SHOWN) {
			const shown = e.data as Shown;
			marks.shown = shown;
			if (shown.notice) {
				marks.asked = shown;
				marks.unanswered++;
				marks.notices.push(shown.notice);
			}
		}
		// omp's entry of what a shake cut. One that cut no tool output is none: omp drops outdated file reads and images the same way, and no call of ours with them.
		else if (e.type === "custom" && e.customType === "shake-delta-v1" && (e.data as { ops: { kind: string }[] }).ops.some((op) => op.kind.startsWith("tool"))) {
			// Behind a wake of ours the chat shows every call but those since.
			const from = (branch[marks.compaction]?.details as Made | undefined)?.by === KEEP ? marks.compaction : -1;
			if (marks.called > from && marks.held) {
				// The text in their place shows its numbers.
				const { was: _was, ...rest } = marks.held;
				marks.held = rest;
			}
			Object.assign(marks, { cut: marks.called > from ? marks.held : undefined, cutText: undefined, shown: undefined, asked: undefined, unanswered: 0 });
		} else if (marks.compaction >= 0) marks.first ??= sizeOf(e) || undefined;
	}
	marks.read = branch.length;
	return marks;
}

/** The frontier `held` a shake found: the whole wake `made` with it, or before any wake of ours a text for the top of the chat. */
function shakenText(held: Frontier, made: Entry | undefined, { id, kind }: Ctx["agent"]): string {
	const sub = kind === "sub" ? id : undefined;
	const details = made?.details as Made | undefined;
	if (details?.by !== KEEP) return wakeText(TEXT.shown, held, "", [], "", sub);
	const [from, length] = details.facts;
	// The rounds as the wake counted them, before its own compaction was one.
	return wakeText(TEXT.head(id, held.orders.length > 0, held.next !== undefined), { ...held, rounds: held.rounds - 1 }, made?.summary?.slice(from, from + length) ?? "", [], "", sub);
}

/** What to send with the call, as a notice or a question for it says it. */
export const argsFor = (held: Frontier | undefined, sub: boolean) => (held && oversized(held) ? TEXT.argsRewrite : TEXT.args(held !== undefined && !isEmpty(held), sub));

/** The frontier behind words that ask for the call; none where nothing is held, or where all of it is to be written anew. */
const behind = (held: Frontier | undefined) => (held && !isEmpty(held) && !oversized(held) ? `\n\n${heldBlock(letteredFrontier(held), mixed(held))}` : "");

/** Whether a notice since the context last became small showed the frontier under its threads' numbers: none written before threads did. */
const numbersShown = ({ asked }: Marks) => /\n## T\d/.test(asked?.notice ?? "");

/** What a tool result adds at this size: the size once per percent of the window, a notice at `start` and each `every` after. */
function dueAt(tokens: number, window: number, { start, every, most, ceiling }: Sizes, { branch, called, held, shown, asked, unanswered }: Marks, sub: boolean, cwd: string): { size?: string; notice?: string } {
	const percent = (n: number) => Math.floor((n / window) * 100);
	const size = shown && percent(tokens) <= percent(shown.tokens) ? undefined : TEXT.size(tokens, most);
	if (asked ? tokens < asked.tokens + every : !reaches(tokens, start)) return { size };

	const args = argsFor(held, sub);
	const text = lastNotice(tokens, every, ceiling) ? TEXT.last(tokens, ceiling, args, held !== undefined && !isEmpty(held)) : TEXT.notice(unanswered + 1, tokens, most, args, sub);
	const said = held && !isEmpty(held) && !oversized(held) ? factsOf(branch.slice(called + 1), sub, cwd).said.filter((s) => !s.answer) : [];
	return { size, notice: text + (said.length > 0 ? TEXT.prompts(said.map((s) => s.text)) : "") + behind(held) };
}

/** A message kept through a compaction, without the call that made it (its lists are in the wake) and without old sizes, notices and questions for the call. */
function withoutOurs(m: Message, call: string | undefined, notices: readonly string[]): Message[] {
	if (m.customType === KEEP) return [];
	if (!Array.isArray(m.content)) return [m];
	if (m.role === "assistant") {
		if (!m.content.some((b) => b.type === "toolCall" && b.id === call)) return [m];
		const content = m.content.filter((b) => b.id !== call);
		return content.some((b) => b.type === "toolCall") ? [{ ...m, content }] : [];
	}
	if (m.role === "toolResult") return m.toolCallId === call ? [] : [{ ...m, content: m.content.filter((b) => !/^\[Context-size: \d+k of \d+k\]$/.test(b.text ?? "")) }];
	if (m.role !== "developer" || !notices.some((notice) => textOf(m.content).includes(notice))) return [m];
	const content = m.content.map((b) => (b.text ? { ...b, text: notices.reduce((text, notice) => text.replace(notice, () => ""), b.text).trim() } : b)).filter((b) => b.text !== "");
	return content.length > 0 ? [{ ...m, content }] : [];
}

/** `work`, or an error once WAKE_MS have passed or `signal` aborts, which `work` is told. */
function inTime<T>(signal: AbortSignal, work: (stop: AbortSignal) => Promise<T>): Promise<T> {
	const late = new AbortController();
	const timer = setTimeout(() => late.abort(new Error(`the wake was not ready within ${WAKE_MS / 1000} seconds`)), WAKE_MS);
	const stop = AbortSignal.any([signal, late.signal]);
	const stopped = Promise.withResolvers<never>();
	stop.addEventListener("abort", () => stopped.reject(stop.reason));
	return Promise.race([work(stop), stopped.promise]).finally(() => clearTimeout(timer));
}

/** A typed `/compact` that names one of omp's own methods. */
const METHOD = /^\/compact\s+(remote|snapcompact|handoff|spotlight|shake|smolscan|soft)(\s|$)/i;
/** In the message omp puts before a side turn's prompt; the rest of it forbids every tool. */
export const SIDE_MARK = "Ephemeral side-channel turn";

// The parts of omp's extension API this file uses.
export type Answer = { api: string; provider: string; model: string; usage: unknown; stopReason: string; content: Block[] };
type Template = { name: string; content: string };
export type Ctx = {
	cwd: string;
	mode: "tui" | "rpc" | "json" | "print";
	agent: { kind: "main" | "sub"; id: string };
	model?: Model;
	models: { list(): Model[] };
	ui: {
		notify(message: string, type: "info" | "warning"): void;
		setStatus(key: string, text: string | undefined): void;
		setWidget(key: string, view: ((ui: { size(): { rows: number } }, theme: Theme) => Node) | undefined, options: { placement: "aboveEditor" }): void;
		custom<T>(view: (ui: { size(): { rows: number } }, theme: Theme, keys: unknown, done: (result: T) => void) => Node, options: { overlay: true; fullscreen: true; mouse: "click" }): Promise<T>;
	};
	getApprovalMode(): string | undefined;
	sessionManager: {
		getBranch(): Entry[];
		/** `getBranch` without the copy. Not in omp's public type. */
		getBranchView?(): readonly Entry[];
		getSessionId(): string;
		/** Not in omp's public type. */
		appendCustomMessageEntry?(type: string, content: string, display: true, details: Wake, attribution: "agent", timestamp: undefined, excludeFromContext: true): void;
		/** Not in omp's public type. */
		appendModelUsage?(usage: Omit<Answer, "content"> & { purpose: string }, owner: { sessionId: string; parentId: string | null }): void;
	};
	localProtocolOptions: { getArtifactsDir?(): string | null };
	getContextUsage(): { tokens?: number | null } | undefined;
	getAsyncJobSnapshot(): { running: Job[] } | null;
	compact(options: { mode: "handoff" }): Promise<void>;
	isIdle(): boolean;
	hasPendingMessages(): boolean;
	setTimeout(callback: () => unknown, ms: number): void;
	runEphemeralTurn(options: { promptText: string; signal: AbortSignal; onUsage(message: Answer): void }): Promise<unknown>;
};
type Drawing = { expanded: boolean; isPartial?: boolean; cancelled?: boolean };
type Result = { content: { type: "text"; text: string }[]; details: Done };
type Preparation = { firstKeptEntryId: string; tokensBefore: number };
export type Api = {
	on(event: string, handler: (event: never, ctx: Ctx) => unknown): void;
	registerTool(tool: {
		name: string; label: string; description: string; parameters: unknown; lenientArgValidation: true; loadMode: "essential"; approval: "read";
		execute(id: string, params: unknown, signal: unknown, update: unknown, ctx: Ctx): Promise<Result>;
		renderCall?(args: unknown, options: Drawing, theme: Theme): Node | undefined;
		renderResult?(result: Partial<Result>, options: Drawing, theme: Theme): Node;
	}): void;
	registerMessageRenderer(type: string, draw: (message: { details: Wake }, options: Drawing, theme: Theme) => Node): void;
	registerCommand(name: string, command: { description: string; handler(args: string, ctx: Ctx): Promise<void> }): void;
	getActiveTools(): string[];
	setActiveTools(names: string[]): Promise<void>;
	/** False without a key. */
	setModel(model: Model): Promise<boolean>;
	getThinkingLevel(): string | undefined;
	setThinkingLevel(level: string): void;
	appendEntry(type: string, data?: Stored | Shown | Typed): void;
	sendMessage(message: { customType: string; content: string; display: false }, options: { deliverAs: "aside" }): void;
	/** omp's own exports. */
	pi: {
		getAgentDir(): string;
		discoverSlashCommands(options: { cwd: string }): Promise<Template[]>;
		loadPromptTemplates(options: { cwd: string }): Promise<Template[]>;
		expandPromptTemplate(text: string, templates: Template[]): string;
		InteractiveMode?: { prototype: Screen };
	};
};
/** What a compaction installs: the frontier call `call`, or one a side turn made after the entry `reply`, from which on the chat stays. */
type From = { call?: string; reply?: string; typed?: boolean; made?: Pick<Stored, "changes" | "rewrote"> };
/** A compaction this file started; with neither `call` nor `reply` the model was not asked or did not answer. */
type Own = From & { unread: string[]; built(): void; problem?: string; /** It moved the chat to the model a call asked for. */ switched?: boolean; /** The user left the branch it was started on. */ moved?: true };

const tokensOf = (ctx: Ctx) => ctx.getContextUsage()?.tokens ?? 0;
const localOf = (ctx: Ctx) => localRoot(ctx.localProtocolOptions.getArtifactsDir?.(), ctx.sessionManager.getSessionId());
const warn = (ctx: Ctx, cause: string) => ctx.ui.notify(`Handoff compaction failed: ${cause}`, "warning");

/** The compaction omp stores: the wake, and from where on the chat stays word for word. */
async function compactionOf({ firstKeptEntryId, tokensBefore }: Preparation, own: Own | undefined, switched: boolean, unread: string[], { branch, cleared, held: last = emptyFrontier() }: Marks, most: number | undefined, ctx: Ctx, signal: AbortSignal) {
	const { id, kind } = ctx.agent;
	const sub = kind === "sub";
	let held = installedOf(last, true);
	let short: true | undefined = true;
	const { call, reply, typed, made } = own ?? {};
	const kept = reply ?? (call === undefined ? undefined : branch.findLast((e) => has(e, (b) => b.id === call))?.id) ?? firstKeptEntryId;
	const next = held.next !== undefined;
	const facts = factsOf(branch.slice(0, branch.findIndex((e) => e.id === kept)), sub, ctx.cwd);
	const head = call === undefined && reply === undefined ? TEXT.uninvited(id, tokensOf(ctx), !isEmpty(held), next, sub) : TEXT.head(id, held.orders.length > 0, next);
	const jobs = ctx.getAsyncJobSnapshot()?.running ?? [];
	const root = localOf(ctx);
	try {
		saveLeft(root, leftOf(last, held, true), sub ? id : undefined);
	} catch (error) {
		held = installedOf(last, false);
		short = undefined;
		const problem = TEXT.leftNotSaved(messageOf(error));
		unread = [...unread, problem];
		ctx.ui.notify(problem, "warning");
	}
	const [carried, local] = await Promise.all([readCarried(held.files ?? [], ctx, root, signal), localNames(root)]);
	const recorded = factsText(facts, held, { id, sub, jobs, carried, local });
	const summary = wakeText(head, held, recorded, unread, switched && ctx.model ? TEXT.switched(modelId(ctx.model), sub) : "", sub ? id : undefined);
	const details: Made = { by: KEEP, call, facts: [summary.indexOf(recorded), recorded.length], ...(short ? { short } : {}) };
	const said = sub && facts.said.length === 0 ? facts.parent : facts.said;
	const row = branch.findLastIndex((e) => e.type === "custom_message" && e.customType === ROW);
	const shown: Omit<Wake, "compaction"> = {
		why: call !== undefined ? "call" : reply === undefined ? "none" : typed ? "typed" : "end",
		before: tokensBefore,
		most,
		frontier: held,
		was: row > cleared ? frontierTokens(upgraded(branch[row]?.details as Wake).frontier) : undefined,
		changes: made?.changes ?? [],
		rewrote: made?.rewrote ?? false,
		unread,
		said: [keptSaid(said).length, said.length],
		files: facts.files.map(({ path, tag }) => `${tag} ${path}`),
		commands: facts.commands.slice(0, COMMANDS_KEPT).map((c) => c.intent ?? shorten(oneLine(c.command), 80)),
		todos: facts.todos,
		jobs: jobs.map((j) => `${j.id}  ${j.label}`),
		kept: facts.skills.filter((s) => held.skills.includes(s.name)).map((s) => s.name),
		dropped: facts.skills.filter((s) => !held.skills.includes(s.name)).map((s) => s.name),
		carried: carried.map(({ path, lines, problem }) => ({ path, lines, problem })),
		local,
	};
	return { compaction: { summary, firstKeptEntryId: kept, tokensBefore, details }, shown };
}

/** The lines omp draws around the row of a call being written: its head, what omp says it is doing, the prompt box. */
const AROUND = 10;
/** The fewest lines of a frontier shown while it is written. */
const MIN_LINES = 6;

/** `changes` as far as it stands in a call's raw JSON, an escape cut in half left out. */
const CHANGES = /"changes"\s*:\s*"((?:[^"\\]+|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*)/u;
/** A call still being written, without its last line while that is only a mark and a number: `- 1` may become `- 12`. omp parses the arguments again only every 256 characters or more, and hands the raw JSON along with them. */
export const settled = (args: unknown): unknown => {
	const { __partialJson: raw, ...sent } = (args ?? {}) as { __partialJson?: unknown; changes?: unknown };
	const text = typeof raw === "string" ? CHANGES.exec(raw)?.[1] : undefined;
	// A model may write a line break as it is, which JSON does not allow.
	const changes: unknown = text === undefined ? sent.changes : JSON.parse(`"${text.replace(/\p{Cc}/gu, (c) => JSON.stringify(c).slice(1, -1))}"`);
	return typeof changes === "string" ? { ...sent, changes: changes.replace(/(^|\n)[-x>] ?[^:\n]*$/, "") } : sent;
};

// omp loads this file once per session, so what is held here is one agent's.
export default async function (pi: Api) {
	/** Absent, omp draws its own plain card. */
	let kit: Kit | undefined;
	let undrawn: string | undefined;
	try {
		kit = await loadKit();
	} catch (error) {
		undrawn = messageOf(error);
	}
	/** The compaction started here and not yet installed. */
	let installing: Own | undefined;
	/** The side turn that asks for the call, from the moment it is due. */
	let asking: { prompt: string; stop: AbortController; /** Set once the answer is in: settles when it is stored and its wake built, or it is dropped. */ landed?: Promise<void> } | undefined;
	/** The agent this session is. An advisor's tools and those of a `/btw` report here too, each under a name of its own. */
	let agent: string | undefined;
	/** The focus of a `/compact` typed in a turn, until a compaction starts or the turn ends: the model's next call compacts at any size. */
	let wanted: string | undefined;
	/** The user's last input was a `/compact` with a method of omp's own: that compaction is omp's. */
	let omps = false;
	/** The size at which omp last refused the compaction at the ceiling, and that ceiling. */
	let refused: { tokens: number; ceiling: number } | undefined;
	/** The way back from a model switch made for a compaction omp started, until that is stored. */
	let undo: (() => Promise<void>) | undefined;
	let marks: Marks | undefined;
	/** What the user sees of the compaction being installed. */
	let coming: Omit<Wake, "compaction"> | undefined;
	/** The chat the rows are of. */
	let chat: Ctx | undefined;
	let redraw = () => {};
	const settings = join(pi.pi.getAgentDir(), "extensions", "professor-handoff.json");
	let config = DEFAULTS;
	/** What the user was last told is wrong with his settings. */
	let told = "";
	const sizesOf = ({ model, agent: { kind } }: Ctx) => model && sizesFor(model, kind === "sub", config);
	/** The model has the tool. */
	let given = false;
	/** It had omp's todo tool, whose list the frontier is now. */
	let todo = false;

	/** The raw branch: in the entries omp hands a hook, a shake has emptied the calls it cut. */
	const marksNow = (ctx: Ctx): Marks => {
		marks = marksOf(ctx.sessionManager.getBranchView?.() ?? ctx.sessionManager.getBranch(), marks);
		return marks;
	};

	/** What the user turned over by a click, each under the id of its row. */
	const flipped = new Set<string>();
	const turned = kit?.signal(0);
	/** Puts the frontier as it stands into the panel, or takes the panel away. */
	const watch = (ctx: Ctx) => {
		if (!kit || !turned || ctx.mode !== "tui" || ctx.agent.kind === "sub") return;
		const ui = kit;
		const { held } = marksNow(ctx);
		ctx.ui.setWidget(NAME, shows(held) ? ({ size }, theme) => panel(ui, theme, size, held, flipped, turned) : undefined, { placement: "aboveEditor" });
	};

	/** Gives the tool to a model that can use it and takes it from one that cannot. omp tells no extension that the model changed. */
	const fit = async (ctx: Ctx): Promise<Sizes | undefined> => {
		chat = ctx;
		const sizes = sizesOf(ctx);
		// A changed size changes nothing the model has: its tools stay as they are cached.
		if (given === (sizes !== undefined)) return sizes;
		given = sizes !== undefined;
		const active = pi.getActiveTools();
		const others = active.filter((name) => name !== NAME && name !== TODO);
		if (sizes) {
			todo = active.includes(TODO);
			register(sizes);
		}
		await pi.setActiveTools(sizes ? [...others, NAME] : todo || active.includes(TODO) ? [...others, TODO] : others);
		return sizes;
	};

	/** Moves the chat to the model a call asked for, unless the user picked another since. Gives the way back. */
	const follow = async (ctx: Ctx, unread: string[]): Promise<(() => Promise<void>) | undefined> => {
		const { branch, held } = marksNow(ctx);
		const was = ctx.model;
		const asked = held?.model;
		if (!was || !asked || modelId(was) !== asked.from) return undefined;
		// omp names the level `auto` stands for; the entry says that it is `auto`.
		const level = branch.findLast((e) => e.type === "thinking_level_change")?.configured ?? pi.getThinkingLevel();
		const auto = branch.findLast((e) => e.type === "thinking_level_change" || e.customType === EFFORT)?.customType === EFFORT;
		const go = async (to: Model | undefined) => {
			if (!to || !(await pi.setModel(to))) throw new Error("it is not available");
			if (level) pi.setThinkingLevel(level);
			// On a model without the level omp has set another, which would read as the user's pick.
			if (auto) pi.appendEntry(EFFORT);
			await fit(ctx);
		};
		try {
			await go(ctx.models.list().find((m) => modelId(m) === asked.id));
		} catch (error) {
			const cause = TEXT.notSwitched(asked.id, messageOf(error));
			unread.push(cause);
			ctx.ui.notify(cause, "warning");
			return undefined;
		}
		return async () => {
			if (ctx.model && modelId(ctx.model) === asked.id) await go(was).catch((error: unknown) => ctx.ui.notify(TEXT.notSwitched(asked.from, messageOf(error)), "warning"));
		};
	};

	/**
	 * Compacts while the turn goes on; none may be under way. Gives why nothing will compact, or undefined once the wake
	 * is built: omp installs it when every call of the step has returned, so a call that waited for that would wait for itself.
	 */
	const install = async (ctx: Ctx, from: From = {}, unread: string[] = []): Promise<string | undefined> => {
		const built = Promise.withResolvers<void>();
		const own: Own = { ...from, unread, built: built.resolve };
		installing = own;
		wanted = undefined;
		let cause: string | undefined;
		// The old model's cache holds nothing of what the compaction leaves: this is where a switch costs least.
		const back = await follow(ctx, unread);
		own.switched = back !== undefined;
		if (own.moved) {
			installing = undefined;
			return TEXT.moved;
		}
		const settled = ctx
			.compact({ mode: "handoff" })
			.catch(async (error: unknown) => {
				cause = own.problem ?? messageOf(error);
				// Cancelled with no problem of ours: the user stopped it.
				if (own.problem === undefined && !(error instanceof Error && error.name === "CompactionCancelledError")) warn(ctx, cause);
				if (!own.moved) await back?.();
			})
			.finally(() => {
				installing = undefined;
			});
		await Promise.race([built.promise, settled]);
		// omp takes the hook's answer in microtasks: past this it holds the wake, or has refused it.
		await new Promise<void>((done) => setImmediate(done));
		if (cause !== undefined) await settled;
		return cause;
	};

	/** Stores what a call changes, however it was made. `shown`: what asked for it showed the frontier with its numbers. */
	const take = (ctx: Ctx, args: unknown, call?: string, shown = false): Applied & { details: Stored } => {
		const now = marksNow(ctx);
		const before = now.held ?? emptyFrontier();
		const applied = applyCall(before, args, !shown && !numbersShown(now));
		const { frontier, changes, lines, unread, rewrote, model, told: said } = applied;
		if (model !== undefined && ctx.model) {
			const from = modelId(ctx.model);
			const ids = modelsNamed(model, ctx.models.list(), ctx.model.provider).map(modelId);
			const [id] = ids;
			delete frontier.model;
			if (id !== undefined && ids.length === 1 && id !== from) {
				frontier.model = { id, from };
				lines.push(TEXT.switches(id));
			} else {
				const problem = id === undefined ? TEXT.noModel(model) : ids.length > 1 ? TEXT.manyModels(model, ids) : TEXT.alreadyOn(id);
				lines.push(problem);
				unread.push(problem);
			}
		}
		try {
			if (rewrote) lines.push(TEXT.saved(saveReplaced(localOf(ctx), before)));
			else saveLeft(localOf(ctx), leftOf(before, frontier), ctx.agent.kind === "sub" ? ctx.agent.id : undefined);
		} catch (error) {
			const problem = (rewrote ? TEXT.notSaved : TEXT.leftNotSaved)(messageOf(error));
			lines.push(problem);
			// The compaction drops the call and its result: the wake says it.
			unread.push(problem);
			ctx.ui.notify(problem, "warning");
		}
		const details: Stored = { frontier, changes, rewrote, tokens: tokensOf(ctx), call, ...(said !== undefined && { told: said }) };
		pi.appendEntry(KEEP, details);
		watch(ctx);
		return { ...applied, details };
	};

	/**
	 * Asks for the call in a side turn, which the chat does not keep, and compacts with the answer. `typed`: the focus
	 * of the `/compact` this answers. The branch it is about is settled now; the turn runs in a timer of omp's, since a
	 * handler is cut off after 30 seconds.
	 */
	const ask = (ctx: Ctx, sizes: Sizes, typed?: string) => {
		const { branch, cleared, held } = marksNow(ctx);
		const leaf = branch.at(-1)?.id;
		const at = branch.findLastIndex((e) => e.message?.role === "assistant");
		const reply = at > cleared ? branch[at]?.id : undefined;
		if (leaf === undefined || reply === undefined || installing) return;
		const tokens = tokensOf(ctx);
		const args = argsFor(held, false);
		const prompt = (typed === undefined ? TEXT.ended(tokens, args) : TEXT.typed(typed, args)) + behind(held);
		const shown = behind(held) !== "";
		const stop = new AbortController();
		const own: NonNullable<typeof asking> = { prompt, stop };
		const owner = { sessionId: ctx.sessionManager.getSessionId(), parentId: leaf };
		// The user went to another chat or branch, or a turn of his made the call or compacted first.
		const over = () => {
			const now = marksNow(ctx);
			const asked = now.branch.findLastIndex((e) => e.id === leaf);
			return stop.signal.aborted || installing !== undefined || asked < 0 || now.compaction > asked || now.called > asked || now.branch.slice(asked + 1).some((e) => has(e, (b) => b.name === NAME));
		};
		/** A reply is on its way in a turn the user began since: it may hold the call, written without a view of this answer. */
		const writing = () => !ctx.isIdle() && marksNow(ctx).branch.findLast((e) => ["user", "assistant", "toolResult"].includes(e.message?.role ?? ""))?.message?.role !== "assistant";
		asking = own;
		ctx.ui.setStatus(NAME, "Compacting: the model is updating its frontier");
		ctx.setTimeout(async () => {
			const late = AbortSignal.timeout(ASK_MS);
			let answer: Answer | undefined;
			const landed = Promise.withResolvers<void>();
			try {
				if (over()) return;
				await ctx
					.runEphemeralTurn({
						promptText: prompt,
						signal: AbortSignal.any([stop.signal, late]),
						onUsage: (message) => {
							answer = message;
							const { api, provider, model, usage, stopReason } = message;
							ctx.sessionManager.appendModelUsage?.({ purpose: KEEP, api, provider, model, usage, stopReason }, owner);
						},
					})
					.catch((error: unknown) => {
						if (!stop.signal.aborted) warn(ctx, late.aborted ? `the model did not answer within ${ASK_MS / 60_000} minutes` : messageOf(error));
					});
				own.landed = landed.promise;
				while (!over() && writing()) await new Promise((done) => setTimeout(done, 20));
				if (over()) return;
				// A reply cut off at its token limit may hold half a call.
				const calls = answer && !["error", "aborted", "length"].includes(answer.stopReason) ? answer.content.filter((b) => b.type === "toolCall" && b.name === NAME) : [];
				const unread: string[] = [];
				const made = { changes: [] as Change[], rewrote: false };
				for (const call of calls) {
					const taken = take(ctx, call.arguments, undefined, shown);
					unread.push(...taken.unread);
					made.changes.push(...taken.changes);
					made.rewrote ||= taken.rewrote;
				}
				if (calls.length > 0) {
					await install(ctx, { reply, typed: typed !== undefined, made }, unread);
					return;
				}
				if (answer && !["error", "aborted"].includes(answer.stopReason)) warn(ctx, "the model answered without the call");
				if (typed !== undefined || tokens >= grown(sizes, marksNow(ctx).first).ceiling) await install(ctx);
			} finally {
				landed.resolve();
				if (asking === own) {
					asking = undefined;
					ctx.ui.setStatus(NAME, undefined);
				}
			}
		}, 0);
	};

	/** The frontier before the call being written. */
	let base: Frontier | undefined;
	/** The model that writes it has the numbers from before threads. */
	let baseOld = false;
	/** What of it the model writes just now. */
	let live: Live | undefined;
	/** Set after a compaction, until a request has measured the context it left. */
	let unmeasured = false;
	const measured = new Map<string, number | undefined>();
	/** The context a compaction left, as the first request after it measured it. */
	const measure = (id: string): number | undefined => {
		if (measured.get(id) === undefined) {
			const branch = chat?.sessionManager.getBranch() ?? [];
			const at = branch.findIndex((e) => e.id === id);
			measured.set(id, at < 0 ? undefined : branch.slice(at).map(sizeOf).find((size) => size > 0));
		}
		return measured.get(id);
	};
	/** Opens the full screen at the call or compaction `from`, else at the newest call. */
	const openFull = (ui: Kit, ctx: Ctx, from?: string) => {
		const branch = sinceClear(ctx.sessionManager.getBranch());
		const calls = branch.flatMap((e, i) => (e.type === "custom" && e.customType === KEEP ? [{ i, id: (e.data as Stored).call, at: e.timestamp ? CLOCK.format(new Date(e.timestamp)) : "", stored: upgraded(e.data as Stored) }] : []));
		const end = from === undefined ? -1 : (calls.find((c) => c.id === from)?.i ?? branch.findIndex((e) => e.id === from));
		if (calls.length === 0) ctx.ui.notify("No frontier yet: the model has made no handoff_compaction call in this chat.", "info");
		else fullScreen(ui, ctx, calls, end < 0 ? calls.length - 1 : Math.max(0, calls.findLastIndex((c) => c.i <= end))).catch((error: unknown) => warn(ctx, messageOf(error)));
	};
	let rows: Pick<Parameters<Api["registerTool"]>[0], "renderCall" | "renderResult"> = {};
	if (kit && turned) {
		const ui = kit;
		redraw = () => turned.set(turned.peek() + 1);
		const row = (id: string, expanded: boolean, theme: Theme, draw: (rows: Rows) => void, written = false) => {
			// The key that opens every row starts afresh, whatever a click had opened.
			const at = expanded ? `${id} all` : id;
			return canvas(
				ui,
				theme,
				(width) => {
					turned();
					const drawn = new Rows(ui, theme, width, (key, kind, changed) => openIn(flipped, at, key, written ? kind !== "item" || changed : expanded && changed));
					draw(drawn);
					return drawn.lines;
				},
				(key) => {
					turnIn(flipped, at, key);
					redraw();
				},
			);
		};
		const full = (from: string) => () => chat && openFull(ui, chat, from);
		rows = {
			renderCall(args, { expanded, isPartial, cancelled }, theme) {
				// The result's row says it all.
				if (!isPartial && !cancelled) return undefined;
				if (!base) {
					const now = chat && marksNow(chat);
					base = now?.held ?? emptyFrontier();
					baseOld = !now || !numbersShown(now);
				}
				const sight = applyCall(base, settled(args), baseOld);
				live = liveOf(sight, live);
				const at = live.key;
				// All stands open until the call ends, then its closed row takes this one's place.
				return row(WRITING, expanded, theme, (r) => (cancelled ? r.writing(sight, true) : r.writing(sight, false, at, Math.max(MIN_LINES, (process.stdout.rows ?? Number.POSITIVE_INFINITY) - AROUND))), !cancelled);
			},
			renderResult: ({ details, content }, { expanded }, theme) =>
				row(details?.id ?? "", expanded, theme, (r) => (details?.outcome ? r.call(upgraded(details), full(details.id)) : r.failed(content?.map((part) => part.text).join("\n") ?? ""))),
		};
		pi.registerMessageRenderer(ROW, ({ details }, { expanded }, theme) => {
			keepClicks(ui);
			return row(details.compaction, expanded, theme, (r) => r.wake(upgraded(details), measure(details.compaction), full(details.compaction)));
		});
		pi.registerCommand("frontier", {
			description: "Open the frontier the model holds, and every earlier version of it",
			handler: async (_args, ctx) => openFull(ui, ctx),
		});
		pi.on("message_start", ({ message }: { message: Message }) => {
			if (message.role !== "assistant") return;
			base = undefined;
			live = undefined;
			for (const at of flipped) if (at.startsWith(`${WRITING} `)) flipped.delete(at);
		});
		pi.on("turn_end", () => {
			if (unmeasured) redraw();
			unmeasured = false;
		});
	}

	/** `first`: the sizes for a call that ends on a model without any. */
	const register = (first: Sizes) =>
		pi.registerTool({
			name: NAME, label: "Handoff", loadMode: "essential", approval: "read",
			description: TEXT.tool,
			parameters: PARAMETERS,
			// A call that does not match the schema still runs: applyCall reads what it can.
			lenientArgValidation: true,
			async execute(id, args, _signal, _update, ctx) {
				const tokens = tokensOf(ctx);
				const { lines, unread, now, rewrote, details } = take(ctx, args, id);
				const current = grown(sizesOf(ctx) ?? first, marksNow(ctx).first);
				let outcome: Done["outcome"] = "updated";
				if (!now && !rewrote && wanted === undefined && !reaches(tokens, current.start)) lines.push(TEXT.updated(current.start, tokens));
				else if (installing) {
					outcome = "running";
					lines.push(TEXT.running);
				} else {
					const cause = await install(ctx, { call: id }, unread);
					outcome = cause === undefined ? "compacts" : { failed: cause };
					lines.push(cause === undefined ? TEXT.stored : TEXT.notCompacted(cause));
				}
				// What the user opened while it was written stays open.
				for (const at of flipped) if (at.startsWith(`${WRITING} `)) flipped.add(at.replace(WRITING, id));
				return { content: [{ type: "text", text: lines.join("\n") }], details: { ...details, id, sizes: current, unread, outcome } };
			},
			...rows,
		});

	/** Takes back the switch of a compaction of omp's that was not stored. */
	const goBack = async () => {
		const back = undo;
		undo = undefined;
		await back?.();
	};

	for (const event of ["session_start", "before_agent_start"])
		pi.on(event, async (_event, ctx) => {
			agent = ctx.agent.id;
			await goBack();
			const read = readConfig(settings);
			config = read.config;
			const problem = read.problems.join("; ");
			if (problem && problem !== told) ctx.ui.notify(`Handoff sizes, ${settings}: ${problem}. The default applies.`, "warning");
			told = problem;
			await fit(ctx);
			if (kit && ctx.mode === "tui") {
				keepClicks(kit);
				keepOrder(pi.pi.InteractiveMode?.prototype);
				watch(ctx);
			}
			if (undrawn !== undefined) ctx.ui.notify(`Handoff rows are drawn plain: ${undrawn}`, "warning");
			undrawn = undefined;
		});

	pi.registerCommand("handoff-sizes", {
		description: "Show at what sizes a chat compacts, or set one: start 200k, ceiling 70%",
		async handler(args, ctx) {
			const [key = "", value = "", ...more] = args.trim().split(/\s+/);
			const read = readConfig(settings);
			if (key) {
				const size = asSize(value);
				if (!isSetting(key) || !size || more.length > 0) return ctx.ui.notify(`/handoff-sizes takes start or ceiling and a size: ${SIZE_FORMS}.`, "warning");
				if (!read.raw) return ctx.ui.notify(`Not set, ${settings} cannot be read: ${read.problems.join("; ")}. Repair or delete it first.`, "warning");
				mkdirSync(dirname(settings), { recursive: true });
				writeFileSync(settings, `${JSON.stringify({ ...read.raw, [key]: size.text }, undefined, "\t")}\n`);
				read.config[key] = size;
			}
			config = read.config;
			ctx.ui.notify(sizesText(config, settings, ctx.model), "info");
		},
	});

	pi.on("input", async ({ text }: { text: string }, ctx) => {
		omps = METHOD.test(text.trim());
		const focus = /^\/compact(?:\s+([\s\S]*))?$/.exec(text.trim());
		if (!focus) {
			// The message will hold only what the command expands to.
			if (!text.startsWith("/")) return;
			const at = { cwd: ctx.cwd };
			const sent = pi.pi.expandPromptTemplate(text, (await Promise.all([pi.pi.discoverSlashCommands(at), pi.pi.loadPromptTemplates(at)])).flat());
			if (sent !== text) pi.appendEntry(TYPED, { text, sent });
			return;
		}
		const typed = focus[1]?.trim() ?? "";
		const sizes = await fit(ctx);
		if (!sizes || omps) return;
		const { branch, cleared, compaction, held } = marksNow(ctx);
		const idle = ctx.isIdle();
		// Without a reply since the last compaction there is nothing to ask about: omp says so. In a turn omp would abort it first.
		if (idle && branch.findLastIndex((e) => e.message?.role === "assistant") <= Math.max(cleared, compaction)) return;
		if (installing) ctx.ui.notify("A compaction is already under way.", "info");
		else {
			asking?.stop.abort();
			if (idle) ask(ctx, sizes, typed);
			else {
				wanted = typed;
				pi.sendMessage({ customType: KEEP, content: TEXT.typed(typed, argsFor(held, false)) + behind(held), display: false }, { deliverAs: "aside" });
			}
		}
		return { handled: true };
	});

	pi.on("agent_end", async (event: { messages: Message[]; willContinue?: boolean }, ctx) => {
		// omp goes on by itself, or waits for a job: the turn has not ended.
		if (event.willContinue || ctx.hasPendingMessages()) return;
		const typed = wanted;
		wanted = undefined;
		// Print mode exits with the reply.
		if (ctx.agent.kind === "sub" || ctx.mode === "print" || ctx.mode === "json" || installing || asking) return;
		if (event.messages.findLast((m) => m.role === "assistant")?.stopReason !== "stop") return;
		const sizes = await fit(ctx);
		if (!sizes || (typed === undefined && !reaches(tokensOf(ctx), grown(sizes, marksNow(ctx).first).start))) return;
		ask(ctx, sizes, typed);
	});

	for (const event of ["session_switch", "session_clear", "session_branch", "session_tree"])
		pi.on(event, (_event, ctx) => {
			wanted = undefined;
			refused = undefined;
			undo = undefined;
			asking?.stop.abort();
			if (installing) installing.moved = true;
			watch(ctx);
		});

	pi.on("tool_result", async (event: { toolName: string; content: Block[] }, ctx) => {
		if (ctx.agent.id !== agent) return;
		// Held until then, the step ends in the wake: the next request would be written without it.
		await asking?.landed;
		const fits = await fit(ctx);
		if (!fits || !ctx.model || installing || event.toolName === NAME) return;
		const now = marksNow(ctx);
		const tokens = tokensOf(ctx);
		const sizes = grown(fits, now.first);
		// A frontier call beside this one compacts by itself.
		if (!reaches(tokens, sizes.start) || has(now.branch.findLast((e) => e.message?.role === "assistant"), (b) => b.name === NAME)) return;
		if (tokens >= sizes.ceiling) {
			// A smaller context or another ceiling is a new case.
			if (refused?.ceiling === sizes.ceiling && tokens >= refused.tokens && tokens < refused.tokens + sizes.every) return;
			asking?.stop.abort();
			refused = (await install(ctx)) === undefined ? undefined : { tokens, ceiling: sizes.ceiling };
			return;
		}
		// The side turn already asks for the call.
		if (asking) return;
		const { size, notice } = dueAt(tokens, ctx.model.contextWindow, sizes, now, ctx.agent.kind === "sub", ctx.cwd);
		if (!size && !notice) return;
		pi.appendEntry(SHOWN, { tokens, notice });
		return { ...(size ? { content: [...event.content, { type: "text", text: size }] } : {}), additionalContext: notice };
	});

	pi.on("auto_compaction_start", () => {
		omps = false;
	});
	pi.on("auto_compaction_end", async ({ result }: { result?: unknown }) => {
		if (result === undefined) await goBack();
	});

	// Every compaction omp makes takes its summary from here, but for a method the user named, so none has a model write one.
	pi.on("session_before_compact", async ({ preparation, signal }: { preparation: Preparation; signal: AbortSignal }, ctx) => {
		const own = installing;
		// One started here is ours on any model: a call may have switched to one without the tool.
		if (!own && (omps || !sizesOf(ctx))) return;
		const unread = own?.unread ?? [];
		if (!own) undo = await follow(ctx, unread);
		try {
			const { compaction, shown } = await inTime(signal, (stop) => compactionOf(preparation, own, own ? own.switched === true : undo !== undefined, unread, marksNow(ctx), sizesOf(ctx)?.most, ctx, stop));
			coming = shown;
			return { compaction };
		} catch (error) {
			await goBack();
			// The user stopped it.
			if (signal.aborted) return { cancel: true };
			const problem = messageOf(error);
			if (own) own.problem = problem;
			warn(ctx, problem);
			return { cancel: true };
		} finally {
			own?.built();
		}
	});

	pi.on("session_compact", ({ compactionEntry: entry }: { compactionEntry: { id: string; details?: Partial<Made>; tokensBefore: number; tokensAfter?: number } }, ctx) => {
		const shown = coming;
		coming = undefined;
		if (!shown || entry.details?.by !== KEEP) return;
		undo = undefined;
		unmeasured = true;
		const wake: Wake = { ...shown, compaction: entry.id, before: entry.tokensBefore, after: entry.tokensAfter };
		// omp's own call for this keeps a row of a running turn back until the turn ends.
		ctx.sessionManager.appendCustomMessageEntry?.(ROW, `Handoff compaction: ${k(wake.before)} → ${k(wake.after ?? 0)}`, true, wake, "agent", undefined, true);
		watch(ctx);
	});

	// Read from the branch alone, so every later request gets the same bytes and stays cached.
	pi.on("context", ({ messages: sent }: { messages: Message[] }, ctx) => {
		const prompt = asking?.prompt;
		const side = prompt === undefined ? -1 : sent.findIndex((m, i) => m.role === "developer" && textOf(m.content).includes(SIDE_MARK) && textOf(sent[i + 1]?.content).startsWith(prompt));
		const now = marksNow(ctx);
		const entry = now.branch[now.compaction];
		const made = entry?.details as Made | undefined;
		const wake = made?.by === KEEP;
		if (now.cut) now.cutText ??= shakenText(now.cut, entry, ctx.agent);
		const shaken = now.cutText;
		if (side < 0 && shaken === undefined && !wake) return undefined;
		const messages = sent.map((m, i): Message => {
			// omp's text there forbids the call this side turn is for. The message stays: it marks where the cached part ends.
			if (i === side) return { ...m, content: [{ type: "text", text: TEXT.sideTurn }] };
			return wake && shaken !== undefined && m.role === "compactionSummary" ? { ...m, summary: shaken } : m;
		});
		if (!wake && shaken !== undefined) messages.unshift({ role: "user", attribution: "agent", content: [{ type: "text", text: shaken }], timestamp: 0 });
		const wokeAt = messages.find((m) => m.role === "compactionSummary")?.timestamp;
		if (!wake || wokeAt === undefined) return { messages };
		return { messages: messages.flatMap((m) => (m.timestamp !== undefined && m.timestamp > wokeAt ? [m] : withoutOurs(m, made.call, now.notices))) };
	});
}
