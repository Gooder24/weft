// Nechcem (docs/navrhy/2026-12-inbox-zero; Karchi 2026-12-13 merged Nechcem and Zrušiť odber into one word): how a
// sender offers unsubscribing, read from the List-Unsubscribe and List-Unsubscribe-Post headers of its newest mail,
// which the bridges read on request (read only).
//   click  RFC 8058 one-click: an https address and „List-Unsubscribe=One-Click“; the host POSTs it itself
//   mail   a mailto: address; the host sends a short mail from the same account through the bridge's /send/<login>
//   web    only a page; Weft opens it in the browser and Karchi finishes there
//   none   nothing offered; nothing goes anywhere
// `group` names a discussion list (Google Groups, Mailman, Sympa, LISTSERV): leaving it ends every member's mail
// there, not only this sender's, so the host leaves one only when Karchi asks („Odísť zo skupiny“), never by itself.
// Whatever the way, what the address sends after Karchi's Nechcem (account data sk.karchi.mail.senders, kind „hide“,
// or the older „unsub“) goes to Trash.

export type Offer = (
  | { how: 'click'; url: string }
  | { how: 'mail'; to: string; subject: string; text: string }
  | { how: 'web'; url: string }
  | { how: 'none' }
) & { group?: string };

export const SENDERS = 'sk.karchi.mail.senders';
type Rule = { kind?: unknown; since?: unknown; unsubAt?: unknown; how?: unknown };

/** The address inside „Name <addr>“ (or the bare address), lower case. */
export const addrOf = (sender: string) => (sender.match(/<([^<>]+)>\s*$/)?.[1] ?? sender).trim().toLowerCase();

/** The discussion list a List-Unsubscribe belongs to, by its addresses' well-known shapes; '' for a sender's own list.
 *  Google Groups: googlegroups.com mail or groups.google.com pages (the group's name is in the page's path); Mailman,
 *  Sympa, LISTSERV, Majordomo: their -request/-leave/-unsubscribe or robot addresses and /mailman/ pages. */
export function groupOf(uris: string[]) {
  let found = false;
  let name = '';
  for (const u of uris) {
    const url = new URL(u);
    if (url.protocol === 'mailto:') {
      let to = '';
      try {
        to = decodeURIComponent(url.pathname).toLowerCase();
      } catch {} // broken %-escapes: no address, so no group either
      const at = to.lastIndexOf('@');
      const local = to.slice(0, at), domain = to.slice(at + 1);
      // Google Groups also on an organization's own domain: <group>+unsubscribe@<domain>.
      if (domain === 'googlegroups.com' || /\+unsubscribe$/.test(local)) found = true;
      else if (/^(listserv|sympa|majordomo|mailman)$/.test(local)) found = true;
      else {
        const list = local.match(/^(.+?)-(request|leave|unsubscribe|unsub|off)$/)?.[1];
        if (list) { found = true; name ||= list; }
      }
    } else if (/^https?:$/.test(url.protocol)) {
      const g = url.hostname === 'groups.google.com' ? url.pathname.match(/\/g(?:roup)?\/([^/]+)/)?.[1] : undefined;
      const m = url.pathname.match(/\/mailman\/(?:listinfo|options)\/([^/]+)/)?.[1];
      if (g || m || url.hostname === 'groups.google.com') { found = true; name = g || m || name; }
    }
  }
  return found ? name || 'skupina' : '';
}

/** The way a sender offers, from its raw headers (RFC 2369: a list of <uri>, comma separated). */
export function offer(list: string, post: string): Offer {
  // A URI that does not parse is left out, as if the sender had not written it.
  const uris = [...list.matchAll(/<\s*([^<>]+?)\s*>/g)].map((m) => m[1]!.replace(/\s+/g, '')).filter((u) => URL.canParse(u));
  const group = groupOf(uris);
  const way = offerWay(uris, post);
  return group ? { ...way, group } : way;
}
function offerWay(uris: string[], post: string): Offer {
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

/** Addresses Karchi does not want (Nechcem, or the older Zrušiť odber): `at` is the time from which their mail goes to
 *  Trash (his word; for the older window, when it unsubscribed), `since` when he said it, `how` what that window did. */
export function unwanted(rules: unknown) {
  const out = new Map<string, { at: number; since: number; how: string }>();
  if (!rules || typeof rules !== 'object') return out;
  for (const [addr, rule] of Object.entries(rules as Record<string, Rule | null>)) {
    if (rule?.kind !== 'unsub' && rule?.kind !== 'hide') continue;
    const since = typeof rule.since === 'number' ? rule.since : 0;
    const at = rule.kind === 'unsub' && typeof rule.unsubAt === 'number' ? rule.unsubAt : since;
    const how = rule.kind === 'unsub' && typeof rule.how === 'string' ? rule.how : '';
    if (at > 0 && addr.includes('@')) out.set(addr.trim().toLowerCase(), { at, since, how });
  }
  return out;
}

/** What Weft gets from POST /_connect/unsubscribe/offer: the way, the site it names and, for a page, its address. */
export function offerAnswer(o: Offer, net: string) {
  const site = o.how === 'click' || o.how === 'web' ? new URL(o.url).hostname : o.how === 'mail' ? o.to.slice(o.to.lastIndexOf('@') + 1) : '';
  return { how: o.how, site, net, ...(o.how === 'web' ? { url: o.url } : {}), ...(o.group ? { group: o.group } : {}) };
}

/** What became of unsubscribing from a sender Karchi does not want (the host's `optout` table, Settings → Maily):
 *  sent      the one click or the mail went out (`how`)
 *  group     a discussion list: only Trash, until Karchi leaves it himself
 *  web       only their page offers it: only Trash, until Karchi opens it
 *  none      nothing offered (or no mail left to read it from): only Trash
 *  failed    it did not go (`error`); the host tries again, at most OPTOUT_TRIES times
 *  going     on its way now; kept before the request leaves, so a restart in between never sends it twice (one
 *            older than OPTOUT_STUCK is given up: whether it left is unknown) */
export type OptState = 'sent' | 'group' | 'web' | 'none' | 'failed' | 'going';
export type Optout = { state: OptState; how: string; site: string; url: string; group: string; error: string; at: number; tries: number };
/** Minutes a Nechcem waits before the host unsubscribes: Chcem meanwhile (a key pressed by mistake) sends nothing. */
export const OPTOUT_GRACE = 2 * 60_000;
export const OPTOUT_TRIES = 3;
export const OPTOUT_STUCK = 10 * 60_000;
/** How many senders one round unsubscribes from, so a first round over many Nechcem is spread over minutes. */
export const OPTOUT_PER_ROUND = 5;
