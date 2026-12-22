import { boxOf, fail, until, type Weft } from './weft.ts';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGNwyzuBFTEMLQkA/mRfATt6QYoAAAAASUVORK5CYII=';

export default async function ({ page, openChat }: Weft) {
  await openChat('Marek Bielik');
  await page.click('.chead .av');
  await until(page, () => !!document.querySelector('.profile [data-key=look]'), 'profil nemá časť Vzhľad');
  const seg = (group: string, label: string) => page.evaluate((g, l) => {
    const b = [...document.querySelectorAll<HTMLButtonElement>(`.profile [data-key=look] [aria-label="${g}"] button`)].find((x) => x.innerText.trim() === l);
    b?.click();
    return !!b;
  }, group, label);
  // Found and focused in one step: a redraw between the two (`$eval` makes two) would leave the keys nowhere.
  const intoCode = () => page.evaluate(() => { const e = document.querySelector<HTMLInputElement>('.lookhex')!; e.focus(); e.select(); });
  const chat = () => page.evaluate(() => {
    const box = document.querySelector<HTMLElement>('[data-scroll=chat]')!;
    const bubble = [...box.querySelectorAll<HTMLElement>('.msg:not(.mine) .bubble')].at(-1)!;
    const b = getComputedStyle(bubble);
    return { cls: box.className, bg: getComputedStyle(box).backgroundImage + getComputedStyle(box).backgroundColor, outline: b.outlineColor, radius: b.borderTopLeftRadius, shape: b.getPropertyValue('corner-top-left-shape') };
  });

  // Colour: Vlastná, then a code.
  if (!(await seg('Farba', 'Vlastná'))) fail('pri Farbe nie je Vlastná');
  await until(page, () => !!document.querySelector('.lookcolor'), 'Vlastná farba neukáže výber farby');
  for (const way of ['Paleta', 'Posúvače', 'Kód', 'Kruh']) if (!(await seg('Ako vybrať farbu', way))) fail(`výber farby nemá spôsob ${way}`);
  if (!(await page.$('.lookwheel'))) fail('Kruh neukáže farebný kruh');
  await seg('Ako vybrať farbu', 'Posúvače');
  await until(page, () => document.querySelectorAll('.lookcolor input[type=range]').length === 3, 'Posúvače nie sú tri (odtieň, sýtosť, svetlosť)');
  await seg('Ako vybrať farbu', 'Kód');
  await until(page, () => !!document.querySelector('.lookhex'), 'Kód nemá pole na #hex');
  if (!(await page.$('.looksys input[type=color]'))) fail('chýba systémový výber farby');
  await intoCode();
  await page.keyboard.type('#ff00aa');
  await page.keyboard.press('Enter');
  await until(page, () => !!document.querySelector('[data-scroll=chat].tinted.look-hff00aa'), 'chat nie je podfarbený vlastnou farbou #ff00aa');
  { const c = await chat(); if (c.outline !== 'rgb(255, 0, 170)') fail(`jeho bublina nemá okraj vlastnej farby (${c.outline})`); }

  // Dragged by the mouse: the wheel and a slider keep the drag and save where it was let go.
  const cls = () => page.$eval('[data-scroll=chat]', (e) => e.className.match(/look-h\w+/)?.[0] || '');
  const drag = async (sel: string, from: [number, number], to: [number, number]) => {
    const b = await boxOf(page, sel);
    await page.mouse.move(b.x + b.width * from[0], b.y + b.height * from[1]);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(b.x + b.width * (from[0] + (to[0] - from[0]) * i / 8), b.y + b.height * (from[1] + (to[1] - from[1]) * i / 8));
    await page.mouse.up();
  };
  await seg('Ako vybrať farbu', 'Kruh');
  await until(page, () => !!document.querySelector('.lookwheel'), 'Kruh neukáže farebný kruh');
  await drag('.lookwheel', [0.5, 0.5], [0.85, 0.5]);
  await until(page, () => !/look-hff00aa/.test(document.querySelector('[data-scroll=chat]')!.className), 'ťahanie po kruhu nezmenilo farbu');
  const afterWheel = await cls();
  await seg('Ako vybrať farbu', 'Posúvače');
  await until(page, () => document.querySelectorAll('.lookcolor input[type=range]').length === 3, 'Posúvače sa neukážu');
  await drag('.lookcolor [data-key="Svetlosť"] input', [0.9, 0.5], [0.3, 0.5]);
  await until(page, () => !!document.querySelector('[data-scroll=chat]')!.className.match(/look-h\w+/), 'po ťahaní posúvača chat nemá vlastnú farbu');
  if ((await cls()) === afterWheel) fail('ťahanie posúvača Svetlosť farbu nezmenilo (ťah sa prerušil)');
  await seg('Ako vybrať farbu', 'Kód');
  await until(page, () => !!document.querySelector('.lookhex'), 'Kód sa neukáže');
  await intoCode();
  // Halfway through the code a sync brings the look back, as after a save on another device: what is typed stays.
  await page.keyboard.type('#ff0');
  await page.evaluate(async () => {
    const at = `/_matrix/client/v3/user/${encodeURIComponent(localStorage.getItem('ep_user')!)}/account_data/sk.karchi.people.look`;
    const headers = { Authorization: `Bearer ${localStorage.getItem('ep_token')}` };
    const look = await (await fetch(at, { headers })).text();
    const r = await fetch(at, { method: 'PUT', headers, body: look });
    if (!r.ok) throw new Error(`account data: ${r.status}`);
  });
  await Bun.sleep(1000);
  await page.keyboard.type('0aa');
  await page.keyboard.press('Enter');
  await until(page, () => /look-hff00aa/.test(document.querySelector('[data-scroll=chat]')!.className), 'kód #ff00aa sa znova nepoužil');

  // Shape: Vlastný → Osemuholník, then the corners.
  if (!(await seg('Tvar správ', 'Vlastný'))) fail('pri Tvare správ nie je Vlastný');
  await until(page, () => !!document.querySelector('.profile [aria-label="Tvar"]'), 'Vlastný tvar neukáže tvary');
  if (!(await seg('Tvar', 'Osemuholník'))) fail('medzi tvarmi nie je Osemuholník');
  await until(page, () => /look-s3/.test([...document.querySelectorAll('[data-scroll=chat] .msg:not(.mine)')].at(-1)!.className), 'bubliny nedostali tvar osemuholníka');
  { const c = await chat(); if (c.shape && !['bevel', 'superellipse(0)'].includes(c.shape)) fail(`osemuholník nemá zrezané rohy (${c.shape})`); }
  await drag('[data-key=radius] input', [0.4, 0.5], [1, 0.5]);
  await until(page, () => getComputedStyle([...document.querySelectorAll('[data-scroll=chat] .msg:not(.mine) .bubble')].at(-1)!).borderTopLeftRadius === '20px', 'ťahanie posúvača Rohy nezmení rohy bublín');
  { const c = await chat(); if (c.shape && !['bevel', 'superellipse(0)'].includes(c.shape)) fail(`osemuholník po posunutí Rohov stratil zrezané rohy (${c.shape})`); }

  // Background: a pattern, a colour, a photo.
  if (!(await seg('Pozadie chatu', 'Vzor'))) fail('pri Pozadí chatu nie je Vzor');
  await until(page, () => document.querySelectorAll('.lookpat').length >= 6, 'Vzor neukáže vzory');
  await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>('.lookpat')].find((b) => b.innerText.includes('Prúžky'))!.click());
  await until(page, () => /lookbg-p2/.test(document.querySelector('[data-scroll=chat]')!.className) && /repeating-linear-gradient/.test(getComputedStyle(document.querySelector('[data-scroll=chat]')!).backgroundImage), 'za správami nie sú prúžky');
  await seg('Pozadie chatu', 'Farba');
  await until(page, () => /lookbg-c/.test(document.querySelector('[data-scroll=chat]')!.className), 'pozadie chatu nedostalo farbu');
  await seg('Pozadie chatu', 'Fotka');
  const input = await page.$('.lookphoto input[type=file]');
  if (!input) fail('Fotka nemá výber súboru');
  await page.evaluate(async (b64) => {
    const file = new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'pozadie.png', { type: 'image/png' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const i = document.querySelector<HTMLInputElement>('.lookphoto input[type=file]')!;
    i.files = dt.files;
    i.dispatchEvent(new Event('change', { bubbles: true }));
  }, PNG);
  await until(page, () => /url\("blob:/.test(getComputedStyle(document.querySelector('[data-scroll=chat]')!).backgroundImage), 'fotka nie je za správami');
  if (!(await page.$('.lookprev.lookbg'))) fail('náhľad v profile neukazuje pozadie');

  // It stays after a reload.
  await page.reload();
  await until(page, () => /look-hff00aa/.test(document.querySelector('[data-scroll=chat]')?.className || '') && /url\("blob:/.test(getComputedStyle(document.querySelector('[data-scroll=chat]')!).backgroundImage), 'po obnovení stránky vlastný vzhľad zmizol', 15000);

  // Everything back to automatic.
  if (!(await page.$('.profile [data-key=look]'))) { await page.click('.chead .av'); await until(page, () => !!document.querySelector('.profile [data-key=look]'), 'profil sa znova neotvorí'); }
  await seg('Farba', 'Automaticky');
  await seg('Tvar správ', 'Automaticky');
  await seg('Pozadie chatu', 'Automaticky');
  await until(page, () => !/look-h|lookbg/.test(document.querySelector('[data-scroll=chat]')!.className), 'Automaticky nevráti chat do pôvodného vzhľadu');

  // In a group under „Farba“ a person with a shape of his own still gets a colour no one else there has.
  await page.keyboard.press('Escape');
  await until(page, () => !document.querySelector('.profile'), 'Esc nezavrie profil');
  await openChat('Tomáš Hruška');
  await page.click('.chead .av');
  await until(page, () => document.querySelector('.profile h2')?.textContent === 'Tomáš Hruška' && !!document.querySelector('.profile [data-key=look]'), 'Tomášov profil sa neotvorí');
  await seg('Tvar správ', 'Vlastný');
  await until(page, () => !!document.querySelector('.profile [aria-label="Tvar"]'), 'Vlastný tvar neukáže tvary');
  await seg('Tvar', 'Osemuholník');
  await until(page, () => !!document.querySelector('[data-key=radius] input'), 'pri osemuholníku nie sú Rohy');
  await drag('[data-key=radius] input', [0.4, 0.5], [0.9, 0.5]);
  await page.keyboard.press('Escape');
  await page.evaluate(async () => {
    const url = `/_matrix/client/v3/user/me/account_data/sk.karchi.people.look`;
    const auth = { authorization: `Bearer ${localStorage.getItem('ep_token')}` };
    // the profile's picks reach the server first (they go out as they are made)
    let now: { people?: Record<string, { shape?: number; radius?: number }> } = {};
    for (let i = 0; i < 50; i++) {
      now = await (await fetch(url, { headers: auth })).json();
      if (Object.values(now.people || {}).some((p) => p.shape === 3 && p.radius != null)) break;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    await fetch(url, { method: 'PUT', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ ...now, mode: 'color' }) });
  });
  await openChat('Výlet na Kriváň');
  await until(page, () => !!document.querySelector('[data-scroll=chat] .msg[class*="look-s3r"]'), 'v skupine Tomášove správy nemajú jeho osemuholník').catch(async (e) => {
    const data = await page.evaluate(async () => (await fetch('/_matrix/client/v3/user/me/account_data/sk.karchi.people.look', { headers: { authorization: `Bearer ${localStorage.getItem('ep_token')}` } })).text());
    throw new Error(`${e.message} ${JSON.stringify(await page.$$eval('[data-scroll=chat] .msg:not(.mine)', (els) => els.map((m) => `${m.querySelector('.mname')?.textContent}:${m.className}`)))} ${data}`);
  });
  const colours = await page.evaluate(() => {
    const by = new Map<string, string>();
    for (const m of document.querySelectorAll('[data-scroll=chat] .msg:not(.mine)')) {
      const who = m.querySelector('.mname')?.textContent?.trim();
      const c = m.className.match(/look-c\d/)?.[0];
      if (who && c) by.set(who, c);
    }
    return [...by];
  });
  if (colours.length < 3) fail(`v skupine nemajú traja ľudia farbu (${JSON.stringify(colours)})`);
  if (new Set(colours.map(([, c]) => c)).size !== colours.length) fail(`v skupine majú dvaja rovnakú farbu, hoci voľné sú (${JSON.stringify(colours)})`);
}
