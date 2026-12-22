// matrix-spike-connect: the connector host as a service. Environment (asus ~/.config/weft/weft.env and the unit):
// ADMIN_MXID, HOMESERVER, REGISTRATION (appservices/connect.yaml), DOUBLEPUPPET, ARCHIVE_DB, CONNECT_STATE, CONNECT_PORT,
// GMAIL_PROVISION and OUTLOOK_PROVISION (the bridges that move a taken mail to Trash).
//
// HTTP on 127.0.0.1 only:
//   /_matrix/app/v1/…           the homeserver's appservice calls (hs_token): Karchi's messages in the phone's chats
//   GET /_connect/connectors     Karchi's token: each connector, whether it is on, its chats and items
//   PUT /_connect/connectors/<id> {"on": bool} or {"trash": bool} (its mails to Trash once in its chats)
//   POST /_connect/unsubscribe/offer {"addr"}  Karchi's token: how that sender offers unsubscribing (unsubscribe.ts),
//                                 read from its newest mail's headers: {"how", "site"}; nothing is sent
//   POST /_connect/unsubscribe {"addr"}  unsubscribes that way now, also from a discussion list („Odísť zo skupiny“):
//                                 {"how", "sent", "url"?, "error"?, "group"?}. Weft's Nechcem needs no call: the host
//                                 unsubscribes from every address Karchi does not want by itself (Host.optoutRound)
//                                 and what it sends from then on goes to Trash
//   GET  /_connect/unsubscribe     {"trashed": {address: how many of its mails went to Trash since},
//                                  "optout": {address: what became of unsubscribing (unsubscribe.ts Optout)},
//                                  "codes": how many mails with a sign-in token went to Trash,
//                                  "forward": {rule: {sent, last, error}} (app/src/mail-forward.ts)}
//   GET /_connect/discord-bot       Karchi's token: how his Discord bot is (discord.ts), its token never
//   PUT /_connect/discord-bot {token}, DELETE /_connect/discord-bot
//   POST /_connect/phones/code      Karchi's token: a pairing code for a phone (10 minutes, once)
//   GET /_connect/phones, DELETE /_connect/phones/<id>
//   POST /_connect/phone/claim {code, name}   the phone: its id and token for a valid code
//   POST /_connect/phone/items {items}        the phone's token: SMS and notifications, answers the ids it took
//   POST /_connect/phone/outbox {done, wait}  the phone's token: how what it sent went, and what to send (outbox.ts);
//                                             with wait (≤ 50 s) it waits for something new
//   POST /_connect/phone/forget               the phone's token: the phone unpaired itself, the token ends
//   GET /_connect/phone/ca.crt, /_connect/phone/weft-telefon.apk   for setting a phone up (nothing secret)
import { dirname, join } from 'node:path';
import { CONNECTORS } from './connectors/index.ts';
import { DiscordBot, DiscordError } from './discord.ts';
import { Host } from './host.ts';
import { Matrix, registrationToken } from './matrix.ts';
import { reports } from './outbox.ts';
import { items, Phones } from './phone.ts';
import { offerAnswer } from './unsubscribe.ts';

const env = (key: string, fallback?: string) => {
  const v = process.env[key] ?? fallback;
  if (v === undefined) throw new Error(`${key} is not set`);
  return v;
};
const home = env('HOME');
const admin = env('ADMIN_MXID');
const registration = await Bun.file(env('REGISTRATION', `${home}/matrix-spike/appservices/connect.yaml`)).text();
const puppet = await Bun.file(env('DOUBLEPUPPET', `${home}/matrix-spike/appservices/doublepuppet.yaml`)).text();
const hsToken = registrationToken(registration, 'hs_token');
const matrix = new Matrix(env('HOMESERVER', 'http://127.0.0.1:8008'), registrationToken(registration, 'as_token'),
  registrationToken(puppet, 'as_token'), admin, `@connectbot:${admin.slice(admin.indexOf(':') + 1)}`);
const host = new Host({
  archive: env('ARCHIVE_DB', `${home}/matrix-spike/archive/archive.db`),
  state: env('CONNECT_STATE', `${home}/matrix-spike/connect/state/connect.db`),
  matrix, connectors: CONNECTORS,
  bridges: {
    gmail: env('GMAIL_PROVISION', 'http://127.0.0.1:29323/_matrix/provision/v3'),
    outlook: env('OUTLOOK_PROVISION', 'http://127.0.0.1:29330/outlook/_matrix/provision/v3'),
  },
});

const bot = new DiscordBot(host, join(dirname(host.opts.state), 'discord-bot.json'), process.env.DISCORD_API, process.env.DISCORD_CDN);
const phones = new Phones(host.db, () => host.now());
const files: Record<string, [string, string]> = {
  '/_connect/phone/ca.crt': [env('CADDY_CA', `${home}/matrix-spike/web/pki/root.crt`), 'application/x-x509-ca-cert'],
  '/_connect/phone/weft-telefon.apk': [env('PHONE_APK', `${home}/matrix-spike/connect/state/weft-telefon.apk`), 'application/vnd.android.package-archive'],
};

const owners = new Map<string, number>(); // token → when whoami said it is Karchi's
async function isOwner(req: Request) {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/, '');
  if (!token) return false;
  const at = owners.get(token);
  if (at && Date.now() - at < 300_000) return true;
  if ((await matrix.whoami(token)) !== admin) return false;
  owners.set(token, Date.now());
  return true;
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function round(why: string) {
  try {
    const n = await host.round();
    if (n) console.log(`${why}: ${n} new`);
  } catch (err) {
    console.log(`${why}: ${err instanceof Error ? err.message : err}`); // the cursor stays before the mail; the next round retries
  }
}

Bun.serve({
  hostname: '127.0.0.1',
  port: Number(env('CONNECT_PORT', '29335')),
  maxRequestBodySize: 4 * 1024 * 1024, // a phone sends at most 500 items at once
  idleTimeout: 120, // a phone's outbox request waits up to 50 s
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/_matrix/app/')) {
      const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/, '') || url.searchParams.get('access_token');
      if (token !== hsToken) return json({ errcode: 'M_FORBIDDEN' }, 403);
      if (req.method === 'PUT' && url.pathname.startsWith('/_matrix/app/v1/transactions/')) {
        const body: { events?: unknown } = await req.json().catch(() => ({}));
        const events = Array.isArray(body.events) ? body.events : [];
        await host.outbox.take(events);
        await host.answers.take(events);
        await bot.heardFromWeft(events);
        return json({});
      }
      if (url.pathname === '/_matrix/app/v1/ping') return json({});
      return json({ errcode: 'M_NOT_FOUND' }, 404); // ghosts and rooms exist only when the host makes them
    }
    if (url.pathname.startsWith('/_connect/phone/')) return phone(req, url);
    if (!/^\/_connect\/(connectors|phones|unsubscribe|discord-bot)(\/|$)/.test(url.pathname)) return json({ errcode: 'M_NOT_FOUND' }, 404);
    if (!(await isOwner(req))) return json({ errcode: 'M_FORBIDDEN' }, 403);
    if (url.pathname.startsWith('/_connect/unsubscribe')) return unsubscribe(req, url);
    if (url.pathname === '/_connect/discord-bot') return discord(req);
    if (req.method === 'GET' && url.pathname === '/_connect/phones') return json({ phones: phones.list() });
    // The address the phone types: Weft on the Tailscale address (PHONE_URL), whatever origin this Weft window has.
    if (req.method === 'POST' && url.pathname === '/_connect/phones/code') return json({ ...phones.code(), address: process.env.PHONE_URL || null });
    const phoneId = url.pathname.match(/^\/_connect\/phones\/([0-9a-f]+)$/)?.[1];
    if (req.method === 'DELETE' && phoneId) {
      if (!phones.remove(phoneId)) return json({ errcode: 'M_NOT_FOUND' }, 404);
      console.log(`phone ${phoneId} removed`);
      return json({ phones: phones.list() });
    }
    if (req.method === 'GET' && url.pathname === '/_connect/connectors') return json({ connectors: host.status() });
    const id = url.pathname.match(/^\/_connect\/connectors\/([a-z0-9-]+)$/)?.[1];
    if (req.method === 'PUT' && id) {
      const body: { on?: unknown; trash?: unknown } = await req.json().catch(() => ({}));
      if (typeof body.trash === 'boolean') {
        if (!host.setTrash(id, body.trash)) return json({ errcode: 'M_BAD_JSON' }, 400);
        console.log(`${id}: mail to Trash ${body.trash ? 'on' : 'off'}`);
        if (body.trash) void trash();
        return json({ connectors: host.status() });
      }
      if (typeof body.on !== 'boolean' || !host.setOn(id, body.on)) return json({ errcode: 'M_BAD_JSON' }, 400);
      console.log(`${id} turned ${body.on ? 'on' : 'off'}`);
      if (body.on) void round(id);
      return json({ connectors: host.status() });
    }
    return json({ errcode: 'M_NOT_FOUND' }, 404);
  },
});

async function phone(req: Request, url: URL) {
  const file = req.method === 'GET' ? files[url.pathname] : undefined;
  if (file) {
    const f = Bun.file(file[0]);
    return (await f.exists()) ? new Response(f, { headers: { 'Content-Type': file[1] } }) : json({ errcode: 'M_NOT_FOUND' }, 404);
  }
  if (req.method !== 'POST') return json({ errcode: 'M_NOT_FOUND' }, 404);
  const body: unknown = await req.json().catch(() => null);
  if (url.pathname === '/_connect/phone/claim') {
    const { code, name } = (body ?? {}) as { code?: unknown; name?: unknown };
    const got = typeof code === 'string' ? phones.claim(code, typeof name === 'string' ? name : '') : null;
    if (!got) return json({ errcode: 'M_FORBIDDEN', error: 'wrong or expired code' }, 403);
    console.log(`phone ${got.id} paired`);
    return json({ device: got.id, token: got.token });
  }
  if (url.pathname === '/_connect/phone/forget') {
    const device = phones.auth(req.headers.get('Authorization'));
    if (!device) return json({ errcode: 'M_UNKNOWN_TOKEN' }, 401);
    phones.remove(device);
    console.log(`phone ${device} unpaired itself`);
    return json({});
  }
  if (url.pathname === '/_connect/phone/outbox') {
    const device = phones.auth(req.headers.get('Authorization'));
    if (!device) return json({ errcode: 'M_UNKNOWN_TOKEN' }, 401);
    const done = reports(body);
    const { wait, take } = (body ?? {}) as { wait?: unknown; take?: unknown };
    if (!done) return json({ errcode: 'M_BAD_JSON' }, 400);
    return json({ items: await host.outbox.next(device, done, typeof wait === 'number' ? Math.min(Math.max(wait, 0), 50) : 0, take !== false) });
  }
  if (url.pathname === '/_connect/phone/items') {
    const device = phones.auth(req.headers.get('Authorization'));
    if (!device) return json({ errcode: 'M_UNKNOWN_TOKEN' }, 401);
    const list = items(body);
    if (!list) return json({ errcode: 'M_BAD_JSON' }, 400);
    try {
      const { taken } = await host.phone(device, list, () => phones.count(device, 1));
      return json({ taken });
    } catch (err) {
      console.log(`phone ${device}: ${err instanceof Error ? err.message : err}`); // the phone keeps them and sends again
      return json({ errcode: 'M_UNKNOWN', error: 'try again later' }, 503);
    }
  }
  return json({ errcode: 'M_NOT_FOUND' }, 404);
}

async function discord(req: Request) {
  if (req.method === 'PUT') {
    const { token } = (await req.json().catch(() => ({}))) as { token?: unknown };
    if (typeof token !== 'string' || token.length > 200 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token.trim())) // e.g. the application's Public Key
      return json({ errcode: 'M_BAD_JSON', error: 'Toto nie je token bota. Nájdeš ho v časti Bot pod Reset Token; Public Key ani Client Secret to nie je.' }, 400);
    try {
      await bot.connect(token.trim());
      console.log('discord bot connected');
    } catch (err) {
      const wrong = err instanceof DiscordError && err.status === 401;
      return json({ errcode: 'M_UNKNOWN', error: wrong ? 'Discord tento token neprijal.' : 'Discord teraz neodpovedá, skús to o chvíľu.' }, 400);
    }
  } else if (req.method === 'DELETE') {
    bot.disconnect();
    console.log('discord bot disconnected');
  } else if (req.method !== 'GET') return json({ errcode: 'M_NOT_FOUND' }, 404);
  return json(bot.status());
}

async function unsubscribe(req: Request, url: URL) {
  if (req.method === 'GET' && url.pathname === '/_connect/unsubscribe') return json({ trashed: host.unsubStatus(), optout: host.optoutStatus(), codes: host.tokenStatus(), forward: host.forwardStatus() });
  if (req.method !== 'POST') return json({ errcode: 'M_NOT_FOUND' }, 404);
  const { addr } = (await req.json().catch(() => ({}))) as { addr?: unknown };
  if (typeof addr !== 'string' || !addr.includes('@') || addr.length > 320) return json({ errcode: 'M_BAD_JSON' }, 400);
  if (url.pathname === '/_connect/unsubscribe/offer') {
    const got = await host.unsubOffer(addr);
    if ('error' in got) return json({ how: 'none', error: got.error });
    return json(offerAnswer(got.offer, got.net));
  }
  if (url.pathname === '/_connect/unsubscribe') {
    const done = await host.unsubscribe(addr);
    console.log(`unsubscribe: ${done.how}, ${done.sent ? 'sent' : 'not sent'}`);
    return json(done);
  }
  return json({ errcode: 'M_NOT_FOUND' }, 404);
}

let trashing = false; // a slow round (bridges, one-click pages) must not meet the next minute's: one unsubscribe each
async function trash() {
  if (trashing) return;
  trashing = true;
  const log = (what: string) => (err: unknown) => { console.log(`${what}: ${err instanceof Error ? err.message : err}`); return 0; };
  try {
    await host.forwardRound().catch(log('forward')); // before anything goes to Trash
    const rules = await host.senderRules().catch((err: unknown) => { console.log(`nechcem: ${err instanceof Error ? err.message : err}`); return null; });
    if (rules) {
      await host.optoutRound(rules).catch((err: unknown) => console.log(`nechcem: ${err instanceof Error ? err.message : err}`));
      const added = await host.unsubRound(rules).catch((err: unknown) => { console.log(`nechcem: ${err instanceof Error ? err.message : err}`); return 0; });
      if (added) console.log(`trash: ${added} mails of unwanted senders wait`);
    }
    const codes = await host.tokenRound().catch(log('codes'));
    if (codes) console.log(`trash: ${codes} mails with a code wait`);
    const n = await host.emptyTrash();
    if (n) console.log(`trash: ${n} mails moved`);
  } catch (err) {
    console.log(`trash: ${err instanceof Error ? err.message : err}`); // they wait for the next minute
  } finally {
    trashing = false;
  }
}

await round('start');
void bot.start();
void trash();
setInterval(() => {
  void round('mail').then(trash);
  host.outbox.expire().catch((err) => console.log(`outbox: ${err instanceof Error ? err.message : err}`));
  host.answers.expire().catch((err) => console.log(`answers: ${err instanceof Error ? err.message : err}`));
  bot.expire().catch((err) => console.log(`discord bot: ${err instanceof Error ? err.message : err}`));
}, 60_000);
