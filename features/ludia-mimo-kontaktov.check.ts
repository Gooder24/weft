import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, base, key, texts }: Weft) {
  const rows = () => texts('.cmd.new .rrow');
  const shot = (name: string) => page.screenshot({ path: `features/out/ludia-mimo-kontaktov-${name}.png` });
  const asked = () => page.evaluate((b) => fetch(`${b}/_demo/profiles`).then((r) => r.json() as Promise<string[]>), base);
  const line = (user: string, parts: string[], what: string) => page.waitForFunction((u, ps) =>
    [...document.querySelectorAll<HTMLElement>('.cmd.new .rrow')].some((e) => [u, ...ps].every((p) => e.innerText.includes(p))), { timeout: 15000 }, user, parts)
    .catch(async () => fail(`${what}; v zozname je: ${(await rows()).join(' | ')}`));

  const search = async () => {
    await key('Control+n');
    await page.waitForSelector('.cmd.new .cmdinput', { timeout: 8000 }).catch(() => fail('Ctrl+N sa neotvorilo'));
    await page.keyboard.type('Jana Kováčová');
    await until(page, () => { const b = [...document.querySelectorAll<HTMLElement>('.cmd.new button')].find((e) => /mimo kontaktov/i.test(e.innerText)); b?.click(); return !!b; }, 'v Ctrl+N nie je „Hľadať mimo kontaktov“');
    await until(page, () => { const b = [...document.querySelectorAll<HTMLElement>('.cmd.new .chips .chip')].find((e) => e.innerText.trim() === 'Instagram'); b?.click(); return !!b; }, 'medzi sieťami nie je Instagram');
    await page.keyboard.press('Enter');
  };
  // Closed and opened again while Instagram still answers about the first one: the list fills all the same.
  await page.evaluate((b) => fetch(`${b}/_demo/profiles?ms=1200`), base);
  await search();
  await line('@jana.kvcv', ['zisťujem'], 'kým Instagram odpovedá, riadok to nehovorí');
  for (let i = 0; i < 4 && await page.$('.cmd.new'); i++) { await page.keyboard.press('Escape'); await Bun.sleep(100); }
  await until(page, () => !document.querySelector('.cmd.new'), 'Esc okno nezavrie');
  await search();
  await line('@jana.kvcv', ['evka.b'], 'po znovuotvorení okna sa prvý riadok nedoplní');
  await page.evaluate((b) => fetch(`${b}/_demo/profiles?ms=0`), base);
  for (const user of ['@jana.kvcv', '@kovacova_jana', '@janka.k', '@jk_foto', '@jana5', '@kovacovaj', '@jana.nikto']) await line(user, [], `pri nájdenom človeku chýba prezývka ${user}`);
  await line('@jana.kvcv', ['spoloční sledovatelia: evka.b, ivo_h +3', 'sleduje ťa'], 'pri @jana.kvcv nevidím, kto z mojich ľudí ju sleduje');
  await line('@jana.kovacova.art', ['správy prijíma len od svojich ľudí'], 'človek, ktorému Instagram správu poslať nedovolí, v zozname chýba');
  if (!await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.cmd.new .rsec')].some((e) => /napísať sa im nedá/.test(e.innerText))
    && !!document.querySelector('.cmd.new .rrow[data-key="closed:jana.kovacova.art"] a.rlink[href="https://www.instagram.com/jana.kovacova.art/"]'))) fail('pri človeku, ktorému sa nedá napísať, chýba nadpis alebo odkaz na profil');
  await line('@janka.k', ['spoloční sledovatelia: tomas.r', 'sleduješ'], 'pri @janka.k nevidím spoločného sledovateľa');
  await line('@kovacova_jana', ['žiadni spoloční sledovatelia'], 'pri @kovacova_jana nevidím, že ju nikto môj nesleduje');
  await line('@jana5', ['žiadni spoloční sledovatelia'], 'piaty človek sa nedoplnil sám');
  if (await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.cmd.new .rrow small')].some((e) => e.scrollWidth > e.clientWidth + 1))) fail('riadok o človeku je odrezaný');
  await shot('01-instagram');
  if ((await asked()).length !== 5) fail(`Weft sa sám opýtal na ${(await asked()).length} profilov, nie na päť: ${(await asked()).join(', ')}`);
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown');
  await line('@kovacovaj', ['evka.b, tomas.r'], 'šiesty človek sa nedoplní, ani keď na ňom stojím');
  await page.keyboard.press('ArrowDown');
  await line('@jana.nikto', ['teraz viac profilov neukáže'], 'keď Instagram odmietne, riadok to nepovie');
  await shot('02-odmietnuty');
  const before = (await asked()).length;
  await page.keyboard.press('ArrowDown');
  await until(page, () => !!document.querySelector('.cmd.new .rrow[data-key="closed:jana.kovacova.art"] .res.on'), 'šípka nedôjde na človeka, ktorému sa nedá napísať');
  await shot('02b-neda-sa-napisat');
  // Enter on them opens their profile (in a browser a new tab of instagram.com), not a chat.
  const tab = page.browser().waitForTarget((t) => t.url().startsWith('https://www.instagram.com/jana.kovacova.art'), { timeout: 8000 })
    .catch(() => fail('Enter na človeku, ktorému sa nedá napísať, neotvorí jeho profil'));
  await page.keyboard.press('Enter');
  await (await (await tab).page())?.close();
  if (!await page.$('.cmd.new')) fail('Enter na profil zavrel hľadanie');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowDown');
  await Bun.sleep(400);
  if ((await asked()).length !== before || new Set(await asked()).size !== before) fail(`po odmietnutí sa Weft pýta ďalej alebo dvakrát na toho istého: ${(await asked()).join(', ')}`);
  await page.keyboard.down('Shift'); await page.keyboard.press('Tab'); await page.keyboard.up('Shift');
  await page.keyboard.press('Enter');
  await line('Jana Kováčová', ['Košice · 3 spoloční priatelia'], 'na Messengeri nie je pri mene riadok od Facebooku');
  await shot('03-messenger');
  await page.setViewport({ width: 390, height: 800 });
  await until(page, () => document.documentElement.scrollWidth <= innerWidth, 'na mobile zoznam pretečie cez okraj');
  await shot('04-mobil');
}
