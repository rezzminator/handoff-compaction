// The files a call asks to carry over a compaction, and what the chat keeps under `local://`.
import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { LOAD_FILE_MAX_CHARS, LOAD_FILE_MAX_LINES } from "../core/limits.ts";
import { joinRanges, parseLineRanges, sliceLines } from "../core/ranges.ts";
import type { LoadFile } from "./apply.ts";
import type { Ctx } from "./index.ts";
import { codeOf, cutAt, FILE_READ, TEXT } from "./text.ts";
import type { Carried } from "./types.ts";

/** The lines of a file a call asked for (core/ranges.ts `sliceLines`), in omp's words. `part`: `text` is only the file's start. */
export function sliceFile(text: string, ranges?: string, part = false): { text: string } | { problem: string } {
	const slice = sliceLines(text, ranges ? parseLineRanges(ranges) : undefined, LOAD_FILE_MAX_LINES);
	if ("problem" in slice) return slice;
	const past = slice.past.map(({ from }) => (part ? TEXT.pastRead(from) : TEXT.pastEnd(from, slice.lines.length)));
	if (slice.shown.length === 0) return { problem: past.join("; ") };
	const body = joinRanges(slice, ({ from, to }) => TEXT.gap(from, to)) + (slice.next === undefined ? "" : `\n${TEXT.more(slice.left, slice.next)}`);
	return { text: [cutAt(body, LOAD_FILE_MAX_CHARS), ...past.map((p) => `[${p}]`), ...(part ? [TEXT.readPart] : [])].join("\n") };
}

/** Where `path` points: under the chat's `local://` folder when `local` gives it, the home folder, or `cwd`. */
export const pathAt = (path: string, cwd: string, local = "") =>
	local && path.startsWith("local://") ? join(local, path.slice(8)) : resolve(cwd, path.replace(/^~(?=\/|$)/, homedir()));

/**
 * Why omp's `read` would not open the file at `path` without asking, by omp's own check of its settings, the approval
 * mode, the user's grants and the restricted folders as they stand now; undefined where it would.
 */
async function refusal(path: string, ctx: Ctx): Promise<string | undefined> {
	const [approval, grants, config] = await Promise.all(["tools/approval", "tools/approval-cache", "config/settings"].map((name) => import(`@oh-my-pi/pi-coding-agent/${name}`)));
	const settings = config.findScopedSettings();
	const mode = ctx.getApprovalMode();
	const { policy } = approval.resolveApproval(
		// The path itself, its links resolved: `local://../..` leads out of the chat's folder.
		{ name: "read", approval: "read", approvalCacheTargets: () => [grants.approvalCacheKeyForPath(path)] },
		{ path },
		mode,
		approval.resolveApprovalFromContext({ settings }).userPolicies,
		mode === "always-ask-cached" ? grants.getApprovalGrants(settings?.getAgentDir(), ctx.sessionManager.getSessionId()) : undefined,
		approval.approvalRestrictions(settings, ctx.cwd),
	);
	return policy === "allow" ? undefined : policy === "deny" ? TEXT.denied : TEXT.asksFirst;
}

/** The files a call asked to carry, as they are now; one that cannot be carried says why. */
export function readCarried(files: readonly LoadFile[], ctx: Ctx, local: string, signal: AbortSignal): Promise<Carried[]> {
	return Promise.all(
		files.map(async (file) => {
			try {
				const path = pathAt(file.path, ctx.cwd, local);
				const refused = await refusal(path, ctx);
				if (refused !== undefined) return { ...file, problem: refused };
				const found = await stat(path);
				if (!found.isFile()) return { ...file, problem: TEXT.notRegular };
				const text = (await createReadStream(path, { encoding: "utf8", end: FILE_READ - 1, signal }).toArray()).join("");
				const part = found.size > FILE_READ;
				// The last line of a part may be cut.
				return { ...file, ...sliceFile(part && text.includes("\n") ? text.slice(0, text.lastIndexOf("\n")) : text, file.lines, part) };
			} catch (error) {
				return { ...file, problem: codeOf(error) === "ENOENT" ? TEXT.noFile : (error as Error).message };
			}
		}),
	);
}

/** The folder behind `local://`, which may not exist yet: omp's `resolveLocalRoot`. */
export const localRoot = (artifacts: string | null | undefined, session: string) => (artifacts ? join(artifacts, "local") : join(tmpdir(), "omp-local", session));

/** What the chat keeps under `local://`, without the tool output omp spills there. */
export async function localNames(root: string): Promise<string[]> {
	try {
		return (await readdir(root)).filter((name) => !/^\d+\.log$/.test(name)).sort();
	} catch (error) {
		if (codeOf(error) === "ENOENT") return [];
		throw error;
	}
}

