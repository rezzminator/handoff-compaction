// Which models a name the user wrote may mean: the call's `model`, and the matching of omp's providers.
import type { Model } from "./types.ts";

export const modelId = (m: Model) => `${m.provider}/${m.id}`;
/** A model's name as it is compared: `Claude Opus 4.5` and `claude-opus-4-5` are one. */
const bare = (name = "") => name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** A model's name without its region: `Claude Opus 5.6 (US)`. */
const label = (m: Model) => (m.name ?? m.id).replace(/\s*\([^)]*\)/g, "");
/** What stays the same from version to version: `gpt sol` of GPT-6.1 Sol. */
const line = (m: Model) => bare(label(m).replace(/\bv?\d+(\.\d+)*\b/g, " "));
const revision = (m: Model) => m.identity?.revision ?? /\d+(\.\d+)*/.exec(label(m))?.[0] ?? "";

/**
 * The models a name may mean, one when it is clear. `provider`'s come before those of the model's maker, and these
 * before a reseller's; a name without a number means the newest version.
 */
export function modelsNamed(asked: string, models: readonly Model[], provider: string): Model[] {
	const name = bare(asked);
	const fits: ((m: Model) => boolean)[] = [
		(m) => modelId(m) === asked,
		(m) => m.id === asked,
		(m) => bare(modelId(m)) === name || bare(m.id) === name,
		(m) => bare(m.name) === name,
		// `Opus 5` is Claude Opus 5, not one of 5.5 and 5.6 too.
		(m) => /\d/.test(name) && bare(m.id).endsWith(` ${name}`),
		(m) => /\d/.test(name) && bare(label(m)).endsWith(` ${name}`),
		(m) => name !== "" && (bare(modelId(m)).includes(name) || bare(m.name).includes(name)),
	];
	for (const fit of fits) {
		const found = models.filter(fit);
		if (found.length === 0) continue;
		const pools = [found.filter((m) => m.provider === provider), found.filter((m) => m.identity && m.provider.startsWith(m.identity.class)), found];
		const pool = pools.find((p) => p.length > 0) ?? found;
		// The shortest id is the one without a date or a region.
		const [first, ...others] = pool.toSorted((a, b) => revision(b).localeCompare(revision(a), "en", { numeric: true }) || a.id.length - b.id.length);
		const clear = first && others.every((m) => line(m) === line(first) && (revision(m) === revision(first) ? m.provider === first.provider : !/\d/.test(name)));
		return clear ? [first] : pool;
	}
	return [];
}

