import { GROUP, readingWindow, skupina } from './pomoc.ts';
import { fail, until, type Weft } from './weft.ts';

export default async function (w: Weft) {
  const { page, openChat } = w, { get, say, line, sent, wait, told, click, COPY } = await skupina(w);
  /** Karchi's reactions in the copy that say who of the group read a message, as „message key“. */
  const keys = async (copy: string) => {
    const all = await line(copy), gone = new Set(all.filter((e) => e.type === 'm.room.redaction').map((e) => String(e.redacts ?? e.content.redacts)));
    return all.filter((e) => e.type === 'm.reaction' && (e.content['sk.karchi.mirror'] as { kind?: string } | undefined)?.kind === 'readers' && !gone.has(e.event_id)).map((e) => {
      const r = e.content['m.relates_to'] as { event_id: string; key: string };
      return `${all.find((x) => x.event_id === r.event_id)?.content.body} ${r.key}`;
    });
  };
  const react = (copy: string, want: string) => wait(async () => (await keys(copy)).join() === want, async () => `v kópii má byť „${want || 'žiadna reakcia'}“, je: ${(await keys(copy)).join(' | ') || 'nič'}`);
  const shot = (name: string) => page.screenshot({ path: `features/out/skupina-kto-cital-${name}.png` });
  const shown = (words: string) => wait(async () => await page.evaluate((w) => [...document.querySelectorAll<HTMLElement>('.msg')].some((e) => e.innerText.includes(w)), words), async () => `v chate nevidno „${words}“`);
  page.on('dialog', (d) => { void d.accept().catch(() => {}); });
  await readingWindow(page, 600_000);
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
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.side .item')].some((e) => e.innerText.includes('/videli')), 'v zozname nie je riadok kópie s /videli');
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
