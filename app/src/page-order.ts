// The order of messages with the same time (an album, two lines sent in one second on WhatsApp). Every view sorts by
// time alone with a stable sort, so such messages show in the order they stand in the Map.

type Timed = { event_id: string; origin_server_ts: number };

/** After a page of older messages (newest first, as servers answer) entered `events`: puts its messages into the
 *  order they were sent in wherever times are the same, before those of that time that were there already. */
export function settleTies<E extends Timed>(events: Map<string, E>, page: readonly string[]) {
  const same = new Map<number, string[]>();
  const mine = new Set(page);
  let from = Infinity, to = -Infinity; // most of a long chat lies outside the page's times
  for (const id of [...mine].reverse()) {
    const ev = events.get(id);
    if (!ev) continue;
    const run = same.get(ev.origin_server_ts);
    if (run) run.push(id); else same.set(ev.origin_server_ts, [id]);
    from = Math.min(from, ev.origin_server_ts);
    to = Math.max(to, ev.origin_server_ts);
  }
  for (const ev of events.values()) {
    if (ev.origin_server_ts < from || ev.origin_server_ts > to) continue;
    const run = same.get(ev.origin_server_ts);
    if (run && !mine.has(ev.event_id)) run.push(ev.event_id);
  }
  for (const run of same.values()) {
    if (run.length < 2) continue;
    for (const id of run) { const ev = events.get(id)!; events.delete(id); events.set(id, ev); }
  }
}

/** A kept copy with the loaded messages added, by time: what was loaded is newer knowledge, so its version of a
 *  message and its order of one time win over the copy's. */
export function mergeKept<E extends Timed>(copy: readonly E[], loaded: readonly E[]): E[] {
  const fresh = new Set(loaded.map((ev) => ev.event_id));
  return [...copy.filter((ev) => !fresh.has(ev.event_id)), ...loaded].sort((a, b) => a.origin_server_ts - b.origin_server_ts);
}
