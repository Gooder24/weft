import { clickText, fail, until, type Weft } from './weft.ts';
import { shot, toggle } from './labs.ts';
import { cleanLink, thingOf } from '../app/src/things.ts';

export default async function (w: Weft) {
  const { page, key, texts, base } = w;
  if (cleanLink('https://www.instagram.com/reel/A/?igsh=x') !== 'https://www.instagram.com/reel/A/' || cleanLink('https://youtu.be/a?si=x&t=5') !== 'https://youtu.be/a?t=5' ||
    thingOf({ msgtype: 'm.text' }, '  ') || thingOf({ msgtype: 'm.location' }, 'geo') || thingOf({ msgtype: 'm.text' }, 'pozri https://example.com/a')?.own !== 'pozri') fail('Zle prečítaná vec z chatu');
  const sends: string[] = [], asked: string[] = [], older: string[] = [];
  page.on('request', (req) => { if (req.url().includes('/send/')) sends.push(req.url()); if (req.url().includes('/_things/')) asked.push(req.postData() || ''); if (/_archive\/rooms\/[^/]*ja-/.test(decodeURIComponent(req.url())) && !req.url().includes('local=1')) older.push(req.url()); });
  // The desktop shell stands in with a board of two texts: a link and what must never leave this device.
  await page.evaluateOnNewDocument(() => {
    const now = Date.now();
    const state = { me: { listening: true, port: 53318, dir: '/home/ja', lan: false, tailnet: true }, devices: [], ask: null, items: [
      { id: 'odkaz', dir: 'in', at: now - 3600_000, status: 'done', device: { alias: 'Telefón' }, text: 'https://example.com/agenti-v-praxi' },
      { id: 'heslo', dir: 'in', at: now - 7200_000, status: 'done', device: { alias: 'Telefón' }, text: 'tajne-heslo-123' },
    ] };
    (window as unknown as { desktop: unknown }).desktop = { board: { call: async (op: string) => (op === 'state' || op === 'scan' ? state : null), send: async () => null, on: () => () => {} }, focus: async () => {}, callNetworks: [], followNetworks: [] };
  });
  await fetch(base + '/_demo/paged?n=3'); // the rest of the chat comes page by page, as from a real homeserver
  await fetch(base + '/_demo/things');
  await page.reload();
  await page.waitForSelector('.side .item', { timeout: 20000 });
  await toggle(w, 'things');
  if (!(await page.$('.feed-launch [data-key="lab:things"]')) || (await texts('.sidefoot')).join().includes('Moje veci')) fail('Moje veci nie sú v lište pod kalendárom, alebo ostali aj pod chatmi');
  const link = '[data-key="lab:things"]', chips = () => texts('.labs .chip'), rows = () => texts('.labs .res');
  await page.click(link);
  await until(page, () => document.querySelector('[data-key="shelf:ai"]')?.textContent === 'AI 2', 'Tému, ktorá sa ešte zisťovala, Weft sám nedoplnil');
  const have = (await chips()).join(' | ');
  if (have !== 'Všetko 9 | AI 2 | Appky a technika 1 | Firma a startup 1 | Nezaradené 1 | Poznámky 4 | Fotky a súbory 1') fail('Iné témy alebo počty: ' + have);
  const all = await rows();
  if (all.length !== 9 || all.some((s) => s.includes('staré')) || !all[0]?.includes('Nástenka') && !all[0]?.includes('example.com')) fail('Iné veci v prehľade: ' + all);
  if (older.length) fail('Prehľad si pýtal staršie správy až od siete (riziko banu): ' + older);
  await shot(w, 'labs-things-list');
  await page.click('[data-key="shelf:notes"]');
  const notes = await rows();
  if (notes.length !== 4 || !notes.some((s) => /toto si pozri cez víkend.*Appky a technika.*example\.com.*500 app screens/.test(s))) fail('Odkaz s mojimi slovami nie je v Poznámkach aj s témou: ' + notes);
  await page.click('[data-key="shelf:none"]');
  if ((await rows()).length !== 1) fail('Nezaradené neukázali len video bez popisu');
  await page.click('.labs .rlink');
  await shot(w, 'labs-things-move');
  await clickText(page, '.labs .res b', 'Učenie');
  await until(page, () => document.querySelector('[data-key="shelf:rast"]')?.textContent === 'Učenie 1', 'Presunutá vec nie je v novej téme');
  await key('Escape');
  await page.reload();
  await page.waitForSelector(link, { timeout: 20000 });
  await page.click(link);
  await until(page, () => document.querySelector('[data-key="shelf:rast"]')?.textContent === 'Učenie 1', 'Presun po obnovení zmizol');
  await page.type('.labs .cmdinput', 'investor');
  if ((await rows()).length !== 1) fail('Hľadanie nenašlo jeden príspevok');
  await page.setViewport({ width: 320, height: 568 });
  await shot(w, 'labs-things-phone');
  if (await page.$eval('.labs .chips', (x) => x.getBoundingClientRect().height) > 60) fail('Na telefóne témy zaberajú viac riadkov');
  const room = await page.$eval('.labs .res .rmeta', (x) => x.getBoundingClientRect().width);
  if (room < 150) fail(`Na mobile ostalo na názov len ${room} px`);
  await key('Escape');
  await page.click('.phonetabs button:nth-child(2)'); // on a phone the row stands on the calendar's page
  await until(page, () => { const r = document.querySelector('.feed-launch [data-key="lab:things"]')?.getBoundingClientRect(); return !!r?.width && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }, 'Na telefóne pod kalendárom nie je celé tlačidlo Moje veci');
  await shot(w, 'labs-things-phone-page');
  await page.click(link);
  await page.waitForSelector('.labs .cmdinput', { timeout: 8000 });
  await page.click('.labs .cmdinput', { count: 3 });
  await page.type('.labs .cmdinput', 'investor');
  await page.setViewport({ width: 1366, height: 768 });
  await until(page, () => /How I found my first investor/.test(document.querySelector('.labs .res b')?.textContent || ''), 'Po obnovení neprišiel názov príspevku'); // asked again after the reload
  await clickText(page, '.labs .res b', 'How I found my first investor');
  await until(page, () => !!document.querySelector('.chat .msg.mine.focus'), 'Neotvorila sa správa s príspevkom');
  await key('Control+j'); // an open chat covers the calendar and its row
  await page.keyboard.type('moje veci');
  await key('Enter');
  await page.waitForSelector('.labs [data-key="shelf:ai"]', { timeout: 8000 });
  await page.click('[data-key="shelf:ai"]');
  await page.click('.labs .res');
  await until(page, () => !!document.querySelector('.board-item[data-key="odkaz"]'), 'Vec z nástenky neotvorila nástenku');
  if (asked.join().includes('heslo') || asked.join().includes('struny')) fail('Na server odišlo viac než odkazy: ' + asked);
  if (sends.length) fail('Prehľad niečo odoslal');
  await key('Escape');
  await toggle(w, 'things', false);
}
