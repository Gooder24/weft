import { fail, until, type Weft } from './weft.ts';

const auth = () => ({ 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('ep_token')}` });
const shown = () => document.querySelectorAll('[data-scroll=chat] [data-event]').length;

export default async function ({ page, key, openChat }: Weft) {
  await openChat('Marek');
  // The reading window ends (as in okno-bez-vynimiek): what Marek answers waits.
  await page.evaluate(`(async () => {
    const end = Date.now() - 500;
    await fetch('/_matrix/client/v3/user/me/account_data/sk.karchi.window', { method: 'PUT', headers: (${auth.toString()})(),
      body: JSON.stringify({ day: new Date().toLocaleDateString('sv'), start: end - 500, end, used: 1, count: 3, minutes: 10 }) });
  })()`);
  await until(page, () => !document.querySelector('.sidehead .reveal.on'), 'okno na čítanie neskončilo');
  await page.type('.ccompose textarea', 'Kedy budeš doma?');
  await page.keyboard.press('Enter');
  await until(page, () => !!document.querySelector('.held'), 'Marekova odpoveď nečaká na okno', 10000);
  const before = await page.evaluate(shown);

  // The list: Kým odpíšem first, then the short times.
  const openMenu = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.held button')].find((x) => x.innerText.includes('na chvíľu'))?.click());
  await openMenu();
  await until(page, () => !!document.querySelector('[data-root="__overlay"] .res'), 'ponuka „na chvíľu“ sa neotvorila');
  const rows = (await page.$$eval('[data-root="__overlay"] .res b', (els) => els.map((e) => (e as HTMLElement).innerText.trim())));
  const want = ['Kým odpíšem', 'Na 5 min', 'Na 10 min', 'Na 15 min', 'Na 30 min', 'Na 1 h', 'Vlastný čas'];
  if (rows.join('|') !== want.join('|')) fail(`ponuka je „${rows.join(', ')}“, nie „${want.join(', ')}“`);
  await page.screenshot({ path: 'features/out/na-chvilu-kym-odpisem-ponuka.png' });
  await key('1');
  await until(page, () => !document.querySelector('.held'), 'po „Kým odpíšem“ odpoveď stále čaká');
  if ((await page.evaluate(shown)) <= before) fail('po „Kým odpíšem“ sa Marekova odpoveď neukázala');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidesec')].find((e) => e.innerText.includes('Na chvíľu') && !e.classList.contains('open'))?.click());
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.sidechat')].some((e) => e.innerText.includes('Marek') && e.innerText.includes('kým odpíšeš')),
    'v sekcii Na chvíľu nie je Marek s „kým odpíšeš“');
  await page.screenshot({ path: 'features/out/na-chvilu-kym-odpisem-panel.png' });

  // His reply ends it: Marek leaves the section and his next answer waits again.
  await page.type('.ccompose textarea', 'Dobre, vďaka');
  await page.keyboard.press('Enter');
  await until(page, () => ![...document.querySelectorAll<HTMLElement>('.sidechat')].some((e) => e.innerText.includes('Marek')), 'po odpovedi ostal Marek v sekcii Na chvíľu');
  await until(page, () => !!document.querySelector('.held'), 'po odpovedi sa Marekova ďalšia správa ukázala mimo okna', 10000);

  // „Na 1 h“, another chat open, Marek writes: an unread row of the inbox, not hidden in the section.
  await openMenu();
  await until(page, () => !!document.querySelector('[data-root="__overlay"] .res'), 'ponuka „na chvíľu“ sa druhý raz neotvorila');
  await key('6');
  await until(page, () => !document.querySelector('.held'), 'po „Na 1 h“ odpoveď stále čaká');
  const room = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidechat')].find((e) => e.innerText.includes('Marek'))?.dataset.key?.replace(/^sec:/, ''));
  if (!room) fail('po „Na 1 h“ nie je Marek v sekcii Na chvíľu');
  await openChat('Lucia');
  // Karchi's message from another device (Marek answers it); the 1 h mark does not end with it.
  await page.evaluate(`(async () => {
    await fetch('/_matrix/client/v3/rooms/${encodeURIComponent(room!)}/send/m.room.message/kym-odpisem-' + Date.now(), { method: 'PUT', headers: (${auth.toString()})(),
      body: JSON.stringify({ msgtype: 'm.text', body: 'A ešte jedna vec' }) });
  })()`);
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.side .item')].some((e) => e.innerText.includes('Marek') && e.classList.contains('unread')),
    'Marekova nová správa nie je neprečítaný riadok v inboxe', 12000);
  if (await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidechat')].some((e) => e.innerText.includes('Marek')))) fail('Marek ostal aj v sekcii Na chvíľu');
  await page.screenshot({ path: 'features/out/na-chvilu-kym-odpisem-inbox.png' });

  // The way back for later checks: Marek's menu → „Ukázať na chvíľu…“ → „Skončiť teraz“.
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.side .item')].find((e) => e.innerText.includes('Marek'))!
    .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 120, clientY: 140 })));
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.mi')].some((e) => e.innerText.includes('na chvíľu')), 'menu Mareka nemá Ukázať na chvíľu');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.mi')].find((e) => e.innerText.includes('na chvíľu'))!.click());
  await until(page, () => [...document.querySelectorAll<HTMLElement>('[data-root="__overlay"] .res')].some((e) => e.innerText.includes('Skončiť teraz')), 'ponuka nemá Skončiť teraz');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-root="__overlay"] .res')].find((e) => e.innerText.includes('Skončiť teraz'))!.click());
}
