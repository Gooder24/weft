import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, base, key, texts, openChat }: Weft) {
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
  // Her profile at the top of the chat, under her name, before any message.
  await until(page, () => !!document.querySelector('[data-scroll=chat] .cintro .cprofile'), 'na začiatku chatu nie je jej profil');
  const profile = (await texts('[data-scroll=chat] .cintro .cprofile')).join(' ');
  for (const want of ['Brno, Czechia', 'Staviam appky', 'Vzdelanie', 'Masarykova univerzita', 'Záujmy']) {
    if (!profile.includes(want)) fail(`v profile chýba „${want}“: ${profile}`);
  }
  const first = await page.$eval('[data-scroll=chat]', (el) => {
    const intro = el.querySelector('.cintro');
    const msg = el.querySelector('[data-event]');
    return !!intro && !!msg && !!(intro.compareDocumentPosition(msg) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  if (!first) fail('profil nie je nad správami');
  if ((await texts('.cnote')).some((t) => /Z mailov|Otvoriť Co-Founder/.test(t))) fail('pod chatom je stále pruh „Z mailov YC … Otvoriť Co-Founder Matching“');
  // She is written to like anyone else: the message box, Enter, the message in the chat.
  await page.waitForSelector('.ccompose textarea', { timeout: 5000 }).catch(() => fail('v jej chate nie je políčko na správu'));
  await page.type('.ccompose textarea', 'Môžeme aj v piatok?');
  await page.keyboard.press('Enter');
  await until(page, () => [...document.querySelectorAll('[data-scroll=chat] [data-event]')].some((e) => (e as HTMLElement).innerText.includes('Môžeme aj v piatok?')),
    'odoslaná správa sa v jej chate neukáže');
  // Someone who only invited him cannot be written to yet: the chat says since when, and opens their invitation.
  await page.evaluate(async (url) => { await fetch(url); }, `${base}/_demo/invite`);
  await until(page, () => [...document.querySelectorAll('.side .item')].some((e) => (e as HTMLElement).innerText.includes('Oto Kováčik')), 'pozvánka od Ota Kováčika nie je v inboxe');
  await openChat('Oto Kováčik');
  await until(page, () => !!document.querySelector('.cinvite a.primary'), 'pod chatom človeka, ktorý ma len pozval, nie je tlačidlo Prijať');
  if (await page.$('.ccompose textarea')) fail('pod neprijatou pozvánkou je políčko, z ktorého sa nedá nič poslať');
  const links = await page.$$eval('.cinvite a', (es) => es.map((e) => [(e as HTMLElement).innerText.trim(), (e as HTMLAnchorElement).href, (e as HTMLAnchorElement).target]));
  const to = (name: string) => links.find(([words]) => words === name) ?? [];
  if (!to('Prijať')[1]?.endsWith('/cofounder-matching/update-request/demo1?type=accept') || to('Prijať')[2] !== '_blank') fail(`Prijať neotvorí prijatie jeho pozvánky v prehliadači: ${links.join(' | ')}`);
  if (!to('Otvoriť pozvánku')[1]?.endsWith('/cofounder-matching/inbox?conversation=demo1')) fail(`Otvoriť pozvánku neotvorí jeho pozvánku: ${links.join(' | ')}`);
  if (!(await texts('.cinvite')).join(' ').includes('keď pozvánku prijmeš')) fail('chat nepovie, kedy sa bude dať písať');
}
