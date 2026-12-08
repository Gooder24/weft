// Zrušiť odber (docs/navrhy/2026-12-inbox-zero): how a sender offers unsubscribing, read from the List-Unsubscribe
// and List-Unsubscribe-Post headers of its newest mail, which the bridges read on request (read only).
//   click  RFC 8058 one-click: an https address and „List-Unsubscribe=One-Click“; the host POSTs it itself
//   mail   a mailto: address; the host sends a short mail from the same account through the bridge's /send/<login>
//   web    only a page; Weft opens it in the browser and Karchi finishes there
//   none   nothing offered; nothing goes anywhere
// Whatever the way, what the address sends after Karchi's „unsub“ (account data sk.karchi.mail.senders) goes to Trash.

export type Offer =
  | { how: 'click'; url: string }
  | { how: 'mail'; to: string; subject: string; text: string }
  | { how: 'web'; url: string }
  | { how: 'none' };

export const SENDERS = 'sk.karchi.mail.senders';
type Rule = { kind?: unknown; since?: unknown; unsubAt?: unknown };

/** The address inside „Name <addr>“ (or the bare address), lower case. */
export const addrOf = (sender: string) => (sender.match(/<([^<>]+)>\s*$/)?.[1] ?? sender).trim().toLowerCase();

/** The way a sender offers, from its raw headers (RFC 2369: a list of <uri>, comma separated). */
export function offer(list: string, post: string): Offer {
  // A URI that does not parse is left out, as if the sender had not written it.
  const uris = [...list.matchAll(/<\s*([^<>]+?)\s*>/g)].map((m) => m[1]!.replace(/\s+/g, '')).filter((u) => URL.canParse(u));
  const https = uris.find((u) => /^https:\/\//i.test(u));
  if (https && /(^|[\s,;])List-Unsubscribe=One-Click([\s,;]|$)/i.test(post)) return { how: 'click', url: https };
  const mailto = uris.find((u) => /^mailto:/i.test(u));
  if (mailto) {
    let url: URL | null = null;
    try {
      url = new URL(mailto);
    } catch {}
    let to = '';
    try {
      to = url ? decodeURIComponent(url.pathname) : '';
    } catch {} // broken %-escapes: no address
    if (/^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(to)) {
      const subject = url?.searchParams.get('subject')?.trim() || 'unsubscribe';
      const text = url?.searchParams.get('body')?.trim() || 'unsubscribe';
      return { how: 'mail', to, subject, text };
    }
  }
  const web = https ?? uris.find((u) => /^http:\/\//i.test(u));
  return web ? { how: 'web', url: web } : { how: 'none' };
}

/** Addresses Karchi unsubscribed from, each with the time from which its mail goes to Trash. */
export function unsubscribed(rules: unknown) {
  const out = new Map<string, number>();
  if (!rules || typeof rules !== 'object') return out;
  for (const [addr, rule] of Object.entries(rules as Record<string, Rule | null>)) {
    if (rule?.kind !== 'unsub') continue;
    const at = typeof rule.unsubAt === 'number' ? rule.unsubAt : typeof rule.since === 'number' ? rule.since : 0;
    if (at > 0 && addr.includes('@')) out.set(addr.trim().toLowerCase(), at);
  }
  return out;
}

/** What Weft gets from POST /_connect/unsubscribe/offer: the way, the site it names and, for a page, its address. */
export function offerAnswer(o: Offer, net: string) {
  const site = o.how === 'click' || o.how === 'web' ? new URL(o.url).hostname : o.how === 'mail' ? o.to.slice(o.to.lastIndexOf('@') + 1) : '';
  return { how: o.how, site, net, ...(o.how === 'web' ? { url: o.url } : {}) };
}
