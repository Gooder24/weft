import { clickText, fail, until, type Weft } from './weft.ts';

export default async function ({ page, key, openChat, texts }: Weft) {
  // The bridge's /send/ is answered here (the pretend server has none): what would leave is kept.
  await page.evaluate(() => {
    const w = window as unknown as { mails: { url: string; body: { files: { name: string }[]; text: string; to: string } }[] };
    const real = window.fetch;
    w.mails = [];
    window.fetch = ((u: RequestInfo | URL, o?: RequestInit) => {
      if (!String(u).includes('/send/') || String(u).includes('/rooms/')) return real.call(window, u, o);
      w.mails.push({ url: decodeURIComponent(String(u)), body: JSON.parse(String(o?.body)) });
      return Promise.resolve(new Response('{}', { status: 200 }));
    }) as typeof fetch;
  });
  const sent = () => page.evaluate(() => (window as unknown as { mails: { url: string; body: { files: { name: string }[]; text: string; to: string } }[] }).mails);
  const from = () => page.$eval('.mailform select', (e) => (e as HTMLSelectElement).selectedOptions[0]?.textContent || '');
  const wants = async (part: string, what: string) => { const f = await from(); if (!f.includes(part)) fail(`${what}: v poli Od je „${f}“`); };
  /** Preposlať on the message that `sel` stands in, then the address. */
  const forward = async (sel: string, address: string) => {
    await page.waitForSelector(sel, { timeout: 8000 }).catch(() => fail(`v chate nie je ${sel}`));
    await page.evaluate((s) => [...document.querySelectorAll(s)].at(-1)!.scrollIntoView({ block: 'center' }), sel);
    await Bun.sleep(300);
    await page.evaluate((s) => {
      const e = [...document.querySelectorAll(s)].at(-1)!, b = e.getBoundingClientRect();
      e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.x + 10, clientY: b.y + 10 }));
    }, sel);
    await until(page, () => [...document.querySelectorAll<HTMLElement>('button')].some((e) => e.innerText.startsWith('Preposlať…')), 'pravý klik neponúka Preposlať');
    await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('button')].find((e) => e.innerText.startsWith('Preposlať…'))!.click());
    await until(page, () => !!document.querySelector('input[data-root="__overlay"]'), 'Preposlať sa neotvorilo');
    await page.keyboard.type(address);
    await until(page, () => document.querySelectorAll('.res.fwdmail').length === 2, 'pri e-mailovej adrese sa neukázali moje mailové účty');
  };

  // 1. A photo from WhatsApp to a colleague: the company account is first, Enter opens the mail with the photo.
  await openChat('Tomáš Hruška');
  await clickText(page, 'button', 'Spojiť'); // his WhatsApp, where the photo is, into the same chat
  await forward('[data-event] .mimg:not(.video)', 'uctaren@skola.example.org');
  const rows = await texts('.res.fwdmail');
  if (!rows[0]!.includes('ty@skola.example.org')) fail(`prvý účet pre kolegu nie je firemný: ${rows.join(' | ')}`);
  await page.screenshot({ path: 'features/out/preposlat-na-mail-01-ucty.png' });
  await page.keyboard.press('Enter');
  await until(page, () => (document.querySelector('[data-root="mail:to"]') as HTMLInputElement | null)?.value === 'uctaren@skola.example.org', 'mail s adresou sa neotvoril');
  await wants('ty@skola.example.org', 'mail pre kolegu nejde z firemného účtu');
  await until(page, () => !!document.querySelector('.detail.mail .atts img'), 'fotka nie je v prílohe mailu');
  if ((await sent()).length) fail('mail odišiel sám, bez Odoslať');
  await page.type('[data-root="mail:subject"]', 'Potvrdenie');
  await page.screenshot({ path: 'features/out/preposlat-na-mail-02-mail.png' });
  await key('Control+Enter');
  await until(page, () => (document.querySelector('.detail.mail') as HTMLElement).innerText.includes('Mail odišiel z ty@skola.example.org'), 'mail neodišiel z firemného účtu');
  const one = (await sent())[0]!;
  if (!one.url.includes('/outlook/') || one.body.files[0]?.name !== 'vylet.png') fail(`odišlo niečo iné: ${JSON.stringify(one)}`);

  // 2. Someone else, by hand from the other account: next time that one comes first.
  await openChat('Tomáš Hruška');
  await forward('[data-event] .mimg:not(.video)', 'peter@example.net');
  if (!(await texts('.res.fwdmail'))[0]!.includes('ty@example.com')) fail('cudzej adrese sa ako prvý neponúka môj účet');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await until(page, () => !!document.querySelector('.mailform select'), 'mail sa neotvoril');
  await wants('ty@skola.example.org', 'účet vybratý šípkou sa nepoužil');
  await key('Control+Enter');
  await until(page, () => (document.querySelector('.detail.mail') as HTMLElement).innerText.includes('Mail odišiel z'), 'druhý mail neodišiel');

  // 3. A new mail: Od follows the address until he picks the account himself.
  const newMail = async () => {
    await key('Control+j');
    await until(page, () => !!document.querySelector('input[data-root="__overlay"]'), 'Ctrl+J sa neotvorilo');
    await page.keyboard.type('Nový mail');
    await until(page, () => [...document.querySelectorAll('button')].some((e) => e.innerText.trim() === 'Nový mail'), 'Ctrl+J nepozná Nový mail');
    await page.keyboard.press('Enter');
    await until(page, () => (document.querySelector('[data-root="mail:to"]') as HTMLInputElement | null)?.value === '', 'nový mail nie je prázdny');
  };
  await newMail();
  await page.type('[data-root="mail:to"]', 'niekto@example.net');
  await wants('ty@example.com', 'nový mail cudziemu človeku');
  await page.evaluate(() => { const e = document.querySelector<HTMLInputElement>('[data-root="mail:to"]')!; e.select?.(); });
  await key('Control+a');
  await page.keyboard.type('peter@example.net');
  await wants('ty@skola.example.org', 'Weft si nepamätá, z ktorého účtu som Petrovi písal naposledy');
  await page.select('.mailform select', await page.$eval('.mailform select', (e) => [...(e as HTMLSelectElement).options].find((o) => o.text.includes('ty@example.com'))!.value));
  await page.focus('[data-root="mail:to"]');
  await key('Control+a');
  await page.keyboard.type('uctaren@skola.example.org');
  await wants('ty@example.com', 'účet, ktorý som vybral sám, sa zmenil');
}
