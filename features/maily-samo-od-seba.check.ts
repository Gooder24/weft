import { fail, until, type Weft } from './weft.ts';

type Rule = { from: string; words: string; to: string[]; since: number; off?: boolean };

export default async function ({ page, key, texts }: Weft) {
  const get = (type: string) => page.evaluate(async (t) => {
    const r = await fetch(`/_matrix/client/v3/user/me/account_data/${t}`, { headers: { authorization: `Bearer ${localStorage.getItem('ep_token')}` } });
    return r.ok ? r.json() : {};
  }, type);
  const rules = async () => Object.values((await get('sk.karchi.mail.forward')) as Record<string, Rule>);
  /** Waits until the account data are as wanted (Weft saves them a moment later). */
  const saved = async (what: string, ok: () => Promise<boolean>) => {
    for (let i = 0; i < 40; i++) { if (await ok()) return; await page.evaluate(() => new Promise((r) => setTimeout(r, 150))); }
    fail(what);
  };
  // Found and clicked in one step: Settings are drawn whole, and an element found before a render is no longer there after it.
  const click = async (sel: string, what: string) => { if (!(await page.evaluate((q) => { const e = document.querySelector<HTMLElement>(q); e?.click(); return !!e; }, sel))) fail(what || `na stránke nie je ${sel}`); };

  await key('Control+,');
  await page.waitForSelector('.setnav [data-tab="accounts"]', { timeout: 5000 }).catch(() => fail('Ctrl+, neotvorí Nastavenia'));
  await click('.setnav [data-tab="accounts"]', 'Nastavenia nemajú Účty');
  await page.waitForSelector('[data-root="page:mail"]', { timeout: 5000 }).catch(() => fail('Nastavenia → Účty nemajú Maily'));
  await click('[data-root="page:mail"]', 'Maily sa neotvoria');

  // Mail with a code to Trash: on by itself, its count said, and it can be turned off.
  await page.waitForSelector('[data-focus="mail:tokens"]', { timeout: 5000 }).catch(() => fail('v Nastaveniach → Maily nie je „Maily s kódom do koša“'));
  if (!(await page.$eval('[data-focus="mail:tokens"]', (e) => (e as HTMLInputElement).checked))) fail('„Maily s kódom do koša“ nie je zapnuté samo');
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.mailset .set-note')].some((e) => e.innerText.includes('Zatiaľ 6')), 'nehovorí, koľko mailov s kódom už išlo do koša');
  await click('[data-focus="mail:tokens"]', '');
  await saved('vypnutie sa neuložilo', async () => (await get('sk.karchi.mail')).tokens === false);
  await click('[data-focus="mail:tokens"]', '');
  await saved('zapnutie sa neuložilo', async () => (await get('sk.karchi.mail')).tokens === true);

  // „Preposielať…“ under a sender opens the form with their address.
  await click('.mailset .srow[data-addr="studijne@skola.example"]', 'v zozname nie je Študijné oddelenie');
  await page.waitForSelector('[data-focus="mf:studijne@skola.example"]', { timeout: 5000 }).catch(() => fail('pri odosielateľovi nie je „Preposielať…“'));
  await click('[data-focus="mf:studijne@skola.example"]', '');
  await until(page, () => document.activeElement?.getAttribute('data-focus') === 'fw:to', 'formulár sa neotvoril na poli Komu');
  if ((await page.$eval('[data-focus="fw:from"]', (e) => (e as HTMLInputElement).value)) !== 'studijne@skola.example') fail('v poli Od nie je adresa odosielateľa');
  await page.keyboard.type('mama');
  await key('Enter');
  await until(page, () => (document.querySelector<HTMLElement>('.fwerr')?.innerText || '').startsWith('Komu:'), 'zlá adresa sa nepovie');
  if ((await rules()).length) fail('so zlou adresou sa preposielanie uložilo');
  await page.screenshot({ path: 'features/out/maily-samo-od-seba-chyba.png' });
  await page.keyboard.type('@example.com');
  await key('Enter');
  await until(page, () => (document.querySelector<HTMLElement>('.fwrule')?.innerText || '').includes('studijne@skola.example → mama@example.com'), 'riadok s preposielaním sa neukázal');
  await saved('preposielanie sa neuložilo', async () => { const [r] = await rules(); return !!r && r.from === 'studijne@skola.example' && r.to[0] === 'mama@example.com' && r.since > Date.now() - 60_000; });
  await page.screenshot({ path: 'features/out/maily-samo-od-seba.png' });
  if ((await texts('.fwrule')).length !== 1) fail('preposielanie je v zozname viackrát');

  // Off, on again from now, deleted.
  const first = (await rules())[0]!.since;
  await click('.fwrule input[role=switch]', 'preposielanie nemá prepínač');
  await saved('vypnuté preposielanie sa neuložilo', async () => (await rules())[0]?.off === true);
  await click('.fwrule input[role=switch]', '');
  await saved('zapnuté preposielanie nezačína odteraz', async () => { const [r] = await rules(); return !!r && !r.off && r.since > first; });
  await click('.fwrule button', 'preposielanie sa nedá zmazať');
  await until(page, () => !document.querySelector('.fwrule'), 'zmazané preposielanie ostalo');
  await saved('zmazanie sa neuložilo', async () => !(await rules()).length);
}
