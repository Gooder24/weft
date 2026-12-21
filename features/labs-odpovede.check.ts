import { clickText, fail, until, type Weft } from './weft.ts';
import { shot, toggle } from './labs.ts';
import { asksForReply, replyWindow } from '../app/src/attention.ts';

export default async function (w: Weft) {
  const { page, key, texts, base } = w;
  const hour = 3600000;
  if (replyWindow(hour, 2 * hour, 4 * hour - 1)?.due || !replyWindow(hour, 2 * hour, 4 * hour)?.due ||
    replyWindow(hour, 2 * hour, 169 * hour) || replyWindow(hour, undefined, 5 * hour) ||
    replyWindow(hour, hour - 1, 5 * hour) || asksForReply('Pozri https://example.com/?test=1')) fail('Chybná hranica času alebo otáznik v odkaze');
  const sends: string[] = [];
  page.on('request', (req) => { if (req.url().includes('/send/')) sends.push(req.url()); });
  await fetch(base + '/_demo/replies');
  await toggle(w, 'replies');
  const link = '[data-key="lab:replies"]';
  await until(page, () => document.querySelector('[data-key="lab:replies"] .n')?.textContent === '2', 'Pod chatmi nevidím dva návrhy');
  await page.click(link);
  const rows = await texts('.labs .res');
  if (rows.length !== 2 || !rows.some((s) => /Viera.*Odpísať.*noty.*Prečítal si/.test(s)) || !rows.some((s) => /Samuel.*Pripomenúť sa.*skúšku.*Druhá strana/.test(s))) fail('Nezodpovedajú oba smery alebo je tu návrh navyše: ' + rows);
  await shot(w, 'labs-replies-list');
  await page.setViewport({ width: 390, height: 844 });
  await shot(w, 'labs-replies-phone');
  await page.setViewport({ width: 1366, height: 768 });
  await page.click('.labs [aria-label^="Skryť · Samuel"]');
  if ((await texts('.labs .res')).join().includes('Samuel')) fail('Skrytý návrh ostal v zozname');
  await key('Escape');
  await page.reload();
  await page.waitForSelector(link, { timeout: 8000 });
  await page.click(link);
  await clickText(page, '.labs .ghost', 'Skryté návrhy');
  await page.click('.labs [aria-label^="Obnoviť · Samuel"]');
  if ((await texts('.labs .res')).length !== 2) fail('Skrytý návrh sa nedá obnoviť');
  await clickText(page, '.labs .res b', 'Viera');
  await until(page, () => !!document.querySelector('.chat .msg.focus')?.textContent?.includes('noty'), 'Neotvorila sa správna otázka');
  if (sends.length) fail('Návrh sám niečo odoslal');
  await page.type('.ccompose textarea', 'Posielam.');
  await key('Enter');
  await until(page, () => document.querySelector('[data-key="lab:replies"] .n')?.textContent === '1', 'Po odpovedi návrh nezmizol');
  await page.click(link);
  const after = await texts('.labs .res');
  if (after.length !== 1 || !after[0]?.includes('Samuel')) fail('Po odpovedi zmizol nesprávny návrh');
  await shot(w, 'labs-replies-after');
  await fetch(base + '/_demo/say?chat=labs-samuel&who=@labs-samuel:demo.localhost&text=Ano');
  await until(page, () => document.querySelector('[data-key="lab:replies"] .n')?.textContent === '0' &&
    !!document.querySelector('.labs .empty'), 'Po odpovedi druhej strany ostal návrh v prehľade');
  await key('Escape');
  await toggle(w, 'replies', false);
}
