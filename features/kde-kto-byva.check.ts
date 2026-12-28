import { clickText, fail, until, type Weft } from './weft.ts';

const MAP = {
  branches: [{ id: 'skaut', name: 'Skauti', color: '#a8713f' }, { id: 'ine', name: 'Iné', color: '#888888' }],
  people: [
    { id: 'a1', name: 'Zuzana Mapová', b: ['skaut'], place: 'Bratislava?', rooms: ['archive:instagram:inbox/lucka_1234567890'], n: 40, first: '2024-01', last: '2026-12' },
    { id: 'a2', name: 'Peter Mapový', b: ['ine'], place: 'Trnava', n: 20, first: '2024-01', last: '2026-11' },
  ],
};

export default async function ({ page, key }: Weft) {
  const put = (type: string, content: unknown) => page.evaluate(async ([t, c]) => (await fetch(`/_matrix/client/v3/user/me/account_data/${t}`, {
    method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('ep_token')}` }, body: JSON.stringify(c) })).ok, [type, content] as const);
  if (!(await put('sk.karchi.friends', MAP))) fail('mapa sa na falošný server neuložila');
  // The first start on a device, with the old chats on their way for a while: the open card waits for them.
  await page.evaluate(() => fetch('/_archive/test/late', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ms: 4000 }) }));
  const cdp = await page.createCDPSession();
  await cdp.send('Storage.clearDataForOrigin', { origin: new URL(page.url()).origin, storageTypes: 'indexeddb' });
  await page.reload();
  await page.waitForSelector('.side .item', { timeout: 20000 }).catch(() => fail('inbox sa po načítaní neukázal'));
  await key('Control+m');
  await page.waitForSelector('.psearch', { timeout: 5000 }).catch(() => fail('Ctrl+M neotvorí mapu ľudí'));
  await page.keyboard.type('bratislava');
  await until(page, () => document.querySelector('.pctop .pname')?.textContent === 'Zuzana Mapová', 'hľadanie mesta neukáže kartu človeka, ktorý tam býva');
  const was = await page.$eval('.pplace', (e) => (e as HTMLInputElement).value).catch(() => fail('karta nemá pole „Býva“'));
  if (was !== 'Bratislava?') fail(`pole „Býva“ hovorí „${was}“`);
  await page.screenshot({ path: 'features/out/kde-kto-byva-karta.png' });
  await page.click('.pplace', { count: 3 });
  await page.keyboard.type('Pezinok');
  const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith('/account_data/sk.karchi.friends.edits') && !!r.request().postData()?.includes('Pezinok'), { timeout: 5000 });
  await page.keyboard.press('Enter');
  await saved.catch(() => fail('nové mesto sa po Enteri neuloží'));
  await page.click('.psearch', { count: 3 });
  await page.keyboard.type('pezinok');
  await until(page, () => document.querySelector<HTMLInputElement>('.pplace')?.value === 'Pezinok', 'mapa človeka podľa nového mesta nenájde');
  // An old chat no bridge has as a room (the pretend archive's „Lucka Nováková“) opens from the card too.
  await until(page, () => [...document.querySelectorAll('.pacts button')].some((b) => b.textContent === 'Otvoriť chat'), 'keď staré chaty dorazia, otvorená karta nedostane „Otvoriť chat“');
  await clickText(page, '.pacts button', 'Otvoriť chat');
  await until(page, () => !document.querySelector('.psearch') && !!document.querySelector('.chat .msg, .msgs .msg, .msg'), 'z karty sa starý chat, ktorý je len v archíve, neotvorí');
}
