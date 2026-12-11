import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, key, texts }: Weft) {
  await key('Control+,');
  await page.waitForSelector('.setnav [data-tab="accounts"]', { timeout: 8000 }).catch(() => fail('Ctrl+, neotvorí Nastavenia'));
  // Settings is drawn whole on each render: the click finds the tab in the page, not a handle a render may have replaced.
  await page.$eval('.setnav [data-tab="accounts"]', (e) => (e as HTMLElement).click());
  await until(page, () => /Posledný mail|prihlásiť/.test((document.querySelector('[data-key="connector:cofounder"]') as HTMLElement | null)?.innerText ?? ''),
    'v Nastaveniach → Účty nie je Co-Founder Matching s tým, kedy prišiel posledný mail');
  const row = (await texts('[data-key="connector:cofounder"]')).join(' ');
  if (!/Chatov: \d+/.test(row)) fail(`riadok Co-Founder Matching nepovie, koľko má chatov: ${row}`);
  await key('Escape');
  await key('Control+k');
  await page.waitForSelector('.cmdinput', { timeout: 5000 }).catch(() => fail('Ctrl+K neotvorí hľadanie'));
  await page.type('.cmdinput', 'Nina Horv');
  await until(page, () => (document.querySelector('.cmd') as HTMLElement | null)?.innerText.includes('Nina Horváthová') ?? false, 'Ctrl+K nenájde chat Nina Horváthová');
  await key('Enter');
  await page.waitForSelector('[data-scroll=chat] [data-event]', { timeout: 10000 }).catch(() => fail('chat Nina Horváthová sa neotvoril so správami'));
  const chat = (await texts('[data-scroll=chat]')).join(' ');
  if (!chat.includes('Zajtra o 19:00') || !chat.includes('zajtra večer?')) fail(`v chate nie sú jej správy aj moja odpoveď: ${chat.slice(0, 300)}`);
  const note = (await texts('.cnote')).join(' ');
  if (!note.includes('Otvoriť Co-Founder Matching')) fail(`pod chatom nie je „Otvoriť Co-Founder Matching“: ${note}`);
}
