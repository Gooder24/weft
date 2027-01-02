import { account, readingWindow } from './pomoc.ts';
import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, openChat }: Weft) {
  await readingWindow(page, 3600e3); // the reaction is news: outside a window it waits
  await until(page, () => !!document.querySelector('.sidehead .reveal.on'), 'okno na čítanie sa neotvorilo');
  await account(page).put('sk.karchi.inbox.extras', { show: true });
  await page.evaluate(() => fetch('/_demo/ownemoji').then((r) => r.json()));
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.side .item')].some((x) => x.innerText.includes('reakcia :pixelsrdce: na „kto robí výzvu')),
    'riadok v inboxe nehovorí reakciu názvom emoji (:pixelsrdce:)');
  await openChat('#general');
  const pic = (sel: string) => page.waitForFunction((s) => { const i = document.querySelector<HTMLImageElement>(s); return !!i && i.complete && i.naturalWidth > 0 && i.getBoundingClientRect().height >= 14; }, { timeout: 8000 }, sel);
  await pic('.msgs .react img.ownemoji').catch(() => fail('pod správou nie je obrázok emoji'));
  await page.screenshot({ path: 'features/out/reakcia-vlastne-emoji.png' });
  await page.click('.msgs .react');
  await pic('.msgs .react.me img.ownemoji').catch(() => fail('po kliknutí reakcia nie je moja alebo stratila obrázok'));
  await until(page, () => /2/.test(document.querySelector<HTMLElement>('.msgs .react.me')!.innerText), 'po kliknutí pri reakcii nie je 2');
  const text = await page.evaluate(() => document.body.innerText);
  if (text.includes('mxc:')) fail('na obrazovke je adresa mxc:// namiesto emoji');
  await page.hover('.msgs .msg .bubble');
  if (await page.evaluate(() => [...document.querySelectorAll('.macts .qr')].some((b) => /mxc|ownemoji|pixelsrdce/.test(b.innerHTML)))) fail('lišta ponúka vlastné emoji aj tam, kde nefunguje');
}
