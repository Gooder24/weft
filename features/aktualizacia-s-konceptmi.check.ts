import { fail, until, type Weft } from './weft.ts';

// Two releases, one after the other; the pretend server answers /releases/<any id>/ with the same client
const IDS = ['a1b2c3d4e5f60718293a', 'b1b2c3d4e5f60718293a'] as const;
const box = () => (document.querySelector('.ccompose textarea') as HTMLTextAreaElement | null)?.value ?? '';

export default async function ({ page, key, openChat }: Weft) {
  const said: string[] = [];
  page.on('dialog', (d) => { said.push(d.message()); void d.accept(); });
  // A newer release is out: what /release.json would say.
  await page.evaluateOnNewDocument((ids) => {
    const id = location.pathname.includes(ids[0]) ? ids[1] : ids[0];
    const real = window.fetch;
    window.fetch = ((u: RequestInfo | URL, o?: RequestInit) => (String(u) === '/release.json' ? Promise.resolve(new Response(JSON.stringify({ id }))) : real(u, o))) as typeof fetch;
  }, IDS);
  await page.reload();
  await until(page, () => !!document.querySelector('.update-app'), 'pri novej verzii nie je tlačidlo „Aktualizovať Weft“', 20000);
  const type = (text: string) => page.type('.ccompose textarea', text);
  const update = async (id: string) => {
    await page.evaluate(() => { (window as unknown as { old: boolean }).old = true; });
    await page.click('.update-app');
    await page.waitForFunction(() => !(window as unknown as { old?: boolean }).old && !!document.querySelector('.side .item'), { timeout: 15000 })
      .catch(() => fail(`Weft sa neaktualizoval${said.length ? `, povedal: „${said.at(-1)}“` : ''}`));
    if (!page.url().includes(`/releases/${id}/`)) fail(`po aktualizácii nebeží nová verzia: ${page.url()}`);
    if (said.length) fail(`pri aktualizácii vyskočila hláška: „${said[0]}“`);
  };

  const openMail = async () => {
    await key('Control+J');
    await page.waitForSelector('input[data-root="__overlay"], [data-root="__overlay"] input');
    await page.keyboard.type('Nový mail');
    await until(page, () => [...document.querySelectorAll('button')].some((e) => e.innerText.trim() === 'Nový mail'), 'Ctrl+J nepozná Nový mail');
    await key('Enter');
  };

  const addPhoto = () => page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = c.height = 40;
    c.getContext('2d')!.fillRect(0, 0, 40, 40);
    const blob = await new Promise<Blob>((ok) => c.toBlob((b) => ok(b!)));
    const data = new DataTransfer(); data.items.add(new File([blob], 'fotka.png', { type: 'image/png' }));
    const input = document.querySelector<HTMLInputElement>('.ccompose input[type=file]')!;
    input.files = data.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });

  await openChat('Lucia');
  await type('koncept pre Luciu');
  await openChat('Rodina');
  await type('odložené pre rodinu');
  await key('Control+S');
  await until(page, () => !!document.querySelector('[data-root="__overlay"] .res'), 'Ctrl+S neotvorí ponuku Odložiť');
  // A window is open: the update says so and changes nothing.
  await page.evaluate(() => document.querySelector<HTMLElement>('.update-app')!.click());
  for (let i = 0; i < 50 && !said.length; i++) await new Promise((r) => setTimeout(r, 50));
  if (!said[0]?.includes('zavri otvorené okno')) fail(`pri otvorenom okne hláška nehovorí, čo zavrieť: „${said[0] ?? 'žiadna'}“`);
  said.length = 0;
  await key('0');
  await until(page, () => /Odložené\s*1/.test(document.querySelector<HTMLElement>('.sidefoot')?.innerText ?? ''), 'Rodina nie je v Odložených');
  await openMail();
  await page.waitForSelector('[data-root="mail:to"]');
  await page.type('[data-root="mail:to"]', 'niekto@example.com');
  await page.type('[data-root="mail:text"]', 'rozpísaný mail');
  await page.evaluate(() => {
    const data = new DataTransfer(); data.items.add(new File(['zápis'], 'zapisnica.txt', { type: 'text/plain' }));
    const input = document.querySelector<HTMLInputElement>('.mailform input[type=file]')!;
    input.files = data.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });

  await openChat('Marek');
  await key('Control+R');
  await until(page, () => !!document.querySelector('.ccompose .replybar'), 'Ctrl+R nezačne odpoveď');
  await type('odpoveď Marekovi');
  for (let i = 0; i < 8; i++) await key('ArrowLeft'); // the caret after „odpoveď“
  await addPhoto();
  await page.waitForSelector('.ccompose .att img');
  const reply = await page.$eval('.ccompose .replybar', (e) => (e as HTMLElement).innerText);
  await page.screenshot({ path: 'features/out/aktualizacia-01-pred.png' });

  await update(IDS[0]);
  await page.waitForSelector('.ccompose textarea', { timeout: 10000 }).catch(() => fail('po aktualizácii nie je otvorený ten istý chat'));
  if ((await page.evaluate(box)) !== 'odpoveď Marekovi') fail(`text odpovede sa stratil: „${await page.evaluate(box)}“`);
  await until(page, () => (document.querySelector('.ccompose .att img') as HTMLImageElement | null)?.naturalWidth === 40, 'fotka v poli sa stratila alebo sa nedá zobraziť');
  await page.waitForFunction((was) => (document.querySelector('.ccompose .replybar') as HTMLElement | null)?.innerText === was, { timeout: 8000 }, reply).catch(() => fail('odpoveď na správu sa stratila'));
  if ((await page.evaluate(() => document.activeElement === document.querySelector('.ccompose textarea') && (document.activeElement as HTMLTextAreaElement).selectionStart)) !== 8) fail('kurzor nie je v poli tam, kde bol');
  await page.screenshot({ path: 'features/out/aktualizacia-02-po.png' });
  await openChat('Lucia');
  if ((await page.evaluate(box)) !== 'koncept pre Luciu') fail('koncept u Lucie sa stratil');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidesec')].find((e) => e.innerText.includes('Odložené') && !e.classList.contains('open'))?.click());
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.sidechat')].some((e) => e.innerText.includes('Rodina')), 'Rodina zmizla z Odložených');
  // The mail is a draft in the inbox like any chat's: its row opens it.
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidelist .item')].find((e) => e.innerText.includes('niekto@example.com'))?.click());
  await until(page, () => (document.querySelector('[data-root="mail:to"]') as HTMLInputElement | null)?.value === 'niekto@example.com'
    && (document.querySelector('[data-root="mail:text"]') as HTMLTextAreaElement | null)?.value === 'rozpísaný mail', 'rozpísaný mail sa stratil');
  await until(page, () => !!document.querySelector('.mailform .att')?.textContent?.includes('zapisnica.txt'), 'príloha mailu sa pri aktualizácii stratila');
  await page.screenshot({ path: 'features/out/aktualizacia-03-mail.png' });
  // A plain reload after it lets the file go, and says so.
  await page.reload();
  await page.waitForSelector('.side .item', { timeout: 20000 });
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidelist .item')].find((e) => e.innerText.includes('niekto@example.com'))?.click());
  await until(page, () => !!document.querySelector('.mailform')?.textContent?.includes('nezachovali, pridaj ich znova: zapisnica.txt'), 'po obnovení po aktualizácii formulár nehovorí, že príloha chýba');

  // Editing an own message goes on after the update too, and Esc gives the draft back.
  await openChat('Ema Rybárová');
  await type('beriem stan');
  await key('Enter');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('[data-scroll=chat] [data-event^="$"]')].some((e) => e.innerText.includes('beriem stan')), 'správa sa neodoslala');
  await key('Control+Z');
  await until(page, () => !!document.querySelector('.ccompose .crow.editing'), 'Ctrl+Z nezačne úpravu mojej správy');
  await key('End');
  await type(' upravené');
  const edited = await page.evaluate(box);
  await update(IDS[1]);
  await until(page, () => !!document.querySelector('.ccompose .crow.editing'), 'po aktualizácii sa úprava správy stratila');
  if ((await page.evaluate(box)) !== edited) fail('upravený text sa stratil');
  await page.screenshot({ path: 'features/out/aktualizacia-04-uprava.png' });
  await page.focus('.ccompose textarea');
  await key('Escape');
  await until(page, () => !document.querySelector('.ccompose .crow.editing'), 'Esc úpravu nezruší');
  if ((await page.evaluate(box)) !== '') fail('po zrušení úpravy ostal v poli jej text');
  // A stashed message with a photo, back in the box and the photo taken out: after the update it is not in the stash again.
  await type('so súborom');
  await addPhoto();
  await page.waitForSelector('.ccompose .att img');
  await key('Control+S');
  await until(page, () => !!document.querySelector('[data-root="__overlay"] .res'), 'Ctrl+S neotvorí ponuku Odložiť');
  await key('0');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.sidechat')].some((e) => e.innerText.includes('Ema')), 'Ema nie je v Odložených');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidechat')].find((e) => e.innerText.includes('Ema'))!.click());
  await until(page, () => !!document.querySelector('.stashrow .stashtext'), 'v chate Emy nie je odložená správa');
  await page.evaluate(() => document.querySelector<HTMLElement>('.stashrow .stashtext')!.click());
  await until(page, () => !!document.querySelector('.ccompose .att .attx'), 'odložená fotka sa nevrátila do poľa');
  await page.evaluate(() => document.querySelector<HTMLElement>('.ccompose .att .attx')!.click());
  await until(page, () => !document.querySelector('.ccompose .att'), 'fotka sa nedá odobrať');
  const caret = () => page.$eval('.ccompose textarea', (e) => (e as HTMLTextAreaElement).selectionStart);
  const at = await caret();
  await update(IDS[0]);
  await until(page, () => (document.querySelector('.ccompose textarea') as HTMLTextAreaElement | null)?.value === 'so súborom', 'text odloženej správy sa stratil');
  await new Promise((r) => setTimeout(r, 500)); // the stash is drawn with the first sync
  if (await page.$('.stashrow')) fail('odložená správa vybratá do poľa je po aktualizácii v Odložených znova');
  await page.focus('.ccompose textarea');
  if ((await caret()) !== at) fail(`kurzor bol na ${at}, po aktualizácii je na ${await caret()}`);
  await key('Control+A');
  await key('Backspace');
  await until(page, () => (document.querySelector('.ccompose textarea') as HTMLTextAreaElement).value === '', 'text sa nedá zmazať');
  // An event being written in the calendar: the note names it, and it stays.
  await key('Control+D');
  await until(page, () => [...document.querySelectorAll('button')].some((e) => e.innerText.trim() === '+ Nová'), 'kalendár nemá + Nová');
  await page.evaluate(() => [...document.querySelectorAll('button')].find((e) => e.innerText.trim() === '+ Nová')!.click());
  await page.evaluate(() => document.querySelector<HTMLElement>('.update-app')!.click());
  for (let i = 0; i < 50 && !said.length; i++) await new Promise((r) => setTimeout(r, 50));
  if (!said[0]?.includes('rozpísanú udalosť')) fail(`pri rozpísanej udalosti hláška nehovorí o nej: „${said[0] ?? 'žiadna'}“`);
  said.length = 0;
  await key('Escape');
  // The way back for the run's later checks: the stash of the shared server is emptied.
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidechat')].find((e) => e.innerText.includes('Rodina'))!.click());
  await page.waitForSelector('.stashrow .stashdrop').catch(() => fail('odložená správa v Rodine sa stratila'));
  await page.evaluate(() => document.querySelector<HTMLElement>('.stashrow .stashdrop')!.click());
  await until(page, () => !document.querySelector('.stashrow'), 'odložená správa sa nezmazala');
  await until(page, () => !document.querySelector('.sidechat'), 'Rodina sa nevrátila do inboxu');
  const left = () => page.evaluate(async () => {
    const get = (key: string) => fetch(`/_matrix/client/v3/user/me/account_data/${key}`, { headers: { authorization: `Bearer ${localStorage.getItem('ep_token')}` } }).then((r) => r.text());
    return /odložené pre rodinu|so súborom/.test(await get('sk.karchi.stash')) || (await get('sk.karchi.inbox')).includes('"remind":8');
  });
  for (let i = 0; await left(); i++) { if (i > 80) fail('vrátenie Rodiny sa nezapísalo na server'); await new Promise((r) => setTimeout(r, 100)); }
  if (said.length) fail(`vyskočila hláška: „${said[0]}“`);
}
