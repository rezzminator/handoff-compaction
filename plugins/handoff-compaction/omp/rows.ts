// How a person sees a call and a compaction: the rows drawn in omp. No word of this file reaches a model.
import { plain, TITLE_MAX_CHARS } from "../core/items.ts";
import { CARD_WIDTH, labelOf, rowsOf } from "../core/rows.ts";
import { frontierTokens, itemCount, KEEP, type Frontier, type Item, type List, type Stored } from "./apply.ts";
import type { Ctx } from "./index.ts";
import type { Sizes } from "./sizes.ts";
import { k, messageOf, num, oneLine } from "./text.ts";
import type { Phase } from "./types.ts";

/** The type of the row a compaction leaves in the chat: `Wake`. omp sends no model a row marked `excludeFromContext`. */
export const ROW = "professor-handoff-wake";
/** The id of the row of a call still being written. */
export const WRITING = "writing";
const LABEL = 11;
const BAR = 30;
/** What stands beside the bar. */
const BAR_LEGEND = 36;
/** Above this many pairs of words an edit is shown as one changed stretch. */
const DIFF_MOST = 1_000_000;

// The parts of omp's UI library the rows are drawn with, loaded in the extension below.
export type Theme = { style(tokens: string, text: string): string; bg(color: string, text: string): string; symbols: { symbol(key: string): string } };
type Key = { id: string; kind: string };
type Mouse = { button: string; action: string; row: number };
export type Node = { kind: string; props(): { role?: string }; children(): Node[] };
type Drawn = { rows: readonly string[]; hits?: readonly { col: number }[] };
type Painter = (node: Node, cx: { width: number; paint(node: Node, width: number): Drawn }) => Drawn;
export type Kit = {
	UiNode: new (kind: string, attributes: object) => Node;
	signal(value: number): { (): number; set(value: number): void; peek(): number };
	visibleWidth(text: string): number;
	truncate(text: string, width: number): string;
	wrap(text: string, width: number): string[];
	painterFor(node: Node): Painter | undefined;
	defineRolePainter(kind: string, role: string, painter: Painter): void;
	rolePainterRegistrations(): ReadonlyMap<string, number>;
};
export const loadKit = async (): Promise<Kit> => Object.assign({}, ...(await Promise.all(["pi-tui", "pi-tui/text/width", "pi-tui/term/paint"].map((name) => import(`@oh-my-pi/${name}`)))));

type Mark = "+" | "~" | "−" | "✓";
const MARKS: Record<Mark, { color: string; did: string }> = {
	"+": { color: "success", did: "added" },
	"~": { color: "warning", did: "edited" },
	"−": { color: "error", did: "removed" },
	"✓": { color: "accent", did: "closed" },
};
const markOf = { add: "+", edit: "~", remove: "−", close: "✓" } as const;
/** The lists as a person reads them. */
const SHOWN_LISTS = ["goals", "remaining", "blocked", "orders", "decisions", "findings", "done"] as const satisfies readonly List[];

/** An item as a call left it; `old`: as it was before an edit. */
type Seen = Item & { mark?: Mark; old?: Item };
type SeenPlace = { key: string; place: string; mark?: Mark; old?: string };
/** A frontier with what was done to it. */
export type Sight = Pick<Stored, "frontier" | "changes" | "rewrote">;
/** `key`: what a click on the line opens or closes. */
type Line = { text: string; key?: string; act?: () => void };
/** Whether a line is open. `changed`: what it holds was changed by the call shown. */
type IsOpen = (key: string, kind: "list" | "item", changed: boolean) => boolean;
type Range = [from: number, to: number];

/** A frontier call as its row shows it: the `details` of its result. */
export type Done = Stored & { id: string; sizes: Sizes; unread: string[]; outcome: "updated" | "compacts" | "running" | { failed: string } };
/** What a compaction installed, and why it came. `call`: its call stands in the chat. */
export type Wake = Sight & {
	why: "call" | "end" | "typed" | "none";
	compaction: string;
	before: number;
	/** omp's estimate. */
	after?: number;
	most?: number;
	unread: string[];
	said: [shown: number, all: number];
	files: string[];
	commands: string[];
	todos: Phase[];
	jobs: string[];
	kept: string[];
	dropped: string[];
	carried: { path: string; lines?: string; problem?: string }[];
	local: string[];
};

/** Text without what moves a terminal's cursor. */
const clean = (text: string) => text.replace(/\t/g, "  ").replace(/(?!\n)\p{Cc}(\[[\d;]*[A-Za-z])?/gu, "");
const count = (n: number, one: string) => `${num(n)} ${one}${n === 1 ? "" : "s"}`;

/** What an item is called, and its text after that: its title, the label its text opens with, or its first words. */
function nameOf(item: Item): { name: string; rest: string } {
	// A model often starts an order with "User:", which would name every one of them the same.
	const text = oneLine(clean(item.text)).replace(/^(the )?user:\s+(?=\S)/i, "");
	if (item.title) return { name: clean(item.title), rest: text };
	const label = labelOf(text);
	if (label) return { name: label.title, rest: label.rest };
	if (text.length <= TITLE_MAX_CHARS) return { name: text, rest: "" };
	const cut = text.lastIndexOf(" ", TITLE_MAX_CHARS - 4);
	const at = cut > 0 ? cut : TITLE_MAX_CHARS - 4;
	return { name: `${text.slice(0, at)}…`, rest: `…${text.slice(at)}` };
}

/** A list's items after the call, then those it took out. */
function seenIn(list: List, { frontier, changes, rewrote }: Sight): Seen[] {
	const marks = new Map<number, { mark: Mark; old?: Item }>();
	const gone: Seen[] = [];
	for (const c of changes) {
		if (list === "done" && c.op === "close" && c.new) marks.set(c.new.id, { mark: "+" });
		if (c.list !== list) continue;
		if (c.op === "add" || c.op === "edit") marks.set(c.id, { mark: markOf[c.op], old: c.old });
		else if (c.old) gone.push({ ...c.old, title: nameOf(c.old).name, text: c.op === "close" && c.new ? c.new.text : c.old.text, mark: markOf[c.op] });
	}
	const live = frontier.lists[list];
	// A rewrite numbers every item anew: one with the same text is no change to a person.
	const texts = new Set(rewrote ? live.map((item) => plain(item.text)) : []);
	const same = new Set(gone.map((item) => plain(item.text)).filter((text) => texts.has(text)));
	return [...live.map((item) => (same.has(plain(item.text)) ? item : { ...item, ...marks.get(item.id) })), ...gone.filter((item) => !same.has(plain(item.text)))];
}
function seenPlaces({ frontier, changes }: Sight): SeenPlace[] {
	const own = new Map(changes.flatMap((c) => (c.list === "places" ? [[c.key, c] as const] : [])));
	const live = Object.entries(frontier.places).map(([key, place]): SeenPlace => {
		const c = own.get(key);
		// A rewrite takes every place out and puts it back.
		return !c || c.op === "remove" || c.old === c.new ? { key, place } : { key, place, mark: markOf[c.op], old: c.old };
	});
	return [...live, ...[...own.values()].flatMap((c) => (c.op === "remove" && !Object.hasOwn(frontier.places, c.key) ? [{ key: c.key, place: c.old ?? "", mark: "−" as const }] : []))];
}

/** The words an edit took out and those it put in, as ranges of the two texts. */
function wordsChanged(was: string, now: string): { lost: Range[]; gained: Range[] } {
	const wordsOf = (text: string) => [...text.matchAll(/[\p{L}\p{N}_]+(?:[./-][\p{L}\p{N}_]+)*|\S/gu)].map((m) => ({ text: m[0], at: m.index }));
	const a = wordsOf(was);
	const b = wordsOf(now);
	let head = 0;
	while (head < a.length && head < b.length && a[head]?.text === b[head]?.text) head++;
	let tail = 0;
	while (tail < a.length - head && tail < b.length - head && a.at(-1 - tail)?.text === b.at(-1 - tail)?.text) tail++;
	const n = a.length - head - tail;
	const m = b.length - head - tail;
	const common = new Set<string>();
	if (n * m <= DIFF_MOST) {
		// The longest run of words both texts hold in this order, from each pair of positions on.
		const longest = new Uint16Array((n + 1) * (m + 1));
		const at = (i: number, j: number) => i * (m + 1) + j;
		const equal = (i: number, j: number) => a[head + i]?.text === b[head + j]?.text;
		for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) longest[at(i, j)] = equal(i, j) ? (longest[at(i + 1, j + 1)] ?? 0) + 1 : Math.max(longest[at(i + 1, j)] ?? 0, longest[at(i, j + 1)] ?? 0);
		for (let i = 0, j = 0; i < n && j < m; )
			if (equal(i, j)) {
				common.add(`a${i++}`);
				common.add(`b${j++}`);
			} else if ((longest[at(i + 1, j)] ?? 0) >= (longest[at(i, j + 1)] ?? 0)) i++;
			else j++;
	}
	// Another text altogether: marking all of both says nothing.
	if (head + tail + common.size / 2 < Math.max(a.length, b.length) / 3) return { lost: [], gained: [] };
	const ranges = (words: typeof a, size: number, side: string) => {
		const out: Range[] = [];
		for (let i = 0; i < size; i++) {
			const word = words[head + i];
			if (!word || common.has(`${side}${i}`)) continue;
			const last = out.at(-1);
			const to = word.at + word.text.length;
			if (last && i > 0 && !common.has(`${side}${i - 1}`)) last[1] = to;
			else out.push([word.at, to]);
		}
		return out;
	};
	return { lost: ranges(a, n, "a"), gained: ranges(b, m, "b") };
}

/** Draws rows of `width` cells. `turn` opens or closes a key. */
export class Rows {
	readonly lines: Line[] = [];
	readonly kit: Kit;
	readonly theme: Theme;
	readonly width: number;
	readonly isOpen: IsOpen;
	/** A screen of its own: room between the lists, and a key for what `open all` does. */
	readonly spaced: boolean;
	// Fields, not parameter properties, which Node cannot strip.
	constructor(kit: Kit, theme: Theme, width: number, isOpen: IsOpen, spaced = false) {
		this.kit = kit;
		this.theme = theme;
		this.width = width;
		this.isOpen = isOpen;
		this.spaced = spaced;
	}

	style(tokens: string, text: string): string {
		return text && this.theme.style(tokens, text);
	}
	push(text: string, on: Omit<Line, "text"> = {}): void {
		this.lines.push({ text: this.kit.truncate(text, this.width), ...on });
	}
	fold(open: boolean): string {
		return this.style("muted", `${this.theme.symbols.symbol(open ? "nav.collapse" : "nav.expand")} `);
	}
	/** Text that wraps under its own first word. */
	hang(prefix: string, text: string, on: Omit<Line, "text"> = {}, most = Number.POSITIVE_INFINITY): void {
		const lead = this.kit.visibleWidth(prefix);
		const rows = this.kit.wrap(text, Math.max(8, this.width - lead));
		for (const [i, row] of rows.slice(0, most).entries()) this.push(`${i === 0 ? prefix : " ".repeat(lead)}${row}${i === most - 1 && rows.length > most ? "…" : ""}`, on);
	}
	/** A row that names one thing. */
	say(label: string, text: string, on?: Omit<Line, "text">): void {
		this.hang(`  ${this.style("dim", label.padEnd(LABEL))}`, text, on);
	}
	/** A row's first line: what fits of `lefts`, the longest first, and `right` at its end. */
	head(name: string, lefts: string[], right: string): void {
		const start = `${this.style("toolTitle strong", name)}  `;
		const room = this.width - this.kit.visibleWidth(start) - this.kit.visibleWidth(right) - 2;
		const left = lefts.find((text) => this.kit.visibleWidth(text) <= room) ?? "";
		this.push(`${start}${left}${" ".repeat(Math.max(2, room - this.kit.visibleWidth(left) + 2))}${right}`);
	}
	/** As many names as fit in `room`, by what was done to them. */
	names(groups: [Mark | undefined, string[]][], room: number): string {
		const all = groups.flatMap(([mark, names]) => names.map((name, i) => ({ mark, name, first: i === 0 })));
		let text = "";
		let used = 0;
		for (const [i, { mark, name, first }] of all.entries()) {
			const between = i === 0 ? "" : mark && first ? "  " : " · ";
			const word = mark && first ? `${mark} ${name}` : name;
			const size = this.kit.visibleWidth(between + word);
			if (i > 0 && used + size + (i < all.length - 1 ? 10 : 0) > room) return `${text}${this.style("dim", ` · ${all.length - i} more`)}`;
			text += this.style("dim", between) + this.style(mark ? MARKS[mark].color : "dim", word);
			used += size;
		}
		return text;
	}
	/** A line that opens a list. Open, the list itself shows the names nothing was done to. */
	listHead(name: string, held: number, items: { mark?: Mark; name: string }[]): boolean {
		const changed = items.some((item) => item.mark);
		const open = this.isOpen(name, "list", changed);
		const namesOf = (mark?: Mark) => items.filter((item) => item.mark === mark).map((item) => item.name);
		const groups = changed ? (Object.keys(MARKS) as Mark[]).map((mark): [Mark, string[]] => [mark, namesOf(mark)]) : open ? [] : [[undefined, namesOf()] as [undefined, string[]]];
		if (this.spaced) this.push("");
		this.push(`${this.fold(open)}${this.style("muted", name.padEnd(LABEL))}${this.style(held ? "text" : "dim", String(held).padEnd(4))}${this.names(groups, this.width - LABEL - 6)}`, { key: name });
		return open;
	}
	/** A stretch of a text, its code coloured and `ranges` of it in `color`. */
	styled(text: string, from: number, to: number, base: string, ranges: Range[], color: string): string {
		const ticks = text.slice(from, to).split("`").length % 2 === 1;
		let out = "";
		let chunk = "";
		let code = false;
		let state = base;
		for (let i = from; i < to; i++) {
			if (ticks && text[i] === "`") {
				code = !code;
				continue;
			}
			const next = ranges.some(([a, b]) => i >= a && i < b) ? `${color} strong` : code && base !== "dim" ? "mdCode" : base;
			if (next !== state) {
				out += this.style(state, chunk);
				chunk = "";
				state = next;
			}
			chunk += text[i];
		}
		return out + this.style(state, chunk);
	}
	/** A text as it is read, in rows of `width`. */
	prose(text: string, width: number, base: string, ranges: Range[] = [], color = ""): string[] {
		return rowsOf(text).flatMap(({ from, to, bullet }) => {
			const lead = bullet ? 2 : 0;
			return this.kit.wrap(this.styled(text, from, to, base, ranges, color), Math.max(8, width - lead)).map((row, i) => (bullet ? `${i === 0 ? this.style("dim", "· ") : "  "}${row}` : row));
		});
	}
	/** One item of an opened list on one line. */
	index(item: Seen, key: string, digits: number, column: number): void {
		const { name, rest } = nameOf(item);
		const gone = item.mark === "−" || item.mark === "✓";
		const bar = this.style(item.mark ? MARKS[item.mark].color : "dim", "┃");
		const waits = item.waits ? `${this.style("warning", `⧖ ${clean(item.waits)}`)}  ` : "";
		this.push(`  ${bar} ${this.style("dim", String(item.id).padStart(digits))}  ${this.cell(name, column, gone)}  ${waits}${this.style("dim", rest.slice(0, 2 * this.width).replaceAll("`", ""))}`, { key });
	}
	/** One item whole; under an edited one its old text. */
	card(item: Seen, key: string): void {
		const { mark, old } = item;
		const color = mark ? MARKS[mark].color : "border";
		const gone = mark === "−" || mark === "✓";
		const box = Math.max(16, Math.min(this.width - 2, CARD_WIDTH));
		const inner = box - 4;
		const edge = (text: string) => this.style(color, text);
		const head = this.kit.truncate(` ${this.style("dim", String(item.id))}  ${this.style("text strong", nameOf(item).name)}${mark ? `  ${edge(MARKS[mark].did)}` : ""} `, inner);
		this.push(`  ${edge("╭─")}${head}${edge(`${"─".repeat(Math.max(0, box - 3 - this.kit.visibleWidth(head)))}╮`)}`, { key });
		const row = (text: string) => this.push(`  ${edge("│")} ${text}${" ".repeat(Math.max(0, inner - this.kit.visibleWidth(text)))} ${edge("│")}`);
		const text = clean(item.text);
		const was = old && old.text !== item.text ? clean(old.text) : undefined;
		const { lost, gained } = was === undefined ? { lost: [], gained: [] } : wordsChanged(was, text);
		if (item.waits || old?.waits) for (const part of this.kit.wrap(`${this.style("warning", item.waits ? `⧖ waits on ${clean(item.waits)}` : "waits on nothing now")}${old && old.waits !== item.waits ? this.style("dim", `, was ${clean(old.waits ?? "nothing")}`) : ""}`, inner)) row(part);
		if (old && old.title !== item.title) for (const part of this.kit.wrap(this.style("dim", `named before: ${nameOf(old).name}`), inner)) row(part);
		for (const part of this.prose(text, inner, gone ? "muted" : "text", gained, "success")) row(part);
		if (was !== undefined) {
			row(this.style("dim", "╌╌ before"));
			for (const part of this.prose(was, inner, "dim", lost, "error")) row(part);
		}
		this.push(`  ${edge(`╰${"─".repeat(box - 2)}╯`)}`);
	}

	/** A whole frontier: the next step, each list that holds or lost something, the places. */
	frontier(sight: Sight): void {
		const { next } = sight.frontier;
		const step = sight.changes.findLast((c) => c.list === "next");
		if (next !== undefined || step) {
			const old = step?.op === "edit" ? oneLine(clean(step.old ?? "")) : undefined;
			const now = oneLine(clean(next ?? step?.old ?? ""));
			const open = this.isOpen("next", "item", old !== undefined);
			const { lost, gained } = old === undefined || !open ? { lost: [], gained: [] } : wordsChanged(old, now);
			const mark = step ? this.style(MARKS[markOf[step.op]].color, `${markOf[step.op]} `) : "";
			this.hang(`${this.fold(open)}${this.style("muted", "next".padEnd(LABEL))}${mark}`, this.styled(now, 0, now.length, next === undefined ? "dim" : "text", gained, "success"), { key: "next" }, open ? undefined : 2);
			if (open && old !== undefined) this.say("before", this.styled(old, 0, old.length, "dim", lost, "error"));
		}
		const lists = SHOWN_LISTS.map((list) => ({ list, items: seenIn(list, sight).map((item) => ({ ...item, name: nameOf(item).name })) }));
		const places = seenPlaces(sight).map((p) => ({ ...p, name: clean(p.key) }));
		const widest = Math.max(0, ...[...lists.flatMap(({ items }) => items), ...places].map(({ name }) => this.kit.visibleWidth(name)));
		const column = Math.min(TITLE_MAX_CHARS, Math.floor(this.width / 2.5), widest);
		for (const { list, items } of lists) {
			if (items.length === 0 || !this.listHead(list, sight.frontier.lists[list].length, items)) continue;
			const digits = Math.max(...items.map((item) => String(item.id).length));
			for (const item of items) {
				const key = `${list}:${item.id}`;
				if (this.isOpen(key, "item", item.mark !== undefined)) this.card(item, key);
				else this.index(item, key, digits, column);
			}
			if (items.length > 1 && !this.spaced) this.push(`  ${this.style("dim underline", `${this.isOpen(`${list}:all`, "item", false) ? "close" : "open"} all ${items.length}`)}`, { key: `${list}:all` });
		}
		if (places.length > 0 && this.listHead("places", places.filter((p) => p.mark !== "−").length, places))
			for (const { name, place, mark, old } of places) {
				const gone = mark === "−";
				this.hang(
					`  ${this.style(mark ? MARKS[mark].color : "dim", "┃")} ${this.cell(name, column, gone)}  `,
					`${this.style(gone ? "dim" : "mdCode", oneLine(clean(place)))}${old === undefined ? "" : this.style("dim", `  before: ${oneLine(clean(old))}`)}`,
				);
			}
		const empty = [...lists.filter(({ items }) => items.length === 0).map(({ list }) => list), ...(places.length === 0 ? ["places"] : [])];
		if (empty.length > 0) {
			if (this.spaced) this.push("");
			this.say("empty", this.style("dim", empty.join(" · ")));
		}
	}
	/** A name in a column. */
	cell(name: string, column: number, gone: boolean): string {
		const text = this.kit.truncate(name, column);
		return this.style(gone ? "dim" : "text strong", text) + " ".repeat(Math.max(0, column - this.kit.visibleWidth(text)));
	}
	/** What stands beside the frontier: a word, and what it opens to. */
	more(label: string, text: string, rows: string[]): void {
		if (rows.length === 0) {
			this.say(label, text);
			return;
		}
		const open = this.isOpen(label, "list", false);
		this.push(`${this.fold(open)}${this.style("dim", label.padEnd(LABEL))}${text}`, { key: label });
		if (open) for (const row of rows) this.hang(`  ${this.style("dim", "┃")} `, this.style("text", oneLine(clean(row))));
	}
	rule(): void {
		this.push(`  ${this.style("borderMuted", "─".repeat(Math.min(this.width - 2, 64)))}`);
	}
	/** What a call changed, by list and in all. */
	tally(sight: Sight): string[] {
		const parts: [string, (Mark | undefined)[]][] = [...SHOWN_LISTS.map((list): [string, (Mark | undefined)[]] => [list, seenIn(list, sight).map((item) => item.mark)]), ["places", seenPlaces(sight).map((p) => p.mark)]];
		const counts = (marks: (Mark | undefined)[]) =>
			(Object.keys(MARKS) as Mark[]).flatMap((mark) => {
				const n = marks.filter((m) => m === mark).length;
				return n > 0 ? [this.style(MARKS[mark].color, `${mark}${n}`)] : [];
			});
		const changed = parts.filter(([, marks]) => marks.some(Boolean));
		if (changed.length === 0) return [this.style("dim", sight.changes.length > 0 ? "a new next step" : "no change")];
		const how = sight.rewrote ? this.style("warning", "rewritten") + this.style("dim", " · ") : "";
		return [how + changed.map(([name, marks]) => `${this.style("muted", name)} ${counts(marks).join(" ")}`).join(this.style("dim", " · ")), how + counts(changed.flatMap(([, marks]) => marks)).join(" ")];
	}
	/** A context's size, in the colour of how far it is. Calls stored by an older version have no `every`. */
	size(tokens: number, { start, every = start / 5, most, ceiling }: Omit<Sizes, "every"> & { every?: number }): string {
		return this.style(tokens < start ? "success" : tokens < ceiling - every ? "warning" : "error", k(tokens)) + this.style("dim", ` of ${k(most)}`);
	}
	held(f: Frontier): string {
		return this.style("muted", `${count(itemCount(f), "item")}, about ${count(frontierTokens(f), "token")}`);
	}

	/** A finished call. */
	call(done: Done, full: () => void): void {
		const { frontier, outcome, sizes, tokens = 0, unread } = done;
		const [color, word] = outcome === "updated" ? ["dim", "updated"] : outcome === "compacts" ? ["accent", "compacts"] : outcome === "running" ? ["dim", "compaction under way"] : ["warning", "not compacted"];
		this.head("Handoff", this.tally(done), `${this.style(color, word)}${this.style("dim", " · ")}${this.size(tokens, sizes)}`);
		this.frontier(done);
		this.rule();
		if (typeof outcome === "object") this.say("failed", this.style("warning", clean(outcome.failed)));
		this.unread(unread);
		if (frontier.files?.length) this.more("load", this.style("text", count(frontier.files.length, "file")), frontier.files.map((file) => [file.path, file.lines, file.why].filter(Boolean).join("  ")));
		if (frontier.skills.length > 0) this.say("skills", this.style("text", `keeps ${frontier.skills.join(", ")}`));
		if (frontier.model) this.say("model", this.style("text", `${frontier.model.id} from the compaction on`));
		this.say("size", `${this.held(frontier)}${this.style("dim", " · ")}${this.style("dim underline", "/frontier opens it full screen")}`, { act: full });
	}
	/** A call as it is written. */
	writing(sight: Sight, stopped: boolean): void {
		const last = sight.changes.findLast((c) => c.list !== "next" && c.list !== "places" && c.new);
		const name = last && "id" in last && last.new ? this.style("dim", `  ${nameOf(last.new).name}`) : "";
		const [lists = "", all = ""] = sight.changes.length > 0 ? this.tally(sight) : [];
		this.head("Handoff", [lists + name, lists, all], stopped ? this.style("warning", "stopped") : this.style("dim", "writing…"));
		this.frontier(sight);
	}
	/** A call omp answered itself: its arguments were no JSON, or the tool was refused. */
	failed(text: string): void {
		this.head("Handoff", [], this.style("error", "failed"));
		this.hang("  ", this.style("text", clean(text)));
	}
	unread(lines: string[]): void {
		for (const [i, line] of lines.entries()) this.say(i === 0 ? "not stored" : "", this.style("warning", oneLine(clean(line))));
	}

	/** A compaction. `measured`: the context at the first request after it. After a call the frontier stands in the call's own row, just above. */
	wake(wake: Wake, measured: number | undefined, full: () => void): void {
		const { why, before, most, frontier } = wake;
		const items = itemCount(frontier);
		const after = measured !== undefined ? k(measured) : wake.after === undefined ? "?" : `≈${k(wake.after)}`;
		const sizes = `${this.style("muted", k(before))}${this.style("dim", " → ")}${this.style("success strong", after)}${most ? this.style("dim", ` of ${k(most)}`) : ""}`;
		const dot = this.style("dim", " · ");
		const lefts =
			why === "none"
				? [this.style("warning", items > 0 ? "without a call, on the frontier as last stored" : "without a call and without a frontier"), this.style("warning", "without a call")]
				: why === "call"
					? [
							[items > 0 && count(items, "item"), wake.said[1] > 0 && count(wake.said[0], "message"), wake.files.length > 0 && count(wake.files.length, "file"), wake.kept.length > 0 && count(wake.kept.length, "skill")].filter(Boolean).map((text) => this.style("muted", String(text))).join(dot),
							this.style("muted", count(items, "item")),
						]
					: [...this.tally(wake).map((text) => `${this.style("dim", why === "end" ? "after the reply" : "on /compact")}${dot}${text}`), ...this.tally(wake)];
		this.head(why === "end" || why === "typed" ? "Handoff" : why === "none" ? "Woke" : "Woke with", lefts, sizes);
		const now = measured ?? wake.after ?? 0;
		const scale = Math.max(before, now, most ?? 0, 1);
		const bar = Math.max(8, Math.min(BAR, this.width - LABEL - 2 - BAR_LEGEND));
		const cells = (tokens: number) => Math.min(bar, Math.max(1, Math.round((tokens / scale) * bar)));
		const upTo = Math.max(cells(now), cells(before));
		this.say("context", `${this.style("success", "▰".repeat(cells(now)))}${this.style("borderMuted", "▰".repeat(upTo - cells(now)))}${this.style("dim", "▱".repeat(bar - upTo))}  ${this.style("success", `${k(now)} used`)}${dot}${this.style("muted", `${k(Math.max(0, before - now))} freed`)}${most && most > now ? `${dot}${this.style("dim", `${k(most - now)} left`)}` : ""}`);
		if (why !== "call") {
			this.frontier(wake);
			this.rule();
		}
		this.unread(wake.unread);
		if (wake.said[1] > 0) this.say("messages", this.style("text", `${wake.said[0]} of ${wake.said[1]}, whole`));
		if (wake.files.length > 0) this.more("files", this.style("text", `${wake.files.length} touched`), wake.files);
		if (wake.commands.length > 0) this.more("commands", this.style("text", `${wake.commands.length} run`), wake.commands);
		if (wake.todos.length > 0) {
			const tasks = wake.todos.flatMap((phase) => phase.tasks);
			this.more("todos", this.style("text", `${tasks.filter((t) => t.status === "completed").length} of ${tasks.length} done`), tasks.map((t) => `${t.status === "completed" ? "✓" : "○"} ${t.content}`));
		}
		if (wake.jobs.length > 0) this.more("running", this.style("text", count(wake.jobs.length, "job")), wake.jobs);
		if (wake.kept.length + wake.dropped.length > 0) this.say("skills", [wake.kept.length > 0 && this.style("success", `kept ${wake.kept.join(", ")}`), wake.dropped.length > 0 && this.style("dim", `dropped ${wake.dropped.join(", ")}`)].filter(Boolean).join(dot));
		for (const { path, lines, problem } of wake.carried) this.say("loaded", `${this.style("mdCode", clean(path))}${lines ? this.style("dim", `  ${lines}`) : ""}${problem ? this.style("warning", `  not carried: ${clean(problem)}`) : ""}`);
		if (wake.local.length > 0) this.more("local://", this.style("text", count(wake.local.length, "file")), wake.local);
		this.say("size", `${this.held(frontier)}${dot}${this.style("dim underline", "/frontier opens it full screen")}`, { act: full });
	}
}

/** Whether a line is open: as it starts, or turned over in `flipped`, where `id` names the row it is on. */
export const openIn = (flipped: ReadonlySet<string>, id: string, key: string, first: boolean) => flipped.has(`${id} ${key}`) !== (first || (!key.endsWith(":all") && flipped.has(`${id} ${key.split(":")[0]}:all`)));
export function turnIn(flipped: Set<string>, id: string, key: string): void {
	const at = `${id} ${key}`;
	// All of a list at once: whatever was turned by itself counts no more.
	if (key.endsWith(":all")) for (const other of flipped) if (other !== at && other.startsWith(at.slice(0, -3))) flipped.delete(other);
	if (!flipped.delete(at)) flipped.add(at);
}

/** What lines are drawn on: a click opens or closes what `turn` gets, or runs the line's own act. */
export function canvas(kit: Kit, theme: Theme, draw: (width: number) => Line[], turn: (key: string) => void, more: { onKey?(key: Key): boolean; onWheel?(by: number): void } = {}): Node {
	let lines: Line[] = [];
	return new kit.UiNode("canvas", {
		role: ROW,
		onKey: more.onKey,
		paint(width: number) {
			try {
				lines = draw(width);
			} catch (error) {
				lines = [{ text: kit.truncate(theme.style("warning", `Handoff: this row could not be drawn: ${clean(messageOf(error))}`), width) }];
			}
			return lines.map((line) => line.text);
		},
		onMouse({ button, action, row }: Mouse) {
			const line = lines[row];
			if (more.onWheel && button.startsWith("wheel-")) {
				more.onWheel(button === "wheel-up" ? -3 : 3);
				return true;
			}
			if (button !== "left" || action !== "press" || (line?.act ?? line?.key) === undefined) return false;
			if (line?.act) line.act();
			else if (line?.key !== undefined) turn(line.key);
			return true;
		},
	});
}

/** omp drops the click areas of what an extension draws for a message; this keeps those of our row, and draws every other as omp does. */
export function keepClicks(kit: Kit): void {
	const done = Symbol.for(ROW);
	// omp loads its painters when its screen starts.
	if (done in globalThis || !kit.rolePainterRegistrations().has("col|omp.custom")) return;
	const was = kit.painterFor({ kind: "col", props: () => ({ role: "omp.custom" }), children: () => [] });
	if (!was) return;
	Object.assign(globalThis, { [done]: true });
	kit.defineRolePainter("col", "omp.custom", (node, cx) => {
		const [child] = node.children();
		if (child?.props().role !== ROW) return was(node, cx);
		const { rows, hits } = cx.paint(child, Math.max(1, cx.width - 2));
		return { rows: rows.map((row) => ` ${row}`), hits: hits?.map((hit) => ({ ...hit, col: hit.col + 1 })) };
	});
}

/** omp's screen, as far as `keepOrder` reaches into it. */
type Card = object;
export type Screen = {
	pendingTools: ReadonlyMap<string, { block: Card }>;
	shell: { transcript: { blocks(): readonly Card[]; setInsertionPoint(before: Card | undefined): void } };
	viewSession: { sessionManager: { getBranch(): { type: string; message?: ToolResult }[] } };
	renderSessionContext(context: { messages: ToolResult[] }, options?: { preservedLiveToolCallIds?: { has(id: string): boolean } }): void;
};
type ToolResult = { role: string; toolCallId?: string };
/** omp draws the chat anew after a compaction and puts it whole above the cards of agents still at work, as if they had started after it. This leaves each card where its call stands. */
export function keepOrder(screen: Screen | undefined): void {
	const done = Symbol.for(`${KEEP}-order`);
	const render = screen?.renderSessionContext;
	if (!screen || !render || done in globalThis) return;
	Object.assign(globalThis, { [done]: true });
	screen.renderSessionContext = function (context, options) {
		const live = options?.preservedLiveToolCallIds;
		if (!live) return render.call(this, context, options);
		const { transcript } = this.shell;
		/** What is drawn next stands below `card`. */
		const below = (card: Card) => {
			const blocks = transcript.blocks();
			const at = blocks.indexOf(card);
			if (at >= 0) transcript.setInsertionPoint(blocks[at + 1]);
		};
		// omp empties its own map as it starts.
		const cards = new Map(this.pendingTools);
		const placed = new Set<Card>();
		// With `display.collapseCompacted` the chat drawn starts at the compaction: a card started before it stands above all of it.
		const drawn = new Set(context.messages.map((message) => message.toolCallId));
		const before = new Set([...cards.keys()].filter((id) => !drawn.has(id)));
		if (before.size > 0)
			for (const { message } of this.viewSession.sessionManager.getBranch()) {
				const card = message?.role === "toolResult" && message.toolCallId && before.has(message.toolCallId) ? cards.get(message.toolCallId)?.block : undefined;
				if (card) below(card);
			}
		// omp asks this at each call of the chat, in order, and draws no card for one it holds: what follows goes below the card that stands.
		const has = (id: string) => {
			if (!live.has(id)) return false;
			const card = cards.get(id)?.block;
			if (card && !placed.has(card)) {
				placed.add(card);
				below(card);
			}
			return true;
		};
		render.call(this, context, { ...options, preservedLiveToolCallIds: { has } });
	};
}

/** The frontier on a screen of its own, as each of `calls` left it, `at` first. */
export async function fullScreen(kit: Kit, ctx: Ctx, calls: { at: string; stored: Stored }[], at: number): Promise<void> {
	const turned = kit.signal(0);
	const flipped = new Set<string>();
	let lines: Line[] = [];
	let cursor = "";
	let top = 0;
	let room = 1;
	/** The cursor's line was just opened: what it opened to is to be seen. */
	let opened = false;
	const lineAt = () => lines.findIndex((line) => line.key === cursor);
	const move = (by: number) => {
		top = Math.max(0, Math.min(lines.length - room, top + by));
	};
	const step = (by: 1 | -1) => {
		const at = lineAt();
		// Scrolled away from the cursor: it goes on from what is seen.
		const from = at >= top && at < top + room ? at : by > 0 ? top - 1 : top + room;
		const to = by > 0 ? lines.findIndex((line, i) => i > from && line.key) : lines.findLastIndex((line, i) => i < from && line.key);
		const next = to < 0 ? (by > 0 ? lines.length - 1 : 0) : to;
		// A text longer than the screen is read before the cursor leaves it.
		if (next < top) move(Math.max(next - top, 2 - room));
		if (next >= top + room) move(Math.min(next - top - room + 1, room - 2));
		if (to >= top && to < top + room) cursor = lines[to]?.key ?? cursor;
	};
	const turn = (key: string) => {
		cursor = key;
		opened = true;
		turnIn(flipped, "", key);
	};
	const isOpen: IsOpen = (key, kind) => openIn(flipped, "", key, kind === "list");
	const again = () => turned.set(turned.peek() + 1);
	await ctx.ui.custom<void>(
		(ui, theme, _keys, done) => {
			const style = (tokens: string, text: string) => theme.style(tokens, text);
			const keys: Record<string, () => void> = {
				up: () => step(-1),
				down: () => step(1),
				pageUp: () => move(1 - room),
				pageDown: () => move(room - 1),
				home: () => move(-lines.length),
				end: () => move(lines.length),
				left: () => {
					at = Math.max(0, at - 1);
				},
				right: () => {
					at = Math.min(calls.length - 1, at + 1);
				},
				enter: () => {
					if (lineAt() >= 0) turn(cursor);
				},
				a: () => {
					const lists = SHOWN_LISTS.map((list) => `${list}:all`);
					const open = lists.some((key) => !flipped.has(` ${key}`));
					for (const key of lists) if (flipped.has(` ${key}`) !== open) turnIn(flipped, "", key);
				},
				escape: () => done(),
			};
			Object.assign(keys, { space: keys.enter, q: keys.escape, "ctrl+c": keys.escape });
			return canvas(
				kit,
				theme,
				(width) => {
					turned();
					const call = calls[at];
					if (!call) return [];
					const { stored } = call;
					const rows = new Rows(kit, theme, width - 2, isOpen, true);
					rows.frontier(stored);
					lines = rows.lines;
					room = Math.max(1, ui.size().rows - 5);
					if (lineAt() < 0) cursor = lines.find((line) => line.key)?.key ?? "";
					const cursorAt = lineAt();
					if (opened) {
						const after = lines.findIndex((line, i) => i > cursorAt && line.key);
						top = Math.max(top, Math.min(cursorAt, (after < 0 ? lines.length : after) - room));
						opened = false;
					}
					move(0);
					const dot = style("dim", " · ");
					const about = [style("text", `call ${at + 1} of ${calls.length}`), call.at && style("muted", call.at), stored.tokens && style("muted", `context ${k(stored.tokens)}`), rows.held(stored.frontier)].filter(Boolean).join(dot);
					const body = Array.from({ length: room }, (_, i): Line => {
						const line = lines[top + i];
						return line ? { ...line, text: ` ${top + i === cursorAt ? theme.bg("selectedBg", line.text + " ".repeat(Math.max(0, width - 2 - kit.visibleWidth(line.text)))) : line.text}` } : { text: "" };
					});
					const below = lines.length - top - room;
					return [
						{ text: ` ${style("toolTitle strong", "Frontier")}  ${about}` },
						{ text: ` ${style("dim", "changed by this call  ")}${rows.tally(stored)[width < 100 ? 1 : 0] ?? rows.tally(stored)[0]}` },
						{ text: ` ${style("borderMuted", "─".repeat(Math.max(0, width - 2)))}` },
						...body,
						{ text: ` ${style("borderMuted", "─".repeat(Math.max(0, width - 2)))}` },
						{ text: ` ${style("dim", `${below > 0 ? `↓ ${below} more · ` : ""}↑↓ move · enter open · a all${calls.length > 1 ? " · ←→ calls" : ""} · esc close`)}` },
					].map((line) => ({ ...line, text: kit.truncate(line.text, width) }));
				},
				(key) => {
					turn(key);
					again();
				},
				{
					onKey({ id, kind }) {
						if (kind === "release" || !keys[id]) return false;
						keys[id]();
						again();
						return true;
					},
					onWheel(by) {
						move(by);
						again();
					},
				},
			);
		},
		{ overlay: true, fullscreen: true, mouse: "click" },
	);
}

