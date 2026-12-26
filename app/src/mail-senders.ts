// Maily by sender (docs/navrhy/2026-12-inbox-zero, Karchi 2026-12-07): every mail thread of Gmail and Outlook grouped
// by the address it came from, and what Karchi said of each address, the same on every device. Account data:
//   sk.karchi.mail.senders  { [address]: { kind: 'want' | 'hide' | 'unsub', since, after, how?, unsubAt? } }
//     want: mail after `after` (what was new when he chose) comes into the inbox; hide: never shown again;
//     unsub: hide, the bridge was asked to unsubscribe (`how`) and moves what still comes to Trash.
//   sk.karchi.mail.seen     { [address]: the newest mail time seen }, undecided senders only
//   sk.karchi.mail          { show: 'new' | 'all', from }: Maily shows only new mail or all of it; `from` is when Maily
//     first counted, and only mail of the 7 days before it was new then (else he would start with a month of mail);
//     tokens: false leaves mails with a sign-in code in the mailbox (server/connect/token-mail.ts).
// The functions here take plain data, so `bun test tests/mail/mail-senders.test.ts` checks them without a browser.

export const SENDERS = 'sk.karchi.mail.senders';
export const SEEN_MAIL = 'sk.karchi.mail.seen';
export const MAIL_PREFS = 'sk.karchi.mail';
export const FIRST_DAYS = 7;
const DAY = 86_400_000;

export type Kind = 'want' | 'hide' | 'unsub';
export type Rule = { kind: Kind; since: number; after?: number; how?: string; unsubAt?: number };
export type Rules = Record<string, Rule | undefined>;
export type Seen = Record<string, number | undefined>;
export type Prefs = { show?: 'new' | 'all'; from?: number; tokens?: boolean };
/** One mail thread as the archive lists it: the newest other sender's address, its account, the newest mail's time; `seen`: up to when
 *  Karchi opened it. */
export type Thread = { id: string; addr: string; name: string; app: string; account: string; ts: number; mine: boolean; subject: string; preview: string; seen?: number };
export type Sender = { addr: string; name: string; app: string; account: string; threads: Thread[]; newest: number; fresh: number };

export const normAddr = (a: string | null | undefined) => String(a || '').trim().toLowerCase();
/** „Ján Baláž <jan@example.sk>“ → Ján Baláž; a bare address or an empty name gives ''. */
export function nameOfSender(raw: string | null | undefined) {
  const s = String(raw || '').trim();
  const at = s.lastIndexOf('<');
  const name = (at > 0 ? s.slice(0, at) : s.includes('@') ? '' : s).trim().replace(/^"(.*)"$/, '$1').trim();
  return name.includes('@') ? '' : name;
}
/** Mail newer than this is new: after what was seen of the address, never before the first count's week. */
export const floorOf = (prefs: Prefs | undefined, now: number) => (prefs?.from || now) - FIRST_DAYS * DAY;
export const newSince = (addr: string, seen: Seen | undefined, prefs: Prefs | undefined, now: number) => Math.max(seen?.[addr] || 0, floorOf(prefs, now));
/** A thread is new mail when someone else wrote last, after what was seen of the address and of the thread itself. */
export const isFresh = (t: Thread, since: number) => !t.mine && t.ts > since && t.ts > (t.seen || 0);

/** Every sender's threads, newest first, with how many are new; the senders newest first. */
export function groupSenders(threads: Iterable<Thread>, seen: Seen | undefined, prefs: Prefs | undefined, now: number): Sender[] {
  const by = new Map<string, Sender>();
  for (const t of threads) {
    if (!t.addr) continue;
    let s = by.get(t.addr);
    if (!s) by.set(t.addr, (s = { addr: t.addr, name: '', app: t.app, account: t.account, threads: [], newest: 0, fresh: 0 }));
    s.threads.push(t);
  }
  for (const s of by.values()) {
    s.threads.sort((a, b) => b.ts - a.ts);
    s.newest = s.threads[0]!.ts;
    s.app = s.threads[0]!.app;
    s.account = s.threads[0]!.account;
    s.name = s.threads.find((t) => t.name)?.name || s.addr;
    const since = newSince(s.addr, seen, prefs, now);
    s.fresh = s.threads.filter((t) => isFresh(t, since)).length;
  }
  return [...by.values()].sort((a, b) => b.newest - a.newest);
}

/** What Maily lists: undecided senders with new mail („Len nové“) or all of them („Všetky“). `keep` stays while it is
 *  open, so a sender never leaves under Karchi's eyes. */
export function rawSenders(all: Sender[], rules: Rules | undefined, show: Prefs['show'], keep: string | null) {
  return all.filter((s) => s.addr === keep || (!rules?.[s.addr] && (show === 'all' || s.fresh > 0)));
}
/** New mail of undecided senders: the count on the inbox's „Maily“ button. */
export const rawCount = (all: Sender[], rules: Rules | undefined) => all.reduce((n, s) => n + (rules?.[s.addr] ? 0 : s.fresh), 0);

/** Karchi's word on an address. Chcem keeps what was new as new: it comes into the inbox with what follows. Going back
 *  from Nechcem to Chcem brings only mail from then on. Chcem over a cancelled subscription keeps when it was cancelled. */
export function decideRule(addr: string, kind: Kind, rules: Rules | undefined, seen: Seen | undefined, prefs: Prefs | undefined, now: number, extra: Partial<Rule> = {}): Rule {
  const was = rules?.[addr];
  const after = was ? now : newSince(addr, seen, prefs, now);
  const unsub = was?.unsubAt ?? (was?.kind === 'unsub' ? was.since : undefined);
  return { ...(unsub ? { how: was!.how, unsubAt: unsub } : {}), ...extra, kind, since: now, after };
}
/** A mail thread from an address Karchi wants, newer than his word: it is in the inbox. */
export const wanted = (rule: Rule | undefined, ts: number) => rule?.kind === 'want' && ts > (rule.after ?? rule.since);
/** Seen up to the sender's newest mail; the entry of a decided address goes (only undecided ones need it). */
export function markSeen(seen: Seen | undefined, addr: string, upTo: number): Seen {
  if ((seen?.[addr] || 0) >= upTo) return seen || {};
  return { ...seen, [addr]: upTo };
}
export function forgetSeen(seen: Seen | undefined, addr: string): Seen {
  if (!seen || !(addr in seen)) return seen || {};
  const next = { ...seen };
  delete next[addr];
  return next;
}
