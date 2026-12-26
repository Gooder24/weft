import { clickText, fail, type Weft } from './weft.ts';
import { shot, toggle } from './labs.ts';

export default async function (w: Weft) {
  const { page, key, texts } = w;
  await toggle(w, 'communities');
  const put = async (id: string, name: string) => {
    await page.click(`.side .item[data-key="${id}"]`, { button: 'right' });
    await clickText(page, '.ctx .mi', 'Spoločenstvá');
    await page.keyboard.sendCharacter(name);
    await key('Enter');
  };
  await put('!ema:demo.localhost', 'Zbor');
  if (await page.$('.founder')) fail('Tri veci o founderovi sú aj pri spoločenstve Zbor');
  await key('Escape');

  await put('!cofounder-nina:demo.localhost', 'Founderi');
  await page.waitForSelector('.founder', { timeout: 4000 }).catch(() => fail('Pri človeku vo Founderi nie sú prepínače LinkedIn, nápad a zanevrel som'));
  const rows = await texts('.founder .set-label');
  if (rows.join('|') !== 'Máme sa na LinkedIne|Vie o mojom nápade|Zanevrel som') fail('Pri founderovi sú iné veci: ' + rows.join('|'));
  if (await page.$('.fwhy')) fail('Pýta sa prečo, hoci som nezanevrel');
  await page.click('[data-root="founder:linkedin"]');
  await page.click('[data-root="founder:off"]');
  await page.click('.fwhy');
  await page.keyboard.type('chcela väčšinu firmy');
  await shot(w, 'labs-founderi-clovek');
  const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith('/account_data/sk.karchi.founders') && !!r.request().postData()?.includes('chcela väčšinu firmy'), { timeout: 4000 })
    .catch(() => fail('Dôvod sa po zavretí okna neuložil'));
  await key('Escape');
  await saved;

  await page.reload();
  await page.waitForSelector('[data-key="lab:communities"]', { timeout: 8000 });
  await page.click('[data-key="lab:communities"]');
  await page.click('[data-key="community:Founderi"]');
  const list = await texts('.labs .res');
  if (list.length !== 1 || !['Nina Horváthová', 'máte sa na LinkedIne', 'nevie o nápade', 'zanevrel si: chcela väčšinu firmy'].every((s) => list[0]?.includes(s)))
    fail('Vo Founderi po obnovení nie je len Nina s tým, čo som o nej zapísal: ' + list.join(' | '));
  await shot(w, 'labs-founderi-zoznam');
  // Someone who only invited him shares the platform's account with Nina's chat: they are two people all the same.
  await page.evaluate(() => fetch('/_demo/invite'));
  await page.waitForSelector('.side .item[data-key="!cofounder-oto:demo.localhost"]', { timeout: 8000 });
  await page.click('[data-key="community:"]');
  if ((await texts('.labs .res')).length < 3) fail('Tlačidlo Všetci neukáže všetkých ľudí');
  await page.type('.labs input', 'co-founder');
  const founders = await texts('.labs .res');
  if (founders.length !== 2 || !founders.some((x) => x.includes('Oto Kováčik') && x.includes('Bez spoločenstva'))) fail('Oto z Co-Founder Matching v zozname chýba alebo má Ninine údaje: ' + founders.join(' | '));
  await key('Escape');
  await page.setViewport({ width: 390, height: 844 });
  await clickText(page, '.phonetabs button', 'Kalendár');
  await page.click('[data-key="lab:communities"]');
  await page.click('[data-key="community:Founderi"]');
  await page.click('.labs .rlink');
  await page.waitForSelector('.fwhy');
  const fits = await page.evaluate(() => { const r = document.querySelector('.fwhy')!.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth; });
  if (!fits) fail('Na telefóne sa údaje o founderovi nezmestia');
  await shot(w, 'labs-founderi-telefon');
}
