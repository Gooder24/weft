import { clickText, fail, until, type Weft } from './weft.ts';
import { shot, toggle } from './labs.ts';
import { estimateImportance } from '../app/src/attention.ts';

export default async function (w: Weft) {
  const { page, key, openChat, texts } = w;
  if (estimateImportance('Nie je to urgentné.').level !== 'normal' || estimateImportance('Súri to!').level !== 'high' ||
    estimateImportance('Ďakujem!').level !== 'low') fail('Odhad nerozlišuje naliehavosť, zápor a poďakovanie');
  await toggle(w, 'importance');
  await openChat('Ema Rybárová');
  const first = '.chat .msg:not(.mine) .bubble';
  await page.click(first, { button: 'right' });
  await clickText(page, '.ctx .mi', 'Dôležitosť správy');
  await shot(w, 'labs-importance-edit');
  await clickText(page, '.labs .res', 'Dôležitá');
  if ((await texts('.chat .bubble .mthread')).join() !== 'Dôležitá') fail('Dôležitosť sa nezmenila práve na jednej správe');
  await page.reload();
  await page.waitForSelector('[data-key="lab:importance"]', { timeout: 8000 });
  await page.click('[data-key="lab:importance"]');
  await page.type('.labs input', 'sifrovane');
  const rows = await texts('.labs .res');
  if (rows.length !== 1 || !rows[0]?.includes('Ema')) fail('Neviem vyhľadať dôležitú správu po obnovení: ' + rows);
  await key('Enter');
  await until(page, () => !!document.querySelector('.msg.focus .bubble .mthread') && !!document.querySelector('.msg.focus')?.textContent?.includes('šifrovane'), 'Prehľad neotvoril presne označenú správu');
  await shot(w, 'labs-importance-mark');
  await page.click('.chat .bubble .mthread');
  await clickText(page, '.labs .res', 'Odhad');
  if ((await texts('.chat .bubble .mthread')).length) fail('Odhad sa nevrátil na bežnú správu');
  await key('Escape');
  await openChat('Tomáš Hruška');
  await until(page, () => [...document.querySelectorAll('.chat .msg')].some((e) => e.textContent?.includes('pred vchodom?') && e.textContent.includes('Odhad · Dôležitá')), 'Otázka s termínom nemá odhad');
  await page.click('.chat .bubble .mthread');
  await clickText(page, '.labs .res', 'Nízka');
  if (!(await texts('.chat .bubble .mthread')).includes('Nízka')) fail('Nedá sa znížiť dôležitosť správy');
  await toggle(w, 'importance', false);
  if ((await texts('.chat .bubble .mthread')).length) fail('Po vypnutí ostali značky');
}
