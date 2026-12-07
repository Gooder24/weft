// Downloads that may only reach the internet: every connection, also each
// redirect's, goes to an address checked in the same step, so a name that answers a public address to the check and
// asus's own to the connection (DNS rebinding) never reaches a service on asus or the home network.
//
//   const res = await publicGet('https://example.org/feed.xml', { timeoutMs: 20_000 });
//   res.status, res.headers, res.body (a Buffer), res.url (after redirects)
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';

const v4 = (ip: string) => ip.split('.').reduce((n, part) => n * 256 + Number(part), 0);
const V4_BLOCKED: [string, number][] = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
];

function v6Words(ip: string): number[] | null {
  let s = ip.toLowerCase().split('%')[0] ?? '';
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(s)?.[1];
  if (tail) {
    const n = v4(tail);
    s = `${s.slice(0, -tail.length)}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const [head = '', rest] = s.split('::');
  const a = head ? head.split(':') : [];
  const b = rest === undefined ? [] : rest ? rest.split(':') : [];
  const fill = rest === undefined ? 0 : 8 - a.length - b.length;
  const words = [...a, ...Array(Math.max(fill, 0)).fill('0'), ...b].map((w) => parseInt(w, 16));
  return words.length === 8 && words.every((w) => w >= 0 && w <= 0xffff) ? words : null;
}

/** The IPv4 address a NAT64 address (64:ff9b::/96) carries, "local" for the local-use 64:ff9b:1::/48, else null. */
export function nat64(ip: string): string | 'local' | null {
  if (isIP(ip.split('%')[0] ?? '') !== 6) return null;
  const w = v6Words(ip);
  if (!w || w[0] !== 0x64 || w[1] !== 0xff9b) return null;
  if (w[2] === 1) return 'local';
  if (w.slice(2, 6).some((x) => x !== 0)) return null;
  return `${w[6]! >> 8}.${w[6]! & 255}.${w[7]! >> 8}.${w[7]! & 255}`;
}

/** Only addresses on the internet: no loopback, private, shared, link-local, documentation, multicast or reserved. */
export function isGlobal(ip: string): boolean {
  const kind = isIP(ip.split('%')[0] ?? '');
  if (kind === 4) {
    const n = v4(ip);
    return !V4_BLOCKED.some(([net, bits]) => n >>> (32 - bits) === v4(net) >>> (32 - bits)) && n !== 0xffffffff;
  }
  if (kind !== 6) return false;
  const w = v6Words(ip);
  if (!w) return false;
  // An IPv4 address written as IPv6 (::ffff:a.b.c.d) is judged as itself.
  if (w.slice(0, 5).every((x) => x === 0) && w[5] === 0xffff) {
    return isGlobal(`${w[6]! >> 8}.${w[6]! & 255}.${w[7]! >> 8}.${w[7]! & 255}`);
  }
  // Global unicast only (2000::/3), without documentation (2001:db8::/32, 3fff::/20), the IETF block 2001::/23 and 6to4.
  if ((w[0]! & 0xe000) !== 0x2000) return false;
  if (w[0] === 0x2001 && w[1] === 0x0db8) return false;
  if (w[0] === 0x2001 && w[1]! < 0x200) return false;
  if (w[0] === 0x2002) return false; // 6to4: an IPv4 address inside, possibly a private one
  if (w[0] === 0x3fff && w[1]! < 0x1000) return false; // documentation 3fff::/20
  return true;
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/** A dns.lookup that answers only when every address of the name is on the internet. */
function publicLookup(host: string, opts: { all?: boolean }, cb: LookupCallback) {
  dnsLookup(host, { all: true }, (err, addresses) => {
    if (err) return cb(err, []);
    if (!addresses.length || addresses.some((a) => !isGlobal(a.address))) {
      return cb(Object.assign(new Error('that address is not on the internet'), { code: 'ENOTPUBLIC' }), []);
    }
    if (opts.all) return cb(null, addresses);
    const first = addresses[0]!;
    cb(null, first.address, first.family);
  });
}

export type PublicResponse = { status: number; url: string; headers: http.IncomingHttpHeaders; body: Buffer };

/** GET a public address, following up to `redirects` redirects, each checked again; the body is capped at `maxBytes`. */
export async function publicGet(
  url: string,
  opts: { headers?: Record<string, string>; timeoutMs?: number; redirects?: number; maxBytes?: number } = {},
): Promise<PublicResponse> {
  const { headers = {}, timeoutMs = 20_000, redirects = 5, maxBytes = 20 * 1024 * 1024 } = opts;
  let current = new URL(url);
  for (let hop = 0; ; hop++) {
    if (current.protocol !== 'http:' && current.protocol !== 'https:') throw new Error(`not http: ${current.protocol}`);
    // A literal IP is never looked up: judge it here.
    const literal = current.hostname.replace(/^\[|\]$/g, '');
    if (isIP(literal) && !isGlobal(literal)) throw new Error('that address is not on the internet');
    const res = await publicOnce(current, headers, timeoutMs, maxBytes);
    const location = res.headers.location;
    if (res.status >= 300 && res.status < 400 && location) {
      if (hop >= redirects) throw new Error('too many redirects');
      current = new URL(location, current);
      continue;
    }
    return { ...res, url: current.toString() };
  }
}

/** One POST to a public address, never following a redirect (RFC 8058's one-click unsubscribe wants none). */
export function publicPost(url: string, body: string, opts: { headers?: Record<string, string>; timeoutMs?: number; maxBytes?: number } = {}) {
  const u = new URL(url);
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return Promise.reject(new Error(`not http: ${u.protocol}`));
  return publicOnce(u, { ...opts.headers, 'Content-Length': String(Buffer.byteLength(body)) }, opts.timeoutMs ?? 20_000, opts.maxBytes ?? 1024 * 1024, { method: 'POST', body });
}

/** One GET (or `send`'s method and body) of a public address, not following a redirect (every connection checked like publicGet's). */
export function publicOnce(url: URL, headers: Record<string, string>, timeoutMs: number, maxBytes: number, send: { method: string; body: string } = { method: 'GET', body: '' }) {
  return new Promise<Omit<PublicResponse, 'url'>>((resolve, reject) => {
    // An address written as an IP never goes through `lookup`, so it is checked here.
    const literal = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(literal) && !isGlobal(literal)) return reject(new Error('that address is not on the internet'));
    const lib = url.protocol === 'https:' ? https : http;
    // No proxy: the agent is per request, so nothing from the environment routes it elsewhere.
    const req = lib.request(url, { method: send.method, headers, lookup: publicLookup, timeout: timeoutMs, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) {
          req.destroy(new Error('response too large'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', reject);
    req.end(send.body || undefined);
  });
}
