import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, base, openChat }: Weft) {
  const get = async <T>(path: string) => (await (await fetch(`${base}${path}`)).json()) as T;
  const shot = (name: string) => page.screenshot({ path: `features/out/skupina-hlavicky-${name}.png` });
  const click = async (sel: string, words: string) => {
    const hit = await page.evaluate((s, w) => { const el = [...document.querySelectorAll<HTMLElement>(s)].find((e) => e.innerText.includes(w)); el?.click(); return !!el; }, sel, words);
    if (!hit) fail(`nie je tu „${words}“`);
  };
  page.on('dialog', (d) => void d.accept().catch(() => {}));
  // The pretend server numbers the groups it makes; other checks may have made some.
  const made = (await get<{ groups: unknown[] }>('/_demo/groups')).groups.length, COPY = `!group${made + 1}:demo.localhost`;
  await get('/_demo/facegroup');
  const faces = (sel: string) => page.waitForFunction((s) => { const p = [...document.querySelectorAll(s)].map((e) => [...e.querySelectorAll<HTMLImageElement>('.av.faces > img.face')]).find((x) => x.length); return p?.length === 2 && p.every((i) => i.complete && i.naturalWidth > 0); }, { timeout: 8000 }, sel);
  await faces('.side .item').catch(() => fail('v inboxe nemá skupina bez fotky dve tváre'));
  await openChat('Partia z hôr');
  await faces('.chead .cwho').catch(() => fail('v hlavičke nemá skupina bez fotky dve tváre'));
  await shot('01-skupina');

  await page.click('.chead .more');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.mi')].some((e) => e.innerText.includes('Pridať niekoho bez účtu')), 'menu skupiny nemá „Pridať niekoho bez účtu…“');
  await click('.mi', 'Pridať niekoho bez účtu');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.cmd.mirror .res')].some((e) => e.innerText.includes('Marek Bielik')), 'v zozname nie je Marek z WhatsAppu');
  await click('.cmd.mirror .res', 'Marek Bielik');
  await until(page, () => !!document.querySelector('.cmd.mirror .mirrorintro'), 'po výbere sa neukázalo nastavenie');
  await click('.cmd.mirror .set-toggle', 'Poslať celú históriu');
  await until(page, () => /Aj staré fotky a súbory\s+Spolu: 1/.test(document.querySelector<HTMLElement>('.cmd.mirror')!.innerText), 'pri celej histórii sa nedá vybrať, či aj fotky');
  await click('.cmd.mirror .set-toggle', 'Aj staré fotky a súbory');
  await click('.cmd.mirror .chip.go', 'Vytvoriť skupinu');
  await until(page, () => document.querySelector('.mirrorhint')?.textContent?.includes('Posiela sa na WhatsApp: Marek Bielik') === true, 'pod menom skupiny nie je „Posiela sa na WhatsApp: Marek Bielik“');
  const { groups } = await get<{ groups: { avatar?: { url?: string } }[] }>('/_demo/groups');
  const url = groups[made]?.avatar?.url;
  if (!url?.startsWith('mxc://') || /av-tomas/.test(url)) fail(`skupina na WhatsAppe nedostala spoločnú fotku: ${url}`);

  // The line stands between the name and the messages, at every width, with a long name too.
  for (const [w, height] of [[1366, 768], [900, 700], [390, 800]] as const) {
    await page.setViewport({ width: w, height });
    await Bun.sleep(150);
    const at = await page.evaluate(() => {
      const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
      const [name, line, head, pane] = ['.chead .ctitle', '.mirrorhint', '.chead.float', '.detail.chat'].map(box) as [DOMRect, DOMRect, DOMRect, DOMRect];
      return { gap: line.top - name.bottom, under: head.bottom - line.bottom, left: line.left - pane.left, right: pane.right - line.right, name: (() => { const b = document.querySelector<HTMLElement>('.mirrorhint b')!; const all = document.createRange(); all.selectNodeContents(b); return all.getBoundingClientRect().width > b.getBoundingClientRect().width + 0.02; })() };
    });
    if (at.name) fail(`pri šírke ${w} riadok nehovorí celé meno, komu sa posiela`);
    if (at.gap < 2) fail(`pri šírke ${w} riadok prekrýva meno skupiny (medzera ${at.gap} px)`);
    if (at.under < 2) fail(`pri šírke ${w} riadok zasahuje do správ (${at.under} px)`);
    if (at.left < 0 || at.right < 0) fail(`pri šírke ${w} riadok trčí z okna: ${JSON.stringify(at)}`);
    await shot(`02-hlavicka-${w}`);
  }
  await page.setViewport({ width: 1366, height: 768 });

  // A copy without a picture: one click gives it the group's.
  await page.evaluate(async (room) => { await fetch(`/_matrix/client/v3/rooms/${encodeURIComponent(room)}/state/m.room.avatar`, { method: 'PUT', headers: { authorization: `Bearer ${localStorage.getItem('ep_token')}` }, body: '{}' }); }, COPY);
  await click('.mirrorhint .ghost', 'Nastaviť');
  await until(page, () => document.querySelector<HTMLElement>('.cmd.mirror')?.innerText.includes('Kópia nemá fotku') === true, 'kópia bez fotky to nehovorí');
  await shot('03-kopia-bez-fotky');
  await click('.cmd.mirror .ghost', 'Dať fotku');
  await until(page, () => document.querySelector<HTMLElement>('.cmd.mirror')?.innerText.includes('Kópia nemá fotku') === false, 'kópia po kliknutí fotku nedostala');
  const copy = await get<{ state: { type: string; content: { url?: string } }[] }>(`/_demo/room?id=${encodeURIComponent(COPY)}`);
  if (!copy.state.findLast((e) => e.type === 'm.room.avatar')?.content.url?.startsWith('mxc://')) fail('kópia nemá fotku na serveri');
}
