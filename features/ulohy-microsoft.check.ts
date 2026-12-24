import { clickText, fail, until, type Weft } from './weft.ts';

type Op = { part?: string; op?: string; id?: string; list?: string; task?: Record<string, unknown> };

export default async function ({ page, base }: Weft) {
  const said = async (what: string, ok: (o: Op) => boolean) => {
    for (let i = 0; i < 150; i++) { // 15 s: a save that waits behind the other checks of the run still counts
      const o = (await page.evaluate(async (u) => await (await fetch(u)).json() as Op[], `${base}/_demo/mscal`)).filter((x) => x.part === 'tasks').at(-1);
      if (o && ok(o)) return;
      await Bun.sleep(100);
    }
    fail(`Microsoft To Do sa nedozvie: ${what}`);
  };
  const row = (title: string) => `[...document.querySelectorAll('.mstask')].find((e) => e.innerText.includes(${JSON.stringify(title)}))`;
  const has = (js: string, what: string) => page.waitForFunction(js, { timeout: 8000 }).catch(() => fail(what));

  // On their days in the calendar, today also says how many are late.
  await has(`[...document.querySelectorAll('.mstask-chip')].some((e) => e.innerText.includes('Skontrolovať odberné miesta'))`, 'úloha na dnes nie je v kalendári');
  await has(`[...document.querySelectorAll('.mstask-chip')].some((e) => e.innerText.includes('Po termíne: 1'))`, 'dnešok nehovorí, že jedna úloha je po termíne');
  await clickText(page, '.calview button, .cal button, button', 'Úlohy');
  await has(`!!${row('Poslať cenník')}?.querySelector('.late')`, 'úloha po termíne nie je označená');
  await has(`${row('Skontrolovať odberné miesta')}?.innerText.includes('1 z 3 krokov')`, 'pri úlohe nie sú jej kroky');
  await has(`${row('Re: Zmluva')}?.innerText.includes('Označené maily')`, 'označený mail nie je medzi úlohami');
  await page.screenshot({ path: 'features/out/ulohy-microsoft-01.png' });

  // A new one with Enter, for tomorrow.
  await page.type('[data-root=__msTask]', 'Objednať papier');
  await page.waitForSelector('.mstask-add select', { timeout: 5000 }).catch(() => fail('k novej úlohe sa nedá vybrať termín'));
  await page.evaluate(() => { const s = document.querySelector<HTMLSelectElement>('.mstask-add select')!; s.value = [...s.options].find((o) => o.textContent === 'Zajtra')!.value; s.dispatchEvent(new Event('change')); });
  await page.focus('[data-root=__msTask]');
  await page.keyboard.press('Enter');
  await said('nová úloha', (o) => o.op === 'create' && o.list === 'todo' && o.task?.title === 'Objednať papier' && /^\d{4}-\d{2}-\d{2}$/.test(String(o.task.due)));
  await has(`${row('Objednať papier')}?.innerText.includes('zajtra')`, 'nová úloha nie je v zozname na zajtra');

  // Done: struck through and taken back with one click.
  await page.evaluate(`${row('Poslať cenník')}.querySelector('input').click()`);
  await said('hotová úloha', (o) => o.op === 'update' && o.id === 'cennik' && o.task?.done === true);
  await has(`!!${row('Poslať cenník')}?.classList.contains('done')`, 'odškrtnutá úloha neostane prečiarknutá');
  await page.evaluate(`${row('Skontrolovať odberné miesta')}.querySelector('.mstask-what').click()`);
  await page.waitForSelector('[data-root=__msTaskNotes]', { timeout: 5000 }).catch(() => fail('úloha sa neotvorí na úpravu'));
  await page.screenshot({ path: 'features/out/ulohy-microsoft-02.png' });
  await page.type('[data-root=__msTaskNotes]', 'začať na sídlisku');
  await page.keyboard.press('Tab');
  await said('poznámka', (o) => o.op === 'update' && o.id === 'odber' && o.task?.notes === 'začať na sídlisku');
  await page.evaluate(`[...${row('Poslať cenník')}.querySelectorAll('button')].find((b) => b.textContent === 'Vrátiť').click()`);
  await said('vrátená úloha', (o) => o.id === 'cennik' && o.task?.done === false);
  await page.keyboard.press('Escape');
  await until(page, () => !document.querySelector('.mstasks'), 'Esc nezavrie Úlohy');
}
