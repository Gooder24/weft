import { clickText, fail, until, type Weft } from './weft.ts';
import { shot } from './labs.ts';

export default async function (w: Weft) {
  const { page, key, texts, base } = w;
  const day = (kind: string) => fetch(`${base}/_demo/pick?day=${kind}`);
  const pick = async () => (await (await fetch(`${base}/_demo/pick?day=`)).json()) as { on: boolean; off: string[] };
  const reopen = async () => { if (!await page.$('.feed-drawer')) await key('Control+Shift+F'); await page.waitForSelector('.feed-filters', { timeout: 8000 }).catch(() => fail('Ctrl+Shift+F neotvorí Feed')); };
  // Off: Feed is as it was.
  await reopen();
  if ((await texts('.feed-filters button')).some((t) => t.startsWith('Výber'))) fail('Vypnutý výber je vo Feede');
  await key('Escape');

  // The switch in Labs, with its sources.
  await key('Control+,');
  await page.click('[data-tab="labs"]');
  await page.waitForSelector('[data-root="labs:pick"]', { timeout: 8000 }).catch(() => fail('V Labs nie je prepínač výberu'));
  if (await page.$eval('[data-root="labs:pick"]', (x) => (x as HTMLInputElement).checked)) fail('Výber je zapnutý sám od seba');
  if (await page.$('[data-root="labs:pick:x"]')) fail('Vypnutý výber ukazuje zdroje');
  await page.click('[data-root="labs:pick"]');
  await until(page, () => document.querySelectorAll('[data-root^="labs:pick:"]').length === 6, 'Po zapnutí nie je šesť zdrojov s vlastným prepínačom');
  await page.click('[data-root="labs:pick:x"]');
  await until(page, () => !(document.querySelector('[data-root="labs:pick:x"]') as HTMLInputElement).checked, 'Zdroj sa nedá vypnúť');
  await page.$eval('[data-root="labs:pick"]', (x) => x.scrollIntoView({ block: 'center' }));
  await shot(w, 'vyber-1-labs');
  const server = await pick();
  if (!server.on || server.off.join() !== 'x') fail(`Server nedostal nastavenie: ${JSON.stringify(server)}`);
  await key('Escape');

  // The day.
  await day('full');
  await reopen();
  await until(page, () => document.querySelector('.feed-filters button.on')?.textContent?.startsWith('Výber') === true, 'Feed sa neotvorí na Výbere');
  await clickText(page, '.feed-head button', 'Obnoviť').catch(() => {});
  await until(page, () => document.querySelectorAll('.pick[data-pick]').length === 5, 'Vo Výbere nie sú dnešné štyri veci a jedna nevybavená');
  const cards = await texts('.pick');
  const has = (start: string, ...words: string[]) => { const c = cards.find((x) => x.startsWith(start)); if (!c) return fail(`Chýba „${start}“: ${cards.join(' | ')}`); for (const x of words) if (!c.includes(x)) fail(`Pri „${start}“ chýba „${x}“: ${c}`); };
  has('Nauč sa', 'dielna.napady', 'odporúčané', 'overené');
  has('Pozri', 'Kreslenie svetlom', 'sleduješ', 'neoverené');
  has('Kúp', 'Zora', 'overené');
  has('Myšlienka', 'majo.behava', 'názor');
  has('Nie je to pravda', 'triky.denne', 'fake', 'example.org');
  if (!(await texts('.pick-sum')).join().includes('Dnes AI prešla 120 vecí a nechala 4.')) fail('Nie je, koľko toho AI prešla');
  if (!(await texts('.pick-cost')).join().includes('0,62 $')) fail('Nie je, koľko beh minul');
  if (await page.$('.picks img[src="x"]')) fail('Text príspevku sa vykonal ako kód');
  await shot(w, 'vyber-2-pocitac');

  // Keys: A marks, H and N fold into one line that can be taken back.
  await until(page, () => (document.activeElement as HTMLElement)?.dataset.pick === 'p-uci' || ((document.querySelector('[data-pick="p-uci"]') as HTMLElement).focus(), false), 'Prvá vec sa nedá vybrať');
  await key('a');
  await until(page, () => !!document.querySelector('[data-pick="p-uci"] button.on'), 'A neoznačí „Toto áno“');
  await key('h');
  await until(page, () => !!document.querySelector('.pick-settled[data-pick="p-uci"]'), 'H neodškrtne „Hotové“');
  await key('ArrowRight');
  await key('n');
  await until(page, () => !!document.querySelector('.pick-settled[data-pick="p-pozri"]'), 'N neodmietne vec');
  if (!(await texts('.feed-filters button.on'))[0]?.includes('3')) fail('Počet na záložke neklesol na tri nevybavené');
  await shot(w, 'vyber-3-vybavene');
  await clickText(page, '.pick-settled[data-pick="p-pozri"] button', 'Vrátiť');
  await until(page, () => !document.querySelector('.pick-settled[data-pick="p-pozri"]'), '„Vrátiť“ vec nevráti');

  // The phone.
  await page.setViewport({ width: 360, height: 740, hasTouch: true, isMobile: true });
  await page.waitForSelector('.side .item', { timeout: 20000 }); // the page starts again as a phone
  await clickText(page, '.phonetabs button', 'Kalendár'); // the address keeps Feed open, under the second page there
  await reopen();
  await until(page, () => { const c = [...document.querySelectorAll('.pick')].map((e) => e.getBoundingClientRect()); return c.length > 4 && c.every((r) => r.width > 250 && r.left >= 0 && r.right <= innerWidth) && document.documentElement.scrollWidth <= innerWidth; }, 'Na mobile sa výber nezmestí');
  await page.evaluate(() => document.querySelector('.feed-filters')!.scrollIntoView());
  await shot(w, 'vyber-4-mobil');
  await page.setViewport({ width: 1366, height: 768 });
  await page.waitForSelector('.side .item', { timeout: 20000 });
  await reopen();

  // Other tabs stay as they were; a day with nothing says so.
  await clickText(page, '.feed-filters button', 'Všetko');
  await page.waitForSelector('.feed-tile', { timeout: 8000 }).catch(() => fail('Všetko neukazuje dlaždice'));
  if (await page.$('.pick')) fail('Výber je aj v iných záložkách');
  await day('empty');
  await page.reload();
  await page.waitForSelector('.side .item', { timeout: 20000 });
  await reopen();
  await clickText(page, '.feed-filters button', 'Výber');
  await until(page, () => document.querySelector('.pick-sum')?.textContent?.includes('žiadna nestojí za tvoj čas') === true, 'Prázdny deň nehovorí, že nič nestojí za to');
  if (!(await texts('.pick-problem')).join().includes('prihlásenie neplatí')) fail('Prázdny deň nehovorí, čo sa nedalo prečítať');
  if (await page.$('.pick')) fail('Prázdny deň niečo ukazuje');
  await shot(w, 'vyber-5-prazdny');
  await key('Escape');

  // The same kind and check under what one sends to oneself.
  await fetch(base + '/_demo/things');
  await fetch(`${base}/_demo/advice?${new URLSearchParams({ text: 'agenti', verdict: 'worth', say: 'Traja agenti sa navzájom kontrolujú.', more: JSON.stringify({ kind: 'learn', truth: { level: 'verified', why: 'Píše to aj dokumentácia.', url: 'https://example.org/docs', site: 'example.org' } }) })}`);
  await page.evaluate(() => { location.hash = '!ja-instagram:demo.localhost'; });
  await until(page, () => [...document.querySelectorAll('.advice')].some((e) => e.textContent!.includes('Nauč sa') && e.textContent!.includes('overené') && e.querySelector('a')?.getAttribute('href') === 'https://example.org/docs'), 'Pod vecou v chate so sebou chýba druh alebo overenie', 12000);
  await page.evaluate(() => document.querySelector('.advice')!.scrollIntoView({ block: 'center' }));
  await shot(w, 'vyber-6-chat-so-sebou');

  // An invited person has no such switch.
  await page.setCookie({ name: 'weft_guest', value: '1', url: base });
  await page.reload();
  await page.waitForSelector('.side .item', { timeout: 20000 });
  await key('Control+,');
  await page.click('[data-tab="labs"]').catch(() => {});
  await Bun.sleep(1500);
  if (await page.$('[data-root="labs:pick"]')) fail('Hosť vidí prepínač výberu');
}
