import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, key, openChat }: Weft) {
  await openChat('Marek');
  // The reading window ends (a later one than the running one, already over), as in hlavicka-zoznamu.
  const st = await page.evaluate(async () => {
    const end = Date.now() - 500;
    const r = await fetch('/_matrix/client/v3/user/me/account_data/sk.karchi.window', { method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('ep_token')}` },
      body: JSON.stringify({ day: new Date().toLocaleDateString('sv'), start: end - 500, end, used: 1, count: 3, minutes: 10 }) });
    return r.status;
  });
  if (st !== 200) fail(`okno sa nedalo skončiť (${st})`);
  await until(page, () => !document.querySelector('.sidehead .reveal.on'), 'okno na čítanie neskončilo');
  const count = () => page.evaluate(() => document.querySelectorAll('[data-scroll=chat] [data-event]').length);
  const before = await count();
  await page.type('.ccompose textarea', 'Ešte niečo k tomu káblu');
  await page.keyboard.press('Enter');
  await until(page, () => [...document.querySelectorAll('[data-scroll=chat] [data-event]')].some((e) => (e as HTMLElement).innerText.includes('Ešte niečo k tomu káblu')), 'odoslaná správa sa neukáže');
  // Marek answers about 3 s later: it must wait for the next window.
  await until(page, () => !!document.querySelector('.held'), 'Marekova odpoveď neprišla ani nečaká (chýba „Nová správa čaká“)', 10000);
  if ((await count()) !== before + 1) fail('Marekova odpoveď sa ukázala mimo okna na čítanie');
  // „Na chvíľu“ shows him at once.
  const hit = await page.evaluate(() => {
    const b = [...document.querySelectorAll<HTMLElement>('.held button')].find((x) => x.innerText.includes('na chvíľu'));
    b?.click();
    return !!b;
  });
  if (!hit) fail('pri čakajúcej správe nie je „Tento chat na chvíľu…“');
  await until(page, () => !!document.querySelector('[data-root="__overlay"] .res'), 'ponuka „na chvíľu“ sa neotvorila');
  await key('1');
  await until(page, () => !document.querySelector('.held'), 'po „na 1 h“ odpoveď stále čaká');
  if ((await count()) < before + 2) fail('po „na 1 h“ sa Marekova odpoveď neukázala');
  // „Na chvíľu 1“ at the bottom of the side panel; a click opens it.
  await until(page, () => /Na chvíľu\s*1/.test([...document.querySelectorAll<HTMLElement>('.sidesec')].map((e) => e.innerText).join(' ')), 'v bočnom paneli nie je „Na chvíľu 1“');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidesec')].find((e) => e.innerText.includes('Na chvíľu') && !e.classList.contains('open'))?.click());
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.sidesec')].some((e) => e.innerText.includes('Na chvíľu'))
    && [...document.querySelectorAll<HTMLElement>('.sidechat')].some((e) => e.innerText.includes('Marek') && /do \d/.test(e.innerText)), 'v bočnom paneli nie je sekcia Na chvíľu s Marekom a časom');
  await page.screenshot({ path: 'features/out/okno-bez-vynimiek-panel.png' });
  // Ending it early: the chat menu → „Ukázať na chvíľu…“ → „Skončiť teraz“ takes Marek out of the section.
  await page.evaluate(() => document.querySelector<HTMLElement>('.sidechat')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 120, clientY: 120 })));
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.mi')].some((e) => e.innerText.includes('na chvíľu')), 'menu chatu nemá Ukázať na chvíľu');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.mi')].find((e) => e.innerText.includes('na chvíľu'))!.click());
  await until(page, () => [...document.querySelectorAll<HTMLElement>('[data-root="__overlay"] .res')].some((e) => e.innerText.includes('Skončiť teraz')), 'ponuka nemá Skončiť teraz');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-root="__overlay"] .res')].find((e) => e.innerText.includes('Skončiť teraz'))!.click());
  await until(page, () => !document.querySelector('.sidechat'), 'Skončiť teraz nechalo Mareka v sekcii Na chvíľu');
  // Empty, it says how someone gets there.
  await until(page, () => (document.querySelector<HTMLElement>('.sidesecnote')?.innerText || '').includes('Ukázať na chvíľu'), 'prázdne Na chvíľu nepovie, ako niekoho pridať');
}
