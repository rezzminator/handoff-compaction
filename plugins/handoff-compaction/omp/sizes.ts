// The omp adapter's sizes: the user's config file, which models keep omp's own compaction, and what `/handoff-sizes`
// shows. Every size follows from the settings by core/sizes.ts.
import { readFileSync } from "node:fs";
import { asSize, DEFAULTS, SIZE_FORMS, sizesFor as sizesOf, tokensIn, type Settings, type Sizes, type Written } from "../core/sizes.ts";
import { isObject } from "../core/frontier.ts";
import { codeOf, k, messageOf } from "./text.ts";
import type { Model } from "./types.ts";

export { asSize, DEFAULTS, SIZE_FORMS };
export type { Sizes };
/** What the user sets, each with the words he wrote it in. */
export type Config = { start: Written; ceiling: Written };

/** A smaller window has no room for this: such a model keeps omp's own compaction, as Haiku does. */
const WINDOW_LEAST = 40_000;


export const isSetting = (key: string): key is keyof Settings => Object.hasOwn(DEFAULTS, key);

/** The user's sizes, a default for each he did not set. `raw`: the file as it stands, absent when it cannot be read. */
export function readConfig(path: string): { config: Config; raw?: Record<string, unknown>; problems: string[] } {
	const config = { ...DEFAULTS };
	let raw: unknown;
	try {
		raw = JSON.parse(readFileSync(path, "utf8"));
	} catch (error) {
		return codeOf(error) === "ENOENT" ? { config, raw: {}, problems: [] } : { config, problems: [messageOf(error)] };
	}
	if (!isObject(raw)) return { config, problems: ["it holds no JSON object"] };
	const problems: string[] = [];
	for (const [key, value] of Object.entries(raw)) {
		const size = asSize(String(value));
		if (!isSetting(key)) problems.push(`"${key}" is no setting, only start and ceiling are`);
		else if (size) config[key] = size;
		else problems.push(`${key} is ${JSON.stringify(value)}: ${SIZE_FORMS}`);
	}
	return { config, raw, problems };
}

/** At what sizes a context is asked for the call, compacts, and is compacted without one; undefined where omp's own compaction stays. */
export function sizesFor({ id, contextWindow: window }: { id: string; contextWindow: number }, sub: boolean, config: Settings = DEFAULTS): Sizes | undefined {
	if (/haiku/i.test(id) || window < WINDOW_LEAST) return undefined;
	return sizesOf(window, sub, config);
}

/** What `/handoff-sizes` shows: what is set and all that follows from it on `model`. */
export function sizesText(config: Config, path: string, model: Model | undefined): string {
	const lines = [`Handoff sizes: start ${config.start.text}, ceiling ${config.ceiling.text} (${path})`];
	for (const sub of model ? [false, true] : []) {
		const sizes = model && sizesFor(model, sub, config);
		if (!model || !sizes) return [...lines, `${model?.id} keeps omp's own compaction.`].join("\n");
		const { start, every, most, ceiling } = sizes;
		if (!sub) lines.push(`On ${model.id}, a window of ${k(model.contextWindow)}:`);
		const held = start < Math.floor(tokensIn(config.start, model.contextWindow)) ? ", held down to fit three notices below the ceiling" : "";
		lines.push(`  ${sub ? "a sub-agent" : "the main chat"}: first notice and calls compact from ${k(start)}${held}; a notice every ${k(every)} more, the last from ${k(ceiling - every)}; compacted without a call at ${k(ceiling)}; the model is told ${k(most)} at most`);
	}
	return [...lines, "After a compaction a chat first grows by half of that first size.", "Set one: /handoff-sizes start 200k, or /handoff-sizes ceiling 70%"].join("\n");
}
