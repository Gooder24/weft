import { readingWindow } from './pomoc.ts';
import { fail, until, type Weft } from './weft.ts';

const pane = () => (document.querySelector<HTMLElement>('.mailpane')?.innerText || '');

export default async function (w: Weft) {
  if (w.naozaj) return real(w);
  const { page, key } = w;
  const alerts: string[] = [];
  page.on('dialog', (d) => { alerts.push(d.message()); void d.accept().catch(() => {}); });
  // What a click downloads: the names of the links the page clicks itself.
  await page.evaluate(() => {
    const got = ((window as unknown as { __got: string[] }).__got = []) as string[], click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { if (this.download) got.push(this.download); else click.call(this); };
  });
  const got = () => page.evaluate(() => (window as unknown as { __got: string[] }).__got);
  const sender = async (name: string) => {
    const hit = await page.evaluate((n) => { const el = [...document.querySelectorAll<HTMLElement>('.side .item.mailsender')].find((e) => e.innerText.includes(n)); el?.click(); return !!el; }, name);
    if (!hit) fail(`v Mailoch nie je odosielateľ ${name}`);
    await page.waitForFunction((n) => document.querySelector<HTMLElement>('.mailpane h2')?.innerText.includes(n), { timeout: 8000 }, name).catch(() => fail(`odosielateľ ${name} sa neotvoril`));
  };
  const file = (name: string) => page.evaluate((n) => { const el = [...document.querySelectorAll<HTMLElement>('.mailfiles .mfile')].find((e) => e.innerText.includes(n)); el?.click(); return !!el; }, name);

  await readingWindow(page, 3600e3);
  await page.waitForSelector('.mailbtn', { timeout: 10000 }).catch(() => fail('nad inboxom nie je riadok Maily'));
  await page.click('.mailbtn');
  await page.waitForSelector('.side .item.mailsender', { timeout: 8000 }).catch(() => fail('Maily neukážu odosielateľov'));

  // Gmail: the files are on asus. The picture shows small and opens large, the file downloads.
  await sender('Martin Novotný');
  await until(page, () => (document.querySelector<HTMLImageElement>('.mailfiles .mthumb img')?.naturalWidth || 0) > 0, 'pod mailom od Martina nie je fotka z prílohy');
  await page.screenshot({ path: 'features/out/maily-prilohy-01-gmail.png' });
  await page.click('.mailfiles .mthumb');
  await until(page, () => !!document.querySelector('.veil.viewer img'), 'klik na fotku v Mailoch ju neotvorí');
  await key('Escape');
  if (!await file('program-kurzu.pdf')) fail('pod mailom nie je súbor program-kurzu.pdf');
  await until(page, () => (window as unknown as { __got: string[] }).__got.includes('program-kurzu.pdf'), 'klik na súbor v Mailoch ho nestiahne');

  // Outlook: asus takes each file from the mailbox once it is opened.
  await sender('Študijné oddelenie');
  if (/\[Príloha:/.test(await page.evaluate(pane))) fail('namiesto prílohy je v Mailoch text „[Príloha: …]“');
  if (!await file('rozvrh-januar.png')) fail('pod mailom z Outlooku nie je príloha rozvrh-januar.png');
  await until(page, () => !!document.querySelector('.veil.viewer img'), 'fotka z Outlooku sa po kliknutí neotvorí');
  await key('Escape');
  await until(page, () => !!document.querySelector('.mailfiles .mthumb img'), 'otvorená fotka z Outlooku potom v Mailoch nie je vidno');
  if (!await file('konzultacie.docx')) fail('pod mailom z Outlooku nie je súbor konzultacie.docx');
  await until(page, () => (window as unknown as { __got: string[] }).__got.includes('konzultacie.docx'), 'súbor z Outlooku sa nestiahne');
  await page.screenshot({ path: 'features/out/maily-prilohy-02-outlook.png' });

  // The whole mail has them too.
  await page.click('.mailpane .mailrow');
  await until(page, () => !!document.querySelector('.detail.chat .msgs .mimg img') && [...document.querySelectorAll<HTMLElement>('.detail.chat .mfile')].some((e) => e.innerText.includes('konzultacie.docx')), 'v otvorenom maile nie sú jeho fotka a súbor');
  if (await page.evaluate(() => /\[Príloha:/.test(document.querySelector<HTMLElement>('.detail.chat .msgs')!.innerText))) fail('v otvorenom maile je text „[Príloha: …]“');
  await page.screenshot({ path: 'features/out/maily-prilohy-03-mail.png' });
  if (alerts.length) fail(`vyskočilo hlásenie: ${alerts.join(' | ')}`);
  if ((await got()).length !== 2) fail(`stiahlo sa niečo iné: ${(await got()).join(', ')}`);
}

/** The newest mail of every thread of the last 30 days: one that names an attachment has its files. */
async function real({ page }: Weft) {
  const found = await page.evaluate(async () => {
    const { chats } = await (await fetch('/_archive/chats', { headers: { authorization: `Bearer ${localStorage.getItem('ep_token')}` } })).json() as { chats: { network: string; last?: { ts: number; body?: string; files?: unknown[] } }[] };
    const since = Date.now() - 30 * 86400e3;
    const named = chats.filter((c) => ['gmail', 'outlook'].includes(c.network) && (c.last?.ts ?? 0) > since && /\[Príloha: /.test(c.last?.body || ''));
    return ['gmail', 'outlook'].map((net) => { const of = named.filter((c) => c.network === net); return { net, all: of.length, without: of.filter((c) => !c.last!.files?.length).length }; });
  });
  console.log(`   ${found.map((f) => `${f.net}: ${f.all} mailov s prílohou, bez súborov ${f.without}`).join(' · ')}`);
  for (const f of found) if (f.all && f.without / f.all > 0.1) fail(`${f.net}: ${f.without} z ${f.all} mailov s prílohou za 30 dní nemá súbory`);
}
