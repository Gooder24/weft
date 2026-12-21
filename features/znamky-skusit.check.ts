import { join } from 'node:path';
import { fail, until, type Weft } from './weft.ts';

const shot = async ({ page }: Weft, name: string) => { await Bun.sleep(200); await page.screenshot({ path: join(import.meta.dir, 'out', `znamky-skusit-${name}.png`) }); };
const text = (w: Weft, sel: string) => w.page.$eval(sel, (e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ').trim()).catch(() => '');

export default async function (w: Weft) {
  const { page, key } = w;
  await key('Control+G');
  await until(page, () => !!document.querySelector('.panel .gtable'), 'Ctrl+G neotvorí tabuľku známok');
  // The fixture's Účtovníctvo: 9/23, 21/23 and 25/37 points, 66,3 % in all, a 3 by the scale.
  const row = await page.evaluate(() => {
    const tr = [...document.querySelectorAll('.gtable tbody tr')].find((r) => (r as HTMLElement).innerText.includes('Účtovníctvo')) as HTMLElement | undefined;
    if (!tr) return null;
    const box = tr.getBoundingClientRect();
    const cells = [...tr.querySelectorAll('.cell')].map((c) => ({ t: (c as HTMLElement).innerText.replace(/\s+/g, ' '), r: c.getBoundingClientRect() }));
    return { avg: (tr.querySelector('.avg') as HTMLElement).innerText.trim(), cells: cells.map((c) => c.t),
      inside: cells.every((c) => c.r.top >= box.top - 1 && c.r.bottom <= box.bottom + 1), z: getComputedStyle(document.querySelector('.gtable th')!).zIndex };
  });
  if (!row) fail('v tabuľke nie je bodový predmet Účtovníctvo');
  if (row!.avg !== '66,3 % → 3') fail(`priemer bodového predmetu je „${row!.avg}“, nie „66,3 % → 3“`);
  if (row!.cells.some((t) => t.includes('='))) fail(`bodová známka v bunke je celý výpočet: ${row!.cells.join(' | ')}`);
  if (!row!.cells.some((t) => /^1 91 %/.test(t))) fail(`bunka 21/23 neukazuje „1 91 %“: ${row!.cells.join(' | ')}`);
  if (!row!.inside) fail('známky vyliezajú z riadku svojho predmetu');
  // Scrolled, the sticky header is drawn over the cells, never under them.
  await page.evaluate(() => { const p = document.querySelector('.panel')!; p.scrollTop = 30; });
  const over = await page.evaluate(() => {
    const th = document.querySelector('.gtable th')!.getBoundingClientRect();
    const hit = document.elementFromPoint(th.left + 120, th.top + th.height / 2);
    return !!hit?.closest('thead');
  });
  if (!over || row!.z === 'auto') fail('pri posúvaní sa známky kreslia cez hlavičku tabuľky');
  // No strip of cells between the tabs and the table's header, whatever the scroll.
  for (const top of [20, 45, 60]) {
    const gap = await page.evaluate((top) => {
      document.querySelector('.panel')!.scrollTop = top;
      const tabs = document.querySelector('.panel .phead')!.getBoundingClientRect();
      const th = document.querySelector('.gtable th')!.getBoundingClientRect();
      const hit = document.elementFromPoint(th.left + 260, tabs.bottom + 0.5);
      return th.top > tabs.bottom + 0.5 || !!hit?.closest('.cell') ? `${tabs.bottom}–${th.top}` : '';
    }, top);
    if (gap) fail(`pri posunutí o ${top} px vidno známky medzi záložkami a hlavičkou tabuľky (${gap})`);
  }
  await page.evaluate(() => { document.querySelector('.panel')!.scrollTop = 0; });
  await shot(w, '1-tabulka');

  await page.evaluate(() => ([...document.querySelectorAll('.gtable .cell')].find((c) => (c as HTMLElement).innerText.includes('91 %')) as HTMLElement).click());
  await until(page, () => !!document.querySelector('.detailrow .gscale'), 'detail bodovej známky neukazuje stupnicu');
  const detail = await text(w, '.detailrow');
  if (!detail.includes('21 / 23 = 91,3 % → 1')) fail(`detail neukazuje celý výpočet: ${detail}`);
  if (!detail.includes('1 nad 90 % · 2 nad 75 % · 3 nad 55 % · 4 nad 40 % · 5 do 40 %')) fail(`detail neukazuje stupnicu školy: ${detail}`);
  await shot(w, '2-detail');

  await page.click('.detailrow .linkbtn');
  await until(page, () => !!document.querySelector('.gtry input[name=points]'), '„Skúsiť ďalšiu známku“ neotvorí Skúsiť s bodmi');
  const picked = await page.$eval('.gtry select', (s) => (s as HTMLSelectElement).selectedOptions[0]!.textContent);
  if (picked !== 'Účtovníctvo') fail(`Skúsiť sa otvorilo na „${picked}“, nie na predmete známky`);
  const need = await text(w, '.gneed');
  // 55 of 83 points; one more test as large as the last (37): above 75 % needs 36, above 55 % 12, a 1 cannot be reached.
  if (!need.includes('za 37 b') || !need.includes('2: 36 b') || !need.includes('3: 12 b') || !need.includes('1: nedá sa') || !need.includes('4: 0 b')) fail(`koľko treba je zle: ${need}`);
  await page.focus('.gtry input[name=points]');
  await page.keyboard.type('20');
  await key('Enter');
  await until(page, () => !!document.querySelector('.gtry .cell.tried'), 'Enter nepridal skúšanú známku');
  const then = await text(w, '.gtry-now');
  // 75 of 120 points: 62,5 %, still a 3.
  if (!then.includes('So skúšanými 62,5 % → 3')) fail(`priemer so skúšanou je zle: ${then}`);
  await shot(w, '3-body');
  // What „koľko treba“ promises is what Weft then shows, also right at the scale's edge (a test of 2500 points).
  const max = await page.$('.gtry input[name=max]');
  await max!.click({ count: 3 });
  await page.keyboard.type('2500');
  await key('Tab');
  await until(page, () => !!(document.querySelector('.gneed') as HTMLElement)?.innerText.includes('za 2500 b'), 'zmena najviac bodov neprepočítala koľko treba');
  const forTwo = Number((await text(w, '.gneed')).match(/2: (\d+) b/)?.[1]);
  if (!forTwo) fail(`pri teste za 2500 b nie je, koľko treba na 2: ${await text(w, '.gneed')}`);
  await page.focus('.gtry input[name=points]');
  await page.keyboard.type(String(forTwo));
  await key('Enter');
  await until(page, () => document.querySelectorAll('.gtry .cell.tried').length === 2, 'Enter nepridal druhú skúšanú známku');
  if (!(await text(w, '.gtry-now')).match(/So skúšanými [\d,]+ % → 2/)) fail(`${forTwo} b z 2500, čo malo dať 2, ukáže: ${await text(w, '.gtry-now')}`);
  // Exactly on a step counts in it, as EduPage's „do 55 %“: 11 of 37 more over 55 of 83 is 66 of 120 = 55 %, a 4.
  await page.click('.gtry > .linkbtn');
  await until(page, () => !document.querySelector('.gtry .cell.tried'), '„Zobrať preč skúšané“ nezobral skúšané známky');
  await page.waitForSelector('.gtry input[name=max]', { timeout: 3000 }).catch(async () => fail('po zobratí skúšaných: ' + await text(w, '.panel')));
  await page.click('.gtry input[name=max]', { count: 3 });
  await page.keyboard.type('37');
  await page.focus('.gtry input[name=points]');
  await page.keyboard.type('11');
  await key('Enter');
  await until(page, () => !!document.querySelector('.gtry .cell.tried'), 'Enter nepridal skúšanú 11 z 37');
  if (!(await text(w, '.gtry-now')).includes('So skúšanými 55,0 % → 4')) fail(`presne 55 % nedáva 4: ${await text(w, '.gtry-now')}`);
  if (!(await text(w, '.gtry .cell.tried')).startsWith('5 30 %')) fail(`skúšaná 11 z 37 (29,7 %) nie je „5 30 %“: ${await text(w, '.gtry .cell.tried')}`);

  await page.select('.gtry select', '11');
  await until(page, () => !!document.querySelector('.gmarks button'), 'predmet so známkami neukazuje známky na pridanie');
  // Matematika: 1 (1×), 3 (0,5×), 2 (2×) → 1,86; with a 1 of 2× → 1,55.
  if (!(await text(w, '.gtry-now')).includes('Teraz 1,86')) fail(`priemer Matematiky nie je 1,86: ${await text(w, '.gtry-now')}`);
  const two = await page.evaluateHandle(() => [...document.querySelectorAll('.gtry-row .seg button')].find((b) => (b as HTMLElement).innerText === '2×'));
  if (!two.asElement()) fail('pri známkach nie je váha 2×');
  await (two.asElement() as import('puppeteer-core').ElementHandle<Element>).click();
  await until(page, () => (document.querySelector('.gmarks button') as HTMLElement)?.innerText.includes('1,55'), 'pri 1 s váhou 2× nie je priemer 1,55');
  await page.click('.gmarks button');
  await until(page, () => (document.querySelector('.gtry-now') as HTMLElement)?.innerText.includes('1,55'), 'pridaná 1 nezmenila priemer na 1,55');
  await shot(w, '4-znamky');
  await page.click('.gtry .cell.tried');
  await until(page, () => !document.querySelector('.gtry .cell.tried'), '× nezobral skúšanú známku preč');
}
