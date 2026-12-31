// The omp adapter's call: the frontier as omp stores it, one call's change to it by core/frontier.ts's rules, and the
// lines that say what it did. What is omp's own here: the frontier's stored shape, values sent as the text of their
// JSON, `next`, `load_files`, `keep_skills`, `model`, and the words for what could not be read.
import { FRONTIER_MOST_TOKENS, frontierApply, frontierSize, frontierTokensOf, holdsTask as listsHoldTask, isObject, LISTS, type Change as ListChange, type Item as ListItem, type ListName, type Lists, type PlaceChange, type PlaceWords, type Words } from "../core/frontier";
import { readPatch } from "../core/patch";
import { parseLineRanges } from "../core/ranges";
import { leftShown } from "../core/words";
import { oneLine, shorten, TEXT } from "./text";

export type List = ListName;
/** `round`: the compactions the frontier had passed when the item was added or last edited. `title` names the item in the call's row and in the wake. */
export type Item = ListItem & { round: number };
export type LoadFile = { path: string; lines?: string; why?: string };
/** `ids`: each list's next free number. `skills`, `files` and `model` are for the next compaction; `model`: the `provider/id` to continue on, asked for while on `from`. */
export type Frontier = {
	next?: string;
	rounds: number;
	ids: Record<List, number>;
	lists: Record<List, Item[]>;
	places: Record<string, string>;
	skills: string[];
	files?: LoadFile[];
	model?: { id: string; from: string };
};
/** A list change as omp keeps it: its items hold their round. */
type ItemChange = Omit<ListChange, "old" | "new"> & { old?: Item; new?: Item };
/** One thing a call did, kept as data so that a row can be drawn from it without reading text. */
export type Change = ItemChange | PlaceChange | { list: "next"; op: "add" | "remove" | "edit"; old?: string; new?: string };
/** What a call leaves in the session. `tokens`: the context when it was made. `call`: its id, unless a side turn made it. */
export type Stored = { frontier: Frontier; changes: Change[]; rewrote: boolean; tokens?: number; call?: string };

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

/** An entry sent as the text of its object, as that object; any other text stays the text it is. */
const entry = (raw: unknown): unknown => {
	const inner = parsed(raw);
	return isObject(inner) ? inner : raw;
};
/** A list's change with each part that arrived as the text of its JSON read as that JSON: the change, its operations and their entries. */
function unquoted(sent: unknown): unknown {
	const whole = parsed(sent);
	if (Array.isArray(whole)) return whole.map(entry);
	if (!isObject(whole)) return whole;
	return Object.fromEntries(Object.entries(whole).map(([key, value]) => {
		if (!["add", "remove", "edit", "close"].includes(key)) return [key, value];
		const read = parsed(value);
		return [key, Array.isArray(read) ? read.map(entry) : entry(read)];
	}));
}

/** A list's operations, and what an entry of one is. */
const wanted = (list: List) => (list === "goals" ? "{add, edit, close}" : "{add, remove, edit}");
const ENTRY: Record<string, string> = { add: "a text", remove: "an item number", edit: "{id, text}", close: "{id, result}" };
const noted = () => undefined;
const unreadAs = (what: string) => (at: string) => TEXT.unread(at, what);

/** omp's words for core's notes; a note omp has no words for is not said. */
const WORDS: Words = {
	blankList: (list) => TEXT.unread(`${list}.add[0]`, "a text"),
	onlyOperation: (list) => TEXT.unread(list, wanted(list)),
	takenAsAdd: noted,
	notList: (list) => TEXT.unread(list, wanted(list)),
	notOperation: (list, key) => TEXT.noField(`${list}.${key}`),
	notArray: (list, key) => (key === "close" && list !== "goals" ? TEXT.noField(`${list}.close`) : key === "remove" && list === "goals" ? TEXT.goalsRemove : TEXT.unread(`${list}.${key}[0]`, ENTRY[key] ?? "a text")),
	notField: noted,
	addOnly: (at, key) => TEXT.noField(`${at}.${key}`),
	onlyFor: (at, key) => TEXT.noField(`${at}.${key}`),
	badTitle: noted,
	badWaits: noted,
	addText: unreadAs("a text"),
	beforeElsewhere: (at) => TEXT.noField(`${at}.before`),
	badBefore: (at) => TEXT.unread(`${at}.before`, "an item number"),
	removeId: unreadAs("an item number"),
	goalsRemove: () => TEXT.goalsRemove,
	editShape: unreadAs("{id, text}"),
	editId: unreadAs("{id, text}"),
	editText: unreadAs("{id, text}"),
	noClose: (_, list) => TEXT.noField(`${list}.close`),
	badClose: unreadAs("{id, result}"),
	notLive: TEXT.notLive,
	alsoRemoved: TEXT.alsoGone,
	same: TEXT.same,
	addedLast: TEXT.addedLast,
	notOpen: TEXT.notLive,
	noResult: noted,
};
const PLACE_WORDS: PlaceWords = {
	notPlaces: () => TEXT.unread("places", "{key: place}"),
	emptyKey: () => TEXT.unread('places[""]', "a text"),
	notHeld: TEXT.placeGone,
	notPlace: (key) => TEXT.unread(`places["${key}"]`, "a text"),
};

/** The stored frontier's lists as core holds them, sharing their items. */
export const listsOf = (f: Frontier): Lists => Object.fromEntries(LISTS.map((list) => [list, { next_id: f.ids[list], items: f.lists[list] }])) as Lists;
/** Core leaves the round of the first one out. */
const rounded = (item: ListItem): Item => {
	item.round ??= 0;
	return item as Item;
};

export const emptyFrontier = (): Frontier => ({
	rounds: 0,
	ids: { orders: 1, goals: 1, decisions: 1, done: 1, remaining: 1, blocked: 1, findings: 1 },
	lists: { orders: [], goals: [], decisions: [], done: [], remaining: [], blocked: [], findings: [] },
	places: {},
	skills: [],
});

const sizeOfFrontier = (f: Frontier) => frontierSize(listsOf(f), f.places, f.next);
export const itemCount = (f: Frontier) => sizeOfFrontier(f).items;
export const frontierTokens = (f: Frontier): number => frontierTokensOf(sizeOfFrontier(f).chars);
export const isEmpty = (f: Frontier) => f.next === undefined && LISTS.every((list) => f.lists[list].length === 0);
export const oversized = (f: Frontier) => frontierTokens(f) > FRONTIER_MOST_TOKENS;
/** Whether a frontier holds its agent's task by itself. */
export const holdsTask = (f: Frontier) => listsHoldTask(listsOf(f), f.next);
const FIELDS = new Set<string>(["changes", ...LISTS, "next", "places", "load_files", "keep_skills", "model", "now", "rewrite", "i"]);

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
};

/** One call's change to the frontier, which is left as it was. Never throws and never refuses. */
export function applyCall(before: Frontier, rawArgs: unknown): Applied {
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
	const held = { lists: listsOf(before), places: before.places, next: before.next };
	const quoted = parsed(sent.changes), written = typeof quoted === "string" ? quoted : sent.changes;
	const patch = typeof written === "string" ? readPatch(written, held, rewrite) : undefined;
	if (patch) unread.push(...patch.notes);
	else if (written !== undefined && written !== null) unread.push(TEXT.unread("changes", "a text"));
	// A chat from before `changes` still sends each list as a field of its own, as its earlier calls did.
	const nextSent = patch?.next ?? parsed(sent.next);
	const next = typeof nextSent === "string" ? nextSent : isObject(nextSent) ? nextSent.text : nextSent;
	const own = LISTS.map((list) => ({ list, change: unquoted(sent[list]) }));

	const applied = frontierApply(
		held,
		{
			lists: Object.fromEntries(own.map(({ list, change }) => [list, patch?.lists[list] ?? change])),
			more: own.filter(({ list, change }) => patch?.lists[list] !== undefined && change !== undefined && change !== null),
			named: patch?.named,
			places: patch?.places ?? parsed(sent.places),
			next,
		},
		{ round: before.rounds, words: WORDS, placeWords: PLACE_WORDS, rewrite },
	);
	const { frontier: after, rewrote } = applied;
	const frontier: Frontier = { ...before, ids: { ...before.ids }, lists: { ...before.lists }, places: after.places, next: after.next };
	for (const list of LISTS) {
		frontier.ids[list] = after.lists[list].next_id;
		frontier.lists[list] = after.lists[list].items.map(rounded);
	}
	const changes: Change[] = applied.changes.map((c) => (c.list !== "places" && c.new ? { ...c, new: rounded(c.new) } : c) as Change);
	if (before.next !== undefined && after.next === undefined) changes.push({ list: "next", op: "remove", old: before.next });
	unread.push(...applied.notes, ...applied.skipped.map(({ list, id }) => TEXT.already(list, id)));

	if (typeof next === "string" && next.trim()) {
		if (next !== frontier.next) changes.push({ list: "next", op: frontier.next === undefined ? "add" : "edit", old: frontier.next, new: next });
		frontier.next = next;
	} else if (next !== undefined && next !== null) unread.push(TEXT.unread("next", "a text"));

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
	const model = typeof sent.model === "string" && sent.model.trim() ? sent.model.trim() : undefined;
	if (model === undefined && sent.model !== undefined && sent.model !== null) unread.push(TEXT.unread("model", "a name"));
	for (const key of Object.keys(sent)) if (!FIELDS.has(key)) unread.push(TEXT.noField(`"${key}"`));

	const did = rewrote ? [TEXT.rewritten([itemCount(before), frontierTokens(before)], [itemCount(frontier), frontierTokens(frontier)])] : changeLines(changes);
	if (next === undefined && frontier.next !== undefined) did.push(TEXT.nextKept(frontier.next));
	if (oversized(frontier)) did.push(TEXT.over(frontierTokens(frontier)));
	return { frontier, changes, lines: [...did, ...unread], unread, now, rewrote, model };
}

function changeLines(changes: readonly Change[]): string[] {
	const lines: string[] = [];
	const brief = (item?: ListItem) => leftShown(item?.text ?? "");
	for (const list of LISTS) {
		const own = changes.filter((c) => c.list === list) as ItemChange[];
		const added = own.filter((c) => c.op === "add").map((c) => c.id);
		if (added.length > 0) lines.push(TEXT.added(list, added));
		for (const c of own) {
			if (c.op === "remove") lines.push(TEXT.removed(list, c.id, brief(c.old)));
			if (c.op === "edit") lines.push(TEXT.edited(list, c.id, c.old?.text === c.new?.text ? undefined : brief(c.old)));
			if (c.op === "close") lines.push(TEXT.closed(c.id, c.old?.text ?? "", c.result ?? ""));
		}
	}
	const places = changes.filter((c) => c.list === "places");
	const removed = places.filter((c) => c.op === "remove").length;
	if (places.length > 0) lines.push(TEXT.placed(places.length - removed, removed));
	for (const c of changes) if (c.list === "next") lines.push(TEXT.next_[c.op]);
	return lines;
}
