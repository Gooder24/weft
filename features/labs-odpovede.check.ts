import { clickText, fail, until, type Weft } from './weft.ts';
import { shot, toggle } from './labs.ts';
import { asksForReply, needsNoReply, replyWindow } from '../app/src/attention.ts';

export default async function (w: Weft) {
  const { page, key, texts, base } = w;
  const day = 86400000;
  if (replyWindow(day, 2 * day, 9 * day - 1)?.due || !replyWindow(day, 2 * day, 9 * day)?.due || !replyWindow(day, 2 * day, 3 * day, 1)?.due ||
    replyWindow(day, 2 * day, 31 * day) || replyWindow(day, undefined, 9 * day) ||
    replyWindow(day, day - 1, 9 * day) || asksForReply('Pozri https://example.com/?test=1')) fail('Chybná hranica času alebo otáznik v odkaze');
  if (!needsNoReply('Ok!') || !needsNoReply('👍') || needsNoReply('??') || needsNoReply('Potreboval by som tie noty')) fail('Model by sa pýtal na „ok“, alebo by vynechal prosbu');
  const sends: string[] = [];
  page.on('request', (req) => { if (req.url().includes('/send/')) sends.push(req.url()); });
  await fetch(base + '/_demo/replies');
  await toggle(w, 'replies');
  const link = '[data-key="lab:replies"]';
  await until(page, () => document.querySelector('[data-key="lab:replies"] .n')?.textContent === '3', 'Pod chatmi nevidím tri návrhy (dva podľa pravidla, jeden podľa odhadu)');
  await page.click(link);
  const rows = await texts('.labs .res');
  if (rows.length !== 3 || !rows.some((s) => /Daniel.*Odpísať.*potreboval.*Odhad/.test(s)) || rows.filter((s) => s.includes('Odhad')).length !== 1 || !rows.some((s) => /Viera.*Odpísať.*noty.*Prečítal si/.test(s)) || !rows.some((s) => /Samuel.*Pripomenúť sa.*skúšku.*Druhá strana/.test(s))) fail('Nezodpovedajú oba smery alebo je tu návrh navyše: ' + rows);
  await shot(w, 'labs-replies-list');
  await page.setViewport({ width: 390, height: 844 });
  await shot(w, 'labs-replies-phone');
  await page.setViewport({ width: 1366, height: 768 });
  await page.click('.labs [aria-label^="Skryť · Samuel"]');
  if ((await texts('.labs .res')).join().includes('Samuel')) fail('Skrytý návrh ostal v zozname');
  await key('Escape');
  // A shorter wait picked in Labs shows also what was read four days ago; back on seven days it goes again.
  const after = async (n: string) => {
    await key('Control+,');
    await page.click('[data-tab="labs"]');
    await clickText(page, '.setpane label, .setpane button', n);
    await shot(w, 'labs-replies-days');
    await key('Escape');
  };
  await after('3 dni');
  await until(page, () => document.querySelector('[data-key="lab:replies"] .n')?.textContent === '3', 'Po voľbe 3 dni nepribudla otázka prečítaná pred štyrmi dňami');
  await after('7 dní');
  await until(page, () => document.querySelector('[data-key="lab:replies"] .n')?.textContent === '2', 'Po návrate na 7 dní ostala čerstvá otázka');
  await page.reload();
  await page.waitForSelector(link, { timeout: 8000 });
  await page.click(link);
  await clickText(page, '.labs .ghost', 'Skryté návrhy');
  await page.click('.labs [aria-label^="Obnoviť · Samuel"]');
  if ((await texts('.labs .res')).length !== 3) fail('Skrytý návrh sa nedá obnoviť');
  await clickText(page, '.labs .res b', 'Viera');
  await until(page, () => !!document.querySelector('.chat .msg.focus')?.textContent?.includes('noty'), 'Neotvorila sa správna otázka');
  if (sends.length) fail('Návrh sám niečo odoslal');
  await page.type('.ccompose textarea', 'Posielam.');
  await key('Enter');
  await until(page, () => document.querySelector('[data-key="lab:replies"] .n')?.textContent === '2', 'Po odpovedi návrh nezmizol');
  await page.click(link);
  const left = await texts('.labs .res');
  if (left.length !== 2 || !left.some((s) => s.includes('Samuel')) || left.some((s) => s.includes('Viera'))) fail('Po odpovedi zmizol nesprávny návrh');
  await shot(w, 'labs-replies-after');
  await fetch(base + '/_demo/say?chat=labs-samuel&who=@labs-samuel:demo.localhost&text=Ano');
  await until(page, () => document.querySelector('[data-key="lab:replies"] .n')?.textContent === '1' &&
    ![...document.querySelectorAll('.labs .res')].some((x) => x.textContent?.includes('Samuel')), 'Po odpovedi druhej strany ostal návrh v prehľade');
  await key('Escape');
  await toggle(w, 'replies', false);
}
