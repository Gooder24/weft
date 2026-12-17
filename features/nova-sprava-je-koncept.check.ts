import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, key, openChat, texts }: Weft) {
  const said: string[] = [];
  page.on('dialog', (d) => { said.push(d.message()); void d.accept(); });
  const quiet = (when: string) => { if (said.length) fail(`${when} vyskočilo okno: „${said[0]}“`); };
  const shot = async (name: string) => { await page.evaluate(() => document.querySelector('.sidelist')?.scrollTo(0, 0)); await Bun.sleep(150); await page.screenshot({ path: `features/out/nova-sprava-je-koncept-${name}.png` }); };
  /** Waits until an inbox row has all of `parts` (or, `gone`, until none has them). */
  const row = (parts: string[], what: string, gone = false, sel = '.sidelist .item') => page.waitForFunction((ps, g, q) =>
    [...document.querySelectorAll<HTMLElement>(q)].some((e) => ps.every((p) => e.innerText.replace(/\s+/g, ' ').includes(p))) !== g, { timeout: 8000 }, parts, gone, sel)
    .catch(async () => fail(`${what}; v zozname je: ${(await texts(sel)).join(' | ')}`));
  const click = (part: string, sel = '.sidelist .item') => page.evaluate((p, q) => [...document.querySelectorAll<HTMLElement>(q)].find((e) => e.innerText.includes(p))?.click(), part, sel);
  const value = (sel: string) => page.evaluate((q) => (document.querySelector(q) as HTMLTextAreaElement | null)?.value ?? '', sel);
  const opened = (sel: string, text: string, what: string) => page.waitForFunction((q, t) => (document.querySelector(q) as HTMLTextAreaElement | null)?.value === t, { timeout: 8000 }, sel, text)
    .catch(async () => fail(`${what}: v poli je „${await value(sel)}“`));
  const pick = async (name: string) => { // Ctrl+N, the name, Enter
    await key('Control+n');
    await until(page, () => !!document.querySelector('input[data-root="__overlay"]'), 'Ctrl+N sa neotvorilo');
    await page.keyboard.type(name);
    await page.waitForFunction((n) => [...document.querySelectorAll<HTMLElement>('.results .res')].some((e) => e.innerText.includes(n)), { timeout: 8000 }, name).catch(() => fail(`Ctrl+N nenájde ${name}`));
    await page.keyboard.press('Enter');
  };
  const newEdu = async (name: string, text: string) => {
    await pick(name);
    await page.waitForFunction((n) => (document.querySelector('.eduto') as HTMLElement | null)?.innerText.includes(n), { timeout: 8000 }, name).catch(() => fail(`nová správa na EduPage pre ${name} sa neotvorila`));
    if (await value('.ccompose textarea')) fail(`nová správa pre ${name} nie je prázdna: „${await value('.ccompose textarea')}“`);
    await page.type('.ccompose textarea', text);
  };
  const newMail = async (to: string, text: string) => {
    await key('Control+j');
    await page.waitForSelector('[data-root="__overlay"] input, input[data-root="__overlay"]');
    await page.keyboard.type('Nový mail');
    await until(page, () => [...document.querySelectorAll('button')].some((e) => e.innerText.trim() === 'Nový mail'), 'Ctrl+J nepozná Nový mail');
    await page.keyboard.press('Enter');
    await until(page, () => (document.querySelector('[data-root="mail:to"]') as HTMLInputElement | null)?.value === '', 'nový mail nie je prázdny');
    await page.type('[data-root="mail:to"]', to);
    await page.type('[data-root="mail:text"]', text);
  };
  /** Answers the bridge's /send/ here (the pretend server has none). */
  const mailSends = (ok: boolean) => page.evaluate((good) => {
    const w = window as unknown as { realFetch?: typeof fetch; mails: string[] };
    w.realFetch ||= window.fetch;
    w.mails ||= [];
    window.fetch = ((u: RequestInfo | URL, o?: RequestInit) => {
      if (!String(u).includes('/send/') || String(u).includes('/rooms/')) return w.realFetch!.call(window, u, o);
      w.mails.push(String(o?.body));
      return Promise.resolve(new Response(JSON.stringify(good ? {} : { error: 'Gmail neodpovedá' }), { status: good ? 200 : 502 }));
    }) as typeof fetch;
  }, ok);

  // 1. Two new EduPage messages, each left for another chat: both stand in the inbox.
  await newEdu('Šimková', 'Dobrý deň, poprosím o predĺženie termínu');
  await openChat('Výlet na Kriváň');
  await row(['Šimková', 'Koncept: Dobrý deň, poprosím'], 'po odkliknutí nie je nová správa pre Šimkovú v inboxe ako koncept');
  await newEdu('Kollár', 'Prídem o desať minút neskôr');
  await openChat('Výlet na Kriváň');
  await row(['Kollár', 'Koncept: Prídem o desať'], 'druhá nová správa nie je v inboxe ako koncept');
  await row(['Šimková', 'Koncept: Dobrý deň'], 'druhá nová správa zmazala prvú');
  // 2. A new mail, then one more: no question whether to throw the first away.
  await newMail('peter@example.com', 'Posielam zápisnicu');
  await openChat('Výlet na Kriváň');
  await newMail('zuzana@example.com', 'Kedy sa stretneme');
  await openChat('Výlet na Kriváň');
  quiet('pri nových správach');
  const four = async (when: string) => {
    for (const [who, text] of [['Šimková', 'Dobrý deň'], ['Kollár', 'Prídem'], ['peter@example.com', 'Posielam'], ['zuzana@example.com', 'Kedy']] as const) await row([who, `Koncept: ${text}`], `${when} chýba koncept pre ${who}`);
  };
  await four('v inboxe');
  await shot('01-inbox');
  // 3. Weft opened again.
  await page.reload();
  await page.waitForSelector('.sidelist .item', { timeout: 20000 });
  await four('po obnovení Weftu');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidelist .item')].find((e) => /Kollár/.test(e.innerText) && /Koncept/.test(e.innerText))!.click());
  await opened('.ccompose textarea', 'Prídem o desať minút neskôr', 'klik na koncept neotvorí jeho text');
  if (!(await texts('.eduto')).join().includes('Kollár')) fail(`koncept pre Kollára má iného adresáta: ${(await texts('.eduto')).join()}`);
  await shot('02-otvoreny-po-obnoveni');
  // 4. Ctrl+S puts it off like a chat; a click brings it back.
  await key('Control+s');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.rsec')].some((e) => e.innerText.includes('Odložiť koncept') && e.innerText.includes('Kollár')), 'Ctrl+S na novej správe neotvorí ponuku „Odložiť koncept: … Kollár“');
  await shot('03-odlozit');
  await page.keyboard.press('1');
  await row(['Kollár', 'Koncept:'], 'odložená nová správa ostala v inboxe', true);
  await until(page, () => /Odložené\s*1/.test((document.querySelector('.sidefoot') as HTMLElement | null)?.innerText ?? ''), 'odložená nová správa nie je v Odložených');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidesec')].find((e) => e.innerText.includes('Odložené') && !e.classList.contains('open'))?.click());
  await row(['Kollár'], 'v Odložených nie je meno adresáta', false, '.sidechat');
  await shot('04-odlozene');
  await click('Kollár', '.sidechat');
  await opened('.ccompose textarea', 'Prídem o desať minút neskôr', 'klik v Odložených nevráti text');
  if (!(await texts('.eduto')).join().includes('Kollár')) fail('z Odložených sa vrátila bez adresáta');
  await until(page, () => /Odložené\s*0/.test((document.querySelector('.sidefoot') as HTMLElement | null)?.innerText ?? ''), 'po vrátení ostala v Odložených');
  // Its time came (the stash as another window wrote it, a moment ago): its row is in the inbox again.
  await key('Control+s');
  await page.waitForSelector('[data-root="__overlay"] .res');
  await page.keyboard.press('0');
  await until(page, () => /Odložené\s*1/.test((document.querySelector('.sidefoot') as HTMLElement | null)?.innerText ?? ''), 'druhýkrát sa neodložila');
  const due = () => page.evaluate(async () => {
    const at = '/_matrix/client/v3/user/me/account_data/sk.karchi.stash';
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('ep_token')}` };
    const stash = await fetch(at, { headers }).then((r) => (r.ok ? r.json() : {})) as { items?: { id: string; room: string; remind: number }[] };
    const it = stash.items?.find((x) => x.room === 'edu:new');
    if (!it) return false;
    it.remind = Date.now() - 1000;
    localStorage.setItem(`ep_stash_ops:${localStorage.getItem('ep_user')}`, '[]');
    return (await fetch(at, { method: 'PUT', headers, body: JSON.stringify(stash) })).ok;
  });
  for (let i = 0; !(await due()); i++) { if (i > 40) fail('odložená správa sa nezapísala na server'); await Bun.sleep(150); }
  await page.reload();
  await page.waitForSelector('.sidelist .item', { timeout: 20000 });
  await row(['Kollár', 'Koncept: Prídem o desať'], 'keď prišiel jej čas, nevrátila sa do inboxu');
  // Its menu puts it off again, without opening it.
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidelist .item')].find((e) => /Kollár/.test(e.innerText) && /Koncept/.test(e.innerText))!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 140 })));
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.mi')].some((e) => e.innerText.includes('Odložiť…')), 'vrátená správa nemá v menu Odložiť…');
  await click('Odložiť…', '.mi');
  await page.waitForSelector('[data-root="__overlay"] .res');
  await page.keyboard.press('1');
  await row(['Kollár', 'Koncept:'], 'znova odložená správa ostala v inboxe', true);
  await row(['Kollár'], 'znova odložená správa nie je v Odložených', false, '.sidechat');
  await click('Kollár', '.sidechat');
  await opened('.ccompose textarea', 'Prídem o desať minút neskôr', 'znova odložená správa sa neotvorí s textom');
  // 5. The right click throws it away (after a question).
  quiet('pred zahodením');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidelist .item')].find((e) => /Kollár/.test(e.innerText) && /Koncept/.test(e.innerText))!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 140 })));
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.mi')].some((e) => e.innerText.includes('Zahodiť koncept')), 'pravý klik na koncept nemá Zahodiť koncept');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.mi')].find((e) => e.innerText.includes('Zahodiť koncept'))!.click());
  await row(['Kollár', 'Koncept:'], 'zahodený koncept ostal v inboxe', true);
  if (!said.splice(0)[0]?.includes('Zahodiť koncept pre')) fail('zahodenie sa nespýtalo');
  // 6. A mail that does not go says so on its row; sent, its row is gone, and the other one stays.
  await mailSends(false);
  await click('peter@example.com');
  await opened('[data-root="mail:text"]', 'Posielam zápisnicu', 'koncept mailu sa neotvorí s textom');
  await page.focus('[data-root="mail:text"]');
  await key('Control+Enter');
  await row(['peter@example.com', 'Neodoslané: Posielam'], 'mail, ktorý neodišiel, to v inboxe nehovorí');
  if (!(await page.evaluate(() => document.body.innerText.includes('Gmail neodpovedá')))) fail('formulár nehovorí, prečo mail neodišiel');
  await shot('05-neodoslane');
  // Put off and opened again, nothing changed in it: Ctrl+S works, and not sent it is in the inbox and says so.
  await key('Control+s');
  await page.waitForSelector('[data-root="__overlay"] .res').catch(() => fail('Ctrl+S na maile neotvorí Odložiť'));
  await page.keyboard.press('1');
  await row(['peter@example.com'], 'odložený mail nie je v Odložených', false, '.sidechat');
  await click('peter@example.com', '.sidechat');
  await opened('[data-root="mail:text"]', 'Posielam zápisnicu', 'odložený mail sa neotvorí s textom');
  await key('Control+s');
  await page.waitForSelector('[data-root="__overlay"] .res').catch(() => fail('Ctrl+S na maile z Odložených nič neurobí'));
  await page.keyboard.press('Escape');
  await page.focus('[data-root="mail:text"]');
  await key('Control+Enter');
  await row(['peter@example.com', 'Neodoslané: Posielam'], 'mail z Odložených, ktorý neodišiel, to v inboxe nehovorí');
  // The connection breaks while it goes: it may have gone, and Weft says so instead of „Failed to fetch“.
  await page.evaluate(() => { const f = window.fetch; window.fetch = ((u: RequestInfo | URL, o?: RequestInit) => (String(u).includes('/send/') && !String(u).includes('/rooms/') ? Promise.reject(new TypeError('Failed to fetch')) : f(u, o))) as typeof fetch; });
  await key('Control+Enter');
  await until(page, () => document.body.innerText.includes('mohol odísť'), 'pri výpadku počas odosielania mailu Weft nehovorí, že mohol odísť');
  await page.evaluate(() => { (window as unknown as { mails: string[] }).mails = []; });
  await mailSends(true);
  await key('Control+Enter');
  await until(page, () => document.body.innerText.includes('Mail odišiel'), 'mail druhýkrát neodišiel');
  await row(['peter@example.com'], 'odoslaný mail ostal v inboxe ako koncept', true);
  await row(['zuzana@example.com', 'Koncept: Kedy'], 'po odoslaní jedného mailu zmizol druhý koncept');
  const went = await page.evaluate(() => (window as unknown as { mails: string[] }).mails);
  if (went.length !== 1 || !went[0]!.includes('peter@example.com')) fail(`mail odišiel inak: ${went.join(' | ')}`);
  // A mail with a file put off, opened again and Weft reloaded: the file comes back from asus, put off again and sent.
  const attached = (what: string) => until(page, () => !!document.querySelector('.mailform .attx') && !!document.querySelector('.mailform')?.textContent?.includes('zapisnica.txt') && !/sťahuje sa|nestiahla/.test(document.querySelector('.mailform')!.textContent!), what);
  const closed = () => until(page, () => (document.querySelector('[data-root="mail:to"]') as HTMLInputElement | null)?.value !== 'zuzana@example.com', 'odložený mail ostal otvorený');
  const putOff = async () => {
    await key('Control+s');
    await page.waitForSelector('[data-root="__overlay"] .res').catch(() => fail('Ctrl+S na maile s prílohou neotvorí Odložiť'));
    await page.keyboard.press('1');
    await closed();
    await row(['zuzana@example.com'], 'mail s prílohou nie je v Odložených', false, '.sidechat');
    await click('zuzana@example.com', '.sidechat');
  };
  const reopen = async () => {
    await page.reload();
    await page.waitForSelector('.sidechat', { timeout: 20000 });
    await click('zuzana@example.com', '.sidechat');
  };
  await click('zuzana@example.com');
  await opened('[data-root="mail:text"]', 'Kedy sa stretneme', 'druhý koncept mailu sa neotvorí s textom');
  const addFile = (name = 'zapisnica.txt') => page.evaluate((n) => {
    const data = new DataTransfer(); data.items.add(new File(['zápis'], n, { type: 'text/plain' }));
    const input = document.querySelector<HTMLInputElement>('.mailform input[type=file]')!;
    input.files = data.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, name);
  /** The stashed file's download or upload here: refused, held for a second, or as it is. */
  const media = (way: 'fail' | 'slow' | 'ok') => page.evaluate((how) => {
    const w = window as unknown as { mediaFetch?: typeof fetch; mediaWay: string };
    w.mediaWay = how;
    if (w.mediaFetch) return;
    w.mediaFetch = window.fetch;
    window.fetch = (async (u: RequestInfo | URL, o?: RequestInit) => {
      if (/\/media\/(v3\/|v1\/)?(upload|download)/.test(String(u))) {
        if (w.mediaWay === 'fail') throw new TypeError('Failed to fetch');
        if (w.mediaWay === 'slow') await new Promise((r) => setTimeout(r, 1000));
      }
      return w.mediaFetch!.call(window, u, o);
    }) as typeof fetch;
  }, way);
  await addFile();
  await attached('príloha sa do mailu nepridala');
  // Never put off, a file goes with the window, as in a chat; the form says so.
  await page.reload();
  await page.waitForSelector('.sidelist .item', { timeout: 20000 });
  await click('zuzana@example.com');
  await opened('[data-root="mail:text"]', 'Kedy sa stretneme', 'mail s prílohou sa po obnovení neotvorí s textom');
  await until(page, () => !!document.querySelector('.mailform')?.textContent?.includes('nezachovali, pridaj ich znova: zapisnica.txt'), 'mail po obnovení nehovorí, že príloha chýba');
  await addFile();
  await until(page, () => !!document.querySelector('.mailform')?.textContent?.includes('zapisnica.txt') && !document.querySelector('.mailform')!.textContent!.includes('nezachovali'), 'príloha sa znova nepridala');
  await putOff();
  await attached('mail z Odložených nemá prílohu');
  await reopen();
  await attached('po obnovení Weftu mail z Odložených stratil prílohu');
  // Put off again on a slow line: the old row is gone meanwhile, so nothing opens the form that is about to close.
  await media('slow');
  await key('Control+s');
  await page.waitForSelector('[data-root="__overlay"] .res').catch(() => fail('Ctrl+S na maile s prílohou druhýkrát neotvorí Odložiť'));
  await page.keyboard.press('1');
  await row(['zuzana@example.com'], 'kým sa príloha odkladá, v Odložených ostal starý riadok', true, '.sidechat');
  await closed();
  await row(['zuzana@example.com'], 'znova odložený mail nie je v Odložených', false, '.sidechat');
  await click('zuzana@example.com', '.sidechat');
  await media('ok');
  await attached('znova odložený mail stratil prílohu');
  // Its file does not come and another one is added: the missing one is still waited for, nothing goes without it.
  await openChat('Výlet na Kriváň'); // so the form does not open by itself before its download is refused here
  await page.reload();
  await page.waitForSelector('.sidechat', { timeout: 20000 });
  await media('fail');
  await mailSends(true);
  await click('zuzana@example.com', '.sidechat');
  const missing = (what: string) => until(page, () => /zapisnica\.txt\s*nestiahla sa/.test(document.querySelector('.mailform')?.textContent || ''), what);
  await missing('formulár nehovorí, že sa príloha nestiahla');
  await addFile('druha.txt');
  await until(page, () => !!document.querySelector('.mailform')?.textContent?.includes('druha.txt'), 'druhá príloha sa nepridala');
  await missing('po pridaní inej prílohy zmizlo, že prvá chýba');
  await page.focus('[data-root="mail:text"]');
  await key('Control+Enter');
  await until(page, () => !!document.querySelector('.mailform')?.textContent?.includes('nepodarilo stiahnuť'), 'formulár nehovorí, prečo mail bez prílohy neodišiel');
  if (await page.evaluate(() => (window as unknown as { mails: string[] }).mails.length)) fail('mail odišiel bez prílohy, ktorá sa nestiahla');
  await shot('07-priloha-chyba');
  await media('ok');
  // × on the added one stays, also when another new mail is begun meanwhile and Weft is reloaded.
  const remove = (name: string) => page.evaluate((n) => [...document.querySelectorAll<HTMLElement>('.mailform .att')].find((e) => e.innerText.includes(n))!.querySelector<HTMLElement>('.attx')!.click(), name);
  await remove('druha.txt');
  await putOff();
  await attached('odložený mail nemá prvú prílohu');
  await remove('zapisnica.txt');
  await openChat('Výlet na Kriváň');
  await newMail('jana@example.com', 'Iný mail');
  await click('zuzana@example.com');
  await opened('[data-root="mail:text"]', 'Kedy sa stretneme', 'mail s odobratou prílohou sa neotvorí z inboxu');
  await Bun.sleep(300);
  if (await page.evaluate(() => !!document.querySelector('.mailform .att'))) fail('odobratá príloha sa vrátila');
  await addFile();
  await attached('príloha sa po odobratí nepridala');
  // Two files of one name (every pasted picture is image.png) are two: × on one of them takes only that one, for good.
  const files = () => page.evaluate(() => document.querySelectorAll('.mailform .att').length);
  const count = async (n: number, what: string) => { for (let i = 0; (await files()) !== n; i++) { if (i > 60) fail(`${what}: príloh je ${await files()}, má ich byť ${n}`); await Bun.sleep(100); } };
  await addFile();
  await count(2, 'druhá príloha s tým istým menom');
  await putOff();
  await count(2, 'odložený mail s dvomi prílohami s tým istým menom');
  await remove('zapisnica.txt');
  await count(1, 'po odobratí jednej z dvoch príloh');
  // Weft opens right on that mail, before it has read what is stashed: the file comes back all the same.
  for (let i = 0; !(await page.evaluate(async () => {
    const at = `/_matrix/client/v3/user/me/account_data/sk.karchi.stash`;
    const there = (await fetch(at, { headers: { authorization: `Bearer ${localStorage.getItem('ep_token')}` } }).then((r) => r.text())).split('zapisnica.txt').length === 3;
    if (there) localStorage.setItem(`ep_stash_ops:${localStorage.getItem('ep_user')}`, '[]');
    return there;
  })); i++) { if (i > 40) fail('odložený mail s prílohami sa nezapísal na server'); await Bun.sleep(150); }
  await page.reload();
  await page.waitForSelector('.sidelist .item', { timeout: 20000 });
  await click('zuzana@example.com');
  await attached('mail po obnovení nemá prílohu');
  await Bun.sleep(300);
  await count(1, 'po obnovení Weftu');
  // The line breaks before the mail leaves: it says so in words, and that it did not go.
  await media('fail');
  await mailSends(true);
  await page.focus('[data-root="mail:text"]');
  await key('Control+Enter');
  await until(page, () => !!document.querySelector('.mailform')?.textContent?.includes('Spojenie sa prerušilo, mail neodišiel'), 'pri výpadku počas nahrávania prílohy formulár nehovorí, že mail neodišiel');
  await page.reload();
  await page.waitForSelector('.sidelist .item', { timeout: 20000 });
  await click('zuzana@example.com');
  await opened('[data-root="mail:text"]', 'Kedy sa stretneme', 'neodoslaný mail sa po obnovení neotvorí s textom');
  await mailSends(true);
  await page.focus('[data-root="mail:text"]');
  await key('Control+Enter'); // at once, the file may still be on its way
  await until(page, () => document.body.innerText.includes('Mail odišiel'), 'mail s prílohou neodišiel');
  const withFile = await page.evaluate(() => (window as unknown as { mails: string[] }).mails);
  if (withFile.length !== 1 || withFile[0]!.split('zapisnica.txt').length !== 2) fail(`mail neodišiel s jednou prílohou: ${withFile.join(' | ')}`);
  await row(['zuzana@example.com'], 'odoslaný mail ostal v Odložených', true, '.sidechat');
  // 7. The EduPage one is sent from its draft: its row is gone, the thread is there.
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidelist .item')].find((e) => /Šimková/.test(e.innerText) && /Koncept/.test(e.innerText))!.click());
  await opened('.ccompose textarea', 'Dobrý deň, poprosím o predĺženie termínu', 'koncept pre Šimkovú sa neotvorí s textom');
  await page.focus('.ccompose textarea');
  await page.keyboard.press('Enter');
  await until(page, () => !document.querySelector('.eduto') && !!document.querySelector('.detail')?.textContent?.includes('poprosím o predĺženie'), 'správa z konceptu sa neodoslala');
  await row(['Šimková', 'Koncept:'], 'odoslaná správa ostala v inboxe aj ako koncept', true);
  // 8. An archived chat and an old one known only from an import: a message begun there is a draft in the inbox too.
  await openChat('Adam Novák');
  await key('Control+e');
  await row(['Adam Novák'], 'Ctrl+E nearchivuje Adama', true);
  for (const [who, text] of [['Adam Novák', 'Vrátim sa v nedeľu'], ['Lucka Nov', 'Ešte platí ten workshop']] as const) {
    await key('Control+k');
    await page.waitForSelector('.cmdinput');
    await page.type('.cmdinput', who);
    await page.waitForFunction((n) => (document.querySelector('.cmd') as HTMLElement | null)?.innerText.includes(n), { timeout: 8000 }, who).catch(() => fail(`Ctrl+K nenájde ${who}`));
    await page.keyboard.press('Enter');
    await page.waitForFunction((n) => (document.querySelector('.chead, .detail') as HTMLElement | null)?.innerText.includes(n) && document.querySelector('.ccompose textarea'), { timeout: 8000 }, who).catch(() => fail(`chat ${who} sa neotvoril`));
    await page.type('.ccompose textarea', text);
    if (await page.evaluate(() => !!document.querySelector('button.boxname'))) await page.click('button.boxname'); // Archív → Inbox
    await openChat('Výlet na Kriváň');
    await row([who, `Koncept: ${text}`], `text napísaný v chate ${who} nie je v inboxe ako koncept`);
  }
  // The same in an archived EduPage thread.
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidelist .item')].find((e) => e.innerText.includes('Exkurzia'))!.click());
  await page.waitForSelector('.detail .compose textarea', { timeout: 8000 }).catch(() => fail('vlákno o exkurzii sa neotvorilo'));
  const thread = await page.evaluate(() => location.hash);
  await key('Control+e');
  await row(['Exkurzia'], 'Ctrl+E nearchivuje vlákno na EduPage', true);
  const openThread = () => page.evaluate((h) => { location.hash = h; }, thread).then(() => page.waitForFunction(() => (document.querySelector('.detail') as HTMLElement | null)?.innerText.includes('Exkurzia'), { timeout: 8000 })).catch(() => fail('archivované vlákno sa neotvorilo'));
  await openThread();
  await page.type('.detail .compose textarea', 'Idem aj ja');
  await openChat('Výlet na Kriváň');
  await row(['Koncept: Idem aj ja'], 'odpoveď rozpísaná v archivovanom vlákne na EduPage nie je v inboxe ako koncept');
  await shot('06-archiv');
  quiet('na konci');

  // The way out for the run's later checks: both out of the archive (drafts are this browser's own).
  await openThread();
  await page.focus('.detail .compose textarea');
  await key('Control+a');
  await page.keyboard.press('Backspace');
  await key('Control+e');
  await click('Adam Novák');
  await opened('.ccompose textarea', 'Vrátim sa v nedeľu', 'koncept u Adama sa neotvorí s textom');
  await key('Control+a');
  await page.keyboard.press('Backspace');
  await key('Control+e');
  for (let i = 0; i < 40; i++) {
    const st = await page.evaluate(() => fetch('/_matrix/client/v3/user/me/account_data/sk.karchi.inbox', { headers: { authorization: `Bearer ${localStorage.getItem('ep_token')}` } }).then((r) => r.text()));
    if (!/"done":\d/.test(st)) break;
    if (i === 39) fail(`Adam ostal v archíve: ${st.slice(0, 200)}`);
    await Bun.sleep(150);
  }
}
