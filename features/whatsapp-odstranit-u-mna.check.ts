import type { Page } from 'puppeteer-core';
import { fail, until, type Weft } from './weft.ts';

/** The labels of a message's right-click menu; with `pick` that row is clicked. */
async function menu(page: Page, text: string, pick = '') {
  for (let i = 0; !await page.$('.menu.ctx .mi'); i++) { // the chat still settling moves the message from under the mouse
    const el = await page.evaluateHandle((t) => [...document.querySelectorAll<HTMLElement>('.detail.chat .msg')].findLast((e) => e.innerText.includes(t))?.querySelector('.mtext') ?? null, text);
    const box = await el.asElement()?.boundingBox();
    if (!box) fail(`v chate nie je správa „${text}“`);
    if (i > 3) fail(`pravý klik na „${text}“ neukáže menu`);
    await page.mouse.click(box!.x + 6, box!.y + box!.height / 2, { button: 'right' });
    await page.waitForSelector('.menu.ctx .mi', { timeout: 1500 }).catch(() => {});
  }
  const rows = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.menu.ctx .mi .ml')].map((e) => e.innerText.trim()));
  if (pick) await page.evaluate((p) => [...document.querySelectorAll<HTMLElement>('.menu.ctx .mi')].find((e) => e.innerText.includes(p))?.click(), pick);
  else await page.keyboard.press('Escape');
  return rows;
}
const gone = (page: Page, text: string, why: string) => page.waitForFunction((t) => ![...document.querySelectorAll<HTMLElement>('.detail.chat .msg .mtext')].some((e) => e.innerText.includes(t)), { timeout: 8000 }, text).catch(() => fail(why));

export default async function ({ page, base, openChat }: Weft) {
  const asked: string[] = [];
  page.on('dialog', (d) => { asked.push(d.message()); void d.accept().catch(() => {}); });
  const line = async (id: string) => ((await (await fetch(`${base}/_demo/room?id=${encodeURIComponent(`!${id}:demo.localhost`)}`)).json()) as { timeline: { type: string; sender: string; redacts?: string }[] }).timeline.filter((e) => e.type === 'm.room.redaction');

  // Own, three days old: only „u mňa“; theirs the same.
  await openChat('Kurz kreslenia');
  const old = await menu(page, 'Ja hej, mám dva');
  if (!old.includes('Odstrániť u mňa')) fail('stará vlastná správa na WhatsAppe nemá „Odstrániť u mňa“');
  if (old.includes('Odstrániť pre všetkých')) fail('trojdňová správa ponúka „Odstrániť pre všetkých“, hoci WhatsApp dovolí 2 dni');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.detail.chat .msg')].findLast((e) => e.innerText.includes('Ja hej, mám dva'))!.querySelector('.mtext')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 700, clientY: 300 })));
  await page.waitForSelector('.menu.ctx .mi');
  await page.screenshot({ path: 'features/out/whatsapp-odstranit-u-mna-01-menu.png' });
  await page.keyboard.press('Escape');
  await menu(page, 'Ja hej, mám dva', 'Odstrániť u mňa');
  await gone(page, 'Ja hej, mám dva', 'vlastná správa po „Odstrániť u mňa“ v chate ostala');
  if (!asked[0]?.includes('ostatní ju uvidia') || !asked[0].includes('len 2 dni')) fail(`potvrdenie nepovie, čo sa stane: ${asked[0]}`);
  await menu(page, 'Prinesiete si vlastné uhle?', 'Odstrániť u mňa');
  await gone(page, 'Prinesiete si vlastné uhle?', 'cudzia správa po „Odstrániť u mňa“ v chate ostala');
  await page.screenshot({ path: 'features/out/whatsapp-odstranit-u-mna-02-preč.png' });
  // The bridge took them out, never Karchi's own redaction (that one would delete for everyone).
  const by = (await line('kurz')).filter((e) => e.redacts).map((e) => e.sender);
  if (by.filter((s) => s.startsWith('@whatsappbot:')).length !== 2 || by.some((s) => s.startsWith('@you:'))) fail(`správy nezmazal most len u mňa: ${by.join(', ')}`);

  // WhatsApp does not answer: the message comes back and Weft says so.
  await openChat('Marek Bielik');
  await page.evaluate(() => {
    const real = window.fetch;
    window.fetch = ((url: RequestInfo | URL, init?: RequestInit) => (String(url).includes('/weft/delete-for-me/') ? Promise.resolve(new Response('{"errcode":"M_UNKNOWN"}', { status: 500 })) : real(url, init))) as typeof fetch;
  });
  await menu(page, 'Ďakujem!', 'Odstrániť u mňa');
  for (let i = 0; i < 40 && !asked.at(-1)!.includes('neodpovedal'); i++) await Bun.sleep(100);
  if (!asked.at(-1)!.includes('neodpovedal')) fail('Weft nepovedal, že WhatsApp správu nezmazal');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.detail.chat .msg .mtext')].some((e) => e.innerText.includes('Ďakujem!')), 'nezmazaná správa sa do chatu nevrátila');

  // X deletes only on one's own side, by the ordinary deletion.
  await openChat('Jakub Dev');
  if ((await menu(page, 'videl som tvoj post')).includes('Odstrániť pre všetkých')) fail('X ponúka „Odstrániť pre všetkých“, hoci to nevie');
  await menu(page, 'videl som tvoj post', 'Odstrániť u mňa');
  await gone(page, 'videl som tvoj post', 'správa na X po „Odstrániť u mňa“ ostala');
  if ((await line('kuba-x')).length !== 1) fail('X nedostal vymazanie');
}
