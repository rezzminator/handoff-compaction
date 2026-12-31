// What happened in the chat, read from omp's raw branch, and how the wake shows it: a shake empties the calls it cut
// everywhere else, so nothing here is read from the context a model sees.
import { isObject } from "../core/frontier.ts";
import { holdsTask, skillName, type Frontier } from "./apply.ts";
import { pathAt } from "./files.ts";
import { block, cutAt, TEXT } from "./text.ts";
import type { Block, Carried, Entry, Facts, Job, Phase, Details, Said, Skill, Typed } from "./types.ts";

/** The type of the entry that keeps a slash command as the user typed it: `Typed`. */
export const TYPED = "professor-handoff-typed";
/** The type of the entry professor-newchat.ts opens a chat with that takes over another's work: that chat's `Facts`. */
export const TAKEN = "professor-handoff-taken";
/** The user's newest messages the wake carries whole, in words. */
const WORDS_KEPT = 4_000;
const SKILL_MOST = 20_000;
const FILES_SHOWN = 15;
export const COMMANDS_SHOWN = 20;
const COMMAND_CHARS = 1_000;

/** The local time as `2026-12-31 07:22`. */
export const CLOCK = new Intl.DateTimeFormat("sv", { dateStyle: "short", timeStyle: "short" });
export const textOf = (content: string | Block[] | undefined): string => typeof content === "string" ? content : (content ?? []).flatMap((b) => (b.type === "text" && b.text ? [b.text] : [])).join("\n");

/** The branch since the user last cleared the chat. */
export const sinceClear = (branch: readonly Entry[]) => branch.slice(branch.findLastIndex((e) => e.type === "reset_boundary") + 1);

/** What the raw branch records, up to its last entry given. */
export function factsOf(branch: readonly Entry[], sub: boolean, cwd: string): Facts {
	const said: Said[] = [];
	const parent: Said[] = [];
	const files = new Map<string, "R" | "E" | "W">();
	const skills = new Map<string, Skill>();
	const commands: Facts["commands"] = [];
	const calls = new Map<string, Record<string, unknown>>();
	let todos: Phase[] = [];
	/** The commands whose message has not come yet. */
	const typed: Typed[] = [];
	let task: string | undefined;
	const say = (e: Entry, text: string, answer?: true, to = said) => to.push({ at: e.timestamp ? CLOCK.format(new Date(e.timestamp)) : "", text, answer });
	const touch = (path: string, tag: "R" | "E" | "W") => {
		if (/^\w+:\/\//.test(path)) return;
		const at = pathAt(path, cwd);
		const was = files.get(at);
		files.delete(at);
		files.set(at, tag === "R" && was ? was : tag);
	};
	const load = (skill: Skill) => {
		skills.delete(skill.name);
		skills.set(skill.name, skill);
	};

	for (const e of sinceClear(branch)) {
		const d = ((e.message ?? e).details ?? {}) as Details;
		if (e.type === "session_init") task = e.task;
		else if (e.type === "custom" && e.customType === "user_todo_edit") todos = (e.data as Details).phases ?? todos;
		else if (e.type === "custom" && e.customType === TYPED) typed.push(e.data as Typed);
		else if (e.type === "custom" && e.customType === TAKEN) {
			const was = e.data as Facts;
			said.push(...was.said);
			commands.push(...was.commands.toReversed());
			for (const { path, tag } of was.files.toReversed()) files.set(path, tag);
			for (const skill of was.skills.toReversed()) load(skill);
		}
		else if (e.type === "custom_message" && e.customType === "skill-prompt" && d.name) {
			// omp ends the text with what the user wrote beside the skill: done with by now, and among his messages.
			load({ name: d.name, text: textOf(e.content).replace(`\nUser: ${d.args}`, ""), path: d.path });
			const token = `/skill:${d.name}`;
			if (e.attribution === "user") say(e, d.prompt?.includes(token) ? d.prompt : `${token} ${d.args ?? ""}`.trim());
		} else if (sub && e.type === "custom_message" && e.customType === "irc:incoming" && d.fromParent) say(e, d.message ?? textOf(e.content), undefined, parent);
		const m = e.message;
		if (e.type !== "message" || !m) continue;
		if (m.role === "assistant" && Array.isArray(m.content)) {
			for (const b of m.content) if (b.type === "toolCall" && b.id) calls.set(b.id, isObject(b.arguments) ? b.arguments : {});
		} else if (m.role === "user") {
			const text = textOf(m.content);
			const linked = (m.richText ?? []).flatMap((part) => (typeof part === "object" && part.type === "image" ? [part.link] : []));
			const images = Array.isArray(m.content) ? m.content.filter((b) => b.type === "image").map((_, i) => TEXT.image(linked[i])) : [];
			if (m.parentIrc) say(e, m.parentIrc.body, undefined, parent);
			else if (sub && m.attribution !== "user") task ??= text;
			else if (m.attribution !== "agent" && !m.synthetic) {
				const at = typed.findIndex((t) => t.sent === text);
				const command = at < 0 ? undefined : typed.splice(at, 1)[0]?.text;
				if (command !== undefined) load({ name: skillName(command.split(/\s/, 1)[0] ?? ""), text, command: true });
				say(e, [command ?? text, ...images].filter(Boolean).join("\n"));
			}
		} else if (m.role === "toolResult") {
			const args = calls.get(m.toolCallId ?? "") ?? {};
			if (m.toolName === "bash" && typeof args.command === "string") commands.push({ intent: typeof args.i === "string" ? args.i : undefined, command: args.command });
			if (m.isError) continue;
			if (m.toolName === "read") {
				const skill = /^skill:\/\/([^/:?]+)\/?$/.exec(String(args.path))?.[1];
				if (skill) load({ name: skill, text: textOf(m.content).replace(/^\[Skill file: .*\]\n/, ""), path: d.resolvedPath });
				else if (d.meta?.source?.type === "path" && !d.isDirectory) touch(d.meta.source.value, "R");
			} else if (m.toolName === "edit") for (const path of d.editedPaths ?? []) touch(path, "E");
			else if (m.toolName === "write" && typeof args.path === "string" && !/^\w+:\/\//.test(args.path)) touch(d.resolvedPath ?? args.path, "W");
			else if (m.toolName === "todo" && d.op !== "view") todos = d.phases ?? todos;
			else if (m.toolName === "ask" && d.answers?.length && !d.timedOut) {
				const rows = new Map(d.answers.map((a) => [a.name, [TEXT.answer(a.question, a.answer)]]));
				for (const n of d.notes ?? []) {
					// A card he skipped has a note and no answer.
					const row = rows.get(n.name) ?? [TEXT.answer(n.question)];
					rows.set(n.name, [...row, TEXT.note(n.option, n.text, n.unchosen)]);
				}
				say(e, [...rows.values()].flat().join("\n"), true);
			}
		}
	}
	return { said, parent, task, todos, commands: commands.reverse(), skills: [...skills.values()].reverse(), files: [...files].reverse().map(([path, tag]) => ({ path, tag })) };
}

/** The newest messages that fit WORDS_KEPT, each whole, the newest always; and every answer to a question however old, a ruling the work rests on. */
export function keptSaid(said: readonly Said[]): Said[] {
	let words = 0;
	let full = false;
	return said
		.toReversed()
		.filter((s) => {
			if (s.answer) return true;
			if (full) return false;
			const first = words === 0;
			words += s.text.split(/\s+/).filter(Boolean).length;
			full = words > WORDS_KEPT;
			return first || !full;
		})
		.reverse();
}

/** The facts as the wake shows them. `id`: the agent's, for its history. `record`: where the chat is read, if not there. `jobs`: left out in a new chat, where nothing runs yet. `local`: the names under `local://`. */
export function factsText(facts: Facts, f: Frontier, now: { id: string; record?: string; sub: boolean; jobs?: readonly Job[]; carried: readonly Carried[]; local: readonly string[] }): string {
	const messages = (head: (shown: number, all: number) => string, all: readonly Said[]) => {
		const said = keptSaid(all);
		return block(head(said.length, all.length), said.map((s) => `### ${s.at}${s.answer ? TEXT.answers : ""}\n${s.text}`));
	};
	const inForce = facts.skills.filter((s) => f.skills.includes(s.name));
	const dropped = facts.skills.filter((s) => !f.skills.includes(s.name));
	return [
		...block(TEXT.task, now.sub && facts.task && !holdsTask(f) ? [facts.task] : []),
		...messages(TEXT.parentHead, facts.parent),
		...messages(TEXT.userHead, facts.said),
		...block(TEXT.filesHead, facts.files.slice(0, FILES_SHOWN).map(({ path, tag }) => `${tag} ${path}`)),
		...block(TEXT.commandsHead, facts.commands.slice(0, COMMANDS_SHOWN).map((c) => `### ${c.intent ?? TEXT.noIntent}\n${cutAt(c.command, COMMAND_CHARS)}`)),
		...block(TEXT.todosHead, facts.todos.flatMap((p) => [`### ${p.name}`, ...p.tasks.map((t) => `- [${t.status}] ${t.content}`)])),
		...block(TEXT.jobsHead, now.jobs?.length === 0 ? [TEXT.none] : (now.jobs ?? []).map((j) => `- ${j.id} ${j.type}: ${j.label}`)),
		...block(TEXT.carriedHead, now.carried.flatMap((c) => (c.text === undefined ? [] : [TEXT.marked("file", { path: c.path, lines: c.lines, why: c.why }, c.text)]))),
		...block(TEXT.notCarriedHead, now.carried.flatMap((c) => (c.problem === undefined ? [] : [`- ${c.path}: ${c.problem}`]))),
		...block(TEXT.skillsHead, inForce.map((s) => TEXT.marked(s.command ? "command" : "skill", { name: s.name, path: s.path }, cutAt(s.text, SKILL_MOST)))),
		...block(TEXT.skillsGoneHead, dropped.map((s) => (s.command ? TEXT.commandGone(s.name, now.record ?? `history://${now.id}`) : TEXT.skillGone(s.name)))),
		...block(TEXT.localHead, now.local.map((name) => `- ${name}`)),
	].join("\n\n");
}

