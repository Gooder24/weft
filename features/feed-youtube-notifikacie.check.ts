import { fail, until, type Weft } from './weft.ts';

// The stand-in's record in the page (window.__yt); page functions are serialized, so each reads it itself.
type Stand = { asked: string; sent: { google?: { name: string }[] } | null; done: (cookies: unknown) => void };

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

  // The desktop shell's sign-in in the computer's own browser, stood in for: it waits until „the window is closed“,
  // then gives Google's cookies; the connect request is caught, so nothing reaches a server.
  await page.evaluate(() => {
    const w = window as unknown as { __yt: Stand; desktop?: Record<string, unknown> };
    w.__yt = { asked: '', sent: null, done: () => {} };
    w.desktop = { ...(w.desktop ?? {}), cancelGoogleSignIn: async () => {},
      googleSignIn: (url: string) => { w.__yt.asked = url; return new Promise((ok) => { w.__yt.done = ok; }); } };
    const real = window.fetch.bind(window);
    window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).includes('/_feed/youtube/connect')) return real(input, init);
      w.__yt.sent = JSON.parse(String(init?.body));
      return Promise.resolve(new Response('{"error":"stand-in"}', { status: 409, headers: { 'Content-Type': 'application/json' } }));
    }) as typeof fetch;
  });

  const buttons = await page.$$('.feed-head button');
  for (const b of buttons) if ((await b.evaluate((e) => e.textContent)) === 'Zdroje a filtre') { await b.click(); break; }
  await until(page, () => !!document.querySelector('[data-key="sec:YouTube"]'), 'v Zdroje a filtre nie je sekcia YouTube');
  const [section = ''] = await texts('[data-key="sec:YouTube"]');
  if (!section.includes('Notifikácie sa čítajú do feedu') || !section.includes('Odpojiť')) fail(`sekcia YouTube nehovorí, že notifikácie sa čítajú, alebo chýba Odpojiť: ${section}`);

  for (const b of await page.$$('[data-key="sec:YouTube"] button')) if ((await b.evaluate((e) => e.textContent)) === 'Znova prihlásiť') { await b.click(); break; }
  await until(page, () => (document.querySelector('[data-key="sec:YouTube"]')?.textContent ?? '').includes('Prihlás sa do Googlu v okne prehliadača'),
    'po Znova prihlásiť sekcia YouTube nepovie, že sa prihlasujem v okne prehliadača');
  const [waiting = ''] = await texts('[data-key="sec:YouTube"]');
  if (!waiting.includes('Zrušiť')) fail(`počas prihlasovania v prehliadači chýba Zrušiť: ${waiting}`);
  const asked = await page.evaluate(() => (window as unknown as { __yt: Stand }).__yt.asked);
  if (!asked.startsWith('https://accounts.google.com/')) fail(`prehliadač sa neotvoril na prihlásení Google: ${asked}`);
  await page.evaluate(() => (window as unknown as { __yt: Stand }).__yt.done([{ name: 'SID', value: 's', domain: '.google.com', path: '/' }]));
  await until(page, () => !!(window as unknown as { __yt: Stand }).__yt.sent, 'po zavretí prehliadača Weft neposlal prihlásenie Feedu');
  const sent = await page.evaluate(() => (window as unknown as { __yt: Stand }).__yt.sent);
  if (sent?.google?.[0]?.name !== 'SID') fail(`Feed nedostal Google prihlásenie z prehliadača: ${JSON.stringify(sent)}`);
}
