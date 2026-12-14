import { fail, until, type Weft } from './weft.ts';

// Every tab of Settings is built from app/src/set-kit.ts: sections over cards of rows, a row's note short, details
// behind an arrow row that the keyboard opens and closes. Each tab's whole pane is kept as features/out/nastavenia-<tab>.png.
const NOTE_MAX = 140; // about two lines in the pane; a note says one thing

export default async function ({ page, key }: Weft) {
  await key('Control+,');
  await page.waitForSelector('.setnav [data-tab]', { timeout: 8000 }).catch(() => fail('Ctrl+, neotvorí Nastavenia'));
  const tabs = await page.$$eval('.setnav [data-tab]', (b) => b.map((x) => x.getAttribute('data-tab')!));
  if (tabs.length < 6) fail(`Nastavenia majú len karty ${tabs.join(', ')}`);
  if (tabs.includes('edupage') || tabs.includes('mail')) fail('EduPage a Maily sú v ľavom menu, nie stránky v Účtoch');
  // EduPage and Maily are pages of Účty: its row opens them, „‹ Účty“ goes back.
  const open = async (tab: string) => {
    if (tab === 'edupage' || tab === 'mail') {
      await page.$eval('.setnav [data-tab="accounts"]', (e) => (e as HTMLElement).click());
      await page.waitForSelector(`[data-root="page:${tab}"]`, { timeout: 5000 }).catch(() => fail(`Účty nemajú riadok, ktorý otvorí stránku ${tab}`));
      await page.$eval(`[data-root="page:${tab}"]`, (e) => (e as HTMLElement).click());
      await until(page, () => !!document.querySelector('.setpane .set-page [data-root="set-back"]'), `stránka ${tab} nemá cestu späť do Účtov`);
      if ((await page.$eval('.setnav [aria-selected="true"]', (e) => e.getAttribute('data-tab'))) !== 'accounts') fail(`na stránke ${tab} menu neukazuje Účty`);
    } else await page.$eval(`.setnav [data-tab="${tab}"]`, (e) => (e as HTMLElement).click()); // Settings is drawn whole on each render
  };
  for (const tab of [...tabs, 'edupage', 'mail']) {
    await open(tab);
    await until(page, () => !!document.querySelector('.setpane .set-sec .set-row'), `karta ${tab} nemá ani jeden riadok`);
    await Bun.sleep(400); // what the tab asks a service for (connectors, phones) comes in
    const odd = await page.evaluate((max) => {
      const pane = document.querySelector('.setpane')!;
      const out: string[] = [];
      const top = pane.querySelector(':scope > .mailset') || pane;
      for (const el of top.children) if (!el.matches('.set-sec, .set-foot, .err, .mailset, .set-page')) out.push(`mimo sekcie: ${el.tagName.toLowerCase()}.${el.className} „${(el as HTMLElement).innerText.slice(0, 50)}“`);
      for (const card of pane.querySelectorAll('.set-card')) {
        for (const el of card.children) if (!el.matches('.set-row, .set-sub, .slist, datalist')) out.push(`v karte niečo iné ako riadok: ${el.tagName.toLowerCase()}.${el.className}`);
      }
      for (const el of pane.querySelectorAll('label.bcheck, label.toggle, .setpane > p.hint, .set-card > p')) out.push(`starý tvar: ${el.tagName.toLowerCase()}.${el.className}`);
      for (const n of pane.querySelectorAll('.set-note')) {
        const t = (n as HTMLElement).innerText.trim();
        if (t.length > max) out.push(`dlhá poznámka (${t.length}): „${t.slice(0, 60)}…“`);
      }
      return out;
    }, NOTE_MAX);
    if (odd.length) fail(`karta ${tab}: ${odd.slice(0, 4).join('; ')}`);
    const height = await page.evaluate(() => {
      (document.querySelector('.settings') as HTMLElement).style.height = 'auto';
      (document.querySelector('.setpane') as HTMLElement).style.overflow = 'visible';
      return document.querySelector('.settings')!.getBoundingClientRect().height;
    });
    await page.setViewport({ width: 1100, height: Math.ceil(Math.min(7000, height + 120)) });
    await Bun.sleep(200);
    // Settings is drawn whole on each render: a render between finding the pane and taking it detaches it, so again.
    for (let i = 0; ; i++) {
      try { await (await page.$('.panel:has(> .settings)'))!.screenshot({ path: `${import.meta.dir}/out/nastavenia-${tab}.png` }); break; }
      catch (e) { if (i === 4 || !/detached/i.test(String(e))) throw e; await Bun.sleep(100); }
    }
    await page.evaluate(() => { (document.querySelector('.settings') as HTMLElement).style.height = ''; (document.querySelector('.setpane') as HTMLElement).style.overflow = ''; });
    await page.setViewport({ width: 1366, height: 768 });
  }

  // A long list shows its first rows and opens and closes the rest: EduPage's 18 kinds of notices.
  await open('edupage');
  const kinds = () => page.evaluate(() => document.querySelectorAll('.setpane .ekind').length);
  if (await kinds() !== 5) fail(`EduPage ukazuje ${await kinds()} typov oznamov namiesto prvých 5`);
  await page.focus('[data-root="all:edu-kinds"]');
  await key('Enter');
  await until(page, () => document.querySelectorAll('.setpane .ekind').length > 5 && /menej/.test((document.querySelector('[data-root="all:edu-kinds"]') as HTMLElement).innerText), '„Ukázať všetky“ zoznam nerozbalí');
  await page.focus('[data-root="all:edu-kinds"]');
  await key('Enter');
  await until(page, () => document.querySelectorAll('.setpane .ekind').length === 5, '„Ukázať menej“ zoznam nezbalí');
  await page.$eval('[data-root="set-back"]', (e) => (e as HTMLElement).click());
  await until(page, () => !!document.querySelector('[data-root="page:edupage"]'), '„‹ Účty“ sa nevráti do Účtov');

  // An arrow row opens by Enter, stays open across tabs and closes by Enter again.
  await page.$eval('.setnav [data-tab="messages"]', (e) => (e as HTMLElement).click());
  // Vzhľad chatov shows what each choice looks like, also „Rovnako“.
  await until(page, () => document.querySelectorAll('.setpane .lookdemo .bubble').length === 3, 'Vzhľad chatov neukazuje ukážku správ');
  const more = '[data-root="more:windows-how"]';
  await page.waitForSelector(more, { timeout: 5000 }).catch(() => fail('Správy nemajú riadok „Ako fungujú okná na čítanie“ so šípkou'));
  const state = () => page.evaluate((sel) => ({ open: document.querySelector(sel)?.getAttribute('aria-expanded'), sub: !!document.querySelector('[data-key="sub:windows-how"]') }), more);
  if ((await state()).sub) fail('podrobnosti sú rozbalené bez toho, aby som ich chcel');
  await page.focus(more);
  await key('Enter');
  await until(page, () => document.querySelector('[data-root="more:windows-how"]')?.getAttribute('aria-expanded') === 'true' && !!document.querySelector('[data-key="sub:windows-how"]'), 'Enter riadok so šípkou nerozbalí');
  await page.$eval('.setnav [data-tab="feed"]', (e) => (e as HTMLElement).click());
  await page.$eval('.setnav [data-tab="messages"]', (e) => (e as HTMLElement).click());
  await until(page, () => !!document.querySelector('[data-key="sub:windows-how"]'), 'po prepnutí karty sa rozbalený riadok zbalil');
  await page.focus(more);
  await key('Enter');
  await until(page, () => document.querySelector('[data-root="more:windows-how"]')?.getAttribute('aria-expanded') === 'false' && !document.querySelector('[data-key="sub:windows-how"]'), 'druhý Enter riadok nezbalí');
  const s = await state();
  if (s.open !== 'false') fail('riadok so šípkou nehovorí, že je zbalený');

  // On a narrow window (560 px) nothing sticks out of its row.
  await page.setViewport({ width: 560, height: 900 });
  for (const tab of [...tabs, 'edupage', 'mail']) {
    await open(tab);
    await Bun.sleep(300);
    const wide = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.setpane .set-row')]
      .filter((r) => r.scrollWidth > r.clientWidth + 1).map((r) => `${r.innerText.split('\n')[0]} (${r.scrollWidth} > ${r.clientWidth})`));
    if (wide.length) fail(`karta ${tab} na úzkom okne pretečie: ${wide.slice(0, 3).join('; ')}`);
  }
  // The close button stands beside the tabs, never over one (a click there would close Settings).
  const under = await page.evaluate(() => {
    const nav = document.querySelector('.setnav')!;
    const x = document.querySelector('.panel .pclose')?.getBoundingClientRect();
    if (!x || !x.width) return ['(Zavrieť sa neukazuje)'];
    const hit = new Set<string>();
    for (let left = 0; left <= nav.scrollWidth; left += 20) { // wherever the strip is scrolled
      nav.scrollLeft = left;
      const n = nav.getBoundingClientRect();
      for (const b of nav.querySelectorAll<HTMLElement>('[data-tab]')) {
        const r = b.getBoundingClientRect();
        if (Math.min(r.right, n.right) > x.left && Math.max(r.left, n.left) < x.right && r.top < x.bottom && r.bottom > x.top) hit.add(b.innerText);
      }
    }
    nav.scrollLeft = 0;
    return [...hit];
  });
  if (under.length) fail(`na úzkom okne je Zavrieť nad kartou ${under.join(', ')}`);
  await page.setViewport({ width: 1366, height: 768 });
}
