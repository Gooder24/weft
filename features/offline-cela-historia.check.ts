import type { Page } from 'puppeteer-core';
import { fail, type Weft } from './weft.ts';

const CHAT = 'Adam Novák'; // the pretend server's long chat: 200 messages

/** Scrolls the open chat to its top until no older messages come, and counts them. */
async function scrollToTop(page: Page) {
  let last = -1;
  for (let same = 0, i = 0; same < 3 && i < 60; i++) {
    await page.$eval('[data-scroll=chat]', (e) => { e.scrollTop = 0; });
    await Bun.sleep(600);
    const n = await page.$$eval('[data-scroll=chat] [data-event]', (els) => els.length);
    same = n === last ? same + 1 : 0;
    last = n;
  }
  return last;
}

export default async function ({ page, openChat, offline }: Weft) {
  await openChat(CHAT);
  const online = await scrollToTop(page);
  if (online < 150) fail(`ani so spojením sa v dlhom chate nenačíta história (${online} správ z 200)`);
  // Weft writes its kept copy at most every 15 s after new data: wait until it holds as many messages of one chat as
  // were scrolled to (the x270 has had its copy for long when it goes offline). Where in the copy they are is Weft's.
  const kept = (need: number) => new Promise<boolean>((done) => {
    const req = indexedDB.open('weft-offline', 1);
    req.onerror = () => done(false);
    req.onsuccess = () => {
      try {
        const all = req.result.transaction('kv').objectStore('kv').getAll();
        all.onsuccess = () => done((all.result as unknown[]).some((v) => Array.isArray(v) ? v.length >= need
          : ((v as { rooms?: { events: unknown[] }[] } | undefined)?.rooms ?? []).some((r) => r.events.length >= need)));
        all.onerror = () => done(false);
      } catch { done(false); }
    };
  });
  await page.waitForFunction(kept, { timeout: 40000, polling: 1000 }, Math.floor(online * 0.95)).catch(() => fail('Weft si do 40 s neuložil offline kópiu histórie, ktorú som videl'));
  await offline(true);
  await page.reload();
  await page.waitForSelector('.side .item', { timeout: 20000 }).catch(() => fail('bez spojenia sa Weft neotvorí'));
  await openChat(CHAT);
  const left = await scrollToTop(page);
  if (left < online * 0.95) fail(`bez spojenia je v chate ${left} správ z ${online}, ktoré som videl`);
}
