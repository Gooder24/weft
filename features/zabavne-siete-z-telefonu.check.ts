import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, key, texts }: Weft) {
  await key('Control+,');
  await page.waitForSelector('.setnav [data-tab="accounts"]', { timeout: 8000 }).catch(() => fail('Ctrl+, neotvorí Nastavenia'));
  await page.$eval('.setnav [data-tab="accounts"]', (e) => (e as HTMLElement).click());
  await until(page, () => /Chatov: 1/.test((document.querySelector('[data-key="connector:snapchat"]') as HTMLElement | null)?.innerText ?? ''),
    'v Nastaveniach → Účty → Telefón nie je riadok Snapchat s počtom chatov');
  const icon = await page.$eval('[data-key="connector:snapchat"] img', (e) => (e as HTMLImageElement).complete && (e as HTMLImageElement).naturalWidth > 0).catch(() => false);
  if (!icon) fail('riadok Snapchat nemá ikonu (obrázok sa nenačítal)');
  await key('Escape');
  await key('Control+k');
  await page.waitForSelector('.cmdinput', { timeout: 5000 }).catch(() => fail('Ctrl+K neotvorí hľadanie'));
  await page.type('.cmdinput', 'Zora Pek');
  await until(page, () => (document.querySelector('.cmd') as HTMLElement | null)?.innerText.includes('Zora Pekárová') ?? false, 'Ctrl+K nenájde Sáru Bednárovú');
  // Weft merges the two a moment after its first sync.
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.cmd .res')].filter((e) => e.innerText.includes('Zora Pekárová')).length === 1
    && !!document.querySelector('.cmd .res img.rnet[src$="snapchat.svg"]'), 'Zora je v Ctrl+K dvakrát namiesto jedného spojeného chatu (Instagram + Snapchat)', 15000);
  await key('Enter');
  await page.waitForSelector('[data-scroll=chat] [data-event]', { timeout: 10000 }).catch(() => fail('chat Sáry sa neotvoril so správami'));
  await until(page, () => {
    const t = (document.querySelector('[data-scroll=chat]') as HTMLElement | null)?.innerText ?? '';
    return t.includes('ideš zajtra von?') && t.includes('pozriem večer');
  }, 'v jej chate nie sú správy zo Snapchatu aj z Instagramu spolu');
  if (!(await page.$('[data-scroll=chat] img[src$="snapchat.svg"], .chead img[src$="snapchat.svg"], .ccompose img[src$="snapchat.svg"]')))
    fail('v jej chate nikde nevidno ikonu Snapchatu');
  // Writing through Snapchat: the switch by the box, a note over it, and the switch still there to go back.
  await page.waitForSelector('.ccompose .viasw', { timeout: 5000 }).catch(() => fail('pri políčku na správu nie je prepínač siete (Instagram / Snapchat)'));
  for (let i = 0; i < 3 && !(await texts('.ccompose .viasw')).join(' ').includes('Snapchat'); i++) await page.$eval('.ccompose .viasw', (e) => (e as HTMLElement).click());
  await until(page, () => /poslednú notifikáciu \(Snapchat\) v telefóne/.test((document.querySelector('[data-key="phonenote"]') as HTMLElement | null)?.innerText ?? ''),
    'pri písaní cez Snapchat nad políčkom nie je, že odíde cez jeho poslednú notifikáciu v telefóne');
  if (!(await page.$('.ccompose .viasw'))) fail('po prepnutí na Snapchat zmizol prepínač späť na Instagram');
}
