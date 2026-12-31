// The shapes omp hands this adapter, and what it reads out of them.
import type { LoadFile } from "./apply.ts";

export type Model = { provider: string; id: string; name?: string; contextWindow: number; identity?: { class: string; revision?: string } };
export type Block = { type: string; text?: string; id?: string; name?: string; arguments?: unknown };
export type Message = {
	role: string;
	customType?: string;
	timestamp?: number;
	stopReason?: string;
	usage?: { input: number; cacheRead: number; cacheWrite: number };
	content: string | Block[];
	/** Of a compaction's message. */
	summary?: string;
	/** The message as typed; an image in it has its file as `link`. */
	richText?: (string | { type: string; link?: string })[];
	attribution?: string;
	synthetic?: boolean;
	parentIrc?: { body: string };
	toolCallId?: string;
	toolName?: string;
	isError?: boolean;
	details?: unknown;
};
export type Entry = { type: string; id?: string; timestamp?: string; customType?: string; attribution?: string; content?: string | Block[]; details?: unknown; data?: unknown; task?: string; summary?: string; configured?: string | null; message?: Message };
export type Phase = { name: string; tasks: { content: string; status: string }[] };
export type Details = {
	name?: string; path?: string; args?: string; prompt?: string; message?: string; fromParent?: boolean;
	resolvedPath?: string; isDirectory?: boolean; editedPaths?: string[]; meta?: { source?: { type: string; value: string } };
	op?: string; phases?: Phase[];
	answers?: { name: string; question: string; answer: string }[]; notes?: { name: string; question: string; option: string; text: string; unchosen?: boolean }[]; timedOut?: boolean;
};
/** `sent`: the text omp put in the command's place, by which its message is found. */
export type Typed = { text: string; sent: string };
export type Said = { at: string; text: string; answer?: true };
export type Skill = { name: string; text: string; path?: string; command?: true };
export type Facts = {
	/** The user's messages and answers, oldest first. */
	said: Said[];
	/** Those a sub-agent got from its parent. */
	parent: Said[];
	/** A sub-agent's task message. */
	task?: string;
	/** The rest newest first. */
	files: { path: string; tag: "R" | "E" | "W" }[];
	commands: { intent?: string; command: string }[];
	skills: Skill[];
	todos: Phase[];
};
export type Job = { id: string; type: string; label: string };
export type Carried = LoadFile & { text?: string; problem?: string };

