import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, base, openChat, offline }: Weft) {
  const taken = (q: string) => page.evaluate(async (url) => { await fetch(url); }, `${base}/_demo/taken?${q}`);
  const write = async (text: string) => {
    await page.waitForSelector('.ccompose textarea', { timeout: 5000 }).catch(() => fail('v chate nie je políčko na správu'));
    await page.type('.ccompose textarea', text);
    await page.keyboard.press('Enter');
    await page.waitForFunction((t) => [...document.querySelectorAll('.msg.mine')].some((e) => e.textContent!.includes(t)), { timeout: 5000 }, text).catch(() => fail(`správa „${text}“ sa neukáže`));
  };
  /** The bubble with `text`: its opacity (never grey), its mark and what the mark says. */
  const look = (text: string) => page.evaluate((t) => {
    const m = [...document.querySelectorAll('.msg.mine')].findLast((e) => e.textContent!.includes(t))!;
    const mark = m.querySelector('.mstate');
    return { opacity: Number(getComputedStyle(m.querySelector('.bubble')!).opacity), mark: mark?.className.replace('mstate', '').trim() ?? '', title: mark?.getAttribute('title') ?? '', icon: !!mark?.querySelector('svg path') };
  }, text);
  const settled = (text: string, mark: string) => page.waitForFunction((t, k) => [...document.querySelectorAll('.msg.mine')].findLast((e) => e.textContent!.includes(t))?.querySelector(`.mstate.${k}`),
    { timeout: 8000 }, text, mark).catch(async () => fail(`„${text}“ nemá znak ${mark}: ${JSON.stringify(await look(text))}`));

  await openChat('nova_byte');
  const old = await page.$$eval('.msg.mine .bubble', (els) => els.map((e) => getComputedStyle(e).opacity));
  if (!old.length || old.some((o) => o !== '1')) fail(`staré správy na Discorde sú šedé (${old})`);
  // Still on its way to Weft's server (no connection): only the plane says so, the bubble is not grey either.
  await offline(true);
  await write('idem na vlak');
  await settled('idem na vlak', 'sending');
  const going = await look('idem na vlak');
  if (going.opacity !== 1) fail(`kým ide na server Weftu, správa je šedá (${going.opacity}): má to povedať len znak`);
  if (!going.icon) fail('kým ide na server Weftu, správa nemá znak „posiela sa“');
  await page.screenshot({ path: 'features/out/stav-spravy-posiela-sa.png' });
  await offline(false);
  await taken('ms=2500');
  await write('kedy ideš hrať?');
  await settled('kedy ideš hrať?', 'server');
  const waiting = await look('kedy ideš hrať?');
  if (waiting.opacity !== 1) fail(`kým ju Discord neprijal, správa je šedá (${waiting.opacity}): má to povedať len znak`);
  if (!waiting.icon) fail('kým ju Discord neprijal, správa nemá znak „posiela sa“');
  await settled('kedy ideš hrať?', 'untold');
  const full = await look('kedy ideš hrať?');
  if (full.opacity !== 1) fail(`prijatá správa ostala šedá (${full.opacity})`);
  if (!full.icon || !/nedá zistiť/.test(full.title)) fail(`znak ✓? nepovie, čo znamená („${full.title}“)`);

  await taken(`ms=100&refuse=${encodeURIComponent("You can't message users who aren't on your friends list.")}`);
  await write('a zajtra?');
  await page.waitForFunction(() => [...document.querySelectorAll('.msg.mine.failed')].some((e) => e.textContent!.includes('a zajtra?') && e.textContent!.includes('neodoslané')), { timeout: 8000 })
    .catch(async () => fail(`odmietnutá správa nie je „neodoslané“: ${JSON.stringify(await look('a zajtra?'))}`));

  // Cloudflare in front of Discord stopped a reply with a quote: Slovak words why, and „Znova odoslať“ sends it whole.
  await taken(`ms=100&refuse=${encodeURIComponent('40333: internal network error')}`);
  await page.evaluate(async (u) => {
    const theirs = [...document.querySelectorAll<HTMLElement>('.msg:not(.mine)[data-event]')].at(-1)!.dataset.event!;
    await fetch(u, { method: 'PUT', headers: { Authorization: `Bearer ${localStorage.getItem('ep_token')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ msgtype: 'm.text', body: 'odpoveď s citátom', 'm.relates_to': { 'm.in_reply_to': { event_id: theirs } } }) });
  }, `${base}/_matrix/client/v3/rooms/${encodeURIComponent('!nova:demo.localhost')}/send/m.room.message/quote40333`);
  const bubble = (failed: boolean) => page.waitForFunction((f) => [...document.querySelectorAll('.msg.mine')].some((e) => e.textContent!.includes('odpoveď s citátom') && !!e.querySelector('.quote')
    && (f ? e.classList.contains('failed') : !!e.querySelector('.mstate.untold'))), { timeout: 8000 }, failed);
  await bubble(true).catch(async () => fail(`odmietnutá odpoveď s citátom nie je v chate ako „neodoslané“: ${JSON.stringify(await look('odpoveď s citátom').catch(() => 'chýba'))}`));
  const why = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.msg.mine.failed')].findLast((e) => e.innerText.includes('odpoveď s citátom'))!.innerText.replace(/\s+/g, ' '));
  if (!/Discord teraz odmieta správy z Weftu/.test(why) || /40333|internal/.test(why)) fail(`pod odmietnutou odpoveďou nie je po slovensky, čo sa stalo: „${why}“`);
  await page.screenshot({ path: 'features/out/stav-spravy-odmietnuta.png' });
  await taken('ms=100');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.msg.mine.failed')].findLast((e) => e.innerText.includes('odpoveď s citátom'))!
    .querySelectorAll<HTMLElement>('button').forEach((b) => { if (/Znova odoslať/.test(b.innerText)) b.click(); }));
  await bubble(false).catch(() => fail('„Znova odoslať“ neposlalo odpoveď aj s citátom'));

  await taken('ms=100');
  await openChat('Lucia');
  await until(page, () => !!document.querySelector('.ccompose textarea'), 'chat na Instagrame sa neotvoril');
  await write('uvidíme sa');
  await settled('uvidíme sa', 'sent');
  await openChat('nova_byte');
}
