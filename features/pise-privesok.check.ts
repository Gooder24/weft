import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, base, openChat }: Weft) {
  // A reading window is open (another check may have ended it): outside one nobody is shown typing either.
  await page.evaluate(async () => {
    const now = Date.now();
    await fetch('/_matrix/client/v3/user/me/account_data/sk.karchi.window', { method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('ep_token')}` },
      body: JSON.stringify({ day: new Date().toLocaleDateString('sv'), start: now - 1000, end: now + 3600e3, used: 1, count: 3, minutes: 60 }) });
  });
  await until(page, () => !!document.querySelector('.sidehead .reveal.on'), 'okno na čítanie sa neotvorilo');
  await openChat('Výlet na Kriváň');
  const typing = (who: string) => page.evaluate(async (url) => (await fetch(url)).json(), `${base}/_demo/typing?chat=krivan&who=${who}`);
  // Where the messages are, to see that nothing moves while typing comes and goes.
  const spots = () => page.evaluate(() => {
    const box = document.querySelector('[data-scroll=chat]')!;
    return { top: box.scrollTop, bubbles: [...box.querySelectorAll('.msg[data-event] .bubble')].map((b) => Math.round(b.getBoundingClientRect().top)).join(',') };
  });
  if (await page.$('.cstatus')) fail('pás medzi správami a poľom na písanie tam stále je');
  // The chat still scrolls to its end and draws pictures after it opens, and an answer to another check's message
  // may still come: start once it stood still for 2 s with nobody typing.
  let before = await spots();
  for (let same = 0; same < 20;) {
    await new Promise((ok) => setTimeout(ok, 100));
    const now = await spots();
    same = now.top === before.top && now.bubbles === before.bubbles && !(await page.$('.tpend .theirs')) ? same + 1 : 0;
    before = now;
  }

  await typing('tomas_m,zuzka');
  await until(page, () => document.querySelectorAll('.tpend .theirs .faces > *').length === 2, 'keď dvaja píšu, pod chatom nie je prívesok s dvoma tvárami');
  const where = await page.evaluate(() => {
    const p = document.querySelector('.tpend .theirs')!.getBoundingClientRect();
    const chat = document.querySelector('[data-scroll=chat]')!.getBoundingClientRect();
    const last = [...document.querySelectorAll('[data-scroll=chat] .msg[data-event]')].at(-1)!.getBoundingClientRect();
    return { left: p.left - chat.left, below: p.top >= last.bottom - 1, inChat: p.bottom <= chat.bottom };
  });
  if (where.left > 40) fail('ich prívesok nie je pri ľavom okraji chatu');
  if (!where.below || !where.inChat) fail('ich prívesok nevisí pod poslednou správou v chate');
  { const now = await spots(); if (now.bubbles !== before.bubbles) fail(`keď začali písať, správy sa posunuli (${before.top}:${before.bubbles} → ${now.top}:${now.bubbles})`); }

  // The mouse on it: each full name and how long, counted when the card opens (not as the last render left it).
  await new Promise((ok) => setTimeout(ok, 2500));
  await page.hover('.tpend .theirs .tpill');
  await until(page, () => getComputedStyle(document.querySelector('.tpend .theirs .tpop')!).display !== 'none', 'myš na prívesku neukáže, kto píše');
  const card = await page.$eval('.tpend .theirs .tpop', (e) => (e as HTMLElement).innerText.replace(/\s+/g, ' '));
  if (!card.includes('Tomáš Hruška') || !card.includes('Zuzana Poláková')) fail(`karta prívesku nemá celé mená („${card}“)`);
  if (!/píše \d+ s/.test(card)) fail(`karta prívesku nepovie, ako dlho píšu („${card}“)`);
  if (/píše [01] s/.test(card)) fail(`karta prívesku ukazuje starý čas („${card}“), píšu už vyše 2 s`);
  await page.mouse.move(5, 5);

  // They stop: the pendant stays a moment (no flicker), then goes, and nothing moved.
  await typing('');
  await new Promise((ok) => setTimeout(ok, 500));
  if (!(await page.$('.tpend .theirs'))) fail('prívesok zmizol hneď po zastavení, bude blikať medzi slovami');
  await until(page, () => !document.querySelector('.tpend .theirs'), 'prívesok neodišiel, keď prestali písať', 6000);
  if ((await spots()).bubbles !== before.bubbles) fail('keď prestali písať, správy sa posunuli');

  // Karchi types: the network shows it, his pill is centred under the chat and its card says where.
  await page.focus('.ccompose textarea');
  await page.keyboard.type('ahoj');
  await until(page, () => !!document.querySelector('.tpend .mine .tpill'), 'moje písanie sa pod chatom neukáže');
  const mine = await page.evaluate(() => {
    const p = document.querySelector('.tpend .mine')!.getBoundingClientRect();
    const chat = document.querySelector('[data-scroll=chat]')!.getBoundingClientRect();
    return Math.abs(p.left + p.width / 2 - (chat.left + chat.width / 2));
  });
  if (mine > 12) fail('moje písanie nie je v strede pod chatom');
  // Their dots stay still while his hop.
  await typing('zuzka');
  await until(page, () => !!document.querySelector('.tpend .theirs'), 'keď píšeme obaja, ich prívesok sa neukáže');
  await new Promise((ok) => setTimeout(ok, 800));
  if (await page.$('.tpend .theirs .tpill[data-step]')) fail('ich bodky poskakujú spolu s mojimi');
  await typing('');
  await page.hover('.tpend .mine .tpill');
  await until(page, () => /vidno, že píšeš/.test((document.querySelector('.tpend .mine .tpop') as HTMLElement | null)?.innerText || ''), 'myš na mojej pilulke nepovie, kde moje písanie vidno');
  if ((await spots()).bubbles !== before.bubbles) fail('keď som začal písať, správy sa posunuli');
}
