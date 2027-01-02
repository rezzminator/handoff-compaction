// The omp adapter's call: the frontier as omp stores it, one call's change to it by core/patch.ts's rules, and the lines
// that say what it did. What is omp's own here: values sent as the text of their JSON, `load_files`, `keep_skills`,
// `model`, the words for what could not be read, and what an entry stored before threads becomes.
import { changesOf, emptyFrontier as emptyThreads, FRONTIER_MOST_TOKENS, frontierSize, frontierTokensOf, upgrade, type Change, type Flat, type Frontier as Threads, type Item } from "../core/frontier";
import { applyPatch } from "../core/patch";
import { parseLineRanges } from "../core/ranges";
import { resultLines } from "../core/result";
import { isObject } from "../core/values";
import { oneLine, shorten, TEXT } from "./text";

export { holdsTask, isEmpty, mixed } from "../core/frontier";
export type { Change, Item };
export type LoadFile = { path: string; lines?: string; why?: string };
/** `message`: what the panel shows the user, and since when. `skills`, `files` and `model` are for the next compaction; `model`: the `provider/id` to continue on, asked for while on `from`. */
export type Frontier = Threads & { skills: string[]; files?: LoadFile[]; model?: { id: string; from: string }; message?: { text: string; at: string } };
/** What a call leaves in the session. `tokens`: the context when it was made. `call`: its id, unless a side turn made it. `told`: what it wrote to the user. */
export type Stored = { frontier: Frontier; changes: Change[]; rewrote: boolean; tokens?: number; call?: string; told?: string };

/** The type of the entry that stores a call: `Stored`. */
export const KEEP = "professor-handoff";

/** A skill's or command's name, however it is written: `/skill:name`, `skill://name`, `/name`. */
export const skillName = (text: string) => text.trim().replace(/^\/?(skill:(\/\/)?)?/, "");

/** A value that arrived as the text of its JSON, as that JSON; anything else as it came. */
function parsed(v: unknown): unknown {
	if (typeof v !== "string" || !/^\s*([[{"]|null\s*$)/.test(v)) return v;
	try {
		return JSON.parse(v);
	} catch {
		return v;
	}
}
const many = (v: unknown): unknown[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

export const emptyFrontier = (): Frontier => ({ ...emptyThreads(), skills: [] });
export const itemCount = (f: Frontier) => frontierSize(f).items;
export const frontierTokens = (f: Frontier): number => frontierTokensOf(frontierSize(f).chars);
export const oversized = (f: Frontier) => frontierTokens(f) > FRONTIER_MOST_TOKENS;
const FIELDS = new Set(["changes", "message_for_user", "load_files", "keep_skills", "model", "now", "rewrite", "i"]);

export type Applied = {
	frontier: Frontier;
	changes: Change[];
	/** What the call did, then `unread`: the call's result. */
	lines: string[];
	/** What of the call could not be read or had nothing to act on. */
	unread: string[];
	now: boolean;
	/** The call replaced the whole frontier. */
	rewrote: boolean;
	/** The model to continue on, as the call names it. */
	model?: string;
	/** What the call wrote to the user. */
	told?: string;
};

/** One call's change to the frontier, which is left as it was. Never throws and never refuses. `was`: the model still has the numbers of a frontier from before threads. */
export function applyCall(before: Frontier, rawArgs: unknown, was = false): Applied {
	const args = parsed(rawArgs);
	const sent = isObject(args) ? args : {};
	const unread: string[] = isObject(args) ? [] : [TEXT.unread("The call", "an object")];

	const flag = (key: string) => {
		const v = typeof sent[key] === "string" ? sent[key].trim().toLowerCase() : sent[key];
		if (v !== undefined && v !== null && !["true", "false", true, false].includes(v as string)) unread.push(TEXT.unread(key, "true or false"));
		return v === true || v === "true";
	};
	const now = flag("now");
	const rewrite = flag("rewrite");
	const quoted = parsed(sent.changes);
	const written = typeof quoted === "string" ? quoted : sent.changes;
	if (written !== undefined && written !== null && typeof written !== "string") unread.push(TEXT.unread("changes", "a text"));
	const { frontier, notes, rewrote } = applyPatch(typeof written === "string" ? written : "", before, { rewrite, was });
	unread.push(...notes);

	if (sent.load_files !== undefined && sent.load_files !== null) {
		frontier.files = [];
		for (const [i, raw] of many(parsed(sent.load_files)).entries()) {
			const at = `load_files[${i}]`;
			const entry = parsed(raw);
			const file = typeof entry === "string" ? { path: entry } : isObject(entry) ? entry : {};
			if (typeof file.path !== "string" || !file.path.trim()) {
				unread.push(TEXT.unread(at, "{path, lines, why}"));
				continue;
			}
			const load: LoadFile = { path: file.path.trim() };
			if (file.lines !== undefined && file.lines !== null && file.lines !== "") {
				const lines = String(file.lines);
				if (parseLineRanges(lines)) load.lines = lines;
				else unread.push(TEXT.badLines(at, lines));
			}
			if (typeof file.why === "string" && file.why.trim()) load.why = shorten(oneLine(file.why), 200);
			frontier.files.push(load);
		}
	}
	if (sent.keep_skills !== undefined && sent.keep_skills !== null) {
		frontier.skills = [];
		for (const [i, name] of many(parsed(sent.keep_skills)).entries())
			if (typeof name === "string") frontier.skills.push(...(skillName(name) ? [skillName(name)] : []));
			else unread.push(TEXT.unread(`keep_skills[${i}]`, "a name"));
	}
	const message = sent.message_for_user;
	let told: string | undefined;
	if (typeof message === "string") {
		told = message.trim() || undefined;
		if (told === undefined) delete frontier.message;
		else if (told !== before.message?.text) frontier.message = { text: told, at: new Date().toISOString() };
	} else if (message !== undefined && message !== null) unread.push(TEXT.unread("message_for_user", "a text"));
	const model = typeof sent.model === "string" && sent.model.trim() ? sent.model.trim() : undefined;
	if (model === undefined && sent.model !== undefined && sent.model !== null) unread.push(TEXT.unread("model", "a name"));
	for (const key of Object.keys(sent)) if (!FIELDS.has(key)) unread.push(TEXT.noField(`"${key}"`));

	const changes = changesOf(before, frontier);
	const did = rewrote ? [TEXT.rewritten([itemCount(before), frontierTokens(before)], [itemCount(frontier), frontierTokens(frontier)])] : resultLines(changes);
	if (frontier.next !== undefined && frontier.next === before.next) did.push(TEXT.nextKept(frontier.next));
	if (oversized(frontier)) did.push(TEXT.over(frontierTokens(frontier)));
	return { frontier, changes, lines: [...did, ...unread], unread, now, rewrote, model, told };
}

/** A call as it was stored before threads: flat lists, and each change under its list's own number. */
type FlatItem = { id: number; text: string; title?: string; round?: number; waits?: string };
type FlatFrontier = Flat & Pick<Frontier, "skills" | "files" | "model">;
type FlatChange = { list: string; op: "add" | "remove" | "edit" | "close"; id?: number; key?: string; old?: FlatItem | string; new?: FlatItem | string };
type FlatStored = { frontier: FlatFrontier; changes?: FlatChange[] };

const older = new WeakMap<object, object>();
/** Anything that holds a frontier and the changes that made it, as it is kept today: what was stored before threads is turned into them, once. */
export function upgraded<T extends { frontier: Frontier; changes: Change[] }>(held: T): T {
	if (!isObject(held?.frontier) || !("lists" in held.frontier)) return held;
	const known = older.get(held);
	if (known) return known as T;
	const { frontier: flat, changes = [] } = held as unknown as FlatStored;
	const frontier: Frontier = { ...upgrade(flat), skills: flat.skills ?? [], ...(flat.files && { files: flat.files }), ...(flat.model && { model: flat.model }) };
	const now = { ...held, frontier, changes: changes.flatMap((c) => changeNow(c, frontier)) };
	older.set(held, now);
	return now;
}

/** A change as it was stored before threads, on the frontier it left. An item it took out has its old number. */
function changeNow(c: FlatChange, f: Frontier): Change[] {
	const { list, op } = c;
	if (list === "next") return [{ op: "next", ...(typeof c.old === "string" && { old: c.old }), ...(typeof c.new === "string" && { new: c.new }) }];
	const live = [...f.orders, ...f.places, ...f.threads.flatMap((t) => t.items)];
	if (list === "places") {
		const item = live.find((i) => i.kind === "place" && i.title === c.key);
		const old = typeof c.old === "string" ? c.old : "";
		const was: Item = { id: item?.id ?? 0, kind: "place", title: c.key, text: old, round: 0 };
		if (op === "remove") return [{ op, at: list, id: was.id, old: was }];
		return item === undefined ? [] : [op === "add" ? { op, at: list, id: item.id, new: item } : { op: "edit", at: list, id: item.id, old: was, new: item }];
	}
	const at = list === "orders" ? list : `T${f.threads[0]?.id ?? 1}`;
	/** An item of `list` as its thread would hold it. */
	const itemOf = (sent: FlatItem, from: string): Item => {
		const one = upgrade({ lists: { [from]: [sent] } });
		const [item] = [...one.orders, ...one.threads.flatMap((t) => t.items)];
		return { ...(item as Item), id: f.was?.[`${from} ${sent.id}`] ?? sent.id };
	};
	const before = isObject(c.old) ? itemOf(c.old as FlatItem, list) : undefined;
	const after = isObject(c.new) ? itemOf(c.new as FlatItem, op === "close" ? "done" : list) : undefined;
	if (op === "add") return after ? [{ op, at, id: after.id, new: after }] : [];
	if (op === "remove") return before ? [{ op, at, id: before.id, old: before }] : [];
	return before && after ? [{ op: op === "close" ? "tick" : "edit", at, id: after.id, old: before, new: after }] : [];
}
