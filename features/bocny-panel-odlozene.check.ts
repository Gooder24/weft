import { fail, until, type Weft } from './weft.ts';

const rows = () => [...document.querySelectorAll<HTMLElement>('[data-root="__overlay"] .res')].map((e) => e.innerText.replace(/\s+/g, ' '));

export default async function ({ page, key, openChat }: Weft) {
  await openChat('Lucia');
  await page.type('.ccompose textarea', 'dopíšem to večer');
  await key('Control+S');
  await until(page, () => !!document.querySelector('[data-root="__overlay"] .res'), 'Ctrl+S neotvorí ponuku Odložiť');
  const list = await page.evaluate(rows);
  if (!list[0]?.includes('O 1 h')) fail(`prvá voľba nie je „O 1 h“ z predvolieb: ${list[0]}`);
  if (!list.some((r) => r.includes('Vlastný čas'))) fail('v ponuke chýba Vlastný čas');
  if (!list.at(-1)?.includes('Natrvalo')) fail(`posledná voľba nie je Natrvalo: ${list.at(-1)}`);
  await page.screenshot({ path: 'features/out/bocny-panel-odlozene-ponuka.png' });
  await key('1');
  await until(page, () => /Odložené\s*1/.test([...document.querySelectorAll<HTMLElement>('.sidesec')].map((e) => e.innerText).join(' ')), 'po odložení nie je v bočnom paneli „Odložené 1“');
  // Like T3's Working / Snoozed: the sections are under the list of chats, at the bottom of the side panel.
  if (!(await page.evaluate(() => { const list = document.querySelector('.side .sidelist'); const foot = document.querySelector('.side .sidefoot');
    return !!list && !!foot && list.compareDocumentPosition(foot) === Node.DOCUMENT_POSITION_FOLLOWING && foot.getBoundingClientRect().bottom > window.innerHeight - 40; })))
    fail('sekcie nie sú dole v bočnom paneli pod zoznamom chatov');
  if (await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.side .item')].some((e) => e.innerText.includes('Lucia')))) fail('odložená Lucia ostala v inboxe');
  // Ctrl+L on another chat, 0 = for good.
  await openChat('Marek');
  await key('Control+L');
  await until(page, () => !!document.querySelector('[data-root="__overlay"] .res'), 'Ctrl+L neotvorí ponuku Odložiť');
  await key('0');
  await until(page, () => /Odložené\s*2/.test([...document.querySelectorAll<HTMLElement>('.sidesec')].map((e) => e.innerText).join(' ')), 'sekcia neukazuje „Odložené 2“');
  // 12-hour clock, written as Settings → Správy → Čas writes it.
  await page.evaluate(async () => {
    const auth = { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('ep_token')}` };
    const cur = await fetch('/_matrix/client/v3/user/me/account_data/sk.karchi.snooze', { headers: auth }).then((r) => (r.ok ? r.json() : {}));
    await fetch('/_matrix/client/v3/user/me/account_data/sk.karchi.snooze', { method: 'PUT', headers: auth, body: JSON.stringify({ ...cur, timeFormat: '12-hour' }) });
  });
  const head = () => [...document.querySelectorAll<HTMLElement>('.sidesec')].find((e) => e.innerText.includes('Odložené'));
  if (await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidesec')].find((e) => e.innerText.includes('Odložené'))!.classList.contains('open'))) fail('sekcia Odložené je rozbalená sama od seba');
  await page.evaluate(`(${head.toString()})().click()`);
  await until(page, () => document.querySelectorAll('.sidechat').length === 2, 'rozbalené Odložené neukazuje dva chaty');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.sidechat')].some((e) => e.innerText.includes('Lucia') && /(AM|PM)/.test(e.innerText)), 'Lucia neukazuje čas návratu v 12 h (AM/PM)');
  if (!(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidechat')].some((e) => e.innerText.includes('Marek') && e.innerText.includes('natrvalo'))))) fail('Marek neukazuje „natrvalo“');
  await page.screenshot({ path: 'features/out/bocny-panel-odlozene-panel.png' });
  // Lucia's draft back into the box brings her back to the inbox.
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidechat')].find((e) => e.innerText.includes('Lucia'))!.click());
  await until(page, () => !!document.querySelector('.stashrow'), 'v Luciinom chate nie je odložený koncept');
  if ((await page.evaluate(() => document.querySelectorAll('.stash button').length)) > 1) fail('pri odloženom koncepte je viac tlačidiel ako ×');
  await page.click('.stashrow .stashtext');
  await until(page, () => (document.querySelector('.ccompose textarea') as HTMLTextAreaElement | null)?.value.includes('dopíšem to večer') ?? false, 'klik na koncept ho nevráti do poľa');
  await until(page, () => ![...document.querySelectorAll<HTMLElement>('.sidechat, .sidesec')].some((e) => e.innerText.includes('Lucia')), 'Lucia ostala v Odložených, hoci jej koncept je späť v poli');
  // The way back: Marek's menu → „Vrátiť do inboxu“ (the run's later checks share this server), and the 24 h clock.
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidechat')].find((e) => e.innerText.includes('Marek'))!
    .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 120, clientY: 140 })));
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.mi')].some((e) => e.innerText.includes('Vrátiť do inboxu')), 'menu odloženého chatu nemá Vrátiť do inboxu');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.mi')].find((e) => e.innerText.includes('Vrátiť do inboxu'))!.click());
  await until(page, () => !document.querySelector('.sidechat'), 'Vrátiť do inboxu nechalo Mareka v Odložených');
  await page.evaluate(async () => {
    const auth = { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('ep_token')}` };
    const cur = await fetch('/_matrix/client/v3/user/me/account_data/sk.karchi.snooze', { headers: auth }).then((r) => r.json());
    await fetch('/_matrix/client/v3/user/me/account_data/sk.karchi.snooze', { method: 'PUT', headers: auth, body: JSON.stringify({ ...cur, timeFormat: '24-hour' }) });
  });
  // Ctrl+S twice in an empty box with nothing stashed: the chat goes away at the marked (first) time, then back.
  await openChat('Rodina');
  await key('Control+S');
  await until(page, () => !!document.querySelector('[data-root="__overlay"] .res'), 'Ctrl+S v prázdnom poli neotvorí Odložiť');
  await key('Control+S');
  await until(page, () => !document.querySelector('[data-root="__overlay"] .res') && /Odložené\s*1/.test([...document.querySelectorAll<HTMLElement>('.sidesec')].map((e) => e.innerText).join(' ')),
    'druhý Ctrl+S v prázdnom poli chat neodložil');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidesec')].find((e) => e.innerText.includes('Odložené') && !e.classList.contains('open'))?.click());
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.sidechat')].some((e) => e.innerText.includes('Rodina')), 'Rodina nie je v Odložených');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidechat')].find((e) => e.innerText.includes('Rodina'))!
    .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 120, clientY: 140 })));
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.mi')].some((e) => e.innerText.includes('Vrátiť do inboxu')), 'menu Rodiny nemá Vrátiť do inboxu');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.mi')].find((e) => e.innerText.includes('Vrátiť do inboxu'))!.click());
  await until(page, () => !document.querySelector('.sidechat'), 'Vrátiť do inboxu nechalo Rodinu v Odložených');
  // Settings → Správy: his presets to change and the clock.
  await key('Control+,');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('button')].some((e) => e.innerText.trim() === 'Správy'), 'Nastavenia nemajú kartu Správy');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('button')].find((e) => e.innerText.trim() === 'Správy')!.click());
  await until(page, () => [...document.querySelectorAll<HTMLElement>('h3')].some((e) => e.innerText.trim() === 'Odložiť') && !!document.querySelector('[data-root="more:snooze-times"]'),
    'Nastavenia → Správy nemajú Odložiť');
  // The times open under their row (Settings shows the rest on purpose only).
  if ((await page.$eval('[data-root="more:snooze-times"]', (e) => e.getAttribute('aria-expanded'))) !== 'true') {
    await page.focus('[data-root="more:snooze-times"]');
    await key('Enter');
  }
  await until(page, () => document.querySelectorAll('.snzrow').length === 8, 'Odložiť sa nerozbalí na osem časov');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('h3')].find((e) => e.innerText.trim() === 'Odložiť')!.scrollIntoView({ block: 'start' }));
  await Bun.sleep(200);
  await page.screenshot({ path: 'features/out/bocny-panel-odlozene-nastavenia.png' });
}
