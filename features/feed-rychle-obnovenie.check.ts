import { join } from 'node:path';
import { fail, until, type Weft } from './weft.ts';

// The feed server stood in for: `first` answers at once with a new article, `rest` only when the check lets X answer.
type Stand = { asked: string[]; x: () => void };

export default async function ({ page, key }: Weft) {
  await page.evaluate(() => {
    const w = window as unknown as { __feed: Stand };
    w.__feed = { asked: [], x: () => {} };
    const real = window.fetch.bind(window);
    window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const ask = url.includes('/_feed/refresh');
      if (!ask && !/\/_feed\/(doc|window|settings)/.test(url)) return real(input, init);
      const doc = await (await real(input, init)).json();
      const like = (kind: string, id: string, title: string) => ({ ...doc.items.find((i: { kind: string }) => i.kind === kind), id, title, text: title, at: Date.now(), media: [] });
      const article = like('rss', 'new-article', 'Nový článok');
      const rest = ask && JSON.parse(String(init?.body ?? '{}')).rest === true;
      if (ask) w.__feed.asked.push(String(init?.body));
      if (rest) await new Promise<void>((ok) => { w.__feed.x = ok; });
      const items = !ask ? doc.items : [article, ...(rest ? [like('x', 'late-x', 'Neskorý príspevok z X')] : []), ...doc.items];
      return new Response(JSON.stringify({ ...doc, items, due: !ask, busy: ask && !rest }), { headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
  });
  await key('Control+Shift+F');
  await until(page, () => (document.querySelector('.feed-grid')?.textContent ?? '').includes('Nový článok'), 'nový článok nie je vo Feede, kým X ešte neodpovedal');
  await until(page, () => (document.querySelector('.feed-head')?.textContent ?? '').includes('Dočítavam…'), 'hore nie je „Dočítavam…“, kým sa X číta');
  if (await page.evaluate(() => document.body.textContent!.includes('Neskorý príspevok z X'))) fail('príspevok z X je vo Feede skôr, než X odpovedal');
  await page.screenshot({ path: join(import.meta.dir, 'out', 'feed-rychle-obnovenie-docitavam.png') });
  await page.evaluate(() => (window as unknown as { __feed: Stand }).__feed.x());
  await until(page, () => (document.querySelector('.feed-grid')?.textContent ?? '').includes('Neskorý príspevok z X'), 'príspevok z X nepribudol sám, keď X odpovedal');
  await until(page, () => /Obnoviť/.test(document.querySelector('.feed-head')?.textContent ?? ''), 'po dočítaní tlačidlo nie je zase Obnoviť');
  const asked = await page.evaluate(() => (window as unknown as { __feed: Stand }).__feed.asked);
  if (asked.join() !== '{"first":true},{"rest":true}') fail(`Feed sa servera nepýtal raz na prvú a raz na druhú časť: ${asked.join(' ')}`);
}
