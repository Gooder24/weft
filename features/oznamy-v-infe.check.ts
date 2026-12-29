import { clickText, fail, until, type Weft } from './weft.ts';

const NOTES = ['added Ela', 'changed the group photo', 'Reacted', 'nastavil prezývku', 'got a new badge', 'changed the theme', 'teraz v skupine'];
export default async function ({ page, base, openChat, texts }: Weft) {
  const shot = (name: string) => page.screenshot({ path: `features/out/oznamy-v-infe-${name}.png` });
  await fetch(`${base}/_demo/oldhistory`);
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.side .item')].some((e) => e.innerText.includes('Turistický oddiel')), 'nový chat sa neukázal v inboxe');
  const messages = async (words: string) => {
    await page.waitForFunction((x) => [...document.querySelectorAll<HTMLElement>('[data-scroll=chat] [data-event]')].some((e) => e.innerText.includes(x)), { timeout: 8000 }, words).catch(() => fail(`v chate nie je stará správa „${words}“`));
    const all = (await texts('[data-scroll=chat]')).join(' '), bad = NOTES.filter((n) => all.includes(n));
    if (bad.length) fail(`medzi správami je oznam: ${bad.join(', ')}`);
  };
  await openChat('Turistický oddiel');
  await messages('Zakladám nám skupinu na túry');
  await shot('01-chat');

  await page.click('.chead .more');
  await clickText(page, '.mi', 'Zmeny v chate (5)');
  await until(page, () => document.querySelectorAll('.chgpop .chg').length === 5, 'zoznam „Zmeny v chate“ nemá všetkých 5 oznamov');
  const list = await texts('.chgpop .chg');
  const want = ['Ivo Tichý got a new badge.', 'Hugo Benko nastavil prezývku pre Ivo Tichý na Ivko.', 'Ivo Tichý: Reacted 😂 to your message', 'Ela Kováčová changed the group photo.', 'Hugo Benko added Ela Kováčová and Ivo Tichý to the group.'];
  want.forEach((t, i) => { if (!list[i]?.startsWith(t) || !/\d/.test(list[i]!.slice(t.length))) fail(`${i + 1}. oznam má byť „${t}“ s dátumom, je „${list[i]}“`); });
  await shot('02-zmeny');
  await page.keyboard.press('Escape');
  await until(page, () => !document.querySelector('.chgpop'), 'Esc zoznam nezavrie');

  // The same under the group's members, by the mouse alone.
  await page.mouse.move(700, 500);
  await page.mouse.move(705, 480); // a hand's mouse moves there, it does not jump
  await page.hover('.chead .cwho');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.mpop .mprow')].some((e) => e.innerText.includes('Zmeny v chate (5)')), 'pod členmi skupiny nie sú „Zmeny v chate“');
  await shot('03-clenovia');
  await clickText(page, '.mpop .mprow', 'Zmeny v chate');
  await until(page, () => document.querySelectorAll('.chgpop .chg').length === 5, 'klik pod členmi zoznam neotvorí');
  await page.keyboard.press('Escape');

  await openChat('Hugo Benko');
  await messages('Požičiaš mi čelovku?');
  await page.click('.chead .more');
  await clickText(page, '.mi', 'Profil');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.profile .chg')].some((e) => e.innerText.includes('Hugo changed the theme to Ocean.')), 'v profile človeka nie je, že zmenil motív');
}
