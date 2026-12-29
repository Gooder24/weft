import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, base, openChat, texts }: Weft) {
  const asked = async () => ((await (await fetch(`${base}/_demo/media`)).json()) as { asked: string[] }).asked.filter((p) => p.includes('/voice/'));
  await fetch(`${base}/_demo/oldhistory`);
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.side .item')].some((e) => e.innerText.includes('Turistický oddiel')), 'nový chat sa neukázal v inboxe');
  await openChat('Turistický oddiel');
  await until(page, () => document.querySelectorAll('[data-scroll=chat] .voice .vplay').length === 2, 'staré hlasovky (jedna so súborom, jedna bez neho) nemajú obe prehrávač');
  const said = await texts('[data-scroll=chat] [data-event]');
  if (said.some((t) => t.includes('[Zvuková správa]') || t.includes('audioclip'))) fail(`namiesto prehrávača je text alebo súbor: ${said.join(' | ')}`);
  await until(page, () => !!document.querySelector('[data-voice$=":o6"] .vbars'), 'hlasovka, ktorú Weft má, nemá svoju vlnu');
  if ((await asked()).length) fail('Weft si vypýtal hlasovku zo siete sám, bez kliknutia');

  for (const id of ['o6', 'o7']) {
    await page.click(`[data-voice$=":${id}"] .vplay`);
    await page.waitForFunction((x) => /^Pozastaviť/.test(document.querySelector(`[data-voice$=":${x}"] .vplay`)?.getAttribute('aria-label') ?? ''), { timeout: 8000 }, id)
      .catch(() => fail(`hlasovka ${id === 'o6' ? 'so súborom' : 'bez súboru'} po kliknutí nehrá`));
  }
  const got = await asked();
  if (got.length !== 1 || !got[0]!.endsWith(':fb:o7')) fail(`zo siete sa pýtalo ${JSON.stringify(got)}, má sa len tá pustená, raz`);
  await until(page, () => /Hugo Benko/.test(document.querySelector<HTMLElement>('.nowplay')?.innerText ?? ''), 'nad inboxom nie je lišta hrajúcej hlasovky');
}
