import { fail, until, type Weft } from './weft.ts';

type Box = { x: number; y: number; w: number; h: number };
const mid = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

export default async function ({ page, openChat }: Weft) {
  // A reading window is open (an earlier check may have ended it): outside one the answer to the long message below
  // would wait under it as „Nové správy čakajú“ and move the chat while the mouse measures.
  await page.evaluate(async () => {
    const now = Date.now();
    await fetch('/_matrix/client/v3/user/me/account_data/sk.karchi.window', { method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('ep_token')}` },
      body: JSON.stringify({ day: new Date().toLocaleDateString('sv'), start: now - 1000, end: now + 3600e3, used: 1, count: 3, minutes: 60 }) });
  });
  await until(page, () => !!document.querySelector('.sidehead .reveal.on'), 'okno na čítanie sa neotvorilo');
  await openChat('Výlet na Kriváň');
  const frame = () => page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
  // The chat still draws and scrolls to its end after it opens or the window changes: measure once nothing moved for
  // 10 frames.
  const settle = () => page.evaluate(() => new Promise<void>((ok) => {
    const box = document.querySelector('[data-scroll=chat]')!;
    let last = '', same = 0;
    const tick = () => {
      const now = `${box.scrollTop}|${box.scrollHeight}|${box.clientWidth}|${box.querySelectorAll('[data-event]').length}|${document.querySelector('.msgs .mrow:hover')?.getBoundingClientRect().top}`;
      same = now === last ? same + 1 : 0;
      last = now;
      if (same >= 10) ok(); else requestAnimationFrame(tick);
    };
    tick();
  }));
  await settle();
  // The pretend person answers everything he sends 3 s later, which moves the chat: measure only once that came.
  const answered = (what: string) => page.waitForFunction((what: string) => {
    const last = [...document.querySelectorAll<HTMLElement>('[data-scroll=chat] .msg')].slice(-2);
    return last.length === 2 && last[0]!.innerText.includes(what) && !last[1]!.classList.contains('mine');
  }, { timeout: 10_000 }, what).catch(() => fail(`na správu „${what}“ neprišla odpoveď`));
  // Ids of messages whose bar is visible now.
  const shown = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-scroll=chat] .macts')]
    .filter((b) => getComputedStyle(b).visibility === 'visible')
    .map((b) => b.closest<HTMLElement>('[data-event]')!.dataset.event!));
  const box = (sel: string) => page.evaluate((sel) => {
    const r = document.querySelector(sel)?.getBoundingClientRect();
    return r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
  }, sel);
  // Two neighbouring messages fully in sight, the newest ones (theirs or his).
  const pair = await page.evaluate(() => {
    const chat = document.querySelector('[data-scroll=chat]')!.getBoundingClientRect();
    const rows = [...document.querySelectorAll<HTMLElement>('[data-scroll=chat] .msg[data-event]:not(.pending)')].filter((m) => {
      const r = m.querySelector(':scope > .mrow')!.getBoundingClientRect();
      return r.top > chat.top + 50 && r.bottom < chat.bottom - 50;
    });
    const ab = rows.slice(-2);
    return ab.length < 2 ? null : {
      chat: { x: chat.left, y: chat.top, w: chat.width, h: chat.height },
      msgs: ab.map((m) => ({ id: m.dataset.event!, mine: m.classList.contains('mine') })),
    };
  });
  if (!pair) return fail('v chate nie sú dve správy celé na obrazovke');
  const [a, b] = pair.msgs as [{ id: string; mine: boolean }, { id: string; mine: boolean }];
  const sel = (id: string, rest: string) => `[data-scroll=chat] .msg[data-event="${id.replace(/"/g, '\\"')}"] ${rest}`;

  // 1. The empty place beside a message (not its bubble) is its line: the bar comes at once.
  const rowA = (await box(sel(a.id, '> .mrow')))!;
  const side = { x: a.mine ? pair.chat.x + 24 : pair.chat.x + pair.chat.w - 40, y: mid(rowA).y };
  await page.mouse.move(5, 5);
  await page.mouse.move(side.x, side.y);
  await frame();
  const s1 = await shown();
  if (s1.length !== 1 || s1[0] !== a.id) fail(`myš na prázdnom mieste vedľa správy neukáže jej lištu (ukázané lišty: ${s1.length})`);

  // 2. Over to the next message: its bar at once, the previous one gone at once, never two.
  const bubB = (await box(sel(b.id, '> .mrow .bubble')))!;
  await page.mouse.move(mid(bubB).x, mid(bubB).y);
  await frame();
  const s2 = await shown();
  if (s2.length !== 1 || s2[0] !== b.id) fail(`po prechode na ďalšiu správu nie je ukázaná práve jej lišta (ukázaných líšt: ${s2.length})`);

  // 3. From the bubble to the bar's first reaction: the bar never goes on the way.
  const qr = (await box(sel(b.id, '> .mrow > .macts button')))!;
  const from = mid(bubB), to = mid(qr);
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12);
    const s = await shown();
    if (s.length !== 1 || s[0] !== b.id) fail(`cestou z bubliny na lištu lišta zmizne alebo sa ukáže iná (krok ${i})`);
  }
  const hit = await page.evaluate((x, y) => !!document.elementFromPoint(x, y)?.closest('.macts'), to.x, to.y);
  if (!hit) fail('tlačidlo v lište sa nedá trafiť myšou');

  // 3b. For every message in sight its bar is beside its bubble (never over, under or in it: Karchi, 2026-12-08), whole
  // inside the chat, and the same way reaches its ⋯ (its far end), also for long messages in narrower windows.
  const places = new Set<string>();
  const walkAll = async () => {
    await frame();
    const ids = await page.evaluate(() => {
      const chat = document.querySelector('[data-scroll=chat]')!.getBoundingClientRect();
      return [...document.querySelectorAll<HTMLElement>('[data-scroll=chat] .msg[data-event]:not(.pending)')].filter((m) => {
        const r = m.querySelector(':scope > .mrow .bubble')?.getBoundingClientRect();
        return r && r.top > chat.top + 40 && r.bottom < chat.bottom;
      }).map((m) => m.dataset.event!);
    });
    for (const id of ids) {
      const near = (await box(sel(id, '> .mrow .bubble')))!;
      await page.mouse.move(mid(near).x, mid(near).y, { steps: 3 });
      // Measured again once it stands still: hovering may ask who saw it and the chat, kept at its end, moves up.
      await settle();
      const bub = (await box(sel(id, '> .mrow .bubble')))!;
      if (!(await shown()).includes(id)) {
        await page.mouse.move(mid(bub).x, mid(bub).y);
        await frame();
        if (!(await shown()).includes(id)) fail('myš na bubline správy neukáže jej lištu');
      }
      const end = await box(sel(id, '> .mrow > .macts > button:last-child'));
      if (!end) return fail('správa pod myšou nemá lištu');
      const place = await page.evaluate((s, b) => {
        const bar = document.querySelector(s)!, a = bar.getBoundingClientRect();
        const c = document.querySelector('[data-scroll=chat]')!.getBoundingClientRect();
        const mine = !!bar.closest('.msg.mine');
        const beside = mine ? a.right <= b.x + 1 : a.left >= b.x + b.w - 1;
        const level = a.top < b.y + b.h && a.bottom > b.y;
        const inside = a.left >= c.left && a.right <= c.right && a.top >= c.top && a.bottom <= c.bottom;
        return !beside || !level ? 'mimo boku' : !inside ? 'mimo chatu' : bar.classList.contains('tight') ? 'vedľa bez „Videné“' : 'vedľa';
      }, sel(id, '> .mrow > .macts'), bub);
      if (!place.startsWith('vedľa')) fail(`lišta správy nie je na boku bubliny celá v chate (${place})`);
      places.add(place);
      const f = mid(bub), t = mid(end);
      for (let i = 1; i <= 10; i++) {
        await page.mouse.move(f.x + ((t.x - f.x) * i) / 10, f.y + ((t.y - f.y) * i) / 10);
        const s = await shown();
        if (s.length !== 1 || s[0] !== id) fail(`cestou z bubliny na ⋯ lišty (${place}) lišta zmizne alebo sa ukáže iná (krok ${i})`);
      }
    }
  };
  await walkAll();

  // 4. ↑ in the empty message box picks the newest message: only its bar shows while the mouse rests on another line.
  await page.mouse.move(side.x, side.y);
  await frame();
  await page.focus('.ccompose textarea');
  await page.keyboard.press('ArrowUp');
  await until(page, () => !!document.querySelector('[data-scroll=chat] .msg.picked'), '↑ v prázdnom poli správy nevyberie správu');
  await frame();
  const picked = await page.evaluate(() => document.querySelector<HTMLElement>('[data-scroll=chat] .msg.picked')!.dataset.event!);
  const s4 = await shown();
  if (s4.length !== 1 || s4[0] !== picked) fail(`pri správe vybranej klávesnicou je ukázaných líšt ${s4.length}, nie len jej`);
  // Esc gives the keys back without the mouse moving: the bar is the resting mouse's message's again.
  await page.keyboard.press('Escape');
  await until(page, () => !document.querySelector('[data-scroll=chat] .msg.picked'), 'Esc nezruší výber správy');
  await frame();
  const s4b = await shown();
  if (s4b.length !== 1 || s4b[0] !== a.id) fail(`po Esc bez pohnutia myšou nie je ukázaná lišta správy pod myšou (ukázaných líšt: ${s4b.length})`);
  await page.focus('.ccompose textarea');
  await page.keyboard.press('ArrowUp');
  await until(page, () => !!document.querySelector('[data-scroll=chat] .msg.picked'), '↑ v prázdnom poli správy nevyberie správu');
  // The mouse moves on a line: the bar is that message's again, one.
  const rowNow = (await box(sel(a.id, '> .mrow')))!;
  await page.mouse.move(side.x, mid(rowNow).y + 1);
  await frame();
  const s5 = await shown();
  if (s5.length !== 1 || s5[0] !== a.id) fail(`po pohnutí myšou nie je ukázaná len lišta správy pod myšou (ukázaných líšt: ${s5.length})`);
  await page.screenshot({ path: 'features/out/lista-reakcii.png' });

  // 5. A long message of his in a narrower window: its bar goes over or under it, and the way there holds too.
  await page.focus('.ccompose textarea');
  await page.keyboard.type('Zoberiem aj mapu, termosku, náhradné ponožky, čelovku s batériami, lekárničku, pršiplášť a niečo sladké na vrchol, aby sme mali čo jesť, keď budeme čakať na ostatných pri chate.');
  await page.keyboard.press('Enter');
  await until(page, () => [...document.querySelectorAll('[data-scroll=chat] .msg.mine:not(.pending)')].some((e) => (e as HTMLElement).innerText.includes('niečo sladké')), 'dlhá správa sa neodoslala');
  await answered('niečo sladké');
  const vp = page.viewport()!;
  await page.setViewport({ ...vp, width: 1200 });
  await settle();
  await walkAll();
  await page.screenshot({ path: 'features/out/lista-reakcii-uzke.png' });
  // ↑ picks a long message the mouse never came to: its bar is placed too, whole inside the chat.
  await page.mouse.move(5, 5);
  await page.focus('.ccompose textarea');
  await page.keyboard.type('A ešte jedna dlhá: kto zoberie plynový varič, kartušu, hrnček, čaj, cukor a zápalky, nech si to rozdelíme rovnomerne medzi všetkých, čo idú hore na chatu.');
  await page.keyboard.press('Enter');
  await until(page, () => [...document.querySelectorAll('[data-scroll=chat] .msg.mine:not(.pending)')].some((e) => (e as HTMLElement).innerText.includes('plynový varič')), 'druhá dlhá správa sa neodoslala');
  await answered('plynový varič');
  await settle();
  await page.focus('.ccompose textarea');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp'); // past the answer, to his own
  await until(page, () => !!document.querySelector<HTMLElement>('[data-scroll=chat] .msg.picked')?.innerText.includes('plynový varič'), '↑ ↑ v prázdnom poli správy nevyberie dlhú správu');
  await frame();
  const pickedInside = () => page.evaluate(() => {
    const c = document.querySelector('[data-scroll=chat]')!.getBoundingClientRect();
    const b = document.querySelector('[data-scroll=chat] .msg.picked .macts')!.getBoundingClientRect();
    return b.left >= c.left && b.right <= c.right && b.top >= c.top && b.bottom <= c.bottom;
  });
  if (!(await pickedInside())) fail('lišta dlhej správy vybranej klávesnicou presahuje okraj chatu');
  // The mouse comes to the other long message (its bar placed over it) and leaves the chat: the picked one keeps its place.
  const firstLong = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-scroll=chat] .msg.mine')].find((e) => e.innerText.includes('niečo sladké'))!.dataset.event!);
  const fl = (await box(sel(firstLong, '> .mrow .bubble')))!;
  await page.mouse.move(mid(fl).x, mid(fl).y, { steps: 3 });
  await frame();
  await page.mouse.move(5, 5, { steps: 3 });
  await frame();
  if (!(await pickedInside())) fail('po prechode myšou cez inú dlhú správu lišta vybranej správy presahuje okraj chatu');
  await page.keyboard.press('Escape');
  await page.setViewport(vp);
  // And a chat narrower than 800 px (no quick reactions in the bar).
  await page.setViewport({ ...vp, width: 1000 });
  await settle();
  await walkAll();
  await page.setViewport(vp);
  // 6. A message taller than the chat: the bar is beside the part in sight.
  await page.focus('.ccompose textarea');
  for (let i = 1; i <= 60; i++) {
    await page.keyboard.type(`Riadok ${i} zoznamu vecí`);
    if (i < 60) { await page.keyboard.down('Shift'); await page.keyboard.press('Enter'); await page.keyboard.up('Shift'); }
  }
  await page.keyboard.press('Enter');
  await until(page, () => [...document.querySelectorAll('[data-scroll=chat] .msg.mine:not(.pending)')].some((e) => (e as HTMLElement).innerText.includes('Riadok 60')), 'vysoká správa sa neodoslala');
  await answered('Riadok 60');
  await settle();
  const tallId = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-scroll=chat] .msg.mine')].find((e) => e.innerText.includes('Riadok 60'))!.dataset.event!);
  const tb = (await box(sel(tallId, '> .mrow .bubble')))!;
  if (tb.h < pair.chat.h) fail(`vysoká správa nie je vyššia ako chat (${tb.h} < ${pair.chat.h}), kontrola to neoverila`);
  await page.mouse.move(tb.x + tb.w / 2, Math.min(tb.y + tb.h, pair.chat.y + pair.chat.h) - 60, { steps: 3 });
  await frame();
  const tall = await page.evaluate((s) => {
    const bar = document.querySelector(s)!, a = bar.getBoundingClientRect();
    const b = bar.closest('.mrow')!.querySelector('.bubble')!.getBoundingClientRect();
    const c = document.querySelector('[data-scroll=chat]')!.getBoundingClientRect();
    return getComputedStyle(bar).visibility === 'visible' && a.right <= b.left + 1 && a.top >= c.top && a.bottom <= c.bottom;
  }, sel(tallId, '> .mrow > .macts'));
  if (!tall) fail('pri správe vyššej ako chat lišta nie je na boku jej viditeľnej časti');
  console.error(`lista-reakcii: lišty ${[...places].join(', ')}`);
}
