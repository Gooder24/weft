import { fail, until, type Weft } from './weft.ts';

const LONG = 'Adam Novák', OTHER = 'Kurz kreslenia'; // the pretend server's chat of 200 messages, and a short one
/** The message at the top of the open chat and how far under the top it stands; the last one drawn; how far the end is. */
const place = () => {
  const box = document.querySelector<HTMLElement>('[data-scroll=chat]')!, top = box.getBoundingClientRect().top;
  const rows = [...box.querySelectorAll<HTMLElement>('[data-event]')], at = rows.find((x) => x.getBoundingClientRect().bottom > top)!;
  return { id: at.dataset.event!, y: Math.round(at.getBoundingClientRect().top - top), last: rows.at(-1)!.dataset.event!, n: rows.length, left: Math.round(box.scrollHeight - box.scrollTop - box.clientHeight) };
};

export default async function (w: Weft) {
  const { page, openChat, key } = w;
  if (!(await page.$eval('.side', (e) => (e as HTMLElement).innerText)).includes('Všetky')) await key('Control+Shift+S');
  await openChat(LONG);
  await until(page, () => { const b = document.querySelector<HTMLElement>('[data-scroll=chat]')!; return b.scrollHeight - b.scrollTop - b.clientHeight < 3; }, 'chat sa neotvoril na konci');
  const newest = (await page.evaluate(place)).last;
  // up through the history, a screen at a time
  const up = async () => { for (let i = 0; i < 80 && (await page.evaluate(place)).n < 130; i++) { await page.$eval('[data-scroll=chat]', (e) => { e.scrollTop = 0; }); await Bun.sleep(80); } };
  await up();
  await page.$eval('[data-scroll=chat]', (e) => { e.scrollTop = 400; });
  await Bun.sleep(400);
  const was = await page.evaluate(place);
  if (was.n < 130) fail(`po rolovaní hore ukazuje chat len ${was.n} správ`);
  const same = (now: typeof was, when: string) => { if (now.id !== was.id || Math.abs(now.y - was.y) > 3) fail(`${when} je hore iná správa alebo inde (posun ${now.id === was.id ? now.y - was.y : 'na inú správu'})`); };

  await openChat(OTHER);
  await openChat(LONG);
  same(await page.evaluate(place), 'po návrate do chatu');
  for (let i = 0; i < 60 && (await page.evaluate(place)).last !== newest; i++) await Bun.sleep(100);
  const full = await page.evaluate(place);
  if (full.last !== newest) fail('po návrate do chatu sa nedokreslili správy až po najnovšiu');
  same(full, 'po dokreslení novších správ');

  // The other chat left deep as well, and a key in this one while its newer messages still wait to be drawn: the other one's come too.
  for (let i = 0; i < 90; i++) await fetch(`${w.base}/_demo/say?chat=kurz&who=jana&text=riadok%20${i}`);
  await openChat(OTHER);
  await until(page, () => !!document.querySelector('[data-scroll=chat]')?.textContent?.includes('riadok 89'), 'nová správa neprišla do chatu');
  for (let i = 0; i < 40 && (await page.evaluate(place)).n < 90; i++) { await page.$eval('[data-scroll=chat]', (e) => { e.scrollTop = 0; }); await Bun.sleep(80); }
  await page.$eval('[data-scroll=chat]', (e) => { e.scrollTop = 200; });
  await Bun.sleep(400);
  await openChat(LONG);
  await page.focus('.ccompose textarea');
  await page.keyboard.press('ArrowLeft');
  await openChat(OTHER);
  await until(page, () => !document.querySelector('[data-scroll=chat]')!.hasAttribute('data-cut'), 'v druhom chate ostali najnovšie správy nedokreslené', 6000);
  await openChat(LONG);
  for (let i = 0; i < 60 && (await page.evaluate(place)).last !== newest; i++) await Bun.sleep(100);

  // Left while it still rolls: the last scroll of the chat he left comes after the next one is drawn.
  await openChat(OTHER);
  await page.evaluate((name) => {
    document.querySelector('[data-scroll=chat]')!.scrollTop = 0;
    [...document.querySelectorAll<HTMLElement>('.side .item')].find((x) => x.innerText.includes(name))!.click();
  }, LONG);
  await Bun.sleep(500);
  same(await page.evaluate(place), 'po prepnutí uprostred rolovania');

  await openChat(OTHER);
  await openChat(LONG);
  await key('Control+ArrowDown');
  await until(page, () => { const b = document.querySelector<HTMLElement>('[data-scroll=chat]')!; return b.scrollHeight - b.scrollTop - b.clientHeight < 3; }, 'Ctrl+↓ nešiel na koniec chatu', 3000);
  await Bun.sleep(500);
  const end = await page.evaluate(place);
  if (end.last !== newest || end.left > 3) fail('Ctrl+↓ hneď po návrate neukázal najnovšiu správu');

  await openChat(OTHER);
  await openChat(LONG);
  await Bun.sleep(300);
  const again = await page.evaluate(place);
  if (again.last !== newest || again.left > 3) fail('chat nechaný na konci sa neotvoril na konci');

  // From far up with everything drawn: only what he comes to is laid out, not all he skips.
  await up();
  await key('Control+ArrowDown');
  await Bun.sleep(200);
  const down = await page.evaluate(place), near = await page.evaluate(() => document.querySelectorAll('[data-scroll=chat] .msg[data-near]').length);
  if (down.last !== newest || down.left > 3) fail('Ctrl+↓ z histórie nešiel na koniec chatu');
  if (down.n < 130 || near > 60) fail(`Ctrl+↓ z histórie rozložil ${near} z ${down.n} správ, stačí obrazovka`);

  // Older messages are drawn over those on the screen alone: the chat reads as when all of it is drawn. Not on the first
  // way up, where the whole chat is drawn after each part, as its messages are read for times.
  await openChat(OTHER);
  await openChat(LONG);
  for (let i = 0; i < 80 && (await page.evaluate(place)).n < 90; i++) { await page.$eval('[data-scroll=chat]', (e) => { e.scrollTop = 0; }); await Bun.sleep(80); }
  await page.$eval('[data-scroll=chat]', (e) => { e.scrollTop = 1500; }); // far enough from the top that no more come
  await Bun.sleep(400);
  const lines = () => page.$eval('[data-scroll=chat]', (e) => [...e.children].filter((x) => !x.matches('.tonew')).map((x) => x.outerHTML.replace(/ data-near=""/g, '')));
  const parts = await lines();
  await page.focus('.ccompose textarea'); // the newest message picked with ↑ and let go again draws all of the chat
  await key('ArrowUp');
  await page.waitForSelector('.msg.picked', { timeout: 3000 }).catch(() => fail('↑ v prázdnom poli neoznačila správu'));
  await key('Escape');
  await until(page, () => !document.querySelector('.msg.picked'), 'Esc nezrušil označenie správy');
  await Bun.sleep(150);
  const whole = await lines(), other = parts.findIndex((x, i) => x !== whole[i]);
  if (other >= 0 || parts.length !== whole.length) fail(`po rolovaní hore je v chate niečo iné ako po celom prekreslení (riadok ${other} z ${parts.length})`);
}
