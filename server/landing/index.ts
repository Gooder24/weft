// The public page of weft.dvoriste.xyz and its waiting list. Caddy's invited people's site sends here `/` of a browser
// that has no Weft yet (no cookie `weft`) and everything under /landing; `/app` there sets the cookie and opens Weft.
//
//   GET  /landing[?lang=sk|en]   the page, else in the browser's language; its files under /landing/
//   POST /landing/join           {email, where: [windows|mac|android|web], edition: selvedge|fringe, lang} -> {token}
//   POST /landing/leave          {token}: the sign-up is deleted
//
// Anyone may call it, so a sign-up is small, checked and limited per address (Cloudflare's CF-Connecting-IP, kept in
// memory only) and per day. It never says whether an e-mail is already there. Nothing is mailed: the list is read with
// `bun server/landing/list.ts`. Data: LANDING_DATA, else ~/matrix-spike/landing/waitlist.db.
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { logger, type Service } from '../api/service.ts';
import { env, envInt, expandHome } from '../lib/config.ts';
import { fail, json } from '../lib/http.ts';
import { openDb } from '../lib/sqlite.ts';
import { GATE, ICONS, page } from './page.ts';
import { langOf, type Lang } from './words.ts';

const HOUR = 3_600_000;
const PER_HOUR = 5, PER_DAY = 500, MAX_BODY = 2_000;
const WHERE = ['windows', 'mac', 'android', 'web'];
const APP = join(import.meta.dir, '../../app');
export const dataFolder = () => expandHome(env('LANDING_DATA', join(homedir(), 'matrix-spike/landing')));

export function openList(folder: string) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const path = join(folder, 'waitlist.db');
  const db = openDb(path);
  chmodSync(path, 0o600);
  db.exec('CREATE TABLE IF NOT EXISTS waitlist (token TEXT PRIMARY KEY, email TEXT NOT NULL, devices TEXT NOT NULL, edition TEXT NOT NULL, lang TEXT NOT NULL, at INTEGER NOT NULL)');
  return db;
}

/** At most `max` in any `span`; the oldest names are forgotten once they no longer count. */
export function limiter(max: number, span: number) {
  const seen = new Map<string, number[]>();
  return (who: string, now = Date.now()) => {
    for (const [k, times] of seen) if (times.at(-1)! <= now - span) seen.delete(k);
    const times = (seen.get(who) ?? []).filter((t) => t > now - span);
    if (times.length >= max) return false;
    seen.set(who, [...times, now]);
    return true;
  };
}

export default function landing(): Service {
  const log = logger('landing');
  const db = openList(dataFolder());
  const perAddress = limiter(PER_HOUR, HOUR), perDay = limiter(PER_DAY, 24 * HOUR);
  const js = new Bun.Transpiler({ loader: 'ts', target: 'browser' }).transformSync(readFileSync(join(import.meta.dir, 'client.ts'), 'utf8'));
  const pages = { sk: page('sk'), en: page('en') };
  const gate = createHash('sha256').update(GATE).digest('base64');
  const HTML = {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', Vary: 'Cookie, Accept-Language', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': `default-src 'none'; script-src 'self' 'sha256-${gate}'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
  };
  const file = (path: string, type?: string) => new Response(Bun.file(path), { headers: { 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff', ...(type ? { 'Content-Type': type } : {}) } });

  async function input(req: Request): Promise<Record<string, unknown> | null> {
    // JSON only: another site's form cannot send it without asking first
    if (!/^application\/json\b/i.test(req.headers.get('content-type') ?? '') || Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return null;
    const text = await req.text();
    if (text.length > MAX_BODY) return null;
    try {
      const data: unknown = JSON.parse(text);
      return data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : null;
    } catch { return null; }
  }

  async function joinList(req: Request) {
    const b = await input(req);
    const email = typeof b?.email === 'string' ? b.email.trim() : '';
    const where = Array.isArray(b?.where) ? WHERE.filter((d) => (b.where as unknown[]).includes(d)) : [];
    if (!b || email.length > 200 || !/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;.]{2,}$/.test(email) || !where.length) return fail(400, 'email and where are needed');
    const token = crypto.randomUUID();
    if (b.website) return json({ token }); // a robot filled the field nobody sees
    if (!perAddress(req.headers.get('cf-connecting-ip') ?? 'local') || !perDay('all')) return fail(429, 'too many sign-ups, try later');
    db.query('INSERT INTO waitlist VALUES (?, ?, ?, ?, ?, ?)').run(token, email, where.join(','), b.edition === 'fringe' ? 'fringe' : 'selvedge', b.lang === 'en' ? 'en' : 'sk', Date.now());
    log.info('a new sign-up:', where.join(','));
    return json({ token });
  }

  return {
    name: 'landing',
    port: envInt('LANDING_PORT', 29338),
    async fetch(req) {
      const url = new URL(req.url);
      const path = url.pathname.replace(/\/+$/, '');
      if (req.method === 'POST') {
        if (path === '/landing/join') return joinList(req);
        if (path === '/landing/leave') {
          const token = (await input(req))?.token;
          if (typeof token !== 'string') return fail(400, 'token is needed');
          db.query('DELETE FROM waitlist WHERE token = ?').run(token);
          return json({});
        }
        return fail(404, 'not found');
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405, 'GET or POST');
      if (path === '' || path === '/landing') {
        const asked = url.searchParams.get('lang');
        const lang: Lang = asked === 'sk' || asked === 'en' ? asked : langOf(req.headers.get('accept-language'));
        return new Response(pages[lang], { headers: HTML });
      }
      if (path === '/landing/client.js') return new Response(js, { headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' } });
      if (path === '/landing/landing.css') return new Response(Bun.file(join(import.meta.dir, 'landing.css')), { headers: { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-cache' } });
      if (path === '/landing/font.woff2') return file(join(APP, 'fonts/DepartureMono-Regular.woff2'), 'font/woff2');
      const icon = /^\/landing\/icon\/([a-z]+\.[a-z]+)$/.exec(path)?.[1];
      if (icon && (icon === 'icon.svg' || ICONS.includes(icon))) return file(join(APP, icon));
      const img = /^\/landing\/img\/((?:inbox|wait|chat)-(?:sk|en)\.webp)$/.exec(path)?.[1];
      if (img) return file(join(import.meta.dir, 'img', img), 'image/webp');
      return fail(404, 'not found');
    },
  };
}
