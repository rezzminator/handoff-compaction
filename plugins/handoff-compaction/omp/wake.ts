// The frontier as omp's wake writes it: core/render.ts's sections and item lines, the orders first, omp's facts between.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { itemsOf } from "../core/frontier";
import { holdsCut } from "../core/installed";
import type { Left } from "../core/left";
import { frontierBody, itemLine, wholeFrontier } from "../core/render";
import { oversized, type Frontier } from "./apply";
import { restNote } from "../core/words";
import { block, codeOf, TEXT } from "./text";

/** The frontier without its orders, each item with the compactions it has passed unchanged. */
export const frontierText = (f: Frontier): string => frontierBody(f, (item) => itemLine(item, f.rounds));

/** A whole context's start: the head, the orders, the facts of the chat, the frontier. `facts` is `factsText`'s, or "" where the chat itself still stands behind it. `unread`: what the call that compacts could not store. `switched`: `TEXT.switched`, where the model changed with it. `sub`: a sub-agent's id. */
export function wakeText(head: string, f: Frontier, facts: string, unread: readonly string[] = [], switched = "", sub?: string): string {
	const orders = block(TEXT.ordersHead, f.orders.map((item) => itemLine(item, f.rounds)));
	const tagged = itemsOf(f).some((item) => f.rounds > item.round);
	return [[head, ...(tagged ? [TEXT.unchanged] : []), ...(holdsCut(f) ? [restNote(`local://${leftFile(sub)}`)] : [])].join(" "), switched, ...orders, facts, ...block(TEXT.messageHead, f.message ? [f.message.text] : []), ...block(TEXT.unreadHead, unread.map((line) => `- ${line}`)), ...(oversized(f) ? [TEXT.oversized] : []), frontierText(f)].filter(Boolean).join("\n\n");
}

/** Saves a frontier a rewrite replaced, whole and under its numbers, never over an earlier one; gives its `local://` name. */
export function saveReplaced(root: string, f: Frontier): string {
	const text = wholeFrontier(f);
	mkdirSync(root, { recursive: true });
	for (let n = 1; ; n++) {
		const name = `frontier-replaced${n === 1 ? "" : `-${n}`}.md`;
		try {
			writeFileSync(join(root, name), `${text}\n`, { flag: "wx" });
			return `local://${name}`;
		} catch (error) {
			if (codeOf(error) !== "EEXIST") throw error;
		}
	}
}

/** The `local://` file of what left a frontier; a sub-agent's, `sub` its id, has its own, since it may share its parent's folder. */
const leftFile = (sub?: string): string => `left-the-frontier${sub === undefined ? "" : `-${sub.replace(/[^\w.-]/g, "_")}`}.md`;

/** Appends what left a frontier, whole, to the chat's one file of it. A replaced next is not kept. */
export function saveLeft(root: string, left: readonly Left[], sub?: string): void {
	const rows = left.filter(({ at }) => at !== "next").map(({ id, at, left: how, text }) => `[${at === "closed" ? `T${id}` : id}] ${at}, ${how}: ${text}`);
	if (rows.length === 0) return;
	mkdirSync(root, { recursive: true });
	appendFileSync(join(root, leftFile(sub)), `## ${new Date().toISOString()}\n${rows.join("\n")}\n\n`);
}
