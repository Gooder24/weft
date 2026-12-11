// Maily by sender in the browser, against the made-up homeserver and archive (tests/fixtures/homeserver.ts): the inbox's
// „Maily N“ button, one row per address, seen mail going away, Chcem bringing a sender's mail into the inbox (unread,
// with why, archivable), Nechcem, Videné, Settings → Maily (filters, keys, Len nové / Všetky) and a reload keeping it.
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
    ok('Nechcem says what happened', !!(await text(p, '.mailflash'))[0]?.startsWith('Študijné oddelenie: nechceš.'), await text(p, '.mailflash'));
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
    await p.waitForSelector('.setnav [data-tab="mail"]', { timeout: 5000 });
    await p.click('.setnav [data-tab="mail"]');
    await p.waitForSelector('.mailset', { timeout: 5000 });
    const chips = await chipText(p);
    ok('Settings counts the senders by word', chips.join(' | ') === 'Všetci 6 | Chcem 1 | Nechcem 1 | Odber zrušený 0 | Nerozhodnutí 4', chips);
    // The keys work from the section's name on the left, where the click left them.
    await key(p, '2');
    ok('2 filters to Chcem', (await text(p, '.mailset .srow b')).join() === 'Týždenník Kód');
    await key(p, 'ArrowDown');
    await key(p, 'n');
    ok('N on a wanted sender turns it to Nechcem', (await chipText(p)).join(' | ') === 'Všetci 6 | Chcem 0 | Nechcem 2 | Odber zrušený 0 | Nerozhodnutí 4', await chipText(p));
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
    await p.click('.mailset .opt:nth-child(2)');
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

    // Zrušiť odber (O): the window says how the sender offers it, Enter does it, the sender is „Odber zrušený“.
    await p.evaluate(() => { const w = window as unknown as { opened: string[] }; w.opened = []; window.open = (u?: string | URL) => { w.opened.push(String(u)); return null; }; });
    await p.click('.mailbtn');
    await p.waitForSelector('[data-key="sender:kniznica@mesto.example"]', { timeout: 5000 });
    await p.click('[data-key="sender:kniznica@mesto.example"]');
    await key(p, 'o');
    await p.waitForSelector('.mailunsub [data-focus="mu:go"]:not([disabled])', { timeout: 5000 });
    ok('O asks how: their page', !!(await text(p, '.mailunsub .muhow'))[0]?.includes('na ich stránke (mesto.example)'), await text(p, '.mailunsub .muhow'));
    await shot('06-unsub-web');
    await key(p, 'Enter');
    ok('Enter opens their page in the browser', (await p.evaluate(() => (window as unknown as { opened: string[] }).opened)).join() === 'https://mesto.example/odber');
    ok('and says what happens next', !!(await text(p, '.mailflash'))[0]?.startsWith('Mestská knižnica: ich stránka sa otvorila v prehliadači'), await text(p, '.mailflash'));
    ok('nothing was sent for a page', demo.world.unsubscribed.length === 0, demo.world.unsubscribed);
    await p.click('[data-key="sender:novinky@komponenty.example"]');
    await key(p, 'o');
    await p.waitForSelector('.mailunsub [data-focus="mu:go"]:not([disabled])', { timeout: 5000 });
    ok('a mailto: Weft writes from the same Gmail', !!(await text(p, '.mailunsub .muhow'))[0]?.startsWith('Odhlásenie mailom: Weft im z tvojho Gmailu pošle krátky mail na adresu na komponenty.example'), await text(p, '.mailunsub .muhow'));
    await key(p, 'Enter');
    await sleep(300);
    ok('Enter asks the host to unsubscribe', demo.world.unsubscribed.join() === 'novinky@komponenty.example', demo.world.unsubscribed);
    ok('the note says unsubscribed, and Trash', (await text(p, '.mailflash'))[0] === 'E-shop Komponenty: odber zrušený, ďalšie maily pôjdu do koša.', await text(p, '.mailflash'));
    await p.click('[data-key="sender:noreply@balikobox.example"]');
    await key(p, 'o');
    await p.waitForSelector('.mailunsub [data-focus="mu:go"]:not([disabled])', { timeout: 5000 });
    ok('none offered: the button only sends to Trash', (await text(p, '.mailunsub .mufoot .primary span'))[0] === 'Posielať do koša');
    ok('the host\'s reason says why it could not tell, instead of „they offer none“', (await text(p, '.mailunsub .muhow'))[0] === 'Ich maily už v schránke nie sú, takže sa nedá zistiť, ako sa odhlásiť. Weft im nič nepošle.' && !(await p.$('.mailunsub .muerr')), await text(p, '.mailunsub .muhow'));
    // The window's keys stay in it: ↓ and Ctrl+E neither pick another sender nor mark this one seen.
    await key(p, 'ArrowDown');
    await key(p, 'e', 'Control');
    ok('↓ and Ctrl+E inside the window stay in it', !!(await p.$('.mailunsub')) && (await text(p, '.mailsender.sel .who span'))[0] === 'Balíkobox', await text(p, '.mailsender.sel .who span'));
    // Esc with the keys outside the window (a click on the pane's head) closes the window, not Maily.
    await p.click('.mailhead');
    await key(p, 'Escape');
    ok('Esc closes the window and decides nothing', !(await p.$('.mailunsub')) && (await senders(p)).includes('Balíkobox') && (await text(p, '.boxname b'))[0] === 'Maily', await text(p, '.boxname b'));
    // Opening a mail with the window open: Esc then closes the mail, no hidden window eats it.
    await key(p, 'o');
    await p.waitForSelector('.mailunsub [data-focus="mu:go"]:not([disabled])', { timeout: 5000 });
    await p.click('.mailpane .mailrow');
    await p.waitForSelector('[data-scroll=chat]', { timeout: 5000 });
    await key(p, 'Escape');
    ok('a mail opened over the window closes with one Esc, without the window', !(await p.$('[data-scroll=chat]')) && !(await p.$('.mailunsub')) && (await sel(p)) === 'Balíkobox', await sel(p));
    await key(p, 'o');
    await p.waitForSelector('.mailunsub [data-focus="mu:go"]:not([disabled])', { timeout: 5000 });
    await key(p, 'Enter');
    ok('Posielať do koša decides it, nothing sent', !(await senders(p)).includes('Balíkobox') && demo.world.unsubscribed.length === 1, await senders(p));
    // Settings → Maily: O on the row in hand, the count of what went to Trash.
    await key(p, 'Escape');
    await key(p, ',', 'Control');
    await p.waitForSelector('.setnav [data-tab="mail"]', { timeout: 5000 });
    await p.click('.setnav [data-tab="mail"]');
    await p.waitForSelector('.mailset', { timeout: 5000 });
    await sleep(400);
    ok('three unsubscribed', (await chipText(p))[3] === 'Odber zrušený 3', await chipText(p));
    await p.click('.mailset .chip[data-f="unsub"]');
    await sleep(300);
    ok('an unsubscribed sender says how many mails went to Trash', (await text(p, '.mailset .srow .strash')).includes('po odhlásení 2 maily → kôš'), await text(p, '.mailset .srow .strash'));
    ok('its name and address keep their room beside the tag', (await p.$$eval('.mailset .srow .rmeta', (els) => els.map((e) => e.getBoundingClientRect().width))).every((w) => w > 200));
    await shot('07a-settings-trashed');
    // Esc outside the window closes only it; another sender takes it away for good.
    await p.click('.mailset .chip[data-f="all"]');
    await p.click('.mailset .srow[data-addr="newsletter@kod.example"]');
    await key(p, 'o');
    await p.waitForSelector('.mailset .mailunsub [data-focus="mu:go"]:not([disabled])', { timeout: 5000 });
    await p.click('.mailset h2');
    await key(p, 'Escape');
    ok('Esc outside the window in Settings closes the window, not Settings', !(await p.$('.mailunsub')) && !!(await p.$('.mailset')));
    await key(p, 'o');
    await p.waitForSelector('.mailset .mailunsub', { timeout: 5000 });
    const other = await p.$eval('.mailset .srow:not([data-addr="newsletter@kod.example"])', (b) => b.getAttribute('data-addr'));
    await p.click(`.mailset .srow[data-addr="${other}"]`);
    await p.click('.mailset .srow[data-addr="newsletter@kod.example"]');
    ok('another sender closes the window for good', !(await p.$('.mailunsub')) && demo.world.unsubscribed.length === 1);
    await p.click('.mailset .chip[data-f="want"]');
    await key(p, 'ArrowDown');
    await key(p, 'o');
    await p.waitForSelector('.mailset .mailunsub [data-focus="mu:go"]:not([disabled])', { timeout: 5000 });
    ok('O in Settings: one click', !!(await text(p, '.mailunsub .muhow'))[0]?.startsWith('Odhlásenie jedným klikom: Weft pošle žiadosť na kod.example'), await text(p, '.mailunsub .muhow'));
    await shot('07-settings-unsub');
    await key(p, 'Enter');
    await sleep(400);
    ok('Enter in Settings unsubscribes', demo.world.unsubscribed.join() === 'novinky@komponenty.example,newsletter@kod.example' && (await chipText(p))[3] === 'Odber zrušený 4', [demo.world.unsubscribed, await chipText(p)]);
    ok('the keys stay in Settings → Maily', !!(await p.evaluate(() => document.activeElement?.closest('.mailset, .setnav'))));
    await shot('08-settings-after');
    // Chcem clicked with the window open: the window goes with its sender, Enter then unsubscribes nobody.
    await key(p, 'Escape');
    await p.click('.mailbtn');
    await p.waitForSelector('.side .item.mailsender', { timeout: 5000 });
    const last = await sel(p);
    await key(p, 'o');
    await p.waitForSelector('.mailunsub [data-focus="mu:go"]:not([disabled])', { timeout: 5000 });
    await p.click('.mbar .primary');
    await sleep(300);
    await key(p, 'Enter');
    await sleep(300);
    ok('Chcem by mouse takes the window away with its sender', !(await p.$('.mailunsub')) && demo.world.unsubscribed.length === 2, [last, demo.world.unsubscribed]);
    // Settings → Maily: Nechcem by mouse under the window takes it away; another tab hides it and Esc then closes Settings.
    await key(p, ',', 'Control');
    await p.waitForSelector('.setnav [data-tab="mail"]', { timeout: 5000 });
    await p.click('.setnav [data-tab="mail"]');
    await p.waitForSelector('.mailset', { timeout: 5000 });
    await p.click('.mailset .chip[data-f="want"]');
    const wantAddr = await p.$eval('.mailset .srow', (b) => b.getAttribute('data-addr'));
    await p.click('.mailset .chip[data-f="all"]'); // under Všetci the decided sender stays in the list
    await p.click(`.mailset .srow[data-addr="${wantAddr}"]`);
    await key(p, 'o');
    await p.waitForSelector('.mailset .mailunsub [data-focus="mu:go"]:not([disabled])', { timeout: 5000 });
    await p.click('.mailset .srowwrap.on .sacts button[data-focus^="mh:"]');
    await sleep(300);
    ok('Nechcem in Settings under the window takes it away', !(await p.$('.mailunsub')) && demo.world.unsubscribed.length === 2, demo.world.unsubscribed);
    await p.click('.mailset .chip[data-f="hide"]');
    await key(p, 'ArrowDown');
    await key(p, 'o');
    await p.waitForSelector('.mailset .mailunsub [data-focus="mu:go"]:not([disabled])', { timeout: 5000 });
    await p.click('.setnav [data-tab="messages"]');
    await key(p, 'Escape');
    ok('on another Settings tab one Esc closes Settings', !(await p.$('.setnav')), await text(p, '.setnav button'));
    await key(p, ',', 'Control');
    await p.waitForSelector('.setnav [data-tab="mail"]', { timeout: 5000 });
    await p.click('.setnav [data-tab="mail"]');
    await p.waitForSelector('.mailset', { timeout: 5000 });
    await sleep(300);
    ok('a window left behind on closing Settings does not come back', !(await p.$('.mailunsub')));
    // In English the host's Slovak reason comes in English.
    await p.evaluate(() => localStorage.setItem('ep_lang', 'en'));
    await p.reload();
    await p.waitForSelector('.side .item', { timeout: 20000 });
    await key(p, ',', 'Control');
    await p.waitForSelector('.setnav [data-tab="mail"]', { timeout: 5000 });
    await p.click('.setnav [data-tab="mail"]');
    await p.waitForSelector('.mailset', { timeout: 5000 });
    await p.click('.mailset .chip[data-f="all"]');
    await sleep(300);
    await p.waitForSelector('[data-focus="ms:noreply@balikobox.example"]', { timeout: 5000 });
    await p.$eval('[data-focus="ms:noreply@balikobox.example"]', (e) => (e as HTMLElement).click());
    await sleep(300);
    await key(p, 'c'); // unsubscribed above: Chcem first, then O asks again
    await key(p, 'o');
    await p.waitForSelector('.mailset .mailunsub [data-focus="mu:go"]:not([disabled])', { timeout: 5000 });
    ok('in English the reason is English', (await text(p, '.mailunsub .muhow'))[0] === 'Their mails are no longer in the mailbox, so there is no way to tell how to unsubscribe. Weft sends them nothing.', await text(p, '.mailunsub .muhow'));
    await shot('09-en-unsub-reason');
    await key(p, 'Escape');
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
