// What a frontier call did, as the lines its result tells the model, the same in both engines.
import { listOf, type Change, type Item } from './frontier';
import { addedLine, closedLine, droppedLine, editedLine, leftShown, movedLine, NEXT_LINES, openedLine, removedLine, removedManyLine, tickedLine } from './words';

/** More removals from one list than this are told by their numbers alone. */
const REMOVALS_TOLD = 8;

/** Where in the frontier an item stands, as a line names it: `orders`, `T1 todo`. */
export const placeOf = (at: string, item: Item): string => (at.startsWith('T') ? `${at} ${listOf(item)}` : at);

/** One line for each thing done: adds, ticks and moves together by where they stand, each removal and edit with what was there before. */
export function resultLines(changes: readonly Change[]): string[] {
  const lines: (() => string)[] = [], groups = new Map<string, number[]>();
  const grouped = (key: string, id: number, line: (ids: readonly number[]) => string): void => {
    const ids = groups.get(key);
    if (ids !== undefined) return void ids.push(id);
    const first = [id];
    groups.set(key, first);
    lines.push(() => line(first));
  };
  const removals = new Map<string, number>();
  for (const c of changes) if (c.op === 'remove') removals.set(placeOf(c.at, c.old), (removals.get(placeOf(c.at, c.old)) ?? 0) + 1);
  for (const c of changes) {
    if (c.op === 'next') lines.push(() => NEXT_LINES[c.old === undefined ? 'add' : c.new === undefined ? 'remove' : 'edit']);
    else if (c.op === 'open') lines.push(() => openedLine(c.at, c.name));
    else if (c.op === 'close') lines.push(() => closedLine(c.at, c.name, c.text));
    else if (c.op === 'drop') lines.push(() => droppedLine(c.at, c.name));
    else if (c.op === 'remove') {
      const at = placeOf(c.at, c.old);
      if (removals.get(at)! > REMOVALS_TOLD) grouped(`- ${at}`, c.id, (ids) => removedManyLine(at, ids));
      else lines.push(() => removedLine(at, c.id, leftShown(c.old.text)));
    } else {
      const at = placeOf(c.at, c.new);
      if (c.op === 'add') grouped(`+ ${at}`, c.id, (ids) => addedLine(at, ids));
      else if (c.op === 'tick') grouped(`x ${c.at}`, c.id, (ids) => tickedLine(c.at, ids));
      else if (c.op === 'move') grouped(`> ${c.at}`, c.id, (ids) => movedLine(c.at, ids));
      else lines.push(() => editedLine(at, c.id, c.old.text === c.new.text ? undefined : leftShown(c.old.text)));
    }
  }
  return lines.map((line) => line());
}
