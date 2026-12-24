import { clickText, fail, until, type Weft } from './weft.ts';

// The computer's counter, stood in for (window.__hour), and the player's address, kept instead of loaded: nothing goes
// to YouTube. Page functions are serialized, so each reads the stand-in itself.
type Stand = { open: boolean; left: number; dead: boolean; asked: string[]; srcs: string[] };
type W = { __hour: Stand; desktop?: Record<string, unknown> };

export default async function ({ page, key, texts }: Weft) {
  await page.evaluate(() => {
    const w = window as unknown as W;
    const s: Stand = w.__hour = { open: false, left: 3540, dead: false, asked: [], srcs: [] };
    w.desktop = { ...(w.desktop ?? {}), youtube: async (what: string) => {
      s.asked.push(what);
      if (s.dead) throw new Error('no service');
      if (what === 'start' && s.left > 0) s.open = true;
      if (what === 'pause') s.open = false;
      return { counted: true, open: s.open, left: s.left, broken: false };
    } };
    Object.defineProperty(HTMLIFrameElement.prototype, 'src', { configurable: true, get() { return (this as HTMLIFrameElement).dataset.src ?? ''; },
      set(v: string) { (this as HTMLIFrameElement).dataset.src = v; s.srcs.push(v); } });
  });
  await key('Control+Shift+F');
  await page.waitForSelector('.feed-tile', { timeout: 8000 }).catch(() => fail('Ctrl+Shift+F neotvorí Feed'));
  await clickText(page, '.feed-filters button', 'YouTube');
  await until(page, () => !!document.querySelector('.feed-list'), 'karta YouTube sa neotvorí');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.feed-row')].find((r) => r.textContent!.includes('Kreslíme svetlom naživo'))!.focus());
  await key('Enter');
  await until(page, () => !!document.querySelector('.feed-yt-closed button'), 'pri videu z YouTube nie je tlačidlo na spustenie hodiny');
  const [closed = ''] = await texts('.feed-yt');
  if (!closed.includes('Spustiť hodinu a prehrať') || !closed.includes('Dnes zostáva 59 min')) fail(`pred spustením nevidno tlačidlo a zostávajúci čas: ${closed}`);
  const player = () => page.evaluate(() => document.querySelector<HTMLIFrameElement>('.feed-yt iframe')?.src ?? '');
  if (await player()) fail('prehrávač je vo Feede skôr, než hodina beží');

  await key('Enter');
  await until(page, () => !!document.querySelector('.feed-yt iframe'), 'Enter hodinu nespustí a video sa neukáže');
  const src = await player();
  if (!src.startsWith('https://www.youtube-nocookie.com/embed/demoStream1?') || !src.includes('autoplay=1') || !src.includes('rel=0')) fail(`prehrávač má inú adresu: ${src}`);
  const [time = ''] = await texts('.feed-yt-time');
  if (!time.includes('Dnes zostáva 59 min') || !time.includes('Zastaviť čas')) fail(`pod videom nie je zostávajúci čas a Zastaviť čas: ${time}`);
  await until(page, () => (window as unknown as W).__hour.asked.includes('seen'), 'Weft nehovorí počítadlu, že video je na obrazovke');

  // The player says where it is; the time that passes meanwhile redraws the reader and must not load the video again.
  await page.evaluate(() => {
    const f = document.querySelector<HTMLIFrameElement>('.feed-yt iframe')!;
    (f as HTMLIFrameElement & { same?: boolean }).same = true;
    window.dispatchEvent(new MessageEvent('message', { origin: 'https://www.youtube-nocookie.com', source: f.contentWindow, data: JSON.stringify({ event: 'infoDelivery', info: { currentTime: 42.7, playerState: 1 } }) }));
    (window as unknown as W).__hour.left = 3400;
  });
  await until(page, () => (document.querySelector('.feed-yt-time')?.textContent ?? '').includes('57 min'), 'zostávajúci čas sa nemení');
  if (!(await page.evaluate(() => (document.querySelector('.feed-yt iframe') as HTMLIFrameElement & { same?: boolean }).same))) fail('zmena času načítala video odznova');

  await clickText(page, '.feed-yt button', 'Zastaviť čas');
  await until(page, () => !document.querySelector('.feed-yt iframe') && !!document.querySelector('.feed-yt-closed button'), 'po Zastaviť čas video ostalo');
  await key('Enter'); // the button is gone, the keyboard stayed in the reader
  await until(page, () => !!document.querySelector('.feed-yt iframe'), 'hodina sa po zastavení nedá spustiť znova');
  if (!(await player()).includes('start=42')) fail(`video nepokračuje, kde skončilo: ${await player()}`);

  // Closed with the hour running and opened again: where it was left.
  await page.evaluate(() => {
    const f = document.querySelector<HTMLIFrameElement>('.feed-yt iframe')!;
    window.dispatchEvent(new MessageEvent('message', { origin: 'https://www.youtube-nocookie.com', source: f.contentWindow, data: JSON.stringify({ event: 'infoDelivery', info: { currentTime: 300.5, playerState: 1 } }) }));
  });
  await key('Escape');
  await until(page, () => !document.querySelector('.feed-read'), 'Escape čítačku nezavrie');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.feed-row')].find((r) => r.textContent!.includes('Kreslíme svetlom naživo'))!.focus());
  await key('Enter');
  await until(page, () => !!document.querySelector('.feed-yt iframe'), 'znova otvorené video sa neukáže');
  if (!(await player()).includes('start=300')) fail(`znova otvorené video nezačína, kde skončilo: ${await player()}`);

  await page.evaluate(() => { Object.assign((window as unknown as W).__hour, { open: false, left: 0 }); });
  await until(page, () => !document.querySelector('.feed-yt iframe') && (document.querySelector('.feed-yt')?.textContent ?? '').includes('Dnešná hodina YouTube je minutá'), 'po hodine video ostalo otvorené');
  if (await page.evaluate(() => !!document.querySelector('.feed-yt button'))) fail('po minutej hodine je vo Feede tlačidlo na spustenie');
  await page.evaluate(() => { (window as unknown as W).__hour.dead = true; });
  await until(page, () => (document.querySelector('.feed-yt')?.textContent ?? '').includes('Počítadlo YouTube nebeží'), 'bez počítadla Feed nepovie, že YouTube je zavretý');
  await page.evaluate(() => { Object.assign((window as unknown as W).__hour, { dead: false, left: 3000 }); });
  await until(page, () => !!document.querySelector('.feed-yt-closed button'), 'hodina sa po návrate počítadla neponúkne'); // the picture of it
}
