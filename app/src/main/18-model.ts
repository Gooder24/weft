import { keptFor } from '../keep.ts';
import { T, LANG, LOCALE } from '../i18n.ts';
import { SNOOZE, formatTime, snoozePrefs, type SnoozePrefs } from '../snooze.ts';
import type { Ev, Thread } from '../types.ts';
import { DAYS, DAYS_SHORT, DEFAULT_PREFS, ME_COLOR, MONTHS, OTHER_COLOR, PEOPLE, PREFS, S, SEEN, EDU_READ, eduCut, isHeld, noticeShow, FACTS, RULES, workTimes } from './all.ts';
// ------------------------------------------------------------------ model

/** What Karchi's rules let through (Settings → EduPage). */
export const eduTimeline = (): Ev[] => eduAll().filter((ev) => noticeShow(ev) !== 'hidden');
/** Resolve EduPage edits before grouping: a changed announcement stays in its original thread. */
export function eduAll(): Ev[] {
  // A bridge's state notice is no message: the accounts' bar says when EduPage is down.
  const events = [...S.events.values()].filter((ev) => !ev.content['fi.mau.bridge_state']).sort((a, b) => a.origin_server_ts - b.origin_server_ts);
  const originals = new Map(events.filter((ev) => ev.content['m.relates_to']?.rel_type !== 'm.replace').map((ev): [string, Ev] => [ev.event_id, ev]));
  for (const edit of events) {
    const rel = edit.content['m.relates_to'];
    if (rel?.rel_type !== 'm.replace') continue;
    const original = originals.get(rel.event_id!);
    const content = edit.content['m.new_content'];
    if (original && original.sender === edit.sender && content?.body && !isHeld(edit, eduCut())) {
      const relation = original.content['m.relates_to'];
      originals.set(original.event_id, { ...original, content: { ...content, ...(relation ? { 'm.relates_to': relation } : {}) } });
    }
  }
  return [...originals.values()];
}

const keptThreads = keptFor<{ list: Thread[]; rootOf: Map<string, string> }>();
/** EduPage's messages as threads, newest first; worked out again only when they, their rules or the batch change. */
export function threads(): Thread[] {
  const { pending: waiting } = S;
  const { list, rootOf } = keptThreads([S.events, S.events.ver, waiting, waiting.ver, S.account[RULES], S.account[FACTS], eduCut(), workTimes(), S.userId], threadsNow);
  S.rootOf = rootOf; // event id -> its thread, for search results
  return [...list];
}
function threadsNow() {
  const cut = eduCut(); // EduPage held for its batch too, when Karchi chose so
  const events = eduTimeline().filter((ev) => !isHeld(ev, cut)).sort((a, b) => a.origin_server_ts - b.origin_server_ts);
  for (const p of S.pending.values()) events.push(p);
  // A reply belongs to the thread of what it answers, also when EduPage dated it before the thread's first message.
  const byId = new Map(events.map((ev): [string, Ev] => [ev.event_id, ev]));
  const parentOf = (ev: Ev) => byId.get(ev.content['m.relates_to']?.['m.in_reply_to']?.event_id!);
  const top = (ev: Ev) => {
    const seen = new Set([ev]);
    for (let p = parentOf(ev); p && !seen.has(p); p = parentOf(p)) { seen.add(p); ev = p; }
    return ev;
  };
  const rootOf = new Map<string, string>();
  const byRoot = new Map<string, Thread>();
  for (const ev of events) {
    const root = top(ev);
    let thread = byRoot.get(root.event_id);
    // newest: the thread's newest message, which is its root when every reply was dated before it
    if (!thread) byRoot.set(root.event_id, thread = { id: root.event_id, root, replies: [], last: root.origin_server_ts, newest: root });
    rootOf.set(ev.event_id, root.event_id);
    if (ev === root) continue;
    thread.replies.push(ev);
    if (ev.origin_server_ts >= thread.last) thread.newest = ev;
    thread.last = Math.max(thread.last, ev.origin_server_ts);
  }
  return { list: [...byRoot.values()].sort((a, b) => b.last - a.last), rootOf };
}

/** The EduPage people state (`sk.karchi.edupage.people`): colours by user id, and the name Karchi gives himself. */
export type PeopleState = { colors?: Record<string, string>; me?: string };
export const people = (): PeopleState => (S.account[PEOPLE] as PeopleState | undefined) || { colors: {}, me: '' };
export const prefs = () => ({ ...DEFAULT_PREFS, ...(S.account[PREFS] || {}) });
export const nameOf = (id: string) => (id === S.userId ? T('Ty') : S.names.get(id) || id.slice(1).split(':')[0]!);
export const colorOf = (id: string) => (id === S.userId ? ME_COLOR : people().colors?.[id] || OTHER_COLOR);
export const initials = (id: string) =>
  (id === S.userId && people().me ? people().me! : nameOf(id))
    .split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
/** edupage.org paints a stored color mixed with white: `amount` 0.5 is its timetable card. */
export const mix = (hex: string, amount: number) =>
  `#${[1, 3, 5].map((i) => Math.round((parseInt(hex.slice(i, i + 2), 16) || 0) * (1 - amount) + 255 * amount).toString(16).padStart(2, '0')).join('')}`;
export const textOn = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) || 0) as [number, number, number];
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? '#333' : '#fff';
};
/** A thread is unread when someone else wrote after Karchi last opened it, here or its message on EduPage itself. */
export function isUnread(t: Thread) {
  const seen = S.account[SEEN] as Record<string, number> | undefined;
  const last = t.newest || t.replies.at(-1) || t.root;
  if (!seen || last.sender === S.userId || last.pending) return false;
  if (!t.replies.length && noticeShow(t.root) === 'quiet') return false; // Karchi wants this type there, never new
  const there = (S.account[EDU_READ] as { messages?: string[] } | undefined)?.messages?.includes(t.id) ? t.root.origin_server_ts : 0;
  return t.last > Math.max(seen[t.id] ?? seen._all ?? 0, there);
}
export const pad = (n: number) => String(n).padStart(2, '0');
/** A day as said in a sentence: „dnes“, „včera“, „zajtra“, else „streda 2. 12.“ (another year says which: the
 *  archive reaches years back). dayTitle starts it with a capital, for a line of its own. */
export const dayLabel = (ts: number) => {
  const d = new Date(ts), now = new Date();
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 864e5);
  if (days === 0) return T('dnes');
  if (days === 1) return T('včera');
  if (days === -1) return T('zajtra');
  const name = LANG === 'en' ? DAYS[d.getDay()]! : DAYS[d.getDay()]!.toLowerCase();
  return `${name} ${d.getDate()}. ${d.getMonth() + 1}.${d.getFullYear() === now.getFullYear() ? '' : ` ${d.getFullYear()}`}`;
};
export const dayTitle = (ts: number) => { const s = dayLabel(ts); return s.charAt(0).toUpperCase() + s.slice(1); };
/** The clock as Karchi set it (Settings → Správy → Čas: 24 h, 12 h with AM/PM or the system's). */
let snoozeMemo: { src: unknown; prefs: SnoozePrefs } | null = null;
export const snoozeNow = (): SnoozePrefs => {
  const src = S.account[SNOOZE];
  if (!snoozeMemo || snoozeMemo.src !== src) snoozeMemo = { src, prefs: snoozePrefs(src) };
  return snoozeMemo.prefs;
};
export const timeLabel = (ts: number) => formatTime(ts, snoozeNow().timeFormat, LOCALE);
/** When a receipt came, short: "14:32" today, "včera 14:32", then "Po 10.11. 14:32". */
export const seenLabel = (ts: number) => {
  const d = new Date(ts), today = new Date();
  const days = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 864e5);
  const day = days === 0 ? '' : days === 1 ? T('včera ') : `${DAYS_SHORT[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear() === today.getFullYear() ? '' : d.getFullYear()} `;
  return day + timeLabel(ts);
};
export const fullDate = (ts: number) => { const d = new Date(ts); return LANG === 'en' ? `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}` : `${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}`; };
export const shortDate = (ts: number) => { const d = new Date(ts); return `${MONTHS[d.getMonth()]} ${d.getDate()}`; };
export const listDate = (ts: number) => {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return timeLabel(ts);
  return d.getFullYear() === now.getFullYear() ? `${d.getDate()}. ${MONTHS[d.getMonth()]}` : `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
};
export const bodyOf = (ev: Ev) => String(ev.content.body).replace(/^(> .*\n)+\n/, '').trim();
