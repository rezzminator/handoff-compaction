// A party's held frontier, built as a model builds it: the lines of a call's `changes`.
import { applyCall, parseCall } from '../../plugins/handoff-compaction/src/frontier.ts';
import { emptyHeld, type Held } from '../../plugins/handoff-compaction/src/lists.ts';

/** `before` after one call with these `changes` and `more` fields. */
export const held = (changes: string, before: Held = emptyHeld()): Held => applyCall(before, parseCall({ changes })).held;
