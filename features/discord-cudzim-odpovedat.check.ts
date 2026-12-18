import { boxOf, fail, until, type Weft } from './weft.ts';

// A Discord DM with riko_kocky, who wrote to Karchi but is not his friend (the pretend server's /_demo/stranger). The
// pretend bridge refuses a message there until PUT …/v1/strangers/<id>, as discord-weft-strangers.patch does.
export default async function ({ page, base, openChat, key }: Weft) {
  const asked: string[] = [];
  let answer = false;
  page.on('dialog', (d) => { asked.push(d.message()); void (d.type() === 'confirm' && !answer ? d.dismiss() : d.accept()); });
  const shot = (name: string) => page.screenshot({ path: `features/out/discord-cudzim-odpovedat-${name}.png` });
  const demo = (what: string) => page.evaluate((u) => fetch(u).then((r) => r.json()), `${base}/_demo/${what}`) as Promise<{ room: string; allowed: string[] }>;
  const box = () => page.$eval('.ccompose textarea', (e) => (e as HTMLTextAreaElement).value);
  const write = async (text: string) => {
    await page.waitForSelector('.ccompose textarea', { timeout: 5000 }).catch(() => fail('v chate nie je políčko na správu'));
    await page.focus('.ccompose textarea');
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
  };
  const sent = (text: string, ok: boolean) => page.waitForFunction((t, good) => [...document.querySelectorAll('.msg.mine')].some((e) => e.textContent!.includes(t)
    && (good ? !!e.querySelector('.mstate.sent, .mstate.untold, .mstate.delivered') : e.classList.contains('failed'))), { timeout: 8000 }, text, ok);

  await demo('stranger');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.side .item')].some((e) => e.innerText.includes('riko_kocky')), 'chat s riko_kocky neprišiel do inboxu');
  await openChat('riko_kocky');

  // No: nothing goes, the text stays in the box.
  await write('ahoj, build je na githube');
  await Bun.sleep(600);
  if (!asked.some((m) => /nie je tvoj priateľ na Discorde\. Poslať aj tak\?/.test(m))) fail(`Weft sa pred správou cudziemu nespýtal „Poslať aj tak?“ (${asked.join(' | ') || 'žiadna otázka'})`);
  if ((await box()) !== 'ahoj, build je na githube') fail(`po „Zrušiť“ text nezostal v poli (je tam „${await box()}“)`);
  if (await page.evaluate(() => [...document.querySelectorAll('.msg.mine')].some((e) => e.textContent!.includes('build je na githube')))) fail('po „Zrušiť“ správa aj tak odišla');
  if ((await demo('stranger')).allowed.length) fail('po „Zrušiť“ je človek povolený');
  await shot('01-otazka-zrusena');

  // Yes: it goes, the person is allowed, the next one goes without asking.
  answer = true;
  const before = asked.length;
  await page.keyboard.press('Enter');
  await sent('build je na githube', true).catch(() => fail('po „Poslať aj tak“ správa neodišla (most ju odmietol alebo ostala visieť)'));
  if (asked.length !== before + 1) fail(`pri „Poslať aj tak“ sa Weft pýtal ${asked.length - before}×`);
  if (!(await demo('stranger')).allowed.length) fail('súhlas sa neuložil v moste');
  await write('a máš aj návod?');
  await sent('a máš aj návod?', true).catch(() => fail('druhá správa povolenému človeku neodišla'));
  if (asked.length !== before + 1) fail('Weft sa pýtal znova pri druhej správe tomu istému človeku');
  await shot('02-odoslane');

  // A friend is never asked.
  await openChat('nova_byte');
  await write('o ôsmej?');
  await sent('o ôsmej?', true).catch(() => fail('správa priateľovi neodišla'));
  if (asked.length !== before + 1) fail('Weft sa pýtal pri správe priateľovi');

  // Settings → Účty → Discord lists him; „Vziať späť“ takes it back.
  await key('Control+,');
  await page.waitForSelector('.setnav [data-tab="accounts"]', { timeout: 8000 }).catch(() => fail('Ctrl+, neotvorí Nastavenia'));
  await page.$eval('.setnav [data-tab="accounts"]', (e) => (e as HTMLElement).click());
  await page.waitForSelector('[data-root="acct:discord"]', { timeout: 5000 }).catch(() => fail('v Účtoch nie je Discord'));
  await page.$eval('[data-root="acct:discord"]', (e) => (e as HTMLElement).click());
  await until(page, () => !!document.querySelector('[data-key="dcstranger:900000000000000003"]'), 'Nastavenia → Účty → Discord neukážu riko_kocky medzi ľuďmi mimo priateľov');
  const row = await page.$eval('[data-key="dcstranger:900000000000000003"]', (e) => (e as HTMLElement).innerText);
  if (!row.includes('riko_kocky') || !/Vziať späť/.test(row)) fail(`riadok povoleného človeka: „${row}“`);
  await boxOf(page, '[data-key="dcstranger:900000000000000003"]'); // in sight for the picture
  await shot('03-nastavenia');
  await page.$eval('[data-key="dcstranger:900000000000000003"] button', (e) => (e as HTMLElement).click());
  await until(page, () => !document.querySelector('[data-key="dcstranger:900000000000000003"]') && !!document.querySelector('[data-key="dcstrangers"]'), '„Vziať späť“ riadok neodobral');
  if ((await demo('stranger')).allowed.length) fail('„Vziať späť“ sa nedostalo do mosta');
  await shot('04-vzate-spat');
  await page.keyboard.press('Escape');

  // Taken back: asked again; a message that came another way (refused by the bridge) says why under it.
  await openChat('riko_kocky');
  answer = false;
  await write('ešte jedna');
  await Bun.sleep(600);
  if (asked.length !== before + 2) fail('po „Vziať späť“ sa Weft pri ďalšej správe nespýtal znova');
  if ((await box()) !== 'ešte jedna') fail('po „Zrušiť“ text nezostal v poli');
  // Sent another way (weft, another device): the bridge refuses it and the bubble says why, with „Znova odoslať“,
  // which asks before it goes again.
  await page.evaluate((u) => fetch(u, { method: 'PUT', headers: { Authorization: `Bearer ${localStorage.getItem('ep_token')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ msgtype: 'm.text', body: 'z iného zariadenia' }) }), `${base}/_matrix/client/v3/rooms/${encodeURIComponent('!riko:demo.localhost')}/send/m.room.message/other1`);
  await sent('z iného zariadenia', false).catch(() => fail('správa, ktorú most cudziemu nepustil, nie je „neodoslané“'));
  const why = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.msg.mine.failed')].find((e) => e.innerText.includes('z iného zariadenia'))!.innerText);
  if (!/Nie ste priatelia na Discorde/.test(why) || !/Znova odoslať/.test(why)) fail(`pod odmietnutou správou nie je dôvod a „Znova odoslať“: „${why.replace(/\s+/g, ' ')}“`);
  await shot('05-odmietnuta');
  answer = true;
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.msg.mine.failed')].find((e) => e.innerText.includes('z iného zariadenia'))!
    .querySelectorAll<HTMLElement>('button').forEach((b) => { if (/Znova odoslať/.test(b.innerText)) b.click(); }));
  await page.waitForFunction(() => [...document.querySelectorAll('.msg.mine')].some((e) => e.textContent!.includes('z iného zariadenia') && e.querySelector('.mstate.untold, .mstate.sent')), { timeout: 8000 })
    .catch(() => fail('„Znova odoslať“ s „Poslať aj tak“ správu neposlalo'));
  if (asked.length !== before + 3) fail(`„Znova odoslať“ sa nespýtalo „Poslať aj tak?“ (${asked.length - before - 2}×)`);
  await shot('06-znova-odoslane');
}
