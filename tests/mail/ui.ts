// Maily by sender in the browser, against the made-up homeserver and archive (tests/fixtures/homeserver.ts): the inbox's
// „Maily N“ button, one row per address, seen mail going away, Chcem bringing a sender's mail into the inbox (unread,
// with why, archivable), Nechcem (also O; the host unsubscribes, a group only by Odísť zo skupiny), Videné, Settings →
// Maily (filters, keys, what became of each Nechcem, Len nové / Všetky) and a reload keeping it.
// Not one request may leave 127.0.0.1. Screenshots go to OUT (default tests/mail/out, ignored by git).
//   bun tests/mail/ui.ts
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer, { type KeyInput, type Page } from 'puppeteer-core';
import { buildApp, serve } from '../fixtures/homeserver.ts';

const ROOT = join(import.meta.dir, '../..');
const OUT = process.env.OUT || join(import.meta.dir, 'out');
const CHROME = process.env.CHROME_PATH || ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find((p) => existsSync(p));
const results: boolean[] = [];
const ok = (name: string, pass: boolean, detail: unknown = '') => { results.push(pass); console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail === '' ? '' : ` (${typeof detail === 'string' ? detail : JSON.stringify(detail)})`}`); };
const sleep = (ms: number) => Bun.sleep(ms);

const text = (p: Page, sel: string) => p.$$eval(sel, (els) => els.map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ').trim()));
const senders = (p: Page) => p.$$eval('.side .item.mailsender', (els) => els.map((e) => (e.querySelector('.who span') as HTMLElement).innerText));
const sel = (p: Page) => p.$eval('.side .item.mailsender.sel .who span', (e) => (e as HTMLElement).innerText).catch(() => '');
// A filter chip's words without its key.
/** Settings → Účty → Maily, a page of its own inside Účty. */
async function openMailSettings(p: Page) {
  await p.waitForSelector('.setnav [data-tab="accounts"]', { timeout: 5000 });
  await p.click('.setnav [data-tab="accounts"]');
  await p.waitForSelector('[data-root="page:mail"]', { timeout: 5000 });
  await p.click('[data-root="page:mail"]');
}
const chipText = (p: Page) => p.$$eval('.mailset .chip', (els) => els.map((e) => (e.firstChild?.textContent || '').trim()));
const key = async (p: Page, k: KeyInput, mod?: KeyInput) => { if (mod) await p.keyboard.down(mod); await p.keyboard.press(k); if (mod) await p.keyboard.up(mod); await sleep(250); };

async function main() {
  mkdirSync(OUT, { recursive: true });
  const tmp = mkdtempSync(join(tmpdir(), 'weft-mail-'));
  buildApp(ROOT, join(tmp, 'app'));
  const demo = serve({ app: join(tmp, 'app'), port: 0 });
  const base = demo.url;
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4'], defaultViewport: { width: 1366, height: 768 } });
  const outside: string[] = [];
  const errors: string[] = [];
  try {
    const p = await browser.newPage();
    await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
    p.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
    await p.setRequestInterception(true);
    p.on('request', (r) => {
      const u = r.url();
      if (/^(data|blob):/.test(u) || u.startsWith(`${base}/`)) return void r.continue();
      outside.push(u);
      void r.abort();
    });
    const shot = (name: string) => p.screenshot({ path: join(OUT, `${name}.png`) as `${string}.png` });

    await p.goto(`${base}/demo`);
    await p.waitForSelector('.side .item', { timeout: 20000 });
    await p.waitForSelector('.mailbtn', { timeout: 10000 });
    await sleep(800);
    // Seven mails of the last week from six addresses; the newsletter's mail of two weeks ago starts seen.
    ok('the inbox head says how much new mail waits', (await text(p, ".mailbtn"))[0] === "Maily 7 nových", await text(p, '.mailbtn'));
    ok('no mail thread is in the inbox before any Chcem', !(await text(p, '.side .item')).some((r) => r.includes('Kód #41')));
    await shot('01-inbox');

    await p.click('.mailbtn');
    await p.waitForSelector('.side .item.mailsender', { timeout: 5000 });
    let list = await senders(p);
    ok('Maily lists one row per sender, newest first', list.join(' | ') === 'Balíkobox | Týždenník Kód | Študijné oddelenie | Martin Novotný | E-shop Komponenty | Mestská knižnica', list);
    ok('the newest sender opens with its mail', (await sel(p)) === 'Balíkobox' && (await text(p, '.mailpane .mailrow b')).join() === 'Zásielka je pripravená na vyzdvihnutie');
    ok('the head names the view and its count', (await text(p, '.boxname small'))[0] === '6 adries', await text(p, '.boxname small'));
    ok('a sender with two new mails shows 2', (await p.$eval('[data-key="sender:newsletter@kod.example"] .count', (e) => e.textContent)) === '2');
    await shot('02-maily');

    // ↓ leaves Balíkobox: its mail was in sight, so it is seen and leaves Len nové.
    await key(p, 'ArrowDown');
    list = await senders(p);
    ok('leaving a sender makes it seen; it leaves the list', (await sel(p)) === 'Týždenník Kód' && !list.includes('Balíkobox'), list);
    ok('the pane shows only the new mail', (await text(p, '.mailpane .mailrow b')).join(' | ') === 'Kód #412: Rust na mikrokontroléroch | Kód #411: SQLite všade', await text(p, '.mailpane .mailrow b'));

    // C: Chcem. Both new mails go to the inbox; the next sender opens.
    await key(p, 'c');
    ok('Chcem says what happened', (await text(p, '.mailflash'))[0] === 'Týždenník Kód: chceš. 2 maily sú v inboxe, ďalšie pôjdu rovno tam.', await text(p, '.mailflash'));
    ok('the next sender opens', (await sel(p)) === 'Študijné oddelenie' && !(await senders(p)).includes('Týždenník Kód'));
    // N: Nechcem.
    await key(p, 'n');
    ok('Nechcem says it unsubscribes in 2 minutes and Trash', (await text(p, '.mailflash'))[0] === 'Študijné oddelenie: nechceš. Weft sa od nich o 2 minúty odhlási, ak to ponúkajú, a ich maily pôjdu do Odstránených položiek, aj staré (objednávky, faktúry a prílohy ostanú); vo vyhľadávaní nájdeš všetky. Do vtedy to zastaví Chcem v Nastaveniach → Maily.', await text(p, '.mailflash'));
    ok('Maily offers Chcem, Nechcem and Videné only', (await text(p, '.mbar button span')).join(' | ') === 'Chcem v inboxe | Nechcem | Videné', await text(p, '.mbar button span'));
    // Ctrl+E: Videné.
    ok('Martin Novotný is next', (await sel(p)) === 'Martin Novotný');
    await key(p, 'e', 'Control');
    ok('Videné takes the sender away and opens the next', (await sel(p)) === 'E-shop Komponenty' && !(await senders(p)).includes('Martin Novotný'), await senders(p));
    await shot('03-decided');

    // A click on a mail opens it; Esc goes back to the sender, Esc again to the inbox.
    await p.click('.mailpane .mailrow');
    await p.waitForSelector('[data-scroll=chat]', { timeout: 5000 });
    ok('a mail opens from the sender', (await text(p, '.chead .ctitle b'))[0] === 'Zľava 20 % na všetky zdroje', await text(p, '.chead .ctitle b'));
    await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await key(p, 'Escape');
    ok('Esc goes back to the sender', (await text(p, '.mailhead h2'))[0] === 'E-shop Komponenty');
    await key(p, 'Escape');
    await p.waitForSelector('.mailbtn', { timeout: 3000 });
    // E-shop Komponenty was in sight when Maily closed: seen. Left: Mestská knižnica (1 new).
    ok('closing Maily makes the open sender seen; the count follows', (await text(p, '.mailbtn'))[0] === 'Maily 1 nový', await text(p, '.mailbtn'));
    const inbox = await text(p, '.side .item');
    ok('the wanted sender\'s new mail is in the inbox, unread', ['Kód #412', 'Kód #411'].every((s) => inbox.some((r) => r.includes(s)))
      && (await p.$$eval('.side .item.unread', (els) => els.filter((e) => (e as HTMLElement).innerText.includes('Kód #41')).length)) === 2, inbox.filter((r) => r.includes('Kód')));
    ok('mail seen before Chcem stays out of the inbox', !inbox.some((r) => r.includes('Kód #410')));
    ok('Nechcem\'s mail is not in the inbox', !inbox.some((r) => r.includes('Zmena rozvrhu')));

    // The open mail says why it is there; Ctrl+E archives it.
    // Found and clicked in one step, and the note read once: the inbox and the chat are drawn again as the mail loads.
    await p.evaluate(() => ([...document.querySelectorAll('.side .item')].find((e) => (e as HTMLElement).innerText.includes('Kód #412')) as HTMLElement).click());
    const why = await p.waitForFunction(() => { const t = (document.querySelector('.mailwhy') as HTMLElement | null)?.innerText.replace(/\s+/g, ' ').trim(); return t?.startsWith('V inboxe') ? t : null; }, { timeout: 5000 })
      .then((h) => h.jsonValue(), () => null);
    ok('an open wanted mail says why it is in the inbox', !!why?.startsWith('V inboxe: maily od newsletter@kod.example chceš'), why);
    await shot('04-inbox-mail');
    await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await key(p, 'e', 'Control');
    await sleep(300);
    await p.evaluate(() => localStorage.setItem('ep_show_all', '0'));

    // Settings → Maily: filters by key, C/N on the row in hand.
    await key(p, ',', 'Control');
    await openMailSettings(p);
    await p.waitForSelector('.mailset', { timeout: 5000 });
    const chips = await chipText(p);
    ok('Settings counts the senders by word', chips.join(' | ') === 'Všetci 6 | Chcem 1 | Nechcem 1 | Nerozhodnutí 4', chips);
    // The keys work from the section's name on the left, where the click left them.
    await key(p, '2');
    ok('2 filters to Chcem', (await text(p, '.mailset .srow b')).join() === 'Týždenník Kód');
    await key(p, 'ArrowDown');
    await key(p, 'n');
    ok('N on a wanted sender turns it to Nechcem', (await chipText(p)).join(' | ') === 'Všetci 6 | Chcem 0 | Nechcem 2 | Nerozhodnutí 4', await chipText(p));
    // A Slovak keyboard's number row: key „š“, position Digit3.
    await p.evaluate(() => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'š', code: 'Digit3', bubbles: true, cancelable: true })));
    await sleep(250);
    ok('the number row works by position (Slovak keyboard)', (await p.$eval('.mailset .chip.on', (e) => e.getAttribute('data-f'))) === 'hide');
    await key(p, 'ArrowDown');
    await key(p, 'Enter');
    ok('Enter opens a sender\'s mail', (await text(p, '.mailset .srowwrap.on .smail')).length >= 1, await text(p, '.mailset .srowwrap.on .smail'));
    await key(p, 'c');
    ok('C turns it back to Chcem', (await chipText(p))[1] === 'Chcem 1', await chipText(p));
    await shot('05-settings');
    // Všetky: Maily lists seen senders too.
    await p.click('.mailset [data-focus="mo:all"]');
    await key(p, 'Escape');
    await p.click('.mailbtn');
    await p.waitForSelector('.side .item.mailsender', { timeout: 5000 });
    list = await senders(p);
    ok('Všetky lists the seen senders too', ['Balíkobox', 'Martin Novotný', 'E-shop Komponenty', 'Mestská knižnica'].every((n) => list.includes(n)) && !list.includes('Týždenník Kód'), list);
    ok('a seen sender says so', (await p.$$eval('.side .item.mailsender.seen', (els) => els.length)) >= 3);

    // A reload keeps every word (account data).
    await p.reload();
    await p.waitForSelector('.side .item', { timeout: 20000 });
    await sleep(1200);
    const head = await text(p, '.boxname b');
    if (head[0] !== 'Inbox') await key(p, 'Escape');
    ok('after a reload the count is the same', (await text(p, '.mailbtn'))[0] === 'Maily 1 nový', await text(p, '.mailbtn'));

    // O is Nechcem now: no window, nothing sent from the page; the host unsubscribes by itself.
    await p.evaluate(() => { const w = window as unknown as { opened: string[] }; w.opened = []; window.open = (u?: string | URL) => { w.opened.push(String(u)); return null; }; });
    await p.click('.mailbtn');
    await p.waitForSelector('[data-key="sender:kniznica@mesto.example"]', { timeout: 5000 });
    await p.click('[data-key="sender:kniznica@mesto.example"]');
    await key(p, 'o');
    ok('O decides Nechcem without a window', !(await p.$('.mailunsub')) && !(await senders(p)).includes('Mestská knižnica')
      && !!(await text(p, '.mailflash'))[0]?.startsWith('Mestská knižnica: nechceš. Weft sa od nich o 2 minúty odhlási'), await text(p, '.mailflash'));
    ok('nothing opened or sent from the page', demo.world.unsubscribed.length === 0 && (await p.evaluate(() => (window as unknown as { opened: string[] }).opened)).length === 0);
    await shot('06-nechcem');
    // Settings → Maily: what became of each Nechcem sender.
    await key(p, 'Escape');
    await key(p, ',', 'Control');
    await openMailSettings(p);
    await p.waitForSelector('.mailset', { timeout: 5000 });
    await sleep(400);
    ok('four filters, the old Odber zrušený is Nechcem', (await chipText(p)).join(' | ') === 'Všetci 6 | Chcem 1 | Nechcem 2 | Nerozhodnutí 3', await chipText(p));
    await key(p, '3');
    await sleep(300);
    const lines = await text(p, '.mailset .srow .strash');
    ok('a group says Weft does not leave it by itself, and Trash', lines.includes('skupina oznamy: Weft z nej sám neodíde (O) · 2 maily → Odstránené položky'), lines);
    ok('a page-only sender says so', lines.includes('odhlásiť sa dá len na ich stránke (O) · 2 maily → kôš'), lines);
    ok('its name and address keep their room beside the tag', (await p.$$eval('.mailset .srow .rmeta', (els) => els.map((e) => e.getBoundingClientRect().width))).every((w) => w > 200));
    await shot('07-settings-nechcem');
    // O on the page-only sender opens their page; nothing is sent.
    await p.click('.mailset .srow[data-addr="kniznica@mesto.example"]');
    ok('a page-only sender offers Otvoriť ich stránku', (await text(p, '.mailset .srowwrap.on .sacts button span')).includes('Otvoriť ich stránku'), await text(p, '.mailset .srowwrap.on .sacts button span'));
    await key(p, 'o');
    ok('O opens their page', (await p.evaluate(() => (window as unknown as { opened: string[] }).opened)).join() === 'https://mesto.example/odber' && demo.world.unsubscribed.length === 0);
    // O on the group's sender asks in the window, which warns that the whole group goes.
    await p.click('.mailset .srow[data-addr="studijne@skola.example"]');
    await key(p, 'o');
    await p.waitForSelector('.mailset .mailunsub [data-focus="mu:go"]:not([disabled])', { timeout: 5000 });
    ok('the window says the whole group goes', (await text(p, '.mailunsub .muhow'))[0] === 'Odísť zo skupiny oznamy: Weft pošle žiadosť na googlegroups.com z tvojho Outlooku. Prestanú ti chodiť maily všetkých ľudí z tej skupiny, nielen od tohto odosielateľa.', await text(p, '.mailunsub .muhow'));
    ok('its button is Odísť zo skupiny', (await text(p, '.mailunsub .mufoot .primary span'))[0] === 'Odísť zo skupiny');
    await shot('08-group-window');
    // Esc outside the window closes only it; another sender takes it away for good.
    await p.click('.mailset .set-sec > h3');
    await key(p, 'Escape');
    ok('Esc outside the window in Settings closes the window, not Settings', !(await p.$('.mailunsub')) && !!(await p.$('.mailset')));
    await p.click('.mailset .srow[data-addr="studijne@skola.example"]');
    await p.click('.mailset .srow[data-addr="studijne@skola.example"]');
    await key(p, 'o');
    await p.waitForSelector('.mailset .mailunsub', { timeout: 5000 });
    await p.click('.mailset .srow[data-addr="kniznica@mesto.example"]');
    await p.click('.mailset .srow[data-addr="studijne@skola.example"]');
    ok('another sender closes the window for good', !(await p.$('.mailunsub')) && demo.world.unsubscribed.length === 0);
    await key(p, 'o');
    await p.waitForSelector('.mailset .mailunsub [data-focus="mu:go"]:not([disabled])', { timeout: 5000 });
    await key(p, 'Enter');
    await sleep(500);
    ok('Enter leaves the group through the host', demo.world.unsubscribed.join() === 'studijne@skola.example', demo.world.unsubscribed);
    await p.waitForFunction(() => [...document.querySelectorAll('.mailset .srow .strash')].some((e) => (e as HTMLElement).innerText.startsWith('odhlásené mailom')), { timeout: 5000 }).catch(() => {});
    ok('then it says unsubscribed by mail', (await text(p, '.mailset .srow .strash')).some((t) => t.startsWith('odhlásené mailom')), await text(p, '.mailset .srow .strash'));
    ok('the keys stay in Settings → Maily', !!(await p.evaluate(() => document.activeElement?.closest('.mailset, .setnav'))));
    // N on a wanted sender is Nechcem; within the host's two minutes it says so.
    demo.world.optoutAfter = Date.now();
    await p.click('.mailset .chip[data-f="want"]');
    await key(p, 'ArrowDown');
    await key(p, 'n');
    ok('N in Settings: Nechcem', (await chipText(p))[2] === 'Nechcem 3', await chipText(p));
    await p.click('.mailset .chip[data-f="hide"]');
    await sleep(500); // Settings asked the host again after the word
    ok('a fresh Nechcem says it unsubscribes soon', (await text(p, '.mailset .srow .strash')).some((t) => t.startsWith('odhlásenie o chvíľu')), await text(p, '.mailset .srow .strash'));
    ok('the line under each Nechcem is whole, Trash count included', (await p.$$eval('.mailset .srow .strash', (els) => els.every((e) => e.scrollWidth <= e.clientWidth + 1))), await text(p, '.mailset .srow .strash'));
    demo.world.optoutAfter = Infinity;
    await shot('09-settings-after');
    // A window left open on another Settings tab: one Esc closes Settings, and the window does not come back.
    await p.click('.mailset .srow[data-addr="studijne@skola.example"]');
    await p.click('.mailset .srow[data-addr="studijne@skola.example"]');
    ok('a group left already offers no window', !(await text(p, '.mailset .srowwrap.on .sacts button span')).includes('Odísť zo skupiny'));
    // In English the group's window is English.
    await p.evaluate(() => localStorage.setItem('ep_lang', 'en'));
    await p.reload();
    await p.waitForSelector('.side .item', { timeout: 20000 });
    await key(p, ',', 'Control');
    await openMailSettings(p);
    await p.waitForSelector('.mailset', { timeout: 5000 });
    await sleep(500);
    await key(p, '3');
    await sleep(300);
    const en = await text(p, '.mailset .srow .strash');
    ok('in English the lines are English', en.some((t) => t.startsWith('can be unsubscribed only on their page (O)')) && en.some((t) => t.startsWith('unsubscribed by mail')), en);
    await shot('10-en');
    await p.evaluate(() => localStorage.removeItem('ep_lang'));
    ok('nothing left 127.0.0.1', outside.length === 0, outside.slice(0, 3));
    ok('no page errors', errors.length === 0, errors.slice(0, 3));
  } finally {
    await browser.close();
    demo.server.stop(true);
    rmSync(tmp, { recursive: true, force: true });
  }
  const failed = results.filter((r) => !r).length;
  console.log(failed ? `${failed} FAILED` : `all ${results.length} ok`);
  process.exit(failed ? 1 : 0);
}
await main();
