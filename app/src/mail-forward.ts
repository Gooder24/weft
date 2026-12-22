// Forwarding mail by itself (Karchi, 2026-12-22: „vedieť možnosť automaticky niekomu niečo preposielať“): what he set in
// Settings → Maily, account data sk.karchi.mail.forward { [id]: Forward }. Weft writes the rules, the connector host
// (server/connect/host.ts, forwardRound) forwards each mail that comes after `since`, once, through the bridge of the
// account it came to. Shared by both, so the form refuses exactly what the host would.

export const FORWARD = 'sk.karchi.mail.forward';
/** from: an address or „@domain“; words: the subject must hold them ('' for every mail); to: up to MAX_TO addresses. */
export type Forward = { from: string; words: string; to: string[]; since: number; off?: boolean };
export type Forwards = Record<string, Forward | undefined>;
export const MAX_TO = 5;

const ADDRESS = /^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+\.[^\s@<>,;:"()[\]\\.]{2,}$/;
const DOMAIN = /^@[^\s@<>,;:"()[\]\\]+\.[^\s@<>,;:"()[\]\\.]{2,}$/;
/** Lower case without accents: „Faktúra“ and „FAKTURA“ are the same words. */
const bare = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** What the form holds as a rule, or which field is wrong: `from`, `to`, or `same` when it would answer its sender. */
export function readForward(from: string, words: string, to: string, now: number): Forward | 'from' | 'to' | 'same' {
  const f = from.trim().toLowerCase();
  if (!ADDRESS.test(f) && !DOMAIN.test(f)) return 'from';
  const list = [...new Set(to.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
  if (!list.length || list.length > MAX_TO || !list.every((x) => ADDRESS.test(x))) return 'to';
  if (list.some((x) => sentBy(f, x))) return 'same';
  return { from: f, words: words.replace(/\s+/g, ' ').trim().slice(0, 100), to: list, since: now };
}
const sentBy = (from: string, addr: string) => (from.startsWith('@') ? addr.endsWith(from) : addr === from);

/** The rules that run, from whatever the account data holds. */
export function forwards(raw: unknown): [string, Forward][] {
  if (!raw || typeof raw !== 'object') return [];
  const out: [string, Forward][] = [];
  for (const [id, r] of Object.entries(raw as Record<string, Partial<Forward> | null>)) {
    if (!r || r.off || typeof r.from !== 'string' || !Array.isArray(r.to) || typeof r.since !== 'number' || !(r.since > 0)) continue;
    const ok = readForward(r.from, typeof r.words === 'string' ? r.words : '', r.to.join(','), r.since);
    if (typeof ok !== 'string') out.push([id, ok]);
  }
  return out;
}
/** Whether a mail from `addr` (lower case) with this subject is the rule's. */
export const forwardFits = (r: Forward, addr: string, subject: string) => sentBy(r.from, addr) && bare(subject).includes(bare(r.words));
