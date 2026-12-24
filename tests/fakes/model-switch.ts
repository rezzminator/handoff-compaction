// What the model-switch tables and its turn.step hook tests share.
import type { ModelSwitch } from '../../plugins/handoff-compaction/src/model-switch.ts';

export const SONNET = 'claude-sonnet-5-5';
export const OPUS = 'claude-opus-5-5';
export const row = (phase: string, detail: Record<string, unknown>) => ({ event: 'model-switch', party: 'main', phase, ...detail });
export const agentRow = (phase: string, detail: Record<string, unknown>, id = 'a1') => ({ event: 'model-switch', party: `agent:${id}`, phase, ...detail });
export const active: ModelSwitch = { active: { model: 'opus', from: SONNET } };
/** What `$.model.complete` answered a trial request live (Claude Code 2.1.331): a name it serves; one it does not, with no model allowlist set; a reply with no text; the call cut at its time limit. With an allowlist set it rejected with REFUSED instead. */
export const NONE = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
export const ANSWERED = { isAnswered: true, text: 'OK', usage: { ...NONE, input_tokens: 18, output_tokens: 4 } } as const;
export const NOT_FOUND = { isAnswered: false, reason: 'api-error', status: 404, error: 'model_not_found', usage: NONE } as const;
export const EMPTY = { isAnswered: false, reason: 'empty-reply', usage: NONE } as const;
export const TIMED_OUT = { isAnswered: false, reason: 'aborted', usage: NONE } as const;
export const REFUSED = (model: string) => `handoff-compaction: $.model.complete: model "${model}" is not in this organization's allowlist`;
