import { skupina, type Ev } from './pomoc.ts';
import { fail, until, type Weft } from './weft.ts';

const LABEL = 'Pridať človeka do skupiny';

export default async function (w: Weft) {
  const { page, key, openChat, texts } = w, { get, click } = skupina(w);
  const asked: string[] = [];
  page.on('dialog', (d) => { asked.push(d.message()); void d.accept().catch(() => {}); });
  const shot = (name: string) => page.screenshot({ path: `features/out/pridat-cloveka-do-skupiny-${name}.png` });
  const members = async (room: string) => (await get<{ state: Ev[] }>(`/_demo/room?id=${encodeURIComponent(`!${room}:demo.localhost`)}`)).state.filter((e) => e.type === 'm.room.member' && e.content.membership === 'join').map((e) => String(e.content.displayname));
  const chatMenu = async () => {
    await page.click('.chead .more');
    await page.waitForSelector('.menu.ctx .mi', { timeout: 5000 }).catch(() => fail('chat nemá menu'));
  };

  // From the members list, by the name saved in the phone.
  await openChat('Rodina');
  await chatMenu();
  await click('.menu.ctx .mi', 'Členovia');
  await page.waitForSelector('.mpop .mpadd', { timeout: 5000 }).catch(() => fail(`v zozname členov nie je „${LABEL}…“`));
  await shot('01-clenovia');
  await page.click('.mpop .mpadd');
  await page.waitForSelector('.cmd.pridat .cmdinput', { timeout: 5000 }).catch(() => fail('okno na pridanie sa neotvorilo'));
  await page.type('.cmd.pridat .cmdinput', 'nikola');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.cmd.pridat .res')].some((e) => e.innerText.includes('Nikola Vážna')), 'uložený kontakt bez chatu sa v zozname nenájde');
  await shot('02-vyber');
  await key('Enter');
  await until(page, () => !!document.querySelector<HTMLElement>('.cmd.pridat')?.innerText.includes('V skupine pribudli: Nikola Vážna'), 'Weft nepovedal, že človek v skupine pribudol');
  if (!asked[0]?.includes('Nikola Vážna') || !asked[0].includes('Rodina')) fail(`pred pridaním sa Weft nespýtal: ${asked[0]}`);
  if (!(await members('rodina')).some((n) => n.startsWith('Nikola Vážna'))) fail('človek v skupine nie je');
  await shot('03-pridane');

  // Someone whose privacy says no.
  await page.type('.cmd.pridat .cmdinput', 'lea');
  await until(page, () => document.querySelector<HTMLElement>('.cmd.pridat .res')?.innerText.includes('Lea Tichá') === true, 'Lea sa v zozname nenájde');
  await key('Enter');
  await until(page, () => !!document.querySelector<HTMLElement>('.cmd.pridat .grperr')?.innerText.includes('súkromie'), 'Weft nepovedal, prečo sa človek nepridal');
  await shot('04-sukromie');
  await key('Escape');

  // Ctrl+J and the chat's menu; Messenger offers its own people only.
  await openChat('Výlet na Kriváň');
  await chatMenu();
  if (!(await texts('.menu.ctx .mi')).some((t) => t.includes(LABEL))) fail(`menu skupiny nemá „${LABEL}…“`);
  await key('Escape');
  await key('Control+j');
  await page.waitForSelector('.cmd.tools .cmdinput', { timeout: 5000 });
  await page.type('.cmd.tools .cmdinput', 'pridať človeka do');
  await until(page, () => document.querySelector<HTMLElement>('.cmd.tools .res')?.innerText.includes('Pridať človeka do skupiny') === true, `Ctrl+J nemá „${LABEL}…“`);
  await key('Enter');
  await page.waitForSelector('.cmd.pridat', { timeout: 5000 }).catch(() => fail('Ctrl+J okno neotvorí'));
  const rows = await texts('.cmd.pridat .res');
  if (!rows.length || rows.some((r) => /Nikola|Marek/.test(r))) fail(`v skupine na Messengeri ponúka iných než ľudí z Messengera: ${rows.join(' | ')}`);
  await click('.cmd.pridat .res', 'Tomáš');
  await until(page, () => !!document.querySelector<HTMLElement>('.cmd.pridat .grperr')?.innerText.includes('už sú'), 'pri človeku, ktorý v skupine už je, to Weft nepovie');
  await key('Escape');

  await openChat('Marek Bielik');
  await chatMenu();
  if ((await texts('.menu.ctx .mi')).some((t) => t.includes(LABEL))) fail('ponúka pridať človeka aj do chatu s jedným človekom');
}
