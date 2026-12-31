// How much of each part a wake carries, the same in both engines: design budgets, never measured sizes.

/** Lines one carried file holds: a plan, a spec or a module in hand reads whole, and a longer one names where to read the rest. */
export const LOAD_FILE_MAX_LINES = 250;
/** The most characters of one carried file: 250 lines of 160. A file of few, enormous lines is cut here, where the line cap never bites. */
export const LOAD_FILE_MAX_CHARS = 40_000;
/** One skill's carried text: Claude Code's own 5,000 tokens a skill after compaction, at its 4 characters a token. */
export const SKILL_MAX_CHARS = 20_000;
/** The most files the Files section lists, newest touch first: a path list stays a glance. */
export const FILES_MAX = 15;
/** The most commands the wake carries, newest first: the recipes a woken party reruns sit in its last few, a glance, not a history. */
export const COMMANDS_KEPT = 20;
/** A command's length in a wake, as Claude Code cuts a Stop event's. */
export const COMMAND_MAX_CHARS = 1_000;
/** The words of the user's messages a wake keeps whole (said.ts): the knee of 30,809 prompts (2026-06..12), 6 kept at the median, about 3,900 words at p90; 6,000 words adds one at the median. */
export const PROMPT_WORDS_KEPT = 4_000;
/** The most characters of a user's message a notice quotes. */
export const PROMPT_CHARS = 300;
