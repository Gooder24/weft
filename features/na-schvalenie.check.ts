import { fail, until, type Weft } from './weft.ts';

type Later = { id: string; room: string; at: number; content: { body?: string }; sent?: number };
const link = () => document.querySelector<HTMLElement>('[data-key="approve"]')?.innerText.replace(/\s+/g, ' ').trim() || '';
const cardText = () => document.querySelector<HTMLElement>('.apcard')?.innerText || '';

export default async function ({ page, key, base }: Weft) {
  const sends: string[] = [];
  const onRequest = (r: { method: () => string; url: () => string }) => { if (r.method() !== 'GET' && r.url().includes('/send/')) sends.push(r.url()); };
  page.on('request', onRequest);
  const account = (type: string, content?: unknown) => page.evaluate(async (t, c) => {
    const r = await fetch(`/_matrix/client/v3/user/me/account_data/${t}`, { method: c ? 'PUT' : 'GET', headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('ep_token')}` }, ...(c ? { body: JSON.stringify(c) } : {}) });
    return r.status === 404 ? {} : r.json();
  }, type, content);
  const later = async () => ((await account('sk.karchi.sendlater')) as { items?: Later[] }).items || [];
  const waitLater = async (ok: (list: Later[]) => boolean, what: string) => {
    for (let i = 0; i < 60; i++) { if (ok(await later())) return later(); await Bun.sleep(100); }
    return fail(what);
  };
  const rooms = await page.evaluate(() => ['Kurz kreslenia', 'Rodina'].map((n) => [...document.querySelectorAll<HTMLElement>('.sidelist .item')].find((e) => e.innerText.includes(n))?.dataset.key || ''));
  if (rooms.some((r) => !r)) fail('v inboxe nie je Kurz kreslenia a Rodina');
  if (await page.evaluate(link)) fail('riadok „Na schválenie“ je tu aj bez konceptov');
  const at = Date.now();
  await account('sk.karchi.drafts', { items: [
    { id: 'ap-kurz', room: rooms[0], body: 'Prídem o piatej.', at: at - 3000, by: 'Claude Code', why: 'Jana sa pýtala na čas.' },
    { id: 'ap-rodina', room: rooms[1], body: 'V nedeľu na obed.', at: at - 2000, by: 'Claude Code' },
    { id: 'ap-mail', room: 'mail:new', body: 'Dobrý deň, posielam ponuku.', at: at - 1000, by: 'agent', mail: { to: 'niekto@example.com', subject: 'Ponuka' } },
  ] });
  await until(page, () => /Na schválenie 3/.test(document.querySelector<HTMLElement>('[data-key="approve"]')?.innerText.replace(/\s+/g, ' ') || ''), 'pod chatmi nevidím „Na schválenie 3“', 10000);
  await page.click('[data-key="approve"]');
  await page.waitForSelector('.apcard');
  const first = await page.evaluate(cardText);
  for (const want of ['Kurz kreslenia', 'od Claude Code', 'Prečo: Jana sa pýtala na čas.']) if (!first.includes(want)) fail(`karta nemá „${want}“: ${first}`);
  if (await page.$$eval('.aptalk p', (x) => x.length) < 2) fail('karta neukazuje posledné správy chatu');
  await page.screenshot({ path: 'features/out/na-schvalenie-karta.png' });
  await page.setViewport({ width: 390, height: 844 });
  await page.screenshot({ path: 'features/out/na-schvalenie-telefon.png' });
  await page.setViewport({ width: 1366, height: 768 });

  // Edited in place and sent: it waits 10 s, and Ctrl+Z takes it back with the edit kept.
  await key('e');
  await page.keyboard.type(' Aj s Danom.');
  const pressed = Date.now();
  await key('Control+Enter');
  const [out] = await waitLater((l) => l.length === 1, 'poslaný koncept nie je v zozname na odoslanie');
  if (out!.content.body !== 'Prídem o piatej. Aj s Danom.') fail(`odíde iný text: ${out!.content.body}`);
  if (out!.at < pressed + 9000 || out!.at > pressed + 13000) fail(`nečaká 10 sekúnd, ale ${out!.at - pressed} ms`);
  await until(page, () => /Rodina/.test(document.querySelector<HTMLElement>('.apcard')?.innerText || '') && /Kurz kreslenia · odíde o pár sekúnd/.test(document.querySelector<HTMLElement>('.approve .stashinfo')?.innerText || ''), 'po odoslaní neprišiel ďalší koncept s „Vrátiť“');
  await page.screenshot({ path: 'features/out/na-schvalenie-vratit.png' });
  await key('Control+z');
  await waitLater((l) => !l.length, 'Ctrl+Z odoslanie nezastavilo');
  await until(page, () => document.querySelector<HTMLTextAreaElement>('.approve textarea')?.value === 'Prídem o piatej. Aj s Danom.', 'vrátený koncept nemá upravený text');

  // A message after the draft was written shows and is said; one that waits for a reading window is said, not shown.
  // Either way it goes only on the second press.
  await fetch(`${base}/_demo/say?chat=kurz&who=dano&text=${encodeURIComponent('Ideme až o šiestej')}`);
  await until(page, () => /pribudla správa/.test(document.querySelector('.apwarn')?.textContent || '') && document.querySelector('.aptalk')!.textContent!.includes('Ideme až o šiestej'), 'karta nepovie, že pribudla správa, alebo ju neukáže');
  const end = Date.now() - 500;
  await account('sk.karchi.window', { day: new Date().toLocaleDateString('sv'), start: end - 500, end, used: 1, count: 3, minutes: 10 });
  await until(page, () => !document.querySelector('.sidehead .reveal.on'), 'okno na čítanie neskončilo');
  await fetch(`${base}/_demo/say?chat=kurz&who=jana&text=${encodeURIComponent('Tajná zmena času')}`);
  await until(page, () => /na okno na čítanie/i.test(document.querySelector('.apwarn')?.textContent || ''), 'karta nepovie, že správa čaká na okno');
  if (await page.evaluate(() => document.querySelector('.approve')!.textContent!.includes('Tajná'))) fail('karta ukázala správu, ktorá čaká na okno');
  await key('Control+Enter');
  await until(page, () => /ešte raz/.test(document.querySelector('.apwarn')?.textContent || ''), 'prvé stlačenie nepovie, že treba ešte jedno');
  await page.screenshot({ path: 'features/out/na-schvalenie-nove.png' });
  if ((await later()).length) fail('koncept odišiel na prvé stlačenie, hoci čaká nová správa');
  await key('Control+Enter');
  const list = await waitLater((l) => l.length === 1, 'na druhé stlačenie koncept neodišiel');
  // The send-later service on asus sends it: the draft leaves everywhere.
  await account('sk.karchi.sendlater', { items: list.map((x) => ({ ...x, sent: Date.now() })) });
  await until(page, () => !/Kurz kreslenia/.test(document.querySelector<HTMLElement>('.approve')?.innerText || ''), 'odoslaný koncept ostal v zozname');

  // Thrown away and brought back.
  await key('Delete');
  await until(page, () => /niekto@example.com/.test(document.querySelector<HTMLElement>('.apcard')?.innerText || ''), 'Delete koncept nezahodil');
  await key('Control+z');
  await until(page, () => document.querySelector<HTMLTextAreaElement>('.approve textarea')?.value === 'V nedeľu na obed.', 'Ctrl+Z zahodený koncept nevrátil');
  await key('Delete');

  // A mail opens in its form, where he sees whom it goes to.
  await until(page, () => /Otvoriť mail/.test(document.querySelector<HTMLElement>('.apacts')?.innerText || ''), 'mail sa dá poslať rovno z karty');
  await page.screenshot({ path: 'features/out/na-schvalenie-mail.png' });
  await key('Enter');
  await until(page, () => !document.querySelector('.approve') && [...document.querySelectorAll<HTMLInputElement>('input, textarea')].some((e) => e.value.includes('niekto@example.com')), 'Enter neotvorí mail vo formulári');
  if (sends.length) fail(`okno samo poslalo správu: ${sends[0]}`);

  // As it was before, for the run's later checks.
  page.off('request', onRequest);
  await account('sk.karchi.drafts', { items: [] });
  await account('sk.karchi.sendlater', { items: [] });
  for (const text of ['Tajná zmena času', 'Ideme až o šiestej']) await fetch(`${base}/_demo/remove?text=${encodeURIComponent(text)}`);
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidesec')].find((e) => e.innerText.includes('Odložené') && !e.classList.contains('open'))?.click());
  page.once('dialog', (d) => void d.accept());
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.sidefoot .sidechat')].some((e) => e.innerText.includes('niekto@example.com')), 'mail nie je v Odložených');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidefoot .sidechat')].find((e) => e.innerText.includes('niekto@example.com'))!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
  await until(page, () => !document.querySelector('[data-key="approve"]'), 'riadok „Na schválenie“ ostal aj bez konceptov');
}
