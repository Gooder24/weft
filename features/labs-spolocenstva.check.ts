import { clickText, fail, type Weft } from './weft.ts';
import { shot, toggle } from './labs.ts';

export default async function (w: Weft) {
  const { page, key, texts } = w;
  await toggle(w, 'communities');
  const row = '.side .item[data-key="!ema:demo.localhost"]';
  await page.click(row, { button: 'right' });
  await clickText(page, '.ctx .mi', 'Spoločenstvá');
  for (const tag of ['Zbor', 'Škola']) {
    await page.keyboard.sendCharacter(tag);
    await key('Enter');
  }
  await shot(w, 'labs-communities-edit');
  await key('Escape');
  await page.reload();
  await page.waitForSelector('[data-key="lab:communities"]', { timeout: 8000 });
  await key('Control+j');
  await page.type('.cmdinput', 'spolocenstva');
  await key('Enter');
  await page.type('.cmd.labs input', 'skola');
  const rows = await texts('.labs .res');
  if (rows.length !== 1 || !['Ema', 'Zbor', 'Škola'].every((s) => rows[0]?.includes(s))) fail('Po obnovení nenachádzam Emu v oboch spoločenstvách: ' + rows);
  await shot(w, 'labs-communities-search');
  await page.click('.labs .rlink');
  // Hold the add while removing another membership. An overlapping PUT would
  // let the delayed add restore the old membership on the next sync.
  await page.evaluate(() => {
    const browser: Window = window;
    const request = browser.fetch;
    let writes = 0;
    browser.fetch = async (url, init) => {
      if (init?.method === 'PUT' && String(url).endsWith('/account_data/sk.karchi.communities')) {
        document.body.dataset.writes = String(++writes);
        if (writes === 1) await new Promise<void>((resolve) =>
          window.addEventListener('release-add', () => resolve(), { once: true }));
      }
      return request(url, init);
    };
  });
  await page.keyboard.sendCharacter('Knižnica');
  await key('Enter');
  await clickText(page, '.labs .res', 'Škola');
  if (await page.evaluate(() => document.body.dataset.writes) !== '1') fail('Odoberanie predbehlo rozpracované pridávanie spoločenstva');
  const saved = page.waitForResponse((response) => response.url().endsWith('/account_data/sk.karchi.communities') &&
    response.request().method() === 'PUT' && !response.request().postData()?.includes('Škola') && response.ok());
  await page.evaluate(() => window.dispatchEvent(new Event('release-add')));
  await saved;
  await page.reload();
  await page.waitForSelector('[data-key="lab:communities"]');
  await page.click('[data-key="lab:communities"]');
  await page.type('.labs input', 'zbor');
  const after = await texts('.labs .res');
  if (after.length !== 1 || !after[0]?.includes('Ema') || !after[0]?.includes('Knižnica') || after[0].includes('Škola'))
    fail('Po obnovení má Ema ostať v Zbore a Knižnici, bez Školy');
  await shot(w, 'labs-communities-saved');
  await key('Enter');
  await page.waitForSelector('.chat .msg');
  await toggle(w, 'communities', false);
}
