// Which account a new mail goes from while Karchi has not picked one (Karchi, 2026-12-29: a company matter left from his
// private Gmail): the one he last wrote to that address from, else the one of the address's own domain, else the first.
// Weft's mail form and Preposlať ask here, and so does `weft mail` (server/cli/weft.ts).
/** Account data { [address]: { from: "<app>:<login>", at } }: which account each address was last written to from. */
export const MAIL_FROM = 'sk.karchi.mail.from';
const KEPT = 500;
type Account = { key: string; name?: string | null };

export const mailAddresses = (to: string) => (to.toLowerCase().match(/[^\s<>,;"]+@[^\s<>,;"]+\.[^\s<>,;"]+/g) || []);
/** The whole text as one address, else ''. */
export const oneAddress = (text: string) => (/^[^@\s<>,;"]+@[^@\s<>,;"]+\.[^@\s<>,;"]{2,}$/.test(text.trim()) ? text.trim() : '');
const domain = (address: string) => address.toLowerCase().split('@')[1] || '';

export function accountFor<A extends Account>(accounts: A[], to: string, chosen: unknown): A | null {
  const kept = (chosen && typeof chosen === 'object' ? chosen : {}) as Record<string, { from?: unknown } | undefined>;
  const all = mailAddresses(to);
  for (const a of all) {
    const last = Object.hasOwn(kept, a) ? accounts.find((x) => x.key === kept[a]?.from) : null;
    if (last) return last;
  }
  for (const a of all) {
    const own = accounts.find((x) => domain(x.name || '') === domain(a));
    if (own) return own;
  }
  return accounts[0] || null;
}
/** The account data once a mail to `to` left from `key`; the newest addresses stay. */
export function choseAccount(chosen: unknown, to: string, key: string, at: number) {
  const now = { ...(chosen as Record<string, { from: string; at: number }> | undefined) };
  for (const a of mailAddresses(to)) now[a] = { from: key, at };
  return Object.fromEntries(Object.entries(now).sort(([, x], [, y]) => (y?.at || 0) - (x?.at || 0)).slice(0, KEPT));
}
