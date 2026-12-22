import type { Page } from 'puppeteer-core';
import { clickText, fail, until, type Weft } from './weft.ts';

type Op = { op: string; id?: string; calendar?: string; answer?: string; event?: Record<string, unknown> };

export default async function ({ page, base, key }: Weft) {
  const ops = (query = '') => page.evaluate(async (u) => await (await fetch(u)).json() as Op[], `${base}/_demo/mscal${query}`);
  const last = async () => (await ops()).at(-1);
  const drawn = (title: string, there = true) => page.waitForFunction((t, on) => [...document.querySelectorAll<HTMLElement>('.calev')].some((e) => e.innerText.includes(t)) === on, { timeout: 8000 }, title, there)
    .catch(() => fail(there ? `„${title}“ z Teams kalendára nie je v kalendári` : `„${title}“ je v kalendári, hoci tam už nemá byť`));
  const open = async (title: string) => {
    await drawn(title);
    await page.evaluate((t) => [...document.querySelectorAll<HTMLElement>('.calev')].find((e) => e.innerText.includes(t))!.click(), title);
    await until(page, () => !!document.querySelector('.caldetail'), `detail „${title}“ sa neotvorí`);
    return page.$eval('.caldetail', (d) => (d as HTMLElement).innerText);
  };
  const closeDetail = () => page.click('.caldetail-close');
  const closed = (what: string) => until(page, () => !document.querySelector('.caledit'), what);

  // What is there: his series, an invitation that waits, a colleague's calendar he only reads.
  const porada = await open('Porada tímu');
  for (const s of ['Pripojiť sa', 'Vargová (príde)', 'Súčasť série', 'Teams kalendár']) if (!porada.includes(s)) fail(`detail porady nemá „${s}“`);
  await closeDetail();
  const jana = await open('Školenie Jany');
  if (!jana.includes('len čítať') || jana.includes('Upraviť')) fail('udalosť z kalendára kolegyne sa tvári, že sa dá meniť');
  await closeDetail();

  // The invitation: dashed until answered, the answer goes to Microsoft.
  if (!await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.calev.booking')].some((e) => e.innerText.includes('Kontrola projektu')))) fail('pozvánka bez odpovede nie je čiarkovaná');
  await open('Kontrola projektu');
  await clickText(page, '.caldetail button', 'Prídem');
  await until(page, () => [...document.querySelectorAll('.caldetail button.primary')].some((b) => b.textContent === 'Prídem'), 'po kliknutí na Prídem nie je odpoveď označená');
  const said = await last();
  if (said?.op !== 'answer' || said.id !== 'kontrola' || said.answer !== 'yes') fail(`odpoveď na pozvánku odišla zle: ${JSON.stringify(said)}`);
  await closeDetail();

  // A new Teams meeting with somebody invited.
  await page.click('.calnew');
  await page.waitForSelector('.caledit input[name=title]', { timeout: 5000 }).catch(() => fail('+ Nová neotvorí editor'));
  await page.type('.caledit input[name=title]', 'Demo pre klienta');
  const teams = await page.$$eval('.caledit select[aria-label="Kalendár"] option', (o) => o.map((x) => [(x as HTMLOptionElement).value, x.textContent ?? '']));
  const target = teams.find(([, name]) => name === 'Teams kalendár') ?? fail('nová udalosť sa nedá dať do Teams kalendára');
  if (teams.some(([, name]) => name!.includes('Vargová'))) fail('do kalendára kolegyne len na čítanie sa ponúka nová udalosť');
  await page.select('.caledit select[aria-label="Kalendár"]', target[0]!);
  await page.waitForSelector('[data-root=__calPeople]', { timeout: 5000 }).catch(() => fail('pri Teams kalendári sa nedá nikto pozvať'));
  await time(page, '08:00');
  await page.type('[data-root=__calPeople]', 'eva@example.org');
  await page.evaluate(() => [...document.querySelectorAll<HTMLLabelElement>('.caledit label')].find((l) => l.innerText.includes('Teams stretnutie'))!.querySelector('input')!.click());
  await clickText(page, '.caledit button', 'Uložiť a pozvať');
  await closed('Uložiť nezavrie editor');
  await drawn('Demo pre klienta');
  const made = await last();
  if (made?.op !== 'create' || made.calendar !== 'ms-own' || made.event?.attendees !== 'eva@example.org' || made.event.online !== true || !String(made.event.start).endsWith('T08:00:00') || !made.event.zone) fail(`nová udalosť odišla zle: ${JSON.stringify(made)}`);
  if (!(await open('Demo pre klienta')).includes('Pripojiť sa')) fail('nové Teams stretnutie nemá Pripojiť sa');

  // Only what changed goes to Microsoft.
  await clickText(page, '.caldetail button', 'Upraviť');
  await page.waitForSelector('.caledit input[name=title]');
  await page.focus('.caledit input[name=title]');
  await page.keyboard.press('End');
  await page.keyboard.type(' 2');
  await clickText(page, '.caledit button', 'Uložiť a dať vedieť');
  await closed('zmena sa neuložila');
  await drawn('Demo pre klienta 2');
  const changed = await last();
  if (changed?.op !== 'update' || JSON.stringify(changed.event) !== '{"title":"Demo pre klienta 2"}') fail(`zmena odišla zle: ${JSON.stringify(changed)}`);
  await open('Demo pre klienta 2');
  await clickText(page, '.caldetail button', 'Zmazať');
  await until(page, () => !!document.querySelector('.calask')?.textContent?.includes('Pozvaným príde zrušenie'), 'pri mazaní Weft nepovie, že pozvaným príde zrušenie');
  await clickText(page, '.calask button', 'Zmazať');
  await drawn('Demo pre klienta', false);

  // A series asks; a new time is this occurrence's only.
  await open('Porada tímu');
  await clickText(page, '.caldetail button', 'Upraviť');
  await page.waitForSelector('.caledit input[name=title]');
  await time(page, '10:00');
  await clickText(page, '.caledit button', 'Uložiť');
  await until(page, () => !!document.querySelector('.calask'), 'zmena v sérii sa nespýta, čoho sa týka');
  if ((await page.$eval('.calask', (e) => e.textContent ?? '')).includes('Celú sériu')) fail('nový čas sa ponúka celej sérii');
  await clickText(page, '.calask button', 'Len túto');
  await closed('zmena jednej udalosti série sa neuložila');
  const one = await last();
  if (one?.op !== 'update' || one.id !== 'porada-0' || !String(one.event?.start).endsWith('T10:00:00')) fail(`zmena série odišla zle: ${JSON.stringify(one)}`);

  // Settings → Kalendár: a calendar switched off is gone from the week; without the admin's consent it says so.
  const settings = async () => {
    await key('Control+,');
    await page.waitForSelector('.setnav [data-tab="calendar"]', { timeout: 8000 }).catch(() => fail('Ctrl+, neotvorí Nastavenia'));
    await page.$eval('.setnav [data-tab="calendar"]', (e) => (e as HTMLElement).click());
  };
  await settings();
  await page.waitForSelector('[data-focus="shown:ms:teams:demo-teams:ms-jana"]', { timeout: 8000 }).catch(() => fail('v Nastaveniach → Kalendár nie je kalendár kolegyne'));
  await page.$eval('[data-focus="shown:ms:teams:demo-teams:ms-jana"]', (e) => (e as HTMLElement).click());
  await page.keyboard.press('Escape');
  await drawn('Školenie Jany', false);
  await drawn('Porada tímu');
  await ops('?consent=0');
  await page.reload();
  await page.waitForSelector('.calnew', { timeout: 15_000 });
  await drawn('Porada tímu', false);
  await settings();
  await until(page, () => [...document.querySelectorAll('.setmain, .settings, body')].some((e) => (e as HTMLElement).innerText.includes('Kalendár čaká na súhlas správcu firmy') && (e as HTMLElement).innerText.includes('Odkaz pre správcu')), 'Nastavenia nepovedia, že kalendár čaká na súhlas správcu');
}

async function time(page: Page, hm: string) {
  await page.click('[data-root=__calTime]');
  await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control');
  await page.keyboard.type(hm);
  await page.keyboard.press('Tab');
}
