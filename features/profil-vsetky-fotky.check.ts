import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, openChat }: Weft) {
  // Tomáš is merged from Messenger and WhatsApp, with another picture on each (tests/fixtures AVATARS).
  await openChat('Tomáš Hruška');
  await page.click('.chead .av');
  await until(page, () => !!document.querySelector('.profile .prof-head'), 'klik na fotku v chate neotvorí profil');
  await until(page, () => document.querySelectorAll('.prof-pics .prof-pic img.av').length === 2, 'profil zlúčeného Tomáša neukáže obe jeho profilovky');
  const nets = await page.$$eval('.prof-pics .prof-pic .badge', (els) => els.map((e) => (e as HTMLImageElement).alt).sort().join(','));
  if (nets !== 'Messenger,WhatsApp') fail(`pri profilovkách nie sú značky sietí Messenger a WhatsApp („${nets}“)`);
  await page.click('.prof-pics .prof-pic:nth-child(2)');
  await until(page, () => !!document.querySelector('.prof-big img'), 'klik na profilovku ju neukáže veľkú');
  await page.click('.prof-big');
  await until(page, () => !document.querySelector('.prof-big'), 'klik na veľkú profilovku ju nezavrie');
  const text = await page.$eval('.profile', (e) => (e as HTMLElement).innerText);
  for (const empty of ['Nemá text', 'Žiadne.', 'len meno a fotka']) if (text.includes(empty)) fail(`v profile je prázdny riadok „${empty}“`);
}
