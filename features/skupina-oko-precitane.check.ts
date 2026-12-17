import { fail, until, type Weft } from './weft.ts';

type Ev = { event_id: string; type: string; sender: string; content: Record<string, unknown> };
const ME = '@you:demo.localhost', GROUP = '!krivan:demo.localhost';

export default async function ({ page, base, openChat }: Weft) {
  const get = async <T>(path: string) => (await (await fetch(`${base}${path}`)).json()) as T;
  const say = (chat: string, who: string, text: string) => get(`/_demo/say?chat=${encodeURIComponent(chat)}&who=${who}&text=${encodeURIComponent(text)}`);
  const line = async (room: string) => (await get<{ timeline?: Ev[] }>(`/_demo/room?id=${encodeURIComponent(room)}`)).timeline ?? [];
  const sent = async (room: string) => (await line(room)).filter((e) => e.sender === ME && e.type === 'm.room.message').map((e) => String(e.content.body));
  /** Karchi's reactions that show how far somebody read, as „message sign“. */
  const signs = async () => {
    const all = await line(GROUP), gone = new Set(all.filter((e) => e.type === 'm.room.redaction').map((e) => String((e as Ev & { redacts?: string }).redacts ?? e.content.redacts)));
    return all.filter((e) => e.type === 'm.reaction' && (e.content['sk.karchi.mirror'] as { kind?: string } | undefined)?.kind === 'eye' && !gone.has(e.event_id)).map((e) => {
      const r = e.content['m.relates_to'] as { event_id: string; key: string };
      return `${all.find((x) => x.event_id === r.event_id)?.content.body} ${r.key}`;
    });
  };
  const wait = async (ok: () => Promise<boolean>, what: () => Promise<string>) => { for (let i = 0; i < 80; i++) { if (await ok()) return; await Bun.sleep(100); } fail(await what()); };
  const eye = (want: string) => wait(async () => (await signs()).join() === want, async () => `v skupine má byť „${want || 'žiadne oko'}“, je: ${(await signs()).join(' | ') || 'nič'}`);
  const told = (room: string, words: string) => wait(async () => (await sent(room)).some((x) => x.includes(words)), async () => `neprišlo „${words}“, prišlo: ${(await sent(room)).join(' | ')}`);
  const click = async (sel: string, words: string) => {
    if (!await page.evaluate((s, w) => { const el = [...document.querySelectorAll<HTMLElement>(s)].find((e) => e.innerText.includes(w)); el?.click(); return !!el; }, sel, words)) fail(`nie je tu „${words}“`);
  };
  const shot = (name: string) => page.screenshot({ path: `features/out/skupina-oko-precitane-${name}.png` });
  const shown = (sign: string, body: string) => wait(async () => await page.evaluate((s, b) => [...document.querySelectorAll<HTMLElement>('.msg')].some((e) => e.innerText.includes(b) && e.innerText.includes(s)), sign, body), async () => `v skupine nevidno ${sign} na „${body}“`);
  const made = (await get<{ groups: unknown[] }>('/_demo/groups')).groups.length, COPY = `!group${made + 1}:demo.localhost`;
  page.on('dialog', (d) => { void d.accept().catch(() => {}); });
  await page.evaluate(async () => {
    const now = Date.now();
    await fetch('/_matrix/client/v3/user/me/account_data/sk.karchi.window', { method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('ep_token')}` },
      body: JSON.stringify({ day: new Date().toLocaleDateString('sv'), start: now - 500, end: now + 600_000, used: 1, count: 3, minutes: 10 }) });
  });
  await until(page, () => !!document.querySelector('.sidehead .reveal.on'), 'okno na čítanie sa neotvorilo');

  // A copy as it always was: nobody sees who read what.
  await openChat('Výlet na Kriváň');
  await page.click('.chead .more');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.mi')].some((e) => e.innerText.includes('Pridať niekoho bez účtu')), 'menu skupiny nemá „Pridať niekoho bez účtu…“');
  await click('.mi', 'Pridať niekoho bez účtu');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.cmd.mirror .res')].some((e) => e.innerText.includes('Marek Bielik')), 'v zozname nie je Marek z WhatsAppu');
  await page.keyboard.type('marek');
  await page.keyboard.press('Enter');
  await until(page, () => !!document.querySelector('.cmd.mirror .mirrorintro'), 'po výbere sa neukázalo nastavenie');
  const off = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.cmd.mirror .set-toggle')].find((e) => e.innerText.includes('Ukázať skupine, pokiaľ čítajú'))?.innerText);
  if (!off?.includes('reakcia 👁️')) fail(`pri vytváraní nie je možnosť ukázať skupine, pokiaľ čítajú: ${off}`);
  await click('.cmd.mirror .chip.go', 'Vytvoriť skupinu');
  await until(page, () => !!document.querySelector('.mirrorhint')?.textContent?.includes('Marek Bielik'), 'kópia nevznikla');
  await say('krivan', 'peter', 'Berieme aj stan?');
  await told(COPY, 'Peter: Berieme aj stan?');
  await get(`/_demo/read?chat=${encodeURIComponent(COPY)}&who=marek`);
  await Bun.sleep(600);
  await eye('');

  // Turned on in the copy's settings, over the chat.
  await click('.mirrorhint .ghost', 'Nastaviť');
  await until(page, () => !!document.querySelector('.cmd.mirror .set-toggle'), 'Nastaviť neotvorilo nastavenie kópie');
  await click('.cmd.mirror .set-toggle', 'Ukázať skupine, pokiaľ čítajú');
  await told(GROUP, '👁️ na správe = Marek ju má prečítanú');
  await told(COPY, '/znak');
  await until(page, () => document.querySelector<HTMLElement>('.cmd.mirror')!.innerText.includes('👁️ Marek'), 'nastavenie nehovorí, kto má ktorý znak');
  await shot('01-nastavenie');
  await page.keyboard.press('Escape');

  await say('krivan', 'zuzka', 'Stan mám ja');
  await told(COPY, 'Zuzana: Stan mám ja');
  await get(`/_demo/read?chat=${encodeURIComponent(COPY)}&who=marek`);
  await eye('Stan mám ja 👁️');
  await shown('👁️', 'Stan mám ja');
  await shot('02-oko');
  await say('krivan', 'peter', 'Super, ide sa');
  await told(COPY, 'Peter: Super, ide sa');
  await eye('Stan mám ja 👁️'); // not read yet
  await get(`/_demo/read?chat=${encodeURIComponent(COPY)}&who=marek`);
  await eye('Super, ide sa 👁️');
  await shown('👁️', 'Super, ide sa');
  await shot('03-posunulo-sa');

  // He picks his own sign, in the copy; the group reads only the new one.
  await say(COPY, 'marek', '/znak 🦊');
  await told(COPY, 'Tvoj znak v skupine je odteraz 🦊.');
  await eye('Super, ide sa 🦊');
  await shown('🦊', 'Super, ide sa');
  await shot('04-iny-znak');
  if ((await sent(GROUP)).some((x) => x.includes('/znak'))) fail('príkaz na zmenu znaku prišiel do skupiny');
  await click('.side .item', '/znak');
  await until(page, () => !!document.querySelector('.mirrorhint')?.textContent?.includes('Kópia skupiny'), 'kópia sa neotvorila');
  await shot('05-kopia');

  // Off: the reaction goes away.
  await click('.mirrorhint .ghost', 'Nastaviť');
  await until(page, () => !!document.querySelector('.cmd.mirror .set-toggle'), 'Nastaviť neotvorilo nastavenie kópie');
  await click('.cmd.mirror .set-toggle', 'Ukázať skupine, pokiaľ čítajú');
  await eye('');
  await click('.cmd.mirror .danger', 'Skončiť');
  await told(COPY, 'Skupina sa sem už neprenáša');
  // The copy's name would stand for the group's in the checks after this one.
  await page.evaluate(async (room) => { await fetch(`/_matrix/client/v3/rooms/${encodeURIComponent(room)}/state/m.room.name`, { method: 'PUT', headers: { authorization: `Bearer ${localStorage.getItem('ep_token')}` }, body: JSON.stringify({ name: 'Stará kópia' }) }); }, COPY);
}
