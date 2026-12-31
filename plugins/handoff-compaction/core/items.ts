// The rules of one frontier item, shared by both engines' adapters: its title, how a model reads it, and when a text
// sent back is that item again.

/** Text as an equal is looked for: a model sending an item again rejoins its lines and changes capitals. */
export const plain = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase();

/** The most characters of an item's `title`: two or three words fit, and a row's title column stays narrow. */
export const TITLE_MAX_CHARS = 32;

/** An item's `title` as kept: on one line, without a closing colon or period, cut at TITLE_MAX_CHARS; undefined for anything that leaves no word. */
export function titleOf(v: unknown): string | undefined {
  const t = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().replace(/\s*[:.]+$/, '') : '';
  return t === '' ? undefined : t.length > TITLE_MAX_CHARS ? `${t.slice(0, TITLE_MAX_CHARS - 1).trimEnd()}…` : t;
}

/** An item as a model reads it: its title before its text, unless the text already says it. */
export const titled = (text: string, title: string | undefined): string => (title !== undefined && !plain(text).includes(plain(title.replace(/…$/, ''))) ? `${title}: ${text}` : text);

/** Whether `sent` is `item` again: its text, or that text as a model read it (`titled`). */
export function sameItem(item: { text: string; title?: string }, sent: string): boolean {
  const written = plain(sent);
  return written === plain(item.text) || (item.title !== undefined && written === plain(titled(item.text, item.title)));
}

/** What a wake ends an item with once it has passed `n` compactions with no change; nothing before its first. */
export const unchangedTag = (n: number): string => (n < 1 ? '' : ` [${n} round${n === 1 ? '' : 's'} unchanged]`);

/** The tag `unchangedTag` writes, as it is found in a text. */
export const UNCHANGED_TAG = /\s*\[\d+ rounds? unchanged\]/;
const TAG_AT_END = new RegExp(`${UNCHANGED_TAG.source}\\s*$`);
/** What a wake ends a step with that waits on an agent, with the state the engine knows of it. */
export const waitsOn = (on: string, state?: string): string => ` (waits on ${on}${state === undefined ? '' : `: ${state}`})`;
/** The waits a wake ends a step with, as they are found in a text; ` (waiting on the user)` is Claude Code's. */
export const WAITS_SHOWN = /\s*\((?:waits on ([^():]+)(?::[^()]*)?|(waiting on the user))\)$/;
/** An item's text as sent, without a tag the model copied back from a wake. */
export const untagged = (text: string): string => text.replace(TAG_AT_END, '');

/** An item's text without the number the model wrote before it (`[9] Parser merged`): a list numbers its items itself. With `id`, the item an edit names, only that item's own number goes. */
export const unnumbered = (text: string, id?: number): string => text.replace(/^\s*\[(\d+)\]\s+(?=\S)/, (whole, n: string) => (id === undefined || Number(n) === id ? '' : whole));
