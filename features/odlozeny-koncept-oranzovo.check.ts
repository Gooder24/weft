import { fail, until, type Weft } from './weft.ts';

const TEXT = 'prídem o siedmej, vezmem gitaru';

export default async function ({ page, key, openChat }: Weft) {
  await openChat('Lucia');
  await page.type('.ccompose textarea', TEXT);
  await key('Control+S');
  await until(page, () => !!document.querySelector('[data-root="__overlay"] .res'), 'Ctrl+S neotvorí ponuku Odložiť');
  await key('1');
  await until(page, () => ![...document.querySelectorAll<HTMLElement>('.side .item')].some((e) => e.innerText.includes('Lucia')), 'odložená Lucia ostala v inboxe');
  await Bun.sleep(800); // both account writes are out
  // A put-off new mail whose time is here, and Lucia's: the window's clock goes an hour on.
  const stash = (change: string) => page.evaluate(`(async () => {
    const auth = { 'content-type': 'application/json', authorization: 'Bearer ' + localStorage.getItem('ep_token') };
    const url = '/_matrix/client/v3/user/me/account_data/sk.karchi.stash';
    const s = await fetch(url, { headers: auth }).then((r) => r.json());
    ${change};
    await fetch(url, { method: 'PUT', headers: auth, body: JSON.stringify(s) });
  })()`);
  await stash(`const due = Date.now() - 1000; s.items.push({ id: 'mail-back', room: 'mail:new', body: 'posielam rozpis', at: due, pos: due, remind: due, mail: { to: 'nina@example.org', subject: 'Rozpis' } })`);
  await page.evaluate(() => { const real = Date.now.bind(Date); Date.now = () => real() + 3605e3; });
  await openChat('Marek');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.side .item')].some((e) => e.innerText.includes('Lucia')), 'Lucia sa v čase pripomienky nevrátila do inboxu');
  const orange = await page.evaluate(() => { const p = document.createElement('i'); p.style.color = 'var(--warning)'; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; });
  const row = (name: string) => page.evaluate((n) => { const e = [...document.querySelectorAll<HTMLElement>('.side .item')].find((x) => x.innerText.includes(n)); const t = e?.querySelector<HTMLElement>('.backdraft');
    return { text: t?.innerText || e?.querySelector<HTMLElement>('.prev')?.innerText || '', color: t ? getComputedStyle(t).color : '' }; }, name);
  for (const [name, text] of [['Lucia', TEXT], ['nina@example.org', 'posielam rozpis']] as const) {
    const r = await row(name);
    if (!r.text.includes(text)) fail(`riadok ${name} neukazuje, čo som chcel napísať: „${r.text}“`);
    if (r.color !== orange) fail(`text v riadku ${name} nie je oranžový: ${r.color || 'obyčajný'}`);
  }
  await page.screenshot({ path: 'features/out/odlozeny-koncept-oranzovo-inbox.png' });
  await openChat('Lucia');
  await until(page, () => !!document.querySelector('.stashrow .stashtext'), 'v otvorenom chate nie je odložený koncept');
  const open = await page.$eval('.stashrow .stashtext', (e) => ({ text: (e as HTMLElement).innerText, color: getComputedStyle(e).color, size: getComputedStyle(e).fontSize, box: getComputedStyle(document.querySelector('.ccompose textarea')!).fontSize }));
  if (open.size !== open.box) fail(`odložený text v chate má ${open.size}, pole správy ${open.box}`);
  if (!open.text.includes(TEXT) || open.color !== orange) fail(`odložený text v chate nie je oranžový: „${open.text}“ ${open.color}`);
  await page.screenshot({ path: 'features/out/odlozeny-koncept-oranzovo-chat.png' });
  // Left as it was: the run's later checks share this server.
  await page.evaluate(() => document.querySelector<HTMLElement>('.stashrow .stashdrop')!.click());
  await stash(`s.items = s.items.filter((x) => x.id !== 'mail-back')`);
  await Bun.sleep(800);
}
