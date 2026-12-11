import { fail, until, type Weft } from './weft.ts';

const LAMP = 'Pixel Lamp';
const ZBOX = 'Z 111 2222 333';

export default async function ({ page, key, texts, naozaj }: Weft) {
  if (naozaj) return real(page, texts, key);
  // Vo Feede (default): out of the inbox, on top of Feed.
  const rows = await texts('.side .item');
  if (rows.some((r) => r.includes(LAMP) || r.includes(ZBOX))) fail(`zásielka je v inboxe, hoci má byť vo Feede: ${rows.find((r) => r.includes(LAMP) || r.includes(ZBOX))}`);
  const launch = (await texts('.feed-launch')).join(' ');
  if (!launch.includes('Zásielka ťa potrebuje')) fail(`tlačidlo Feedu nepovie, že ťa zásielka potrebuje: ${launch}`);
  await key('Control+Shift+F');
  await page.waitForSelector('.shipfeed .shipcard', { timeout: 8000 }).catch(() => fail('Feed nemá hore Zásielky'));
  const cards = await texts('.shipfeed .shipcard');
  if (!cards[0]?.includes(ZBOX) || !cards[0].includes('Treba ťa: Vyzdvihni ju: Z-BOX Námestie 3, kód 482913.')) fail(`prvá karta nie je Z-BOX s tým, čo treba: ${cards[0]}`);
  const lamp = cards.find((c) => c.includes(LAMP)) ?? '';
  for (const want of ['Preclená', '70 %', 'Mešká 2 dni', 'Uviazla v stave „Preclená“, lebo po preclení ju ešte neprevzal kuriér na Slovensku.', 'LP00123456789']) {
    if (!lamp.includes(want)) fail(`karta Pixel Lamp vo Feede nemá „${want}“: ${lamp}`);
  }
  if (lamp.includes('prešiel colnicou')) fail(`karta ukazuje mail namiesto stavu: ${lamp}`);
  // Ctrl+K still finds the chat, with the card over its lines.
  await key('Control+k');
  await page.waitForSelector('.cmdinput', { timeout: 5000 }).catch(() => fail('Ctrl+K neotvorí hľadanie'));
  await page.type('.cmdinput', LAMP);
  await until(page, () => (document.querySelector('.cmd') as HTMLElement | null)?.innerText.includes('Pixel Lamp') ?? false, 'Ctrl+K nenájde zásielku Pixel Lamp');
  await key('Enter');
  await page.waitForSelector('.detail .shipcard', { timeout: 10000 }).catch(() => fail('v chate zásielky nie je karta stavu'));
  const now = (await texts('.detail .shipsteps li.now')).join(' ');
  if (now !== 'Preclená') fail(`v krokoch cesty nie je vyznačené „Preclená“, ale „${now}“`);
  // Labs → V Správach: back in the inbox with their state.
  await key('Escape');
  await key('Control+,');
  await page.waitForSelector('.setnav [data-tab="labs"]', { timeout: 5000 }).catch(() => fail('Nastavenia nemajú Labs'));
  await page.$eval('.setnav [data-tab="labs"]', (e) => (e as HTMLElement).click()); // Settings is drawn whole on each render
  await page.waitForSelector('[data-root="labs:ship:messages"]', { timeout: 5000 }).catch(() => fail('Labs nemá voľbu Zásielky v Správach'));
  await page.$eval('[data-root="labs:ship:messages"]', (e) => (e as HTMLElement).click());
  await key('Escape');
  await until(page, () => [...document.querySelectorAll('.side .item')].some((e) => (e as HTMLElement).innerText.includes('Z 111 2222 333')), 'po „V Správach“ zásielka nie je v inboxe');
  const back = await texts('.side .item');
  const lampRow = back.find((r) => r.includes(LAMP)) ?? '';
  if (!/Mešká 2 dni · Preclená/.test(lampRow)) fail(`riadok Pixel Lamp nepovie, že mešká a kde je: ${lampRow}`);
  if (!(back.find((r) => r.includes(ZBOX)) ?? '').includes('Treba ťa: Vyzdvihni ju')) fail('riadok Z-BOXu nepovie, čo treba spraviť');
  if (await page.$eval('.side .item:has(.shiplate)', (e) => e.classList.contains('unread')).catch(() => true)) fail('zásielka bez novej správy je označená ako neprečítaná');
}

/** On Karchi's own Weft, read only: his choice in Labs decides where shipments are; both show the state. */
async function real(page: Weft['page'], texts: Weft['texts'], key: Weft['key']) {
  const inFeed = await page.evaluate(() => !document.querySelector('.side .item .shipbar, .side .item .shipneed'));
  if (inFeed) {
    await key('Control+Shift+F');
    await page.waitForSelector('.shipfeed .shipcard', { timeout: 15000 }).catch(() => fail('Feed nemá hore Zásielky'));
    const card = (await texts('.shipfeed .shipcard'))[0] ?? '';
    if (!/\d{1,3} %/.test(card) || !/Od /.test(card)) fail(`karta vo Feede nemá percentá a odkedy: ${card}`);
    return;
  }
  const row = await page.$('.side .item:has(.shipbar), .side .item:has(.shipneed)');
  const line = await row!.evaluate((e) => (e.querySelector('.prev') as HTMLElement).innerText.replace(/\s+/g, ' ').trim());
  if (!/^\d{1,3} % · |^Treba ťa: |^Mešká /.test(line)) fail(`riadok zásielky neukazuje stav, ale: ${line}`);
  await row!.click();
  await page.waitForSelector('.shipcard', { timeout: 10000 }).catch(() => fail('v chate zásielky nie je karta stavu'));
}
