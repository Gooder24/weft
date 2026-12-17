import { fail, until, type Weft } from './weft.ts';

type Ev = { event_id: string; type: string; sender: string; content: Record<string, unknown>; redacts?: string };
const ME = '@you:demo.localhost', GROUP = '!krivan:demo.localhost';

export default async function ({ page, base, openChat }: Weft) {
  const get = async <T>(path: string) => (await (await fetch(`${base}${path}`)).json()) as T;
  const say = (chat: string, who: string, text: string, answer = '') => get(`/_demo/say?chat=${encodeURIComponent(chat)}&who=${who}&text=${encodeURIComponent(text)}&answer=${encodeURIComponent(answer)}`);
  const line = async (room: string) => (await get<{ timeline?: Ev[] }>(`/_demo/room?id=${encodeURIComponent(room)}`)).timeline ?? [];
  const sent = async (room: string) => (await line(room)).filter((e) => e.sender === ME && e.type === 'm.room.message').map((e) => String(e.content.body));
  /** Karchi's reactions in the copy that say who of the group read a message, as „message key“. */
  const keys = async (copy: string) => {
    const all = await line(copy), gone = new Set(all.filter((e) => e.type === 'm.room.redaction').map((e) => String(e.redacts ?? e.content.redacts)));
    return all.filter((e) => e.type === 'm.reaction' && (e.content['sk.karchi.mirror'] as { kind?: string } | undefined)?.kind === 'readers' && !gone.has(e.event_id)).map((e) => {
      const r = e.content['m.relates_to'] as { event_id: string; key: string };
      return `${all.find((x) => x.event_id === r.event_id)?.content.body} ${r.key}`;
    });
  };
  const wait = async (ok: () => Promise<boolean>, what: () => Promise<string>) => { for (let i = 0; i < 80; i++) { if (await ok()) return; await Bun.sleep(100); } fail(await what()); };
  const told = (room: string, words: string) => wait(async () => (await sent(room)).some((x) => x.includes(words)), async () => `neprišlo „${words}“, prišlo: ${(await sent(room)).join(' | ')}`);
  const react = (copy: string, want: string) => wait(async () => (await keys(copy)).join() === want, async () => `v kópii má byť „${want || 'žiadna reakcia'}“, je: ${(await keys(copy)).join(' | ') || 'nič'}`);
  const click = async (sel: string, words: string) => {
    if (!await page.evaluate((s, w) => { const el = [...document.querySelectorAll<HTMLElement>(s)].find((e) => e.innerText.includes(w)); el?.click(); return !!el; }, sel, words)) fail(`nie je tu „${words}“`);
  };
  const shot = (name: string) => page.screenshot({ path: `features/out/skupina-kto-cital-${name}.png` });
  const shown = (words: string) => wait(async () => await page.evaluate((w) => [...document.querySelectorAll<HTMLElement>('.msg')].some((e) => e.innerText.includes(w)), words), async () => `v chate nevidno „${words}“`);
  const made = (await get<{ groups: unknown[] }>('/_demo/groups')).groups.length, COPY = `!group${made + 1}:demo.localhost`;
  page.on('dialog', (d) => { void d.accept().catch(() => {}); });
  await page.evaluate(async () => {
    const now = Date.now();
    await fetch('/_matrix/client/v3/user/me/account_data/sk.karchi.window', { method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('ep_token')}` },
      body: JSON.stringify({ day: new Date().toLocaleDateString('sv'), start: now - 500, end: now + 600_000, used: 1, count: 3, minutes: 10 }) });
  });
  await until(page, () => !!document.querySelector('.sidehead .reveal.on'), 'okno na čítanie sa neotvorilo');

  // Turned on when the copy is made.
  await openChat('Výlet na Kriváň');
  await page.click('.chead .more');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.mi')].some((e) => e.innerText.includes('Pridať niekoho bez účtu')), 'menu skupiny nemá „Pridať niekoho bez účtu…“');
  await click('.mi', 'Pridať niekoho bez účtu');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.cmd.mirror .res')].some((e) => e.innerText.includes('Marek Bielik')), 'v zozname nie je Marek z WhatsAppu');
  await page.keyboard.type('marek');
  await page.keyboard.press('Enter');
  await until(page, () => !!document.querySelector('.cmd.mirror .mirrorintro'), 'po výbere sa neukázalo nastavenie');
  const row = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.cmd.mirror .set-toggle')].find((e) => e.innerText.includes('Smie vidieť, kto číta'))?.innerText);
  if (!row?.includes('/videli')) fail(`pri vytváraní nie je „Smie vidieť, kto číta“: ${row}`);
  await click('.cmd.mirror .set-toggle', 'Smie vidieť, kto číta');
  await until(page, () => document.querySelector<HTMLElement>('.cmd.mirror .mirrorintro')!.innerText.includes('/videli'), 'prvá správa v kópii nehovorí o /videli');
  await shot('01-zapnut');
  await click('.cmd.mirror .chip.go', 'Vytvoriť skupinu');
  await until(page, () => !!document.querySelector('.mirrorhint')?.textContent?.includes('Marek Bielik'), 'kópia nevznikla');
  await told(GROUP, 'kto z vás ktorú správu má prečítanú');
  await told(COPY, 'odpovedz na ňu /videli');

  // He asks who has a message read; the group never sees the question.
  await say('krivan', 'peter', 'Kto berie stan?');
  await told(COPY, 'Peter: Kto berie stan?');
  await get('/_demo/read?chat=krivan&who=zuzka');
  await say(COPY, 'marek', '/videli', 'Kto berie stan?');
  await told(COPY, 'Videli: ');
  const answer = (await sent(COPY)).findLast((x) => x.startsWith('Videli: '))!;
  if (!/Videli: \S+ Zuzana/.test(answer) || !answer.includes('Či videli, nevidno: Tomáš') || answer.includes('Peter')) fail(`/videli odpovedalo zle: ${answer}`);
  if ((await sent(GROUP)).some((x) => x.includes('/videli'))) fail('/videli prišlo do skupiny');
  await click('.side .item', '/videli');
  await until(page, () => !!document.querySelector('.mirrorhint')?.textContent?.includes('Kópia skupiny'), 'kópia sa neotvorila');
  await shown('Či videli, nevidno');
  await shot('02-videli');

  // A poll turns the reactions on; one reader shows by their sign, all by ✅.
  await say(COPY, 'marek', '/nastavenia');
  await told(COPY, 'Reakcie na správach: vypnuté');
  await wait(async () => (await line(COPY)).some((e) => e.type === 'org.matrix.msc3381.poll.start'), async () => 'v kópii nie je anketa');
  await get(`/_demo/vote?chat=${encodeURIComponent(COPY)}&who=marek&answer=react`);
  await told(COPY, 'Reakcie na správach sú zapnuté.');
  const sign = /(\S+) Zuzana/.exec(answer)![1]!;
  await react(COPY, `Peter: Kto berie stan? ${sign}`);
  await get('/_demo/read?chat=krivan&who=tomas_m');
  await react(COPY, 'Peter: Kto berie stan? ✅');
  await shown('Reakcie na správach sú zapnuté');
  await shot('03-reakcie');
  if ((await sent(GROUP)).some((x) => /\/nastavenia|Reakcie/.test(x))) fail('nastavenia prišli do skupiny');

  // Off: the reactions go and the copy is told.
  await click('.mirrorhint .ghost', 'Nastaviť');
  await until(page, () => !!document.querySelector('.cmd.mirror .set-toggle'), 'Nastaviť neotvorilo nastavenie kópie');
  await until(page, () => document.querySelector<HTMLElement>('.cmd.mirror')!.innerText.includes('Reakcie na správach majú zapnuté.'), 'nastavenie nehovorí, že reakcie majú zapnuté');
  await shot('04-nastavenie');
  await click('.cmd.mirror .set-toggle', 'Smie vidieť, kto číta');
  await react(COPY, '');
  await told(COPY, 'tu už nevidno');
  await click('.cmd.mirror .danger', 'Skončiť');
  await told(COPY, 'Skupina sa sem už neprenáša');
  // The copy's name would stand for the group's in the checks after this one.
  await page.evaluate(async (room) => { await fetch(`/_matrix/client/v3/rooms/${encodeURIComponent(room)}/state/m.room.name`, { method: 'PUT', headers: { authorization: `Bearer ${localStorage.getItem('ep_token')}` }, body: JSON.stringify({ name: 'Stará kópia' }) }); }, COPY);
}
