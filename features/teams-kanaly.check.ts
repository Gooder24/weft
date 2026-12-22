import { boxOf, fail, until, type Weft } from './weft.ts';

export default async function ({ page, base, key, openChat }: Weft) {
  const settings = async () => {
    await key('Control+,');
    await page.waitForSelector('.setnav [data-tab="accounts"]', { timeout: 8000 }).catch(() => fail('Ctrl+, neotvorí Nastavenia'));
    await page.$eval('.setnav [data-tab="accounts"]', (e) => (e as HTMLElement).click());
    await page.waitForSelector('[data-root="acct:teams"]', { timeout: 5000 }).catch(() => fail('v Účtoch nie je Teams'));
  };
  const toggle = '[data-root="mschan:19:vseob@thread.tacv2"]';
  const more = (label: string) => page.waitForFunction((l) => { const b = [...document.querySelectorAll<HTMLElement>('button')].find((e) => e.innerText.trim().startsWith(l) && e.getAttribute('aria-expanded') === 'false'); b?.click(); return !!b; }, { timeout: 8000 }, label).catch(() => fail(`v Účty → Teams nie je ${label}`));
  await settings();
  await page.$eval('[data-root="acct:teams"]', (e) => (e as HTMLElement).click());
  await more('Kanály');
  await page.waitForSelector(toggle, { timeout: 5000 }).catch(() => fail('v Kanáloch nie je kanál tímu'));
  await page.$eval(toggle, (e) => (e as HTMLElement).click());
  await page.waitForFunction((t) => document.querySelector<HTMLInputElement>(t)?.checked, { timeout: 5000 }, toggle).catch(() => fail('kanál sa nedá zapnúť'));
  await boxOf(page, toggle);
  await page.screenshot({ path: 'features/out/teams-kanaly-01.png' });
  await page.keyboard.press('Escape');

  // A chat like any other, with its posts and what answers them.
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.side .item')].some((e) => e.innerText.includes('#Všeobecné')), 'zapnutý kanál nie je v inboxe');
  await openChat('#Všeobecné');
  await until(page, () => (document.querySelector<HTMLElement>('[data-scroll=chat]')?.innerText ?? '').includes('posúvame na piatok') && !!document.querySelector<HTMLTextAreaElement>('textarea[placeholder^="Nový príspevok"]'), 'v kanáli nie sú príspevky alebo políčko nehovorí, že píšem nový príspevok');
  await page.type('textarea[placeholder^="Nový príspevok"]', 'Podklady sú v priečinku projektu');
  await page.keyboard.press('Enter');
  await until(page, () => (document.querySelector<HTMLElement>('[data-scroll=chat]')?.innerText ?? '').includes('Podklady sú v priečinku'), 'príspevok sa v kanáli neukáže');
  await until(page, () => [...document.querySelectorAll('.msg.mine')].some((e) => e.textContent!.includes('Podklady sú') && !!e.querySelector('.mstate.untold'))
    && (document.querySelector<HTMLElement>('[data-scroll=chat]')?.innerText ?? '').includes('Dobre, dám vedieť'), 'príspevok neodišiel do kanála alebo odpoveď naň neprišla');
  await page.evaluate(() => { const m = [...document.querySelectorAll<HTMLElement>('.msg.mine')].find((e) => e.textContent!.includes('Podklady sú'))!; (m.querySelector('.bubble') ?? m).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 700, clientY: 400 })); });
  await until(page, () => [...document.querySelectorAll<HTMLElement>('button, [role=menuitem]')].some((e) => e.innerText.includes('Kopírovať')), 'pravý klik na príspevok neotvorí ponuku');
  const menu = await page.$$eval('[role=menu], .menu, .overlay', (m) => m.map((e) => (e as HTMLElement).innerText).join(' '));
  if (/Upraviť|Odstrániť/.test(menu)) fail('pri príspevku v kanáli sa ponúka Upraviť alebo Odstrániť, hoci to Teams nedovolí');
  await page.screenshot({ path: 'features/out/teams-kanaly-02.png' });
  await page.keyboard.press('Escape');
  const ops = await page.evaluate(async (u) => await (await fetch(u)).json() as { part?: string; op?: string }[], `${base}/_demo/mscal`);
  if (!ops.some((o) => o.part === 'channels' && o.op === 'look')) fail('otvorenie kanála sa mosta neopýta na nové príspevky');
}
