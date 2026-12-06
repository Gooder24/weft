// The demo works on a fresh clone: `tools/demo` starts, Weft shows the made-up inbox, opens a chat, the calendar and
// Feed, Ctrl+K finds chats and messages without a filter bar, and Gmail and Matrix say beta in Settings and in Ctrl+N, which also starts Matrix chats.
// Not one request may leave 127.0.0.1. Screenshots go to OUT (default tests/demo/out, ignored by git).
//   bun install && bun tests/demo/demo.ts
// Env: CHROME_PATH (else the usual Chromium paths), OUT, PORT (default: a free one).
import { existsSync, mkdirSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import puppeteer, { type ElementHandle } from 'puppeteer-core';

const ROOT = join(import.meta.dir, '../..');
const OUT = process.env.OUT || join(import.meta.dir, 'out');
const CHROME = process.env.CHROME_PATH || ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'].find((p) => existsSync(p));
const sleep = (ms: number) => Bun.sleep(ms);
const results: boolean[] = [];
const ok = (name: string, pass: boolean, detail: unknown = '') => { results.push(pass); console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail === '' ? '' : ` (${typeof detail === 'string' ? detail : JSON.stringify(detail)})`}`); };

const freePort = () => new Promise<number>((resolve) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as AddressInfo; s.close(() => resolve(port)); }); });
const inner = (e: Element) => (e as HTMLElement).innerText;

async function main(): Promise<never> {
  mkdirSync(OUT, { recursive: true });
  const port = Number(process.env.PORT) || await freePort();
  const demo = Bun.spawn(['bun', join(ROOT, 'tools/demo'), '--port', String(port)], { stdin: 'ignore', stdout: 'pipe', stderr: 'inherit' });
  const base = await (async () => {
    let seen = '';
    for await (const chunk of demo.stdout.pipeThrough(new TextDecoderStream())) {
      seen += chunk;
      const m = /http:\/\/127\.0\.0\.1:(\d+)/.exec(seen);
      if (m) return `http://127.0.0.1:${m[1]}`;
    }
    throw new Error(`tools/demo ended (${await demo.exited})`);
  })();
  ok('tools/demo starts and listens on 127.0.0.1', base.startsWith('http://127.0.0.1:'), base);
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4'], defaultViewport: { width: 1366, height: 768 } });
  const outside: string[] = [];
  try {
    const p = await browser.newPage();
    await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
    // Every request is watched; one to anywhere but the demo is stopped and counted.
    await p.setRequestInterception(true);
    p.on('request', (r) => {
      const u = r.url();
      if (/^(data|blob):/.test(u) || u.startsWith(`${base}/`)) return void r.continue();
      outside.push(u);
      void r.abort();
    });
    const shot = (name: string) => p.screenshot({ path: join(OUT, `${name}.png`) as `${string}.png` });
    const text = (sel: string) => p.$$eval(sel, (els) => els.map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ').trim()));

    await p.goto(`${base}/demo`);
    await p.waitForSelector('.side .item', { timeout: 20000 });
    await sleep(1500);
    const rows = await text('.side .item');
    ok('inbox shows the made-up chats', ['Výlet na Kriváň', 'Lucia Králiková', 'Rodina', '#general'].every((t) => rows.some((r) => r.includes(t))), rows.length);
    const badges = await p.$$eval('.side .item img.badge', (els) => [...new Set(els.map((e) => e.getAttribute('src')))]);
    ok('chats come from every chat network', ['/edupage.png', '/messenger.ico', '/instagram.png', '/whatsapp.webp', '/discord.png', '/teams.png', '/matrix.svg'].every((b) => badges.includes(b)), badges);
    ok('the calendar is beside the inbox', (await p.$$eval('.calev', (els) => els.length)) > 3);
    await shot('01-inbox');

    // A chat opens with its messages; what you send comes back with an answer.
    const target = await p.evaluateHandle(() => [...document.querySelectorAll('.side .item')].find((e) => (e as HTMLElement).innerText.includes('Výlet na Kriváň')));
    await (target as ElementHandle<Element>).click();
    await p.waitForSelector('[data-scroll=chat] [data-event]', { timeout: 10000 });
    const msgs = await text('[data-scroll=chat] [data-event]');
    ok('a chat opens with its messages', msgs.some((m) => m.includes('čelovku')), msgs.length);
    await p.type('.ccompose textarea', 'Beriem aj termosku');
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => [...document.querySelectorAll('[data-scroll=chat] [data-event]')].some((e) => (e as HTMLElement).innerText.includes('Beriem aj termosku')), { timeout: 8000 });
    ok('a sent message shows in the chat', true);
    await sleep(4500);
    await shot('02-chat');

    // Ctrl+K: chats and messages, no filter bar under the field.
    await p.keyboard.down('Control'); await p.keyboard.press('k'); await p.keyboard.up('Control');
    await p.waitForSelector('.cmdinput', { timeout: 5000 });
    await p.type('.cmdinput', 'kriv');
    await sleep(800);
    const found = await p.evaluate(() => {
      const box = document.querySelector('.cmdinput')?.closest('.cmd') || document.body;
      return { text: (box as HTMLElement).innerText, chips: box.querySelectorAll('.chips, .chip').length };
    });
    ok('Ctrl+K finds the chat', found.text.includes('Výlet na Kriváň'));
    ok('Ctrl+K finds messages', /Správy/.test(found.text) && found.text.includes('Kriváň'), found.text.slice(0, 120).replace(/\s+/g, ' '));
    ok('no filter bar under the search field', found.chips === 0 && !/Typ správy|Obdobie|Médiá/.test(found.text), found.chips);
    await shot('03-search');
    // Mail lives in the archive: Ctrl+K finds Gmail and Outlook threads by their subject.
    await p.$eval('.cmdinput', (e) => { (e as HTMLInputElement).value = ''; });
    await p.click('.cmdinput', { count: 3 });
    await p.keyboard.press('Backspace');
    await p.type('.cmdinput', 'fotky');
    await sleep(800);
    const mail = await p.$eval('.results', (e) => [(e as HTMLElement).innerText, [...e.querySelectorAll('img')].map((i) => i.getAttribute('src'))] as const);
    ok('Ctrl+K finds a Gmail thread', mail[0].includes('Fotky z kurzu') && mail[1].includes('/gmail.ico'), mail[0].slice(0, 80).replace(/\s+/g, ' '));
    await p.keyboard.press('Escape');
    await sleep(300);

    // Settings → Účty: Gmail (beta).
    await p.keyboard.down('Control'); await p.keyboard.press(','); await p.keyboard.up('Control');
    await p.waitForSelector('.setnav [data-tab="accounts"]', { timeout: 5000 });
    await p.locator('.setnav [data-tab="accounts"]').click(); // a render may replace the tab meanwhile: the locator finds it again
    await sleep(800);
    const accounts = await text('.panel .acct');
    ok('Settings → Účty says Gmail (beta)', accounts.some((a) => a.startsWith('Gmail (beta)')), accounts.filter((a) => a.includes('Gmail')));
    ok('Settings → Účty shows Matrix (beta) and its account', accounts.some((a) => a.startsWith('Matrix (beta)') && a.includes('@ty:example.org')), accounts.filter((a) => a.includes('Matrix')));
    const gmailRow = await p.evaluateHandle(() => [...document.querySelectorAll('.panel .acct')].find((e) => (e as HTMLElement).innerText.startsWith('Gmail (beta)')));
    const gmailEl = gmailRow.asElement() as ElementHandle<Element> | null;
    if (gmailEl) await gmailEl.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await shot('04-settings-gmail-beta');
    await p.keyboard.down('Control'); await p.keyboard.press(','); await p.keyboard.up('Control');
    await sleep(300);

    // Ctrl+N: one chip per connected network on top, its title says where it starts; Gmail's a new mail from that account.
    await p.keyboard.down('Control'); await p.keyboard.press('n'); await p.keyboard.up('Control');
    await p.waitForSelector('.cmd.new .cmdinput', { timeout: 5000 });
    await sleep(500);
    const chips = await p.$$eval('.cmd.new .netchips [title]', (es) => es.map((e) => e.getAttribute('title') ?? ''));
    ok('Ctrl+N offers a new mail from Gmail', chips.some((t) => t.includes('Nový mail z Gmailu')), chips.join(' | ').slice(0, 160));
    await shot('05-new-mail-gmail');
    // …and, with a Matrix account, a new chat by @name:server and a room by #alias:server.
    ok('Ctrl+N offers a new Matrix chat', chips.some((t) => t.includes('Nový chat na Matrixe')));
    // Choosing the chip with nothing typed puts "@" in the field and the address is typed after it.
    const mxRow = await p.evaluateHandle(() => [...document.querySelectorAll('.cmd.new .netchips [title]')].find((e) => (e.getAttribute('title') ?? '').includes('Nový chat na Matrixe')));
    const mxEl = mxRow.asElement() as ElementHandle<Element> | null;
    if (mxEl) await mxEl.click();
    await sleep(300);
    await p.keyboard.type('ana:example.org');
    await sleep(300);
    const typed = await p.$eval('.cmd.new .cmdinput', (e) => (e as HTMLInputElement).value);
    ok('…with the @name:server typed', typed === '@ana:example.org' && (await p.$eval('.cmd.new', inner)).includes('Nový chat na Matrixe s @ana:example.org'), typed);
    await p.focus('.cmd.new .cmdinput');
    await p.keyboard.down('Control'); await p.keyboard.press('a'); await p.keyboard.up('Control');
    await p.keyboard.type('#weft:example.org');
    await sleep(300);
    ok('…and joins a room by #alias:server', (await p.$eval('.cmd.new', inner)).includes('Vstúpiť do #weft:example.org'));
    await p.keyboard.press('Escape');
    await sleep(300);

    // Feed: its tiles, read in a reading window.
    await p.keyboard.down('Control'); await p.keyboard.down('Shift'); await p.keyboard.press('F'); await p.keyboard.up('Shift'); await p.keyboard.up('Control');
    await p.waitForSelector('.feed-tile', { timeout: 8000 });
    await sleep(1200);
    const tiles = await text('.feed-tile');
    ok('Feed opens with its items', tiles.some((t) => t.includes('domáci server')), tiles.length);
    await shot('06-feed');

    ok('no page errors', errors.length === 0, errors);
  } finally {
    await browser.close();
    demo.kill();
  }
  ok('no request left 127.0.0.1', outside.length === 0, outside);
  const failed = results.filter((r) => !r).length;
  console.log(failed ? `FAILED ${failed}` : `all ${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

await main().catch((e) => { console.error(e); process.exit(1); });
