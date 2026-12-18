import { expect, test } from 'bun:test';
import { mergeKept, settleTies } from '../../app/src/page-order.ts';

const ev = (event_id: string, origin_server_ts: number, body = '') => ({ event_id, origin_server_ts, body });
/** As the chat shows them: by time alone, stable. */
const shown = (events: Map<string, ReturnType<typeof ev>>) => [...events.values()].sort((a, b) => a.origin_server_ts - b.origin_server_ts).map((e) => e.event_id).join('');
/** The timeline paged back newest first, `size` at a time, the newest `loaded` already there. */
const paged = (line: ReturnType<typeof ev>[], loaded: number, size: number) => {
  const events = new Map(line.slice(line.length - loaded).map((e) => [e.event_id, e]));
  for (let to = line.length - loaded; to > 0; to -= size) {
    const page = line.slice(Math.max(0, to - size), to).reverse();
    for (const e of page) events.set(e.event_id, e);
    settleTies(events, page.map((e) => e.event_id));
  }
  return events;
};
const LINE = [ev('a', 1), ev('b', 2), ev('c', 2), ev('d', 2), ev('e', 3), ev('f', 4), ev('g', 4)];

test('messages of one time keep the order they were sent in, wherever the pages break', () => {
  for (let loaded = 0; loaded <= LINE.length; loaded++) for (let size = 1; size <= LINE.length; size++) expect(shown(paged(LINE, loaded, size))).toBe('abcdefg');
});

test('a page that brings a message again, or one that did not enter, changes no order', () => {
  const events = paged(LINE, 3, 2);
  settleTies(events, ['g', 'f', 'x']);
  expect(shown(events)).toBe('abcdefg');
  expect(events.size).toBe(7);
});

test('a kept copy takes the order and the words of what was loaded, and loses nothing', () => {
  const copy = [ev('a', 1), ev('c', 2, 'old'), ev('b', 2), ev('e', 3)];
  const all = mergeKept(copy, [ev('b', 2), ev('c', 2, 'edited'), ev('f', 4)]);
  expect(all.map((e) => e.event_id).join('')).toBe('abcef');
  expect(all[2]!.body).toBe('edited');
});
