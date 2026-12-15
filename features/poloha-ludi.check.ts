import { fail, until, type Weft } from './weft.ts';

// The pretend server: Ema shares a live location over Matrix (MSC3489 beacons), Tomáš sent a location on WhatsApp
// three days ago, Oco started a live location the WhatsApp bridge does not carry (tests/fixtures/homeserver.ts).
const openList = async ({ page, key }: Weft) => {
  await key('Control+j');
  await page.waitForSelector('.cmd.tools [data-root="__overlay"]', { timeout: 5000 }).catch(() => fail('Ctrl+J sa neotvorí'));
  await page.type('[data-root="__overlay"]', 'poloha');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.cmd.tools .res.on')].some((e) => e.innerText.includes('Poloha ľudí')), 'Ctrl+J nemá „Poloha ľudí“');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.cmd.poloha', { timeout: 5000 }).catch(() => fail('„Poloha ľudí“ sa neotvorí'));
};
const rows = (w: Weft) => w.texts('.cmd.poloha .res');
const auth = { 'content-type': 'application/json' };
const put = (w: Weft, type: string, body: unknown) => w.page.evaluate(async (type, body, auth) => (await fetch(`/_matrix/client/v3/user/me/account_data/${type}`,
  { method: 'PUT', headers: { ...auth, authorization: `Bearer ${localStorage.getItem('ep_token')}` }, body: JSON.stringify(body) })).status, type, body, auth);

export default async function (w: Weft) {
  const { page, openChat } = w;
  await openList(w);
  await until(page, () => document.querySelectorAll('.cmd.poloha .res').length >= 3, 'v zozname nie sú Ema, Tomáš a Oco');
  const list = await rows(w);
  const ema = list.findIndex((t) => t.includes('Ema Rybárová')), tomas = list.findIndex((t) => t.includes('Tomáš Hruška')), oco = list.findIndex((t) => t.includes('Oco'));
  if (ema !== 0) fail(`živá poloha Emy (Matrix) nie je prvá: ${list.join(' | ')}`);
  if (!/Na ceste do mesta/.test(list[ema]!) || !/živá do \d/.test(list[ema]!) || !/Matrix/.test(list[ema]!) || !/pred \d+ min/.test(list[ema]!)) fail(`pri Eme nie je miesto, „živá do …“, Matrix a pred koľko minút: ${list[ema]}`);
  if (tomas < 0 || !/Chata pod Kriváňom/.test(list[tomas]!) || !/poslaná poloha · WhatsApp/.test(list[tomas]!)) fail(`pri Tomášovi nie je chata a „poslaná poloha · WhatsApp“: ${list[tomas]}`);
  if (/maps\.google|https?:/.test(list[tomas]!)) fail('pri Tomášovi je adresa mapy namiesto miesta');
  if (oco < 0 || !/Poloha je len vo WhatsAppe/.test(list[oco]!) || !/živá poloha · WhatsApp/.test(list[oco]!)) fail(`pri Ocovi nie je, že živú polohu vidno len vo WhatsAppe: ${list[oco]}`);
  if (list.filter((t) => t.includes('Tomáš Hruška')).length !== 1) fail('Tomáš (zlúčený z Messengera a WhatsAppu) je v zozname viac ráz');
  const foot = await page.$eval('.cmd.poloha', (box) => { const f = box.querySelector('.loc-foot')!.getBoundingClientRect(), b = box.getBoundingClientRect();
    return { clipped: f.bottom > b.bottom - 1, left: f.left + parseFloat(getComputedStyle(box.querySelector('.loc-foot')!).paddingLeft) - b.left }; });
  if (foot.clipped || foot.left < 4) fail(`veta pod zoznamom je orezaná alebo bez okraja (${JSON.stringify(foot)})`);
  await page.screenshot({ path: 'features/out/poloha-ludi-zoznam.png' });

  // Enter on Tomáš opens his chat at that message: a card with the place and „Otvoriť na mape“.
  await page.type('[data-root="__overlay"]', 'tomas');
  await until(page, () => document.querySelectorAll('.cmd.poloha .res').length === 1, 'hľadanie mena v zozname nenechá len Tomáša');
  await page.keyboard.press('Enter');
  await until(page, () => !document.querySelector('.cmd.poloha') && !!document.querySelector('[data-scroll=chat] .mloc'), 'Enter neotvorí chat s kartou polohy');
  const card = await page.$eval('[data-scroll=chat] .mloc', (e) => ({ text: (e as HTMLElement).innerText, href: e.querySelector<HTMLAnchorElement>('.mloc-open')?.href || '' }));
  if (!card.text.includes('Chata pod Kriváňom') || !card.text.includes('49.14211° N, 19.91234° E')) fail(`karta polohy nemá miesto a súradnice: ${card.text}`);
  if (!card.href.startsWith('https://www.openstreetmap.org/?mlat=49.14211&mlon=19.91234')) fail(`„Otvoriť na mape“ nevedie na mapu toho miesta: ${card.href}`);
  if (await page.evaluate(() => performance.getEntriesByType('resource').some((r) => /openstreetmap|tile/.test(r.name)))) fail('Weft sám načítal mapu (server máp by videl, kde ľudia sú)');
  await page.screenshot({ path: 'features/out/poloha-ludi-chat.png' });

  // His profile has the section „Poloha“.
  await page.click('.chead .av');
  await until(page, () => /Chata pod Kriváňom/.test(document.querySelector<HTMLElement>('.profile [data-key="poloha"]')?.innerText || ''), 'profil Tomáša nemá sekciu Poloha s chatou');
  await page.keyboard.press('Escape');

  // Oco's live location in Rodina: a card that says it is seen only in WhatsApp.
  await page.keyboard.press('Escape');
  await openChat('Rodina');
  await until(page, () => /Zdieľa živú polohu[\s\S]*vo WhatsAppe/.test(document.querySelector<HTMLElement>('[data-scroll=chat] .mloc.live')?.innerText || ''), 'v Rodine nie je karta „Zdieľa živú polohu … vo WhatsAppe“');

  // A location that waits for a reading window is not in the list: the window ends, Lucia sends one.
  const end = Date.now() - 500;
  if (await put(w, 'sk.karchi.window', { day: new Date().toLocaleDateString('sv'), start: end - 500, end, used: 1, count: 3, minutes: 10 }) !== 200) fail('okno sa nedalo skončiť');
  await until(page, () => !document.querySelector('.sidehead .reveal.on'), 'okno na čítanie neskončilo');
  if (!(await page.evaluate(async () => (await (await fetch('/_demo/location?chat=lucia&who=lucia&geo=geo:48.15,17.11&name=Kaviare%C5%88%20na%20rohu')).json()).sent))) fail('falošný server neposlal Luciinu polohu');
  await Bun.sleep(1500);
  await openList(w);
  if ((await rows(w)).some((t) => t.includes('Kaviareň'))) fail('poloha, ktorá čaká na okno na čítanie, je v zozname');
  await page.keyboard.press('Escape');
  const start = Date.now() - 60e3;
  await put(w, 'sk.karchi.window', { day: new Date().toLocaleDateString('sv'), start, end: start + 8 * 3600e3, used: 2, count: 3, minutes: 480 }); // later checks share this server

  // Off in Settings → Správy: the list says so; on again.
  await w.key('Control+,');
  await page.waitForSelector('.setnav [data-tab="messages"]', { timeout: 8000 }).catch(() => fail('Ctrl+, neotvorí Nastavenia'));
  await page.$eval('.setnav [data-tab="messages"]', (e) => (e as HTMLElement).click());
  const toggle = async () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.setpane .set-toggle')].find((e) => e.innerText.includes('Ukázať, kde sú ľudia'))?.querySelector('input')?.click());
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.setpane .set-toggle')].some((e) => e.innerText.includes('Ukázať, kde sú ľudia')), 'Nastavenia → Správy nemajú „Ukázať, kde sú ľudia“');
  await toggle();
  await until(page, () => !document.querySelector('.setpane .set-row .seg [aria-checked="true"]') || ![...document.querySelectorAll<HTMLElement>('.setpane .set-row')].some((e) => e.innerText.includes('Ako dlho')), 'po vypnutí ostal riadok „Ako dlho“');
  await page.keyboard.press('Escape');
  await openList(w);
  await until(page, () => /Poloha ľudí je vypnutá/.test(document.querySelector<HTMLElement>('.cmd.poloha')?.innerText || ''), 'vypnutý zoznam nepovie, že je vypnutý');
  await page.keyboard.press('Escape');
  await w.key('Control+,');
  await page.$eval('.setnav [data-tab="messages"]', (e) => (e as HTMLElement).click());
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.setpane .set-toggle')].some((e) => e.innerText.includes('Ukázať, kde sú ľudia')), 'Nastavenia sa znova neotvorili');
  await toggle();
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.setpane .set-row')].some((e) => e.innerText.includes('Ako dlho')), 'po zapnutí nie je riadok „Ako dlho“');
  await page.screenshot({ path: 'features/out/poloha-ludi-nastavenia.png' });
  await page.keyboard.press('Escape');
}
