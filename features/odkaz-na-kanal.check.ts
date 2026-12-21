import { fail, until, type Weft } from './weft.ts';

// The pretend server's Nova (Discord) names two channels as mautrix-discord writes them: Pixel Club's #general,
// which Weft has, and #turnaj, which it does not; once with formatted_body (the live bridge), once as body only (the
// archive's copies).
export default async function ({ page, key, openChat, naozaj }: Weft) {
  if (naozaj) return; // made-up channels
  await openChat('nova_byte');
  const said = (words: string) => page.evaluate((words) => {
    const m = [...document.querySelectorAll<HTMLElement>('[data-scroll=chat] [data-event]')].find((e) => e.querySelector('.mtext')?.textContent?.includes(words));
    if (!m) return null;
    const text = m.querySelector<HTMLElement>('.mtext')!;
    return { text: text.innerText, links: [...text.querySelectorAll('a')].map((a) => [a.textContent, a.className]), cards: m.querySelectorAll('.lcard').length };
  }, words);
  await until(page, () => [...document.querySelectorAll('[data-scroll=chat] .mtext')].some((e) => e.textContent!.includes('pravidlá sú v')), 'v chate s nova_byte nie je správa „pravidlá sú v #general…“');
  for (const words of ['pravidlá sú v', 'kto ide?']) {
    const m = (await said(words))!;
    if (/matrix\.to/.test(m.text)) fail(`správa „${words}…“ ukazuje adresu matrix.to namiesto názvu kanála: ${m.text}`);
    if (!m.text.includes('#general')) fail(`správa „${words}…“ neukazuje „#general“: ${m.text}`);
    if (!m.links.some(([t, c]) => t === '#general' && c === 'roomlink')) fail(`„#general“ v správe „${words}…“ nie je odkaz na kanál: ${JSON.stringify(m.links)}`);
    if (m.cards) fail(`pod správou „${words}…“ je karta odkazu (matrix.to ukáže len svoju stránku)`);
  }
  const first = (await said('pravidlá sú v'))!;
  if (!first.text.includes('#turnaj') || first.links.some(([t]) => t === '#turnaj')) fail(`kanál #turnaj, ktorý Weft nemá, nie je len jeho názov: ${first.text} ${JSON.stringify(first.links)}`);

  // Ctrl+F lights the channel's name too, inside its link.
  await key('Control+f');
  await Bun.sleep(400);
  await page.keyboard.type('general');
  await until(page, () => [...document.querySelectorAll('[data-scroll=chat] a.roomlink mark')].some((m) => m.textContent!.includes('general')),
    'Ctrl+F „general“ nezvýrazní názov kanála v odkaze');
  await key('Escape');

  const opened = () => until(page, () => [...document.querySelectorAll('[data-scroll=chat] .mtext')].some((e) => e.textContent!.includes('nová verzia pixel editora')),
    'odkaz „#general“ neotvoril kanál #general (Pixel Club)');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-scroll=chat] a.roomlink')].find((a) => a.closest('[data-event]')!.textContent!.includes('pravidlá sú v'))!.click());
  await opened();

  // From the keyboard: back to Nova, Tab to the channel's name, Enter.
  await openChat('nova_byte');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-scroll=chat] a.roomlink')].find((a) => a.closest('[data-event]')!.textContent!.includes('kto ide?'))!.focus());
  await key('Enter');
  await opened();
}
