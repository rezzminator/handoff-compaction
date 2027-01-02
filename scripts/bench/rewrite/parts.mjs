// A stored frontier (frontier.json) as its parts, for the sizes and the judge packet: the plugin's own threads, or the
// flat lists of a rung written before threads.

const FLAT = ['orders', 'goals', 'decisions', 'done', 'remaining', 'blocked', 'findings'];
const worded = ({ title, text }) => (title === undefined || text.startsWith(title) ? text : `${title}: ${text}`);

/** `[{name, items: [[id, text]]}]`, `next` left to the caller; an item ticked off says so. */
export function partsOf(frontier) {
  const part = (name, items = []) => ({ name, items: items.map((i) => [i.id, `${i.done ? '✓ ' : ''}${worded(i)}`]) });
  if (frontier.threads === undefined) return [...FLAT.map((name) => part(name, frontier[name]?.items)), { name: 'places', items: Object.entries(frontier.places ?? {}).map(([key, place]) => [key, place]) }];
  return [
    part('orders', frontier.orders), part('places', frontier.places),
    ...frontier.threads.map((t) => part(`T${t.id} ${t.name}`, t.items)),
    { name: 'closed', items: frontier.closed.map((c) => [`T${c.id}`, `${c.name}: ${c.text}`]) },
  ];
}
