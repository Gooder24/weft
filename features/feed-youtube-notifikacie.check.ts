import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, key, texts }: Weft) {
  await key('Control+Shift+F');
  await page.waitForSelector('.feed-tile', { timeout: 8000 }).catch(() => fail('Ctrl+Shift+F neotvorí Feed'));
  const tabs = await page.$$('.feed-filters button');
  for (const t of tabs) if ((await t.evaluate((e) => e.textContent || '')).startsWith('YouTube')) { await t.click(); break; }
  await until(page, () => !!document.querySelector('.feed-list'), 'karta YouTube sa neotvorí');
  const rows = await texts('.feed-row');
  const stream = rows.find((r) => r.includes('Kreslíme svetlom naživo'));
  if (!stream) return fail(`v YouTube nie je stream z notifikácie, sú tam: ${rows.join(' | ')}`);
  if (!stream.includes('stream') || !stream.includes('z notifikácie')) fail(`pri streame nie je „stream · z notifikácie“: ${stream}`);
  if (!stream.includes('Kreslenie svetlom') || !/\d videá/.test(stream)) fail(`stream nie je v dlaždici svojho kanála s jeho videami: ${stream}`);
  const buttons = await page.$$('.feed-head button');
  for (const b of buttons) if ((await b.evaluate((e) => e.textContent)) === 'Zdroje a filtre') { await b.click(); break; }
  await until(page, () => !!document.querySelector('[data-key="sec:YouTube"]'), 'v Zdroje a filtre nie je sekcia YouTube');
  const [section = ''] = await texts('[data-key="sec:YouTube"]');
  if (!section.includes('Notifikácie sa čítajú do feedu') || !section.includes('Odpojiť')) fail(`sekcia YouTube nehovorí, že notifikácie sa čítajú, alebo chýba Odpojiť: ${section}`);
}
