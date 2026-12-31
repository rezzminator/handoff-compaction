// Main's frontier written by a fork (HANDOFF_COMPACTION_MAIN_FORK) at one point only: a /compact the user types in an
// idle main chat. Whether main is idle, the prompt `$.model.fork` is sent, how its reply is read as one handoff_compaction
// call, and the rows and lines that record it. Pure: the adapter awaits the fork and hands its reply in.
import { FORWARD_INPUT_SCHEMA } from './frontier-schema';
import { repairJson } from './repair';
import { LISTS, placeLines } from '../core/frontier';
import { itemLines, num, TEXTS, type Held, type StorageEntry } from './lists';
import type { WakeMessage } from './kept';

/**
 * Whether main's turn has ended, read from the transcript's tail: its newest assistant message holds no tool call and no
 * tool result follows it. A transcript with no assistant message has nothing to fork.
 */
export function forkIdle(messages: readonly WakeMessage[]): boolean {
  let last = messages.length - 1;
  while (last >= 0 && messages[last]!.role !== 'assistant' && (messages[last]!.toolResults ?? []).length === 0) last--;
  return last >= 0 && messages[last]!.role === 'assistant' && messages[last]!.toolUses.length === 0;
}

/** Why a fork wrote no frontier: the result's own reason, a reply with no JSON object in it, a call that rejected or threw, a reply the store did not take, a Claude Code without `$.model.fork`, or a transcript too large for the plugin's own request (`nothing-to-fork` and `no-fork` are the refusals that request answers). */
export type ForkFailure = 'nothing-to-fork' | 'aborted' | 'api-error' | 'empty-reply' | 'no-json' | 'threw' | 'store-failed' | 'no-fork' | 'too-large';

/** The reply read as a call's arguments, with a note for each way it was read; or why it holds none. */
export type ForkReply = { ok: true; args: Record<string, unknown>; notes: string[] } | { ok: false; error: string };

/** The first top-level `{…}` of `text`, strings read whole; to the text's end when it never closes. Hand-written: a scan for the matching brace, which JSON.parse cannot find in text around it. */
function firstObject(text: string): { at: number; end: number } | undefined {
  const at = text.indexOf('{');
  if (at < 0) return undefined;
  let depth = 0, inString = false;
  for (let i = at; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return { at, end: i + 1 };
  }
  return { at, end: text.length };
}

/** The fork's reply as the arguments of one handoff_compaction call: its first top-level object, a code fence or prose around it noted, broken JSON read through repair.ts `repairJson`, the door a model's broken argument goes through. */
export function forkReply(text: string): ForkReply {
  const found = firstObject(text);
  if (found === undefined) return { ok: false, error: 'the reply holds no JSON object' };
  const before = text.slice(0, found.at).trim(), after = text.slice(found.end).trim(), body = text.slice(found.at, found.end), notes: string[] = [];
  if (/^```[\w-]*$/.test(before) && after === '```') notes.push('fenced');
  else if (before !== '' || after !== '') notes.push('prose-around');
  let args: unknown;
  try {
    args = JSON.parse(body);
  } catch {
    args = repairJson('reply', body)?.own; // undefined when no reading parses
    if (args !== undefined) notes.push('repaired');
  }
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return { ok: false, error: args === undefined ? 'the reply\'s JSON does not parse, repaired or not' : 'the reply\'s JSON is no object' };
  return { ok: true, args: args as Record<string, unknown>, notes };
}

/** How many messages main's last assistant run and every message after it are: what the wake keeps after the fork's call, as it keeps the messages after a model's call. */
export function forkTrailing(messages: readonly WakeMessage[]): number {
  let last = messages.length - 1;
  while (last >= 0 && messages[last]!.role !== 'assistant') last--;
  if (last < 0) return 0;
  while (last > 0 && messages[last - 1]!.role === 'assistant') last--;
  return messages.length - last;
}

/** The transcript as text for the plugin's own request: each message under its role, its tool calls and tool results in full. */
export function forkTranscript(messages: readonly WakeMessage[]): string {
  const entries = messages.flatMap((m) => [
    ...(m.text === '' ? [] : [`[${m.role}]\n${m.text}`]),
    ...m.toolUses.map((use) => `[${m.role} tool call ${use.tool_use_id}${use.tool === undefined ? '' : ` ${use.tool}`}]\n${use.input === undefined ? (use.text ?? '') : JSON.stringify(use.input)}`),
    ...(m.toolResults ?? []).map((result) => `[${m.role} tool result ${result.tool_use_id}]\n${result.text ?? ''}`),
  ]);
  return `[handoff-compaction: the conversation so far, as text]\n\n${entries.join('\n\n')}\n\n[end of the conversation]`;
}

/** The prompt of the plugin's own request, sent where Claude Code refused the fork: the transcript as text, then the fork prompt. */
export const completePrompt = (messages: readonly WakeMessage[], prompt: string): string => `${forkTranscript(messages)}\n\n${prompt}`;

/** Characters per token the own request's size check assumes; shortcut: a fixed figure, upgrade to main's measured ratio if a transcript that fits is refused. */
export const COMPLETE_CHARS_PER_TOKEN = 3;

/** The reply cap of the own request: room for a whole frontier, under every current model's output limit. */
export const COMPLETE_MAX_TOKENS = 32_000;

/** Whether the own request's prompt and reply fit `window` as the plugin knows it; an unknown window never refuses. */
export const completeFits = (promptChars: number, window: number | undefined): boolean => window === undefined || Math.ceil(promptChars / COMPLETE_CHARS_PER_TOKEN) + COMPLETE_MAX_TOKENS <= window;

/** The own request for `model` (main's, once known) or why none is sent: the transcript and the fork prompt as its prompt, `effort` when set. */
export function completeRequest({ model, messages, prompt, window, effort }: { model: string | undefined; messages: readonly WakeMessage[]; prompt: string; window: number | undefined; effort?: string }): { request: { model: string; prompt: string; maxTokens: number; effort?: string } } | { failure: 'threw' | 'too-large'; error: string } {
  const text = completePrompt(messages, prompt);
  if (model === undefined) return { failure: 'threw', error: "main's model is not known yet" };
  if (!completeFits(text.length, window)) return { failure: 'too-large', error: `the transcript and prompt, ${num(text.length)} characters, do not fit main's ${num(window!)}-token window with a ${num(COMPLETE_MAX_TOKENS)}-token reply` };
  return { request: { model, prompt: text, maxTokens: COMPLETE_MAX_TOKENS, ...(effort !== undefined ? { effort } : {}) } };
}

/** A JSON schema node as far as the fields section reads it. */
export type SchemaNode = { description?: string; properties?: Readonly<Record<string, SchemaNode>>; items?: SchemaNode };

/** One line per described field of `schema`, `- \`name\`: description`, nested fields indented under theirs: the tool's own words, never retyped. */
export function forkFields(schema: SchemaNode = FORWARD_INPUT_SCHEMA as SchemaNode, depth = 0): string[] {
  const properties = schema.properties ?? schema.items?.properties ?? {};
  return Object.entries(properties).filter(([name]) => depth > 0 || (name !== 'reply' && name !== 'rewrite' && name !== 'now')).flatMap(([name, node]) => [...(node.description === undefined ? [] : [`${'  '.repeat(depth)}- \`${name}\`: ${node.description}`]), ...forkFields(node, depth + 1)]);
}

/** The frontier as stored, every text and list under its name, items numbered as a wake shows them. */
function storedFrontier(held: Held): string {
  const block = (name: string, lines: readonly string[]): string => `### ${name}\n${lines.length === 0 ? '(empty)' : lines.join('\n')}`;
  const texts = TEXTS.map((name) => block(name, held[name] === undefined ? [] : [held[name]!]));
  const lists = LISTS.map((name) => block(name, held.lists[name].items.map((item) => `[${item.id}] ${item.text}${item.waits === undefined ? '' : ` (waits on ${item.waits})`}`)));
  const places = held.places === undefined ? [] : [`## Places\n${placeLines(held.places).join('\n')}`];
  return [...texts, ...lists, ...places].join('\n\n');
}

/** Where the turn stands at a typed /compact: main is idle. */
const FORK_STAND = "The turn has ended: that last message was sent to the user as it stands, and the next thing to arrive is the user's next message.";

/** `schema`: the tool's input schema the fields section is generated from, the registered tool's own by default; `instructions`: the text the user typed after /compact. */
export type ForkPromptInput = { held: Held; storage: readonly StorageEntry[]; tool: string; schema?: SchemaNode; instructions?: string };

/** The prompt `$.model.fork` is sent, and each section's characters for the debug row. */
export function forkPrompt({ held, storage, tool, schema, instructions }: ForkPromptInput): { text: string; sizes: Record<string, number> } {
  const frontier = storedFrontier(held);
  const files = storage.length === 0 ? 'none' : storage.map((entry) => `- ${entry.name}: ${entry.description}`).join('\n');
  const typed = instructions?.trim() ?? '';
  const fields = forkFields(schema).join('\n');
  const sections = [
    '[handoff-compaction: write the frontier]',
    `This conversation is about to be compacted. Everything above this message is dropped except its last assistant message; the work continues from the frontier alone, beside the user's own messages and standing orders, which the plugin carries verbatim. ${FORK_STAND} Bring the frontier below up to this moment, so the work continues with nothing lost.`,
    ...(typed === '' ? [] : [`The user typed this with /compact: ${typed}`]),
    `Reply with one JSON object and nothing else: the arguments of one \`${tool}\` call, as that tool takes them. No tool runs here; the plugin stores your reply as that call.`,
    `## The frontier as stored now\n\n${frontier}`,
    `## Storage files\n\n${files}`,
    `## The call's fields\n\n${fields}`,
    [
      '## How to write it',
      '',
      '- Send changes only: `add` new items; `remove` and `edit` by the numbers shown above. What you leave out stays as it is. Each list takes `add` [{"title": "two or three words", "text": "..."}], `edit` [{"id": 4, "text": "..."}] and `remove` [2, 5]; `goals.add` takes plain strings.',
      '- Clean as you go: remove each `remaining` step that is finished, replaced or listed twice, each `blocked` question the user answered, each `findings` item the rest of the work no longer needs. A finished step becomes one `done` item saying how it was verified.',
      '- `next` every time: the first action after the wake, exact enough to take with nothing else in view. When a step was in progress, name it and what it waits for: a running agent or command by its name or id, a file half edited.',
      '- Keep what cannot be found again: a ruling or number the user gave, a decision of your own with its reason, an error text, a command that worked, an id or path the next steps need. For what a file or a command holds, name the path or the command instead of copying it.',
      "- The user's words stay the user's words: a ruling goes to `decisions`, a rule that binds the rest of the work to `orders`, quoted as given. Add no order the user did not give.",
      '- Write only what the conversation shows: a result not seen is not recorded as done.',
    ].join('\n'),
    "The reply is one JSON object, the call's arguments, and nothing else.",
  ];
  const text = sections.join('\n\n');
  return { text, sizes: { chars: text.length, frontier: frontier.length, storage: files.length, typed: typed.length, fields: fields.length } };
}

/** A fork's usage as its row keeps it, every count the API gave, null where it gave none. */
export type ForkUsage = { input_tokens?: number | null; output_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null } | null | undefined;

/** Where the frontier came from: `fork` Claude Code's fork of main, `complete` the plugin's own request after a fork it refused (`refused`). */
export type ForkRoute = 'fork' | 'complete';

export type ForkRowInput = {
  route?: ForkRoute; refused?: ForkFailure; outcome: 'applied' | ForkFailure; ms: number; effort?: string; usage?: ForkUsage;
  promptChars: number; replyChars?: number; trailing: number; notes?: readonly string[]; status?: number | null; error?: string; /** A call of main's own was applied while the reply was written: the reply is dropped. */ overtaken?: true;
};

/** The `fork` decision row: how the fork at a typed /compact ended, its wall time, the effort sent and the reply's usage whole. */
export function forkRow(input: ForkRowInput): Record<string, unknown> {
  const u = input.usage ?? undefined;
  return {
    event: 'fork', party: 'main', trigger: 'manual', route: input.route ?? 'fork', ...(input.refused !== undefined ? { refused: input.refused } : {}), outcome: input.outcome, ms: input.ms, effort: input.effort ?? null,
    usage: u === undefined ? null : { input: u.input_tokens ?? null, cacheRead: u.cache_read_input_tokens ?? null, cacheWritten: u.cache_creation_input_tokens ?? null, output: u.output_tokens ?? null },
    promptChars: input.promptChars, replyChars: input.replyChars ?? null, trailing: input.trailing,
    ...(input.notes !== undefined && input.notes.length > 0 ? { notes: [...input.notes] } : {}),
    ...(input.status !== undefined ? { status: input.status } : {}), ...(input.error !== undefined ? { error: input.error } : {}), ...(input.overtaken === true ? { overtaken: true } : {}),
  };
}

/** The line said when a fork starts, or, with `refused`, when the plugin's own request starts after Claude Code refused the fork. */
export const forkStartLine = (tokens: number | undefined, refused?: ForkFailure): string => `handoff-compaction: /compact${tokens === undefined ? '' : ` at ${num(tokens)} tokens`}: ${refused === undefined ? "a fork is writing main's frontier." : `Claude Code refused the fork (${refused}); the plugin's own request is writing main's frontier.`}`;

/** The line said when main's own call was applied while the fork wrote: a reply written against the older frontier would store its items again. */
export const FORK_OVERTAKEN_LINE = "handoff-compaction: /compact: main's own handoff_compaction call came while the fork wrote; its frontier installs and the fork's is dropped.";

/**
 * The line said when a fork ends: the frontier written, or why not, that Claude Code's own compaction ran instead and,
 * `dropped`, that main's stored frontier that compacts was dropped: the failure's one screen line. `own`: the ending of
 * the plugin's own request after a refused fork, `woke` saying the chat wakes on its last stored frontier instead of Claude Code's summary.
 */
export function forkEndLine(outcome: 'applied' | ForkFailure, ms: number, dropped = false, own?: { refused: ForkFailure; woke: boolean }): string {
  const took = `${(ms / 1000).toFixed(1)} s`;
  if (own !== undefined) {
    if (outcome === 'applied') return `handoff-compaction: /compact: the plugin's own request (the fork was refused: ${own.refused}) wrote main's frontier in ${took}; it installs now.`;
    return `handoff-compaction: /compact: the fork was refused (${own.refused}) and the plugin's own request wrote no frontier (${outcome}, ${took}); ${own.woke ? "main woke on its last stored frontier" : `Claude Code's own compaction ran instead${dropped ? " and main's stored frontier was dropped" : ''}`}.`;
  }
  if (outcome === 'applied') return `handoff-compaction: /compact: the fork wrote main's frontier in ${took}; it installs now.`;
  return `handoff-compaction: /compact: the fork wrote no frontier (${outcome}, ${took}); Claude Code's own compaction ran instead${dropped ? " and main's stored frontier was dropped" : ''}.`;
}
