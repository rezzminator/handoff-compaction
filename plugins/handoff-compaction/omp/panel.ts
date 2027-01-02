// The panel above omp's prompt box: what the model wrote to the user, and the threads of its frontier with their steps.
// It takes the place of omp's own todo panel, which no extension can fill. No word of this file reaches a model.
import { CLOCK } from "./facts";
import type { Frontier } from "./apply";
import { canvas, clean, nameOf, openIn, Rows, turnIn, type Kit, type Node, type Theme } from "./rows";
import { oneLine } from "./text";

/** The most open steps shown of a thread, and the most threads; the second pair on a terminal under `LOW` rows. */
const MOST = { steps: 5, threads: 5 };
const MOST_LOW = { steps: 2, threads: 2 };
const LOW = 30;
/** The fewest lines of the message shown before a click opens the rest. */
const MESSAGE_LEAST = 4;

/** The threads with a step or a goal still open. */
const open = (f: Frontier) => f.threads.filter((t) => t.items.some((i) => (i.kind === "todo" || i.kind === "goal") && !i.done));
/** Whether there is anything to show. */
export const shows = (f: Frontier | undefined): f is Frontier => f !== undefined && (f.message !== undefined || open(f).length > 0);

/** When the message was written: its day only once that is over. */
const since = (at: string) => {
	const then = CLOCK.format(new Date(at));
	const today = CLOCK.format(new Date()).slice(0, 11);
	return then.startsWith(today) ? then.slice(11) : then;
};

/** A line of the message, what stands between `**` in bold. */
const bold = (rows: Rows, line: string) => line.split("**").map((part, i, all) => (i % 2 === 1 && i < all.length - 1 ? rows.style("accent strong", part) : rows.styled(part, 0, part.length, "text", [], ""))).join("");

/** Draws the panel of `f` on `rows`, on a terminal `height` rows high. */
export function drawPanel(rows: Rows, f: Frontier, height: number): void {
	const { message } = f;
	if (message) {
		rows.push(`${rows.style("accent strong", "FOR YOU")}  ${rows.style("dim", since(message.at))}`, { key: "message" });
		const lines = clean(message.text).split("\n").flatMap((line) => (line.trim() ? rows.kit.wrap(bold(rows, line), rows.width - 2) : [""]));
		const most = rows.isOpen("message", "item", false) ? lines.length : Math.max(MESSAGE_LEAST, Math.floor(height / 4));
		for (const line of lines.slice(0, most)) rows.push(`  ${line}`, { key: "message" });
		if (lines.length > most) rows.push(`  ${rows.style("dim underline", `… ${lines.length - most} more lines, click to read`)}`, { key: "message" });
	}
	const most = height < LOW ? MOST_LOW : MOST;
	const threads = open(f);
	if (threads.length === 0) return;
	if (message) rows.push("");
	rows.push(rows.style("accent strong", "STEPS"));
	const on = threads.find((t) => new RegExp(`\\bT${t.id}\\b`).test(f.next ?? "")) ?? threads.at(-1);
	const order = [...threads.filter((t) => t === on), ...threads.filter((t) => t !== on)];
	for (const t of order.slice(0, most.threads)) {
		const key = `T${t.id}`;
		const steps = t.items.filter((i) => i.kind === "todo");
		const left = steps.filter((i) => !i.done);
		const isOpen = rows.isOpen(key, "thread", t === on);
		rows.push(`${rows.fold(isOpen)}${rows.style(t === on ? "accent strong" : "muted", clean(t.name))}${rows.style("dim", ` · ${steps.length - left.length}/${steps.length}`)}`, { key });
		if (!isOpen) continue;
		const last = steps.findLast((i) => i.done);
		if (last) rows.push(`    ${rows.style("success", "✓")} ${rows.style("success del", nameOf(last).name)}`, { key });
		for (const [i, item] of left.slice(0, most.steps).entries()) {
			const { name, rest } = nameOf(item);
			const waits = item.waits ? `  ${rows.style("warning", `⧖ ${clean(item.waits)}`)}` : "";
			rows.push(`    ${rows.style("dim", "☐")} ${rows.style(i === 0 && t === on ? "accent" : "text", name)}${waits}  ${rows.style("dim", oneLine(rest).slice(0, rows.width).replaceAll("`", ""))}`, { key });
		}
		if (left.length > most.steps) rows.push(`    ${rows.style("muted", `… ${left.length - most.steps} more`)}`, { key });
	}
	if (order.length > most.threads) rows.push(`  ${rows.style("muted", `… ${order.length - most.threads} more`)}`);
}

/** The panel of `f`; what a click turned over stays so in `flipped`. */
export function panel(kit: Kit, theme: Theme, size: () => { rows: number }, f: Frontier, flipped: Set<string>, turned: { (): number; set(n: number): void; peek(): number }): Node {
	return canvas(
		kit,
		theme,
		(width) => {
			turned();
			const rows = new Rows(kit, theme, width - 2, (key, _kind, first) => openIn(flipped, "panel", key, first));
			rows.inset = 1;
			drawPanel(rows, f, size().rows);
			return rows.lines;
		},
		(key) => {
			turnIn(flipped, "panel", key);
			turned.set(turned.peek() + 1);
		},
	);
}
