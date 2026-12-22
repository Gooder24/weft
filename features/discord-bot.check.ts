import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, key }: Weft) {
  await page.evaluate(() => {
    const w = window as unknown as { opened: string[]; copied: string[] };
    w.opened = []; w.copied = [];
    window.open = ((u: string) => { w.opened.push(u); return null; }) as typeof window.open;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { w.copied.push(t); } } });
  });
  const row = await page.waitForFunction(() => [...document.querySelectorAll<HTMLElement>('.sidelist .item')].find((e) => e.innerText.includes('Rado Vývojár')), { timeout: 8000 }).catch(() => fail('v inboxe nie je chat človeka, ktorý napísal botovi'));
  await (row as unknown as { click: () => Promise<void> }).click();
  await until(page, () => (document.querySelector('[data-scroll=chat]') as HTMLElement | null)?.innerText.includes('padne hneď pri štarte') ?? false, 'v chate nie je správa poslaná z menu Discordu');
  await until(page, () => /bot doň písať nesmie/.test(document.querySelector<HTMLElement>('[data-key="phonenote"]')?.innerText || ''), 'pri správe z iného chatu nie je, že bot tam písať nesmie');
  await page.type('.ccompose textarea', 'opravené, skús 1.5');
  await until(page, () => /Kopírovať a otvoriť Discord/.test(document.querySelector<HTMLElement>('[data-key="phonenote"]')?.innerText || ''), 'tlačidlo neponúkne skopírovať text');
  await page.screenshot({ path: 'features/out/discord-bot-iny-chat.png' });
  await page.click('[data-root="bot-elsewhere"]');
  await until(page, () => (window as unknown as { opened: string[] }).opened.length === 1, 'tlačidlo neotvorilo Discord');
  const did = await page.evaluate(() => { const w = window as unknown as { opened: string[]; copied: string[] }; return [w.copied[0], w.opened[0]]; });
  if (did[0] !== 'opravené, skús 1.5' || did[1] !== 'https://discord.com/channels/@me/900000000000000071/900000000000000072') fail(`skopírovalo a otvorilo: ${did.join(' | ')}`);

  // An answer to what he wrote to the bot itself goes out as the bot.
  const asked = await page.evaluateHandle(() => [...document.querySelectorAll<HTMLElement>('[data-scroll=chat] [data-event]')].find((e) => e.innerText.includes('export aj do CSV')));
  await (asked as unknown as { hover: () => Promise<void> }).hover();
  await page.waitForSelector('[data-scroll=chat] .qreply', { timeout: 4000 }).catch(() => fail('správa botovi nemá tlačidlo Odpovedať'));
  await page.click('[data-scroll=chat] .qreply');
  await until(page, () => /Odíde od tvojho bota/.test(document.querySelector<HTMLElement>('[data-key="phonenote"]')?.innerText || ''), 'pri odpovedi botovi nie je, že odíde od bota');
  await page.screenshot({ path: 'features/out/discord-bot-odpoved.png' });

  await key('Control+,');
  await page.waitForSelector('.setnav [data-tab="accounts"]', { timeout: 8000 }).catch(() => fail('Ctrl+, neotvorí Nastavenia'));
  await page.$eval('.setnav [data-tab="accounts"]', (e) => (e as HTMLElement).click());
  await page.waitForSelector('[data-root="bot-token"]', { timeout: 5000 }).catch(() => fail('v Účtoch nie je políčko na token bota'));
  if (await page.$eval('[data-root="bot-token"]', (e) => (e as HTMLInputElement).type) !== 'password') fail('token bota je vidno');
  let said = '';
  page.on('dialog', (d) => { said = d.message(); void d.accept(); });
  await page.type('[data-root="bot-token"]', 'zly-token');
  await page.keyboard.press('Enter');
  for (let i = 0; i < 40 && !said; i++) await Bun.sleep(50);
  if (said !== 'Discord tento token neprijal.') fail(`zlý token: ${said || 'nič nepovedalo'}`);
  await until(page, () => document.querySelector<HTMLInputElement>('[data-root="bot-token"]')?.value === '', 'odmietnutý token ostal v políčku, nový by sa vložil zaň');
  await page.type('[data-root="bot-token"]', 'dobry-token');
  await page.keyboard.press('Enter');
  await until(page, () => /agent-bot[\s\S]*Pripojený\. Chatov: 1/.test(document.querySelector<HTMLElement>('[data-key="bot"]')?.innerText || ''), 'po tokene nie je bot pripojený');
  await page.click('[data-key="more:bot-how"]');
  await page.$eval('[data-key="bot"]', (e) => e.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: 'features/out/discord-bot-nastavenia.png' });
  await page.$eval('[data-key="bot:add"] button', (e) => (e as HTMLElement).click());
  if (!(await page.evaluate(() => (window as unknown as { opened: string[] }).opened.at(-1)))?.startsWith('https://discord.com/oauth2/authorize')) fail('Pridať neotvorilo Discord');
}
