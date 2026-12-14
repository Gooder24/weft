import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, base, key, texts }: Weft) {
  await key('Control+k');
  await page.waitForSelector('.cmdinput', { timeout: 5000 }).catch(() => fail('Ctrl+K neotvorí hľadanie'));
  await page.type('.cmdinput', 'Lucka Nov');
  await until(page, () => (document.querySelector('.cmd') as HTMLElement | null)?.innerText.includes('Lucka Nováková') ?? false, 'Ctrl+K nenájde starý chat Lucka Nováková');
  await page.keyboard.press('Enter');
  await until(page, () => [...document.querySelectorAll('[data-scroll=chat] [data-event]')].some((e) => (e as HTMLElement).innerText.includes('workshop')),
    'starý chat sa otvorí bez svojej histórie');
  await page.waitForSelector('.ccompose textarea', { timeout: 5000 }).catch(async () => fail(`pod starým chatom nie je políčko na písanie, ale: ${(await texts('.reach, .cnote')).join(' | ') || 'nič'}`));
  if ((await texts('.reach, .cnote')).some((t) => /Hľadám, komu|vyber toho pravého|Napísať cez/.test(t))) fail('pod starým chatom sa hľadá, komu napísať');
  // The keys are in the box as in any chat just opened. The live chat comes by sync only a while after the bridge
  // opened it: what is typed meanwhile must not get lost.
  await page.evaluate((base) => fetch(`${base}/_demo/joinlag?ms=1500`), base);
  await page.keyboard.type('I');
  await new Promise((ok) => setTimeout(ok, 700));
  await page.keyboard.type('dem, vidíme ', { delay: 60 });
  await new Promise((ok) => setTimeout(ok, 1200));
  await page.keyboard.type('sa tam', { delay: 60 });
  await page.keyboard.press('Enter');
  await until(page, () => [...document.querySelectorAll('[data-scroll=chat] [data-event]')].some((e) => (e as HTMLElement).innerText.includes('Idem, vidíme sa tam')),
    'napísaná správa sa v chate neukáže', 15000);
  await until(page, () => !location.href.includes('archive%3A') && !location.href.includes('archive:'), 'chat ostal starým chatom z archívu, neprepol sa na živý');
  await until(page, () => [...document.querySelectorAll('[data-scroll=chat] [data-event]')].some((e) => (e as HTMLElement).innerText.includes('workshop')),
    'živý chat stratil starú históriu');
  const msgs = await texts('[data-scroll=chat] [data-event]');
  if (msgs.filter((m) => m.includes('Idem, vidíme sa tam')).length !== 1) fail('správa je v chate viackrát');
  if ((await page.$eval('.ccompose textarea', (e) => (e as HTMLTextAreaElement).value)).trim()) fail('po odoslaní ostal text v políčku');
}
