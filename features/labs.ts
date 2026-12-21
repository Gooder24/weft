import { fail, type Weft } from './weft.ts';

export const shot = (w: Weft, name: string) => w.page.screenshot({ path: `${import.meta.dir}/out/${name}.png` });
export async function toggle(w: Weft, id: string, on = true) {
  const { page, key } = w;
  await key('Control+,');
  await page.click('[data-tab="labs"]');
  const sw = `[data-root="labs:${id}"]`;
  if (await page.$eval(sw, (x) => (x as HTMLInputElement).checked) === on) fail(`Prepínač ${id} už je v cieľovom stave`);
  await page.click(sw);
  if (await page.$eval(sw, (x) => (x as HTMLInputElement).checked) !== on) fail(`Prepínač ${id} sa nezmenil`);
  if (on) await shot(w, 'labs-' + id + '-settings');
  await key('Escape');
  if (!!(await page.$(`[data-key="lab:${id}"]`)) !== on) fail(`Zoznam chatov nezohľadnil prepínač ${id}`);
}
