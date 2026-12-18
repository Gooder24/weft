import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, key, openChat, offline }: Weft) {
  const alerts: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => { alerts.push(d.message()); void d.accept(); });
  /** How many copies of `text` the pretend homeserver holds (a fresh sync, as another device would see it). */
  const onServer = (text: string) => page.evaluate(async (t) => {
    const r = await fetch('/_matrix/client/v3/sync?timeout=0', { headers: { authorization: `Bearer ${localStorage.getItem('ep_token')}` } });
    const rooms = ((await r.json()) as { rooms?: { join?: Record<string, { timeline?: { events?: { content?: { body?: string } }[] } }> } }).rooms?.join || {};
    return Object.values(rooms).flatMap((x) => x.timeline?.events || []).filter((e) => e.content?.body === t).length;
  }, text);
  const newEdu = async () => {
    await key('Control+n');
    await until(page, () => !!document.querySelector('input[data-root="__overlay"]'), 'Ctrl+N sa neotvorilo');
    await page.keyboard.type('Šimková');
    await until(page, () => [...document.querySelectorAll<HTMLElement>('.results .res')].some((e) => e.innerText.includes('Šimková')), 'Ctrl+N nenájde učiteľku Šimkovú');
    await page.keyboard.press('Enter');
    await until(page, () => !!document.querySelector('.eduto .educhip'), 'nová správa na EduPage sa neotvorila s adresátkou');
  };

  // 1. Asus does not answer: Enter, then Karchi clicks another chat and goes on.
  await newEdu();
  await offline(true);
  const first = 'Referát prinesiem v piatok';
  await page.type('.ccompose textarea', first);
  await page.keyboard.press('Enter');
  await until(page, () => document.body.innerText.includes('čaká na sieť'), 'neodoslaná správa nečaká vo vlákne s „čaká na sieť“', 40000);
  if (alerts.length) fail(`Weft ukázal okno namiesto čakania: ${alerts[0]}`);
  await page.screenshot({ path: 'features/out/edupage-sprava-caka.png' });
  // Its mark says it is on its way; the reply itself is not grey (Karchi, 2026-12-18: „šedé je blbosť“).
  const grey = await page.evaluate((t) => [...document.querySelectorAll('body *')]
    .filter((e) => e.textContent!.includes(t) && ![...e.children].some((c) => c.textContent!.includes(t)))
    .map((e) => { let o = 1; for (let x: Element | null = e; x; x = x.parentElement) o *= Number(getComputedStyle(x).opacity); return o; }), first);
  if (!grey.length || grey.some((o) => o !== 1)) fail(`čakajúca správa na EduPage je šedá (${grey}): má to povedať len znak`);
  await openChat('Výlet na Kriváň');
  await page.screenshot({ path: 'features/out/edupage-inde.png' });
  const there = await page.evaluate(() => location.hash);
  await offline(false);
  // Weft notices asus is back on its own retry (a few seconds, more on a busy machine).
  for (let i = 0; i < 120 && (await onServer(first)) < 1; i++) await Bun.sleep(500);
  if ((await onServer(first)) !== 1) fail(`správa je na serveri ${await onServer(first)}-krát, nie raz`);
  if (await page.evaluate((h) => location.hash !== h || !!document.querySelector('.eduto') || !document.querySelector('.ccompose textarea'), there))
    fail('po odoslaní ma Weft vytiahol späť do EduPage namiesto chatu, kde som');

  // 2. A reply in that thread the same way: it waits in the thread, then goes once while Karchi is elsewhere.
  const root = await page.evaluate(async (t) => {
    const r = await fetch('/_matrix/client/v3/sync?timeout=0', { headers: { authorization: `Bearer ${localStorage.getItem('ep_token')}` } });
    const rooms = ((await r.json()) as { rooms?: { join?: Record<string, { timeline?: { events?: { event_id: string; content?: { body?: string } }[] } }> } }).rooms?.join || {};
    return Object.values(rooms).flatMap((x) => x.timeline?.events || []).find((e) => e.content?.body === t)?.event_id || '';
  }, first);
  await page.evaluate((id) => { location.hash = id; }, root);
  await page.waitForSelector('.detail .compose textarea', { timeout: 10000 }).catch(() => fail('vlákno odoslanej správy sa neotvorilo s poľom na odpoveď'));
  await offline(true);
  const reply = 'Ešte pridám zdroje';
  await page.type('.detail .compose textarea', reply);
  await page.keyboard.press('Enter');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.detail .reply')].some((e) => e.innerText.includes('čaká na sieť')), 'odpoveď bez siete nečaká vo vlákne s „čaká na sieť“', 40000);
  if (alerts.length) fail(`pri odpovedi Weft ukázal okno: ${alerts[0]}`);
  await page.screenshot({ path: 'features/out/edupage-odpoved-caka.png' });
  if (await page.evaluate(() => document.querySelector<HTMLTextAreaElement>('.detail .compose textarea')?.value || '')) fail('odpoveď sa vrátila do poľa namiesto čakania');
  await openChat('Výlet na Kriváň');
  await offline(false);
  for (let i = 0; i < 120 && (await onServer(reply)) < 1; i++) await Bun.sleep(500);
  if ((await onServer(reply)) !== 1) fail(`odpoveď je na serveri ${await onServer(reply)}-krát, nie raz`);

  // 3. Weft closed and opened again while it waits.
  await newEdu();
  await offline(true);
  const second = 'A ešte prezentáciu na USB';
  await page.type('.ccompose textarea', second);
  await page.keyboard.press('Enter');
  await until(page, () => document.body.innerText.includes('čaká na sieť'), 'druhá správa nečaká s „čaká na sieť“', 40000);
  await page.reload();
  await Bun.sleep(3000); // closed and opened while asus does not answer (without a kept copy it waits for asus)
  await offline(false);
  await page.waitForSelector('.side .item', { timeout: 60000 }).catch(() => fail(`Weft sa po zatvorení neotvoril ${errors.join(' | ')}`));
  for (let i = 0; i < 120 && (await onServer(second)) < 1; i++) await Bun.sleep(500);
  if ((await onServer(second)) !== 1) fail(`správa spred zatvorenia Weftu je na serveri ${await onServer(second)}-krát, nie raz`);
  if (alerts.length) fail(`Weft ukázal okno: ${alerts[0]}`);
  if ((await page.evaluate(() => localStorage.getItem(`ep_drafts:${localStorage.getItem('ep_user')}`) || '')).includes(second))
    fail('odoslaná správa sa vrátila aj do konceptu');
  await page.screenshot({ path: 'features/out/edupage-sprava-odide-sama.png' });
}
