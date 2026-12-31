import { FRONTIER_MOST_TOKENS } from '../core/frontier';
import { asSize, DEFAULTS, SIZE_FORMS, tokensIn, type Settings, type Size } from '../core/sizes';
import { callAborted } from './bounded';
import { absent } from './disk';
import { pluginLogDir } from './plugin-log';

export type { Size };

/**
 * One party's sizes. `settings` (`start`, `ceiling`) give every size by the shared rule (core/sizes.ts `sizesFor`, a
 * sub-agent's when `sub`); each other field stands in place of what the rule gives, only when its variable is set:
 * the ceiling (with no frontier stored, the context at which a mechanical wake is installed), where the first nudge
 * goes out, the growth between nudges, and the working room (the growth above the party's floor, its first reading
 * ever or its first after a compaction, at which its first nudge goes out instead of at the nudge start).
 */
export type PartySizes = { sub: boolean; settings: Settings; ceiling?: Size; nudgeStart?: Size; nudgeEvery?: Size; nudgeRoom?: Size };
/** The fallback: a sub-agent's max context while its model's window is not known. The smallest window the Models API lists, and the one Claude Code itself takes for a model it does not know: a ceiling reached early costs a mechanical wake, one set too high a request too long. Main's max context defaults to the window `$.session.usage()` reports. */
export const DEFAULT_SUBAGENT_MAX_CONTEXT = 200_000;
/** A sub-agent's max context when its model id carries the API's own `[1m]` context marker. */
export const MARKED_SUBAGENT_MAX_CONTEXT = 1_000_000;

/** Main's model as its last step named it, with the window Claude Code reports for main. */
export type MainWindow = { model?: string; window?: number };

/** Where a sub-agent's max context comes from: the set variable, its model id's `[1m]` marker, main's reported window, the Models API's `max_input_tokens`, or the fallback while none of them knows. */
export type WindowSource = 'option' | 'marker' | 'main' | 'models-api' | 'fallback';
/** A sub-agent's max context with its source; `unknown` says why its model's window is not known, whenever the fallback stands in for it. */
export type SubagentWindow = { maxContext: number; source: WindowSource; unknown?: string };

/**
 * A sub-agent's max context, the first of these that knows: the set variable, for every sub-agent; 1m for a model id
 * carrying `[1m]`; main's reported window for a sub-agent on main's own model id; the window the Models API states for
 * its model (`looked`, model-window.ts); else the fallback, with why the window is unknown.
 */
export function subagentWindow(set: number | undefined, model: string | undefined, main: MainWindow = {}, looked?: { window: number } | { unknown: string }): SubagentWindow {
  if (set !== undefined) return { maxContext: set, source: 'option' };
  if (model === undefined) return { maxContext: DEFAULT_SUBAGENT_MAX_CONTEXT, source: 'fallback', unknown: 'no step has named its model yet' };
  if (model.includes('[1m]')) return { maxContext: MARKED_SUBAGENT_MAX_CONTEXT, source: 'marker' };
  if (model === main.model && main.window !== undefined) return { maxContext: main.window, source: 'main' };
  if (looked !== undefined && 'window' in looked) return { maxContext: looked.window, source: 'models-api' };
  return { maxContext: DEFAULT_SUBAGENT_MAX_CONTEXT, source: 'fallback', unknown: looked?.unknown ?? 'its model was not looked up yet' };
}
/** Mechanical wakes, not native summaries, at the ceiling. */
export const DEFAULT_CEILING_NATIVE = false;
/** Models the plugin leaves to Claude Code's own compaction, matched as case-insensitive substrings of the model id a step reports. */
export const DEFAULT_IGNORE_MODELS: readonly string[] = ['haiku'];
/** The ceiling of every party on an ignored model, where Claude Code's own summary runs (a lower percent ceiling of the party's own wins): the owner's choice, Haiku benched 3 of 3 correct final answers under Claude Code's own summary and 0 of 3 under the plugin's frontier, well before 60% of its 1M window. */
export const DEFAULT_IGNORE_CEILING: Size = { tokens: 250_000 };
/** Skills and commands pinned in every wake by name, as frontmatter's handoff-compaction-keep pins one by its file: none. */
export const DEFAULT_KEEP_SKILLS: readonly string[] = [];
/** Agent types whose `handoff_compaction` call compacts at any size: none, every sub-agent's call is judged by where its nudges start. */
export const DEFAULT_SUBAGENT_CALL_COMPACTS: readonly string[] = [];
/** The frontier's size, in characters of every live item, place and next, past which the result of a call whose lists hold no item asks for a shorter goals and next (lists.ts `sizeLines`): 1.5 times the 8,000 a whole-rewrite frontier stayed near, a design budget to tune, never a measured size. */
export const DEFAULT_FRONTIER_WARN_CHARS = 12_000;
/** The frontier's size in tokens past which the wake and the notices ask for a whole rewrite, a `rewrite: true` call (frontier-rewrite.ts `oversized`): a design budget to tune, never a measured size; 0 turns the flow off. */
export const DEFAULT_FRONTIER_MAX_TOKENS = FRONTIER_MOST_TOKENS;
/** The debug log (`debug.jsonl`): a row at every step. */
export const DEFAULT_DEBUG = true;
/** A /compact the user types in an idle main chat gets a frontier written by a fork of main (fork.ts): off, Claude Code's own summary runs, as for every other /compact. */
export const DEFAULT_MAIN_FORK = false;
/** The effort levels a fork may name (`$.model.fork`'s ModelEffort); unset, the fork names none and runs at the session's level. */
export const FORK_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ForkEffort = (typeof FORK_EFFORTS)[number];

export type Parse<T> = { ok: true; value: T } | { ok: false; error: string };

const SIZE = /^(\d+(?:\.\d+)?|\.\d+)\s*([km%])?$/i;

/**
 * Parses a size: a positive integer, a number with a k/m suffix ("150k",
 * "0.6m"), or a percentage of the window above 0 and at most 100 ("10%").
 * Anything else is an error naming the value.
 */
export function parseSize(raw: unknown): Parse<Size> {
  if (typeof raw === 'number') {
    if (Number.isFinite(raw) && raw > 0) return { ok: true, value: { tokens: Math.round(raw) } };
    return { ok: false, error: `not a positive number: ${raw}` };
  }
  if (typeof raw !== 'string') return { ok: false, error: `not a number or string: ${JSON.stringify(raw)}` };
  const match = SIZE.exec(raw.trim().replace(/_/g, ''));
  if (!match) return { ok: false, error: `not an integer, a k/m value or a percentage: ${JSON.stringify(raw)}` };
  const number = Number(match[1]);
  const unit = match[2]?.toLowerCase();
  if (unit === '%') {
    if (number > 0 && number <= 100) return { ok: true, value: { percent: number } };
    return { ok: false, error: `a percentage must be above 0 and at most 100: ${JSON.stringify(raw)}` };
  }
  const value = Math.round(number * (unit === 'm' ? 1_000_000 : unit === 'k' ? 1_000 : 1));
  if (!(value > 0)) return { ok: false, error: `not positive: ${JSON.stringify(raw)}` };
  return { ok: true, value: { tokens: value } };
}

/** A size in tokens against a window. */
export function sizeTokens(size: Size, window: number): number {
  return Math.round(tokensIn(size, window));
}

/** A size as a user writes it: "60%" or "150000". */
export function formatSize(size: Size): string {
  return 'tokens' in size ? String(size.tokens) : `${size.percent}%`;
}

/**
 * The environment variable of each option, `HANDOFF_COMPACTION_` plus the option in upper snake case.
 * The hooks module spells each name as a literal of its own: Claude Code reads only literal names.
 */
export const OPTION_ENV = {
  start: 'HANDOFF_COMPACTION_START',
  ceiling: 'HANDOFF_COMPACTION_CEILING',
  mainMaxContext: 'HANDOFF_COMPACTION_MAIN_MAX_CONTEXT',
  mainCeiling: 'HANDOFF_COMPACTION_MAIN_CEILING',
  mainNudgeRoom: 'HANDOFF_COMPACTION_MAIN_NUDGE_ROOM',
  mainNudgeStart: 'HANDOFF_COMPACTION_MAIN_NUDGE_START',
  mainNudgeEvery: 'HANDOFF_COMPACTION_MAIN_NUDGE_EVERY',
  mainFinishStart: 'HANDOFF_COMPACTION_MAIN_FINISH_START',
  subagentMaxContext: 'HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT',
  subagentCeiling: 'HANDOFF_COMPACTION_SUBAGENT_CEILING',
  subagentNudgeRoom: 'HANDOFF_COMPACTION_SUBAGENT_NUDGE_ROOM',
  subagentNudgeStart: 'HANDOFF_COMPACTION_SUBAGENT_NUDGE_START',
  subagentNudgeEvery: 'HANDOFF_COMPACTION_SUBAGENT_NUDGE_EVERY',
  ceilingNative: 'HANDOFF_COMPACTION_CEILING_NATIVE',
  ignoreModels: 'HANDOFF_COMPACTION_IGNORE_MODELS',
  ignoreCeiling: 'HANDOFF_COMPACTION_IGNORE_CEILING',
  keepSkills: 'HANDOFF_COMPACTION_KEEP_SKILLS',
  subagentCallCompacts: 'HANDOFF_COMPACTION_SUBAGENT_CALL_COMPACTS',
  frontierWarnChars: 'HANDOFF_COMPACTION_FRONTIER_WARN_CHARS',
  frontierMaxTokens: 'HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS',
  debug: 'HANDOFF_COMPACTION_DEBUG',
  mainFork: 'HANDOFF_COMPACTION_MAIN_FORK',
  mainForkEffort: 'HANDOFF_COMPACTION_MAIN_FORK_EFFORT',
} as const;

export type OptionName = keyof typeof OPTION_ENV;

/** Parses an environment on/off value: 1, 0, true or false in any case. */
export function parseEnvFlag(raw: string): Parse<boolean> {
  const word = raw.trim().toLowerCase();
  if (word === '1' || word === 'true') return { ok: true, value: true };
  if (word === '0' || word === 'false') return { ok: true, value: false };
  return { ok: false, error: `not 1, 0, true or false: ${JSON.stringify(raw)}` };
}

export type ResolvedOptions = {
  /** Main's sizes, finish start (the context from which main is told to compact at the end of its whole work; unset, the shared start) and max context; no max context set means the window `$.session.usage()` reports. */
  main: PartySizes & { finishStart?: Size; maxContext?: number };
  /** No max context set means each sub-agent's own, its model's (`subagentWindow`). */
  subagent: PartySizes & { maxContext?: number };
  /** At the ceiling with no frontier, Claude Code's own summary runs instead of the mechanical wake. */
  ceilingNative: boolean;
  /** The decision log's name template, `{plugin log dir}/decisions/.jsonl`: no option moves it. Unset when there is no plugin log directory. */
  logFile?: string;
  /** Lower-cased ignore-list entries; empty when the variable is set empty. */
  ignoreModels: string[];
  /** The ceiling of a party on an ignored model, where Claude Code's own summary runs; the party's own ceiling when that is lower (window.ts `ignoredMarks`). */
  ignoreCeiling: Size;
  /** Skill and command names every wake carries whole, as given, trimmed; `*` names every one (carry.ts `KEEP_ALL`). */
  keepSkills: string[];
  /** Agent types, as given, trimmed, whose `handoff_compaction` call compacts at any size (nudge.ts `callCompacts`): a definition that picks its own moment to shed. */
  subagentCallCompacts: string[];
  /** The frontier's size in characters past which a call's result warns (lists.ts `sizeLines`). */
  frontierWarnChars: number;
  /** The frontier's size in tokens past which it is over-sized and the model is told to rewrite it whole with a `rewrite: true` call (frontier-rewrite.ts `oversized`); 0 turns that flow off. */
  frontierMaxTokens: number;
  debug: boolean;
  /** HANDOFF_COMPACTION_MAIN_FORK: a /compact the user types in an idle main chat gets a frontier written by a fork. */
  mainFork: boolean;
  /** The effort the fork names; absent, none, and it runs at the session's level. */
  mainForkEffort?: ForkEffort;
  /** One line per option that was invalid and fell back; empty when all were valid. */
  errors: string[];
};

/** What the user set in the environment, read by the adapter: each variable's value by name, and the lines for any that could not be read. */
export type OptionEnvironment = {
  pluginLogDir?: string;
  home?: string;
  vars?: Readonly<Record<string, string | undefined>>;
  readErrors?: readonly string[];
};

/** The name a variable had before the plugin was renamed from forward-compaction: `FORWARD_COMPACTION_` for `HANDOFF_COMPACTION_`. */
export function renamedFromVar(name: string): string {
  return name.replace(/^HANDOFF_COMPACTION_/, 'FORWARD_COMPACTION_');
}

/** What is said of a value read under `old`, its former name: rename it, or (`stale`: the settings no longer set it) reopen the chat. */
function renamedLine(old: string, stale: boolean): string {
  const name = old.replace(/^FORWARD_COMPACTION_/, 'HANDOFF_COMPACTION_'), said = `handoff-compaction: ${old} is forward-compaction's name for ${name}`;
  if (stale) return `${said}; the value is used. The user settings.json no longer sets it: reopening this chat clears this, unless a shell or a project or managed setting still does`;
  return `${said}: the plugin was renamed handoff-compaction; the value is used, but rename the variable to ${name} where you set it (settings.json env, or pfm.config.json claude.env, then pfm install)`;
}

/** Which of `names` the `env` of this `settings.json` text still sets. Throws for a text that is no JSON. */
function namesSet(settings: string, names: readonly string[]): string[] {
  const env = (JSON.parse(settings) as { env?: Record<string, unknown> } | null)?.env ?? {};
  return names.filter((name) => Object.hasOwn(env, name));
}

/** What `sayRenamedOnce` reaches: `said` marks and answers whether this session already said it; `settings` is the seat's `settings.json`, undefined with no config directory. */
export type RenamedSeam = { said: () => Promise<boolean>; settings: () => Promise<string | undefined>; failed: (key: string, error: unknown) => void; say: (line: string, stale: boolean) => void };

/** Variables read under their former names, said once a session: stale (info) only when the settings no longer set the name; settings that cannot be read warn. */
export async function sayRenamedOnce(names: readonly string[], seam: RenamedSeam): Promise<void> {
  if (names.length === 0) return;
  try {
    if (await seam.said()) return;
  } catch (error) {
    seam.failed('renamed-said-unkept', error); // said again after a reload: better than not at all
  }
  let set = names;
  try {
    const text = await seam.settings();
    if (text !== undefined) set = namesSet(text, names);
  } catch (error) {
    if (absent(error)) set = [];
    else seam.failed('settings-unreadable', error);
  }
  for (const name of names) seam.say(renamedLine(name, !set.includes(name)), !set.includes(name));
}

/**
 * One option variable, read through the adapter's own getter into `env`: its value when set, and for a read that failed the line naming it, the option then at its default.
 * Unset, the old name's getter (`getRenamedFrom`, reading `renamedFromVar(name)`) supplies it, honoured, and `env.renamed` gets the old name, which `sayRenamedOnce` says.
 */
export async function readOptionVarInto(env: { vars: Record<string, string>; readErrors: string[]; renamed?: string[]; aborted?: unknown }, name: string, get: () => Promise<string | undefined>, getRenamedFrom?: () => Promise<string | undefined>): Promise<void> {
  let reading = name;
  try {
    let value = await get();
    if (value === undefined && getRenamedFrom !== undefined) {
      reading = renamedFromVar(name);
      value = await getRenamedFrom();
      if (value !== undefined) (env.renamed ??= []).push(reading);
    }
    if (value !== undefined) env.vars[name] = value;
  } catch (error) {
    if (callAborted(error instanceof Error ? error.message : String(error))) env.aborted = error;
    env.readErrors.push(`handoff-compaction: reading ${reading} failed: ${error instanceof Error ? error.message : String(error)}; using the default`);
  }
}

/** A set nudge start at or past the ceiling in the same unit: both are kept, the user is told where the nudges start instead (nudge.ts `heldStart`). Across units only the max context decides, and with a working room set the nudge start decides nothing. */
function nudgeAfterCeiling(party: 'main' | 'subagent', { sub, settings, nudgeStart: start, ceiling: set, nudgeRoom }: PartySizes): string | undefined {
  if (nudgeRoom !== undefined || start === undefined) return undefined;
  // A sub-agent's unset ceiling is halfway to its window (core/sizes.ts `sizesFor`); in tokens only the window says where.
  const ceiling = set ?? (!sub ? settings.ceiling : 'percent' in settings.ceiling ? { percent: (Math.min(settings.ceiling.percent, 90) + 100) / 2 } : undefined);
  if (ceiling === undefined) return undefined;
  const named = set !== undefined ? OPTION_ENV[`${party}Ceiling`] : sub ? `the sub-agent ceiling from ${OPTION_ENV.ceiling}` : OPTION_ENV.ceiling;
  const past = 'tokens' in start && 'tokens' in ceiling ? start.tokens >= ceiling.tokens : 'percent' in start && 'percent' in ceiling ? start.percent >= ceiling.percent : false;
  if (!past) return undefined;
  return `handoff-compaction: env ${OPTION_ENV[`${party}NudgeStart`]} ${formatSize(start)} is not below ${named} ${formatSize(ceiling)}; the nudges start two ${OPTION_ENV[`${party}NudgeEvery`]} below the ceiling`;
}

/**
 * Resolves the options from the environment alone; a variable that is unset, empty or blank is absent (but an empty
 * ignore list, which ignores no model), and every
 * invalid value falls back to the default and is named in `errors`.
 */
export function resolveOptions(env: OptionEnvironment = {}): ResolvedOptions {
  const errors: string[] = [...(env.readErrors ?? [])];
  // The variable of an option, or undefined when it is unset, empty or blank.
  const fromEnv = (option: OptionName): string | undefined => {
    const value = env.vars?.[OPTION_ENV[option]]?.trim();
    return value === undefined || value === '' ? undefined : value;
  };
  const badEnv = (option: OptionName, error: string, fallbackText: string): void => {
    errors.push(`handoff-compaction: env ${OPTION_ENV[option]} is invalid (${error}); using the default ${fallbackText}`);
  };
  const size = (option: OptionName, fallback: Size): Size => {
    const raw = fromEnv(option);
    if (raw === undefined) return fallback;
    const parsed = parseSize(raw);
    if (parsed.ok) return parsed.value;
    badEnv(option, parsed.error, formatSize(fallback));
    return fallback;
  };
  const flag = (option: OptionName, fallback: boolean): boolean => {
    const raw = fromEnv(option);
    if (raw === undefined) return fallback;
    const parsed = parseEnvFlag(raw);
    if (parsed.ok) return parsed.value;
    badEnv(option, parsed.error, String(fallback));
    return fallback;
  };
  // A max context is a token count: a percentage has no window to be of.
  const maxContext = (option: 'mainMaxContext' | 'subagentMaxContext', fallback: string): number | undefined => {
    const raw = fromEnv(option);
    if (raw === undefined) return undefined;
    const parsed = parseSize(raw);
    if (parsed.ok && 'tokens' in parsed.value) return parsed.value.tokens;
    badEnv(option, parsed.ok ? `a max context is a token count, not a percentage: ${JSON.stringify(raw)}` : parsed.error, fallback);
    return undefined;
  };
  // One of the two settings every size follows from: the shared rule's forms and limits (core/sizes.ts `asSize`).
  const setting = (option: 'start' | 'ceiling'): Size => {
    const raw = fromEnv(option), parsed = raw === undefined ? undefined : asSize(raw.replace(/_/g, ''));
    if (parsed !== undefined) return 'tokens' in parsed ? { tokens: Math.round(parsed.tokens) } : { percent: parsed.percent };
    const { text, ...fallback } = DEFAULTS[option];
    if (raw !== undefined) badEnv(option, `${SIZE_FORMS}, not ${JSON.stringify(raw)}`, text);
    return fallback;
  };
  const settings: Settings = { start: setting('start'), ceiling: setting('ceiling') };
  // A party's own size, in place of what follows from the settings: unset, or invalid, the rule's.
  const own = (option: OptionName, fallbackText: string): Size | undefined => {
    const raw = fromEnv(option);
    if (raw === undefined) return undefined;
    const parsed = parseSize(raw);
    if (parsed.ok) return parsed.value;
    badEnv(option, parsed.error, fallbackText);
    return undefined;
  };
  const sizes = (party: 'main' | 'subagent'): PartySizes => {
    const ceiling = own(`${party}Ceiling`, `from ${OPTION_ENV.ceiling}`), nudgeStart = own(`${party}NudgeStart`, `from ${OPTION_ENV.start}`), nudgeEvery = own(`${party}NudgeEvery`, 'a fifth of the nudge start'), nudgeRoom = own(`${party}NudgeRoom`, 'none: the nudge start decides');
    return { sub: party === 'subagent', settings, ...(ceiling !== undefined ? { ceiling } : {}), ...(nudgeStart !== undefined ? { nudgeStart } : {}), ...(nudgeEvery !== undefined ? { nudgeEvery } : {}), ...(nudgeRoom !== undefined ? { nudgeRoom } : {}) };
  };
  const mainMax = maxContext('mainMaxContext', "main's window"), mainSizes = sizes('main'), finishStart = own('mainFinishStart', `from ${OPTION_ENV.start}`);
  const main = { ...mainSizes, ...(finishStart !== undefined ? { finishStart } : {}), ...(mainMax !== undefined ? { maxContext: mainMax } : {}) };
  const subagentMax = maxContext('subagentMaxContext', "each sub-agent's model's max context");
  const subagent = { ...sizes('subagent'), ...(subagentMax !== undefined ? { maxContext: subagentMax } : {}) };
  const ceilingNative = flag('ceilingNative', DEFAULT_CEILING_NATIVE), ignoreCeiling = size('ignoreCeiling', DEFAULT_IGNORE_CEILING);
  const debug = flag('debug', DEFAULT_DEBUG), mainFork = flag('mainFork', DEFAULT_MAIN_FORK);
  const rawEffort = fromEnv('mainForkEffort')?.toLowerCase(), mainForkEffort = FORK_EFFORTS.find((level) => level === rawEffort);
  if (rawEffort !== undefined && mainForkEffort === undefined) badEnv('mainForkEffort', `not one of ${FORK_EFFORTS.join(', ')}: ${JSON.stringify(fromEnv('mainForkEffort'))}`, "none: the session's level");
  // A count of characters: a percentage has nothing to be of.
  const chars = (option: OptionName, fallback: number, what = 'a character count'): number => {
    const raw = fromEnv(option), parsed = raw === undefined ? undefined : parseSize(raw);
    if (parsed === undefined) return fallback;
    return parsed.ok && 'tokens' in parsed.value ? parsed.value.tokens : (badEnv(option, parsed.ok ? `${what}, not a percentage: ${JSON.stringify(raw)}` : parsed.error, String(fallback)), fallback);
  };
  const frontierWarnChars = chars('frontierWarnChars', DEFAULT_FRONTIER_WARN_CHARS);
  // A token count, 0 the flow off: the one size whose 0 is a value.
  const frontierMaxTokens = /^0+$/.test(fromEnv('frontierMaxTokens') ?? '') ? 0 : chars('frontierMaxTokens', DEFAULT_FRONTIER_MAX_TOKENS, 'a token count');
  /** A comma list's entries as given, trimmed, the empty ones dropped. */
  const list = (raw: string): string[] => raw.split(',').map((entry) => entry.trim()).filter((entry) => entry !== '');
  // Unset is the default; set empty (or only commas) is a list of none: the one option whose empty value is a value.
  const rawIgnore = env.vars?.[OPTION_ENV.ignoreModels];
  const ignoreModels = rawIgnore === undefined ? [...DEFAULT_IGNORE_MODELS] : list(rawIgnore).map((entry) => entry.toLowerCase());
  const keepSkills = list(env.vars?.[OPTION_ENV.keepSkills] ?? DEFAULT_KEEP_SKILLS.join(','));
  const subagentCallCompacts = list(env.vars?.[OPTION_ENV.subagentCallCompacts] ?? DEFAULT_SUBAGENT_CALL_COMPACTS.join(','));
  for (const late of [nudgeAfterCeiling('main', main), nudgeAfterCeiling('subagent', subagent)]) if (late !== undefined) errors.push(late);
  // The decision log lives in the plugin's log directory (PLUGIN_LOG_DIR, else under HOME); with neither, there is none.
  const base = pluginLogDir(env.pluginLogDir, env.home, 'handoff-compaction');
  const logFile = base === undefined ? undefined : `${base}/decisions/.jsonl`;
  return { main, subagent, ceilingNative, ...(logFile ? { logFile } : {}), ignoreModels, ignoreCeiling, keepSkills, subagentCallCompacts, frontierWarnChars, frontierMaxTokens, debug, mainFork, ...(mainForkEffort !== undefined ? { mainForkEffort } : {}), errors };
}
