// The frontier as omp's wake writes it: core/render.ts's sections and item lines, the orders first, omp's facts between.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LISTS } from "../core/frontier.ts";
import { frontierBody, itemLine, wholeFrontier } from "../core/render.ts";
import { listsOf, oversized, type Frontier } from "./apply.ts";
import { block, codeOf, TEXT } from "./text.ts";

const waitsOn = (item: { waits?: string }) => (item.waits ? TEXT.waits(item.waits) : "");

/** The frontier without its orders, each item with the compactions it has passed unchanged. */
export function frontierText(f: Frontier): string {
	return frontierBody(listsOf(f), f.places, f.next, (_, item) => itemLine(item, f.rounds, waitsOn));
}

/** A whole context's start: the head, the orders, the facts of the chat, the frontier. `facts` is `factsText`'s, or "" where the chat itself still stands behind it. `unread`: what the call that compacts could not store. `switched`: `TEXT.switched`, where the model changed with it. */
export function wakeText(head: string, f: Frontier, facts: string, unread: readonly string[] = [], switched = ""): string {
	const orders = block(TEXT.ordersHead, f.lists.orders.map((item) => itemLine(item, f.rounds)));
	const tagged = LISTS.some((list) => f.lists[list].some((item) => f.rounds > item.round));
	return [tagged ? `${head} ${TEXT.unchanged}` : head, switched, ...orders, facts, ...block(TEXT.unreadHead, unread.map((line) => `- ${line}`)), ...(oversized(f) ? [TEXT.oversized] : []), frontierText(f)].filter(Boolean).join("\n\n");
}

/** Saves a frontier a rewrite replaced, whole and under its numbers, never over an earlier one; gives its `local://` name. */
export function saveReplaced(root: string, f: Frontier): string {
	const text = wholeFrontier(listsOf(f), f.places, f.next, waitsOn);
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

