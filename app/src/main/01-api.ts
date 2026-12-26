import { T } from '../i18n.ts';
import type { Obj } from '../types.ts';
import { BRIDGE, S, cal, readJson, refresh } from './all.ts';
// ------------------------------------------------------------------ API

export class ApiError extends Error {
  declare status: number;
  declare errcode: string;
  declare details: Obj;
  constructor(status: number, body: Obj) {
    super(body.error as string || `HTTP ${status}`);
    this.status = status;
    this.errcode = body.errcode as string || '';
    this.details = body;
  }
}

/** Reads an account-data key from the homeserver, treating 404 (not set yet) as `{}`. */
export const getAccount = <T = Obj>(type: string, user = S.userId!): Promise<T> =>
  call<T>('GET', `/user/${q(user)}/account_data/${type}`).catch((err) => (err.status === 404 ? ({} as T) : Promise.reject(err)));

/** One request to the homeserver (or another base); the answer's JSON, which the caller says the shape of (`R`). */
export async function call<R = Obj>(method: string, path: string, body?: unknown, base: string = '/_matrix/client/v3', signal: AbortSignal | undefined = undefined): Promise<R> {
  if (/^\/rooms\/archive(?::|%3a)/i.test(path)) throw new Error(T('Uložená história je iba na čítanie.'));
  const res = await fetch(base + path, {
    method,
    signal,
    headers: {
      ...(S.token ? { Authorization: `Bearer ${S.token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data: unknown = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data as Obj);
  return data as R;
}
// The Go bridge (bridgev2 with Matrix auth) wants the user id next to the token, asked of the homeserver when this
// window does not know it yet; the Python bridge ignores it.
export const bridge = async <R = Obj>(method: string, path: string, body?: unknown): Promise<R> => {
  const user = S.userId || (await call<{ user_id: string }>('GET', '/account/whoami')).user_id;
  return call<R>(method, `${path}${path.includes('?') ? '&' : '?'}user_id=${q(user)}`, body ?? (method === 'POST' ? {} : undefined), BRIDGE);
};
/** Weft's own calls of the EduPage bridge: /weft/<what> on the Go bridge (github.com/Gooder24/matrix-edupage, Weft's
 *  mode), /<what> on the Python bridge before it (kept for a way back). */
export const eduBridge = <R = Obj>(method: string, what: string, body?: unknown): Promise<R> => bridge<R>(method, `/weft/${what}`, body)
  .catch((err: ApiError) => (err?.status === 404 && err.errcode !== 'M_NOT_FOUND' || err?.errcode === 'M_UNRECOGNIZED' ? bridge<R>(method, `/${what}`, body) : Promise.reject(err)));
// A service this server does not offer the account: the invited people's site answers 404 for everything it leaves
// out. Never 401/403: the owner's own services answer those for a moment (a homeserver restart, a late request), and
// taking them for absence would hide his calendar or release the messages his reading windows hold.
export const notOffered = (status: number | undefined) => status === 404;
// What the server does not offer this account (notOffered), kept per account on this device, so a reload draws an
// invited account's screen at once instead of the owner's for a moment; the next answer that works forgets it.
export const absentKey = () => `ep_absent:${S.userId}`;
export function keepAbsent() {
  if (S.userId) localStorage.setItem(absentKey(), JSON.stringify({ calendar: cal.absent, feed: !!S.feedAbsent, edupage: S.edupage === false, automations: !!S.automationsAbsent }));
}
export function takeAbsent() {
  const kept = readJson<{ calendar?: boolean; feed?: boolean; edupage?: boolean; automations?: boolean }>(absentKey(), {});
  cal.absent = !!kept.calendar; S.feedAbsent = !!kept.feed; S.automationsAbsent = !!kept.automations;
  if (kept.edupage && S.edupage === undefined) S.edupage = false;
}
/** Automatizácie is a page about the owner's own machines, served only on his network; elsewhere it is 404. */
export function probeAutomations() {
  fetch('/automatizacie/', { method: 'HEAD', cache: 'no-store' }).then((res) => {
    const absent = notOffered(res.status);
    if (absent !== !!S.automationsAbsent) { S.automationsAbsent = absent; keepAbsent(); refresh(); }
  }, () => {});
}
export const q = encodeURIComponent;
