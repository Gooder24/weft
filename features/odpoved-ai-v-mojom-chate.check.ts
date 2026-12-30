import { fail, until, type Weft } from './weft.ts';
import { shot } from './labs.ts';

export default async function (w: Weft) {
  const { page, texts, base, offline } = w;
  const own = async () => { // deep in the list, which draws only the rows in sight
    await page.evaluate(() => { location.hash = '!ja-instagram:demo.localhost'; });
    await page.waitForSelector('[data-scroll=chat] [data-event]', { timeout: 10000 }).catch(() => fail('Chat so sebou sa neotvoril'));
  };
  const writes: string[] = [];
  page.on('request', (req) => { if (/\/send\/|\/_things\/advice/.test(req.url()) && req.method() !== 'GET') writes.push(req.url()); });
  const answer = async (text: string, verdict: string, say: string, nth = '') =>
    (await (await fetch(`${base}/_demo/advice?${new URLSearchParams({ text, verdict, say, nth })}`)).json()) as { id: string; asked: number };
  await fetch(base + '/_demo/things');
  // Two were answered before Weft was opened, one of them for the second link of its message.
  await answer('agenti', 'have', 'Traja agenti sa navzájom kontrolujú. To už tvoji agenti robia v rade modelov.');
  const links = await answer('navrh-appky', 'skip', 'Zbierka obrazoviek iných appiek.');
  await answer('navrh-appky', 'worth', 'Návod na ovládanie klávesnicou. Hodí sa do Partsheetu.', '2');
  await page.reload();
  await page.waitForSelector('.side .item', { timeout: 20000 });
  await own();
  await until(page, () => document.querySelectorAll('.advice').length === 3, 'Pod staršími vecami nie sú odpovede');
  const all = await texts('.advice');
  if (!all.some((s) => s.startsWith('Už máš · AI (Claude Opus 5.6)') && s.includes('Traja agenti'))) fail('Odpoveď nehovorí verdikt, že ju písala AI, alebo text: ' + all);
  const under = await page.$$eval('[data-event]', (els, id) => els.filter((e) => e.getAttribute('data-event') === id).flatMap((e) => [...e.querySelectorAll('.advice p')].map((p) => p.textContent)), links.id);
  if (under.join('|') !== 'Zbierka obrazoviek iných appiek.|Návod na ovládanie klávesnicou. Hodí sa do Partsheetu.') fail('Odpovede nie sú pri svojej správe: ' + under);
  // A new one comes by itself, under the open chat; what a page made the AI say is only words.
  await answer('struny', 'worth', 'Struny D’Addario <img src=x onerror=alert(1)> https://example.com/kup stoja 9 €. Tvoje sú z leta.');
  await until(page, () => [...document.querySelectorAll('.advice')].some((e) => e.textContent!.includes('Struny D’Addario')), 'Nová odpoveď neprišla sama');
  if (await page.$('.advice a, .advice img')) fail('Text odpovede je klikateľný alebo sa vykonal');
  await answer('IMG_0042', 'failed', 'Na fotke som nenašiel čitateľný text. Napíš k nej, čo s ňou.');
  await until(page, () => [...document.querySelectorAll('.advice.failed')].some((e) => e.textContent!.includes('Napíš k nej')), 'Chýba dôvod, prečo odpoveď nie je');
  if ((await texts('.advice.failed')).some((s) => s.includes('AI'))) fail('Dôvod sa vydáva za odpoveď AI');
  await shot(w, 'odpoved-ai-pocitac');
  await answer('IMG_0042', 'none', '');
  await until(page, () => !document.querySelector('.advice.failed'), 'Stiahnutá odpoveď ostala');
  const { asked } = await answer('nie je tam', '', '');
  if (asked > 8) fail(`Weft sa pýta na odpovede dokola (${asked}×)`);
  await page.setViewport({ width: 360, height: 740, hasTouch: true, isMobile: true });
  await until(page, () => { const e = [...document.querySelectorAll('.advice')].at(-1)?.getBoundingClientRect(); return !!e && e.left >= 0 && e.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth; }, 'Na mobile sa odpoveď nezmestí');
  await page.evaluate(() => [...document.querySelectorAll('.advice')].at(-1)!.scrollIntoView({ block: 'center' }));
  await shot(w, 'odpoved-ai-mobil');
  // Without asus the device shows the ones it has.
  await page.setViewport({ width: 1366, height: 768 });
  await Bun.sleep(16_000); // the inbox's copy on the device is written at most every 15 s
  await offline(true);
  await page.reload();
  await page.waitForSelector('.side .item', { timeout: 20000 });
  await own();
  await until(page, () => [...document.querySelectorAll('.advice')].some((e) => e.textContent!.includes('Struny D’Addario')), 'Bez siete odpovede zmizli');
  await offline(false);
  if (writes.length) fail('Odpoveď niečo odoslala: ' + writes);
}
