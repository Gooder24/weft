import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ElementHandle } from 'puppeteer-core';
import { readingWindow, skupina, ME, type Ev } from './pomoc.ts';
import { fail, type Weft } from './weft.ts';

const ROOT = join(import.meta.dir, '..');
const CHAT = ['čítať', 'otvoriť prílohu', 'písať', 'poslať súbor', 'odpovedať', 'reagovať', 'upraviť', 'zmazať', 'nájsť človeka', 'pridať do skupiny'] as const;
type Vec = (typeof CHAT)[number];
// The chat network's name in the pretend server's „Zoe …“ chats (tests/fixtures/homeserver.ts basics), by Weft's id of it.
const CHATS: Record<string, string> = { messenger: 'messenger', instagram: 'instagram', whatsapp: 'whatsapp', telegram: 'telegram', discord: 'discord', teams: 'teams', matrix: 'matrix', x: 'twitter', priamo: 'priamo' };
const MAILS: Record<string, string> = { gmail: 'Fotky z kurzu', outlook: 'Zmena rozvrhu' }; // a mail with a picture and a file
// What Ctrl+N is asked for somebody Weft does not know, and the words of the row that writes to them.
const NEW: Record<string, [string, string]> = {
  messenger: ['messenger', 'Messenger'], instagram: ['instagram', 'Instagram'], teams: ['teams', 'Teams'], discord: ['discord', 'Discord'], edupage: ['edupage', 'EduPage'], gmail: ['novy@example.org', 'z Gmailu'], outlook: ['novy@example.org', 'z Outlooku'],
  whatsapp: ['0900 123 456', 'WhatsApp'], telegram: ['Tibor Telegramový', 'Telegram'], matrix: ['@niekto:example.org', 'Matrix'], priamo: ['@niekto:[200:abcd::9]', 'Priamo'], x: ['@niekto', 'X s @niekto'],
};
const NOT_ACCOUNTS = new Set(['hermes']); // Karchi's own agent, no network behind it

/** The accounts Weft offers, read from its own lists: a new one without a row here stops the check. */
function accounts() {
  const read = (f: string) => readFileSync(join(ROOT, 'app/src/main', f), 'utf8');
  const part = (text: string, from: string) => text.slice(text.indexOf(from), text.indexOf('\n];', text.indexOf(from)));
  const ids = [part(read('45-chat-accounts.ts'), 'export const LINKS'), part(read('23-inbox-panels-shortcuts.ts'), 'export const APPS')]
    .map((t) => [...t.matchAll(/\bid: '([a-z]+)', name: '/g)].map((m) => m[1]!));
  if (ids.some((x) => x.length < 8)) fail('zoznam sietí sa v kóde nenašiel, kontrola ho číta zo zlého miesta');
  return [...new Set(ids.flat())].filter((id) => !NOT_ACCOUNTS.has(id));
}
/** The exceptions of zaklad-uctov.md: `x|upraviť` → „sieť nedovolí“ or „chýba“. */
function exceptions() {
  const out = new Map<string, string>();
  for (const m of readFileSync(join(import.meta.dir, 'zaklad-uctov.md'), 'utf8').matchAll(/^- (\S+) (sieť nedovolí|chýba): (.+)$/gm))
    for (const what of m[3]!.replace(/\([^)]*\)/g, '').split(',').map((x) => x.trim())) {
      if (!CHAT.includes(what as Vec)) fail(`zaklad-uctov.md: „${what}“ nie je základná funkcia`);
      out.set(`${m[1]}|${what}`, m[2]!);
    }
  return out;
}

export default async function (w: Weft) {
  const all = accounts(), known = new Set([...Object.keys(CHATS), ...Object.keys(MAILS), 'edupage']), but = exceptions();
  const without = all.filter((id) => !known.has(id));
  if (without.length) fail(`sieť bez skúšky základných funkcií: ${without.join(', ')} (doplň ju do features/zaklad-uctov.check.ts)`);
  if (w.naozaj) return real(w, but);
  const { page, key } = w, { get, line, click } = skupina(w);
  page.on('dialog', (d) => void d.accept().catch(() => {}));
  await page.evaluate(() => {
    const got = ((window as unknown as { __got: string[] }).__got = []) as string[], real = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { if (this.download) got.push(this.download); else real.call(this); };
  });
  await readingWindow(page, 3600e3);
  await get('/_demo/basics');
  mkdirSync(join(import.meta.dir, 'out'), { recursive: true });
  const FILE = join(import.meta.dir, 'out', 'zaklad.txt');
  writeFileSync(FILE, 'skúška');

  const bad: string[] = [], missing: string[] = [];
  /** Tries one thing on one account; whether it went must be what zaklad-uctov.md says. */
  const tryIt = async (id: string, what: Vec, run: () => Promise<unknown>) => {
    let why = '';
    try { await run(); } catch (e) { why = (e instanceof Error ? e.message.split('\n')[0] : String(e)) || 'nejde'; }
    const said = but.get(`${id}|${what}`);
    if (said === 'chýba' && why) missing.push(`${id}: ${what}`);
    if (!said && why) bad.push(`${id}: ${what} nejde (${why})`);
    if (said && !why) bad.push(`${id}: ${what} už ide, zmaž výnimku zo zaklad-uctov.md`);
  };
  const soon = async (ok: () => Promise<boolean>, what: string, ms = 4000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(60)) if (await ok()) return; throw new Error(what); };
  const sees = (sel: string, words: string, what: string, ms = 4000) => page.waitForFunction((s, t) => [...document.querySelectorAll<HTMLElement>(s)].some((e) => e.innerText.includes(t)), { timeout: ms }, sel, words).catch(() => { throw new Error(what); });
  const downloads = (name: string) => page.waitForFunction((n) => (window as unknown as { __got: string[] }).__got.splice(0).includes(n), { timeout: 4000 }, name).catch(() => { throw new Error('súbor sa nestiahol'); });
  const item = async (name: string) => { await sees('.side .item', name, `v zozname nie je ${name}`, 8000); await click('.side .item', name); };
  /** Opens the picture and downloads the file shown in `box`. */
  const opensFiles = async (box: string, picture: string, file: string) => {
    await page.waitForSelector(`${box} ${picture}`, { timeout: 4000 }).catch(() => { throw new Error('fotku nevidno'); });
    await page.$eval(`${box} ${picture}`, (e) => (e as HTMLElement).click());
    await page.waitForSelector('.veil.viewer img', { timeout: 4000 }).catch(() => { throw new Error('fotka sa neotvorí'); });
    await key('Escape');
    await sees(`${box} .mfile`, file, 'súbor nevidno', 8000);
    await click(`${box} .mfile`, file);
    await downloads(file);
  };
  const attach = async (sel: string) => { const input = await page.$(sel); if (!input) throw new Error('niet kde pridať súbor'); await (input as ElementHandle<HTMLInputElement>).uploadFile(FILE); };
  const findPerson = (id: string) => async () => {
    await key('Control+n');
    await page.waitForSelector('.cmd.new .cmdinput', { timeout: 4000 });
    try {
      const [ask, words] = NEW[id]!;
      await page.type('.cmd.new .cmdinput', ask);
      await page.waitForFunction((t) => [...document.querySelectorAll<HTMLElement>('.cmd.new .res:not(.outside)')].some((e) => `${e.innerText} ${e.closest<HTMLElement>('[title]')?.title ?? ''}`.includes(t)), { timeout: 2500 }, words)
        .catch(() => { throw new Error('Ctrl+N nemá ako začať chat s novým človekom'); });
    } finally {
      for (let i = 0; i < 4 && await page.$('.cmd.new'); i++) await key('Escape');
    }
  };

  for (const [id, net] of Object.entries(CHATS)) {
    const room = `!zaklad-${net}:demo.localhost`;
    const mine = async (ok: (c: Record<string, unknown>, e: Ev) => unknown) => (await line(room)).find((e) => e.sender === ME && ok(e.content, e));
    const rel = (c: Record<string, unknown>) => c['m.relates_to'] as { rel_type?: string; 'm.in_reply_to'?: unknown } | undefined;
    const write = async (text: string) => { await page.focus('.ccompose textarea'); await page.keyboard.type(text); await page.keyboard.press('Enter'); };
    const msg = (text: string) => page.evaluateHandle((t) => [...document.querySelectorAll<HTMLElement>('.detail.chat .msg')].findLast((e) => e.innerText.includes(t))?.querySelector('.mtext') ?? null, text);
    const menu = async (text: string, pick: RegExp) => {
      for (let i = 0; !await page.$('.menu.ctx .mi'); i++) { // an answer coming meanwhile moves the message from under the mouse
        const box = await (await msg(text)).asElement()?.boundingBox();
        if (!box || i > 3) throw new Error(box ? 'pravý klik neukáže menu' : `správu „${text}“ nevidno`);
        await page.mouse.click(box.x + 6, box.y + box.height / 2, { button: 'right' });
        await page.waitForSelector('.menu.ctx .mi', { timeout: 1500 }).catch(() => {});
      }
      const hit = await page.evaluate((p) => { const e = [...document.querySelectorAll<HTMLElement>('.menu.ctx .mi')].find((x) => new RegExp(p).test(x.innerText)); e?.click(); return !!e; }, pick.source);
      if (!hit) { await key('Escape'); throw new Error('menu správy to nemá'); }
    };
    /** The bar over their message: a click on `sel` of it. */
    const bar = async (sel: string) => {
      const el = (await msg(`Ahoj z ${net}`)).asElement() as ElementHandle<Element> | null;
      if (!el) throw new Error('ich správu nevidno');
      await el.hover();
      await page.waitForFunction((s) => !!document.querySelector(`.msg:hover .macts ${s}, .mrow:hover .macts ${s}`), { timeout: 3000 }, sel).catch(() => { throw new Error('lišta nad správou to nemá'); });
      await page.evaluate((s) => document.querySelector<HTMLElement>(`.msg:hover .macts ${s}, .mrow:hover .macts ${s}`)!.click(), sel);
    };
    await tryIt(id, 'čítať', async () => { await item(`Zoe ${net}`); await sees('.detail.chat .msg', `Ahoj z ${net}`, 'správu nevidno'); });
    await tryIt(id, 'otvoriť prílohu', () => opensFiles('.detail.chat .msgs', '.mimg', 'subor.gpx'));
    await tryIt(id, 'odpovedať', async () => { await bar('.qreply'); await write('Odpoveď'); await soon(async () => !!await mine((c) => c.body && String(c.body).includes('Odpoveď') && rel(c)?.['m.in_reply_to']), 'odpoveď neodišla ako odpoveď'); });
    await tryIt(id, 'reagovať', async () => { await bar('.qr'); await soon(async () => !!await mine((_, e) => e.type === 'm.reaction'), 'reakcia neodišla'); });
    await tryIt(id, 'písať', async () => { await write('Prvá skúška'); await soon(async () => !!await mine((c) => c.body === 'Prvá skúška'), 'správa neodišla'); });
    await tryIt(id, 'poslať súbor', async () => {
      await attach('.ccompose input[type=file]');
      await page.waitForSelector('.ccompose .attx', { timeout: 4000 }).catch(() => { throw new Error('súbor sa nepridal'); });
      await page.focus('.ccompose textarea');
      await page.keyboard.press('Enter');
      await soon(async () => !!await mine((c) => c.msgtype === 'm.file' && c.url), 'súbor neodišiel');
    });
    await tryIt(id, 'upraviť', async () => {
      await menu('Prvá skúška', /^\s*Upraviť/);
      await page.focus('.ccompose textarea');
      await key('Control+a');
      await page.keyboard.type('Druhá skúška');
      await page.keyboard.press('Enter');
      await soon(async () => !!await mine((c) => rel(c)?.rel_type === 'm.replace'), 'úprava neodišla');
    });
    await tryIt(id, 'zmazať', async () => { await menu('skúška', /^\s*Odstrániť/); await soon(async () => (await line(room)).some((e) => e.type === 'm.room.redaction'), 'zmazanie neodišlo'); });
    await tryIt(id, 'pridať do skupiny', async () => {
      await item(`Skupina ${net}`);
      await sees('.detail.chat .chead', `Skupina ${net}`, 'skupina sa neotvorila');
      await page.click('.chead .more');
      await page.waitForSelector('.menu.ctx .mi', { timeout: 3000 });
      const has = (await w.texts('.menu.ctx .mi')).some((t) => t.includes('Pridať človeka do skupiny'));
      await key('Escape');
      if (!has) throw new Error('menu skupiny to nemá');
    });
    await tryIt(id, 'nájsť človeka', findPerson(id));
  }

  // EduPage: a thread instead of a chat.
  const eduRoom = '!edupage:demo.localhost';
  const eduSent = (ok: (c: Record<string, unknown>) => unknown) => soon(async () => (await line(eduRoom)).some((e) => e.sender === ME && ok(e.content)), 'neodišlo to');
  await tryIt('edupage', 'čítať', async () => { await item('Ahoj z edupage'); await page.waitForSelector('.compose textarea', { timeout: 5000 }); });
  await tryIt('edupage', 'otvoriť prílohu', () => opensFiles('.edufiles', '.mimg img', 'subor.pdf'));
  await tryIt('edupage', 'odpovedať', async () => { await page.focus('.compose textarea'); await page.keyboard.type('Odpoveď škole'); await page.keyboard.press('Enter'); await eduSent((c) => c.body === 'Odpoveď škole' && c['m.relates_to']); });
  await tryIt('edupage', 'poslať súbor', async () => {
    await attach('.compose input[type=file]');
    await page.waitForSelector('.compose .attx', { timeout: 4000 }).catch(() => { throw new Error('súbor sa nepridal'); });
    await page.focus('.compose textarea');
    await page.keyboard.press('Enter');
    await eduSent((c) => JSON.stringify(c).includes('zaklad.txt'));
  });
  for (const what of ['reagovať', 'upraviť', 'zmazať', 'pridať do skupiny'] as const) await tryIt('edupage', what, async () => {
    if (!await page.$('.detail .macts .qr') && !(await w.texts('.detail button')).some((t) => /Upraviť|Odstrániť|Pridať človeka/.test(t))) throw new Error('vlákno to nemá');
  });
  await tryIt('edupage', 'nájsť človeka', findPerson('edupage'));
  await tryIt('edupage', 'písať', async () => {
    await key('Control+n');
    await page.waitForSelector('.cmd.new .cmdinput', { timeout: 4000 });
    await page.keyboard.type('Kollár');
    await sees('.cmd.new .res', 'Kollár', 'Ctrl+N nenájde učiteľa');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.eduto .educhip', { timeout: 4000 });
    await page.type('.ccompose textarea', 'Nová správa škole');
    await page.keyboard.press('Enter');
    await eduSent((c) => c.body === 'Nová správa škole');
  });

  // Mail: read in Maily and as a thread, written in its form. What goes out to the bridge is caught in the page.
  await page.evaluate(() => {
    const at = window as unknown as { __mails: { url: string; body: string }[] }, real = window.fetch;
    at.__mails = [];
    window.fetch = ((u: RequestInfo | URL, o?: RequestInit) => {
      if (!/\/_bridges\/(gmail|outlook)\/.*\/send\//.test(String(u))) return real(u, o);
      at.__mails.push({ url: String(u), body: String(o?.body) });
      return Promise.resolve(new Response('{}', { status: 200 }));
    }) as typeof fetch;
  });
  for (const [id, subject] of Object.entries(MAILS)) {
    const went = (words: string[]) => page.waitForFunction((n, ws) => { const m = (window as unknown as { __mails: { url: string; body: string }[] }).__mails.splice(0)[0]; return !!m && m.url.includes(`/${n}/`) && ws.every((x) => m.body.includes(x)); }, { timeout: 5000 }, id, words)
      .catch(() => { throw new Error('mail neodišiel'); });
    const compose = async () => {
      await key('Control+n');
      await page.waitForSelector('.cmd.new .cmdinput', { timeout: 4000 });
      await page.type('.cmd.new .cmdinput', id);
      await page.waitForFunction((n) => { const e = document.querySelector<HTMLElement>(`.cmd.new .netchips img[src*="${n}"]`)?.closest<HTMLElement>('.res'); e?.click(); return !!e; }, { timeout: 4000 }, id).catch(() => { throw new Error('Ctrl+N nemá nový mail z tohto účtu'); });
      await page.waitForSelector('[data-root="mail:to"]', { timeout: 4000 });
      await page.type('[data-root="mail:to"]', 'peter@example.com');
      await page.type('[data-root="mail:text"]', `Skúška z ${id}`);
    };
    const send = async () => { await page.focus('[data-root="mail:text"]'); await key('Control+Enter'); };
    await tryIt(id, 'čítať', async () => {
      if (!(await w.texts('.side')).join().includes('Všetky maily')) await key('Control+0'); // the key goes back to the inbox from there
      await sees('.side', 'Všetky maily', 'Ctrl+0 neukáže všetky maily');
      await item(subject);
      await sees('.detail.chat', subject, 'mail sa neotvoril', 8000);
      await page.waitForSelector('.detail.chat .msg', { timeout: 5000 });
    });
    await tryIt(id, 'otvoriť prílohu', async () => {
      // Outlook's picture is a file until it is opened for the first time
      if (id === 'outlook') { await sees('.detail.chat .mfile', 'rozvrh-januar.png', 'súbor nevidno', 8000); await click('.detail.chat .mfile', 'rozvrh-januar.png'); await page.waitForSelector('.veil.viewer img', { timeout: 5000 }); await key('Escape'); }
      await opensFiles('.detail.chat .msgs', '.mimg', id === 'gmail' ? 'program-kurzu.pdf' : 'konzultacie.docx');
    });
    await tryIt(id, 'zmazať', async () => {
      await page.click('.chead .more');
      await page.waitForSelector('.menu.ctx .mi', { timeout: 3000 });
      const has = (await w.texts('.menu.ctx .mi')).some((t) => /Zmazať|Odstrániť|koša/.test(t));
      await key('Escape');
      if (!has) throw new Error('menu mailu to nemá');
    });
    await tryIt(id, 'odpovedať', async () => {
      await click('.detail .cnote button', 'Odpovedať mailom');
      await page.waitForSelector('[data-root="mail:text"]', { timeout: 4000 });
      await page.type('[data-root="mail:text"]', 'Ďakujem za mail');
      await send();
      await went(['Ďakujem za mail', '"reply"']);
    });
    await tryIt(id, 'písať', async () => { await compose(); await send(); await went([`Skúška z ${id}`, 'peter@example.com']); });
    await tryIt(id, 'poslať súbor', async () => {
      await compose();
      await attach('.mailform input[type=file]');
      await page.waitForSelector('.mailform .attx', { timeout: 4000 }).catch(() => { throw new Error('súbor sa nepridal'); });
      await send();
      await went(['zaklad.txt', 'mxc://']);
    });
    await tryIt(id, 'nájsť človeka', findPerson(id));
  }
  console.log(`        ${all.length} účtov, základných funkcií chýba ${missing.length}: ${missing.join(', ')}`);
  if (bad.length) fail(bad.join(' · '));
}

/** What the real bridges announce of their rooms (com.beeper.room_features) against what zaklad-uctov.md says. */
async function real({ page }: Weft, but: Map<string, string>) {
  type Says = { edit?: number; delete?: number; delete_for_me?: boolean; reaction?: number; reply?: number; member_actions?: { invite?: number } };
  const rooms = await page.evaluate(async () => {
    const filter = JSON.stringify({ room: { timeline: { limit: 0 }, ephemeral: { types: [] }, account_data: { types: [] }, state: { types: ['com.beeper.room_features', 'm.bridge'] } }, presence: { types: [] }, account_data: { types: [] } });
    const r = await fetch(`/_matrix/client/v3/sync?timeout=0&filter=${encodeURIComponent(filter)}`, { headers: { authorization: `Bearer ${localStorage.getItem('ep_token')}` } });
    type State = { type: string; content: Record<string, unknown> };
    const join = ((await r.json()) as { rooms?: { join?: Record<string, { state?: { events?: State[] } }> } }).rooms?.join ?? {};
    return Object.values(join).map(({ state }) => {
      const of = (type: string) => state?.events?.find((e) => e.type === type)?.content;
      return { net: String((of('m.bridge')?.protocol as { id?: string } | undefined)?.id ?? ''), says: (of('com.beeper.room_features') ?? null) as Says | null };
    }).filter((x) => x.net && x.says);
  });
  const NET: Record<string, string> = { facebookgo: 'messenger', instagramgo: 'instagram', whatsapp: 'whatsapp', telegram: 'telegram', telegramgo: 'telegram', 'github.com/Gooder24/matrix-matrix': 'matrix', matrix: 'matrix', twitter: 'x' };
  const bad: string[] = [], seen = new Map<string, number>();
  for (const [net, id] of Object.entries(NET)) {
    const of = rooms.filter((x) => x.net === net).map((x) => x.says!);
    if (!of.length) continue;
    seen.set(id, (seen.get(id) ?? 0) + of.length);
    const can: [Vec, boolean][] = [['odpovedať', of.some((s) => (s.reply ?? 0) > 0)], ['reagovať', of.some((s) => (s.reaction ?? 0) > 0)], ['upraviť', of.some((s) => (s.edit ?? 0) > 0)],
      ['zmazať', of.some((s) => (s.delete ?? 0) > 0 || s.delete_for_me)]];
    if (['messenger', 'instagram', 'whatsapp'].includes(id)) can.push(['pridať do skupiny', of.some((s) => (s.member_actions?.invite ?? 0) > 0)]);
    for (const [what, ok] of can) {
      const said = but.get(`${id}|${what}`);
      if (!said && !ok) bad.push(`${id}: ${what} most nedovolí, hoci to má ísť`);
      if (said === 'sieť nedovolí' && ok) bad.push(`${id}: ${what} most už dovolí, výnimka neplatí`);
    }
  }
  console.log(`        mosty povedali svoje pravidlá: ${[...seen].map(([id, n]) => `${id} ${n} chatov`).join(', ')}`);
  if (!seen.size) fail('žiadny most nepovedal, čo jeho chaty dovolia');
  if (bad.length) fail(bad.join(' · '));
}
