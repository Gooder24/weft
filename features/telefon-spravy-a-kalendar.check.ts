import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, openChat }: Weft) {
  const seen = (sel: string) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return r.width && r.height ? { w: r.width, h: r.height } : null; }).catch(() => null);
  if (await seen('.phonetabs')) fail('Karty telefónu sú aj na počítači');
  if (!(await seen('.home-calendar')) || !(await seen('.sidelist'))) fail('Na počítači nie sú chaty vedľa kalendára');
  await page.setViewport({ width: 320, height: 568 });
  const list = await seen('.sidelist');
  if (!list || list.h < 400) fail(`Zoznam chatov má na malom telefóne len ${list?.h ?? 0} bodov`);
  if (await seen('.home-calendar') || await seen('.sidefoot')) fail('Po otvorení na telefóne zaberá miesto kalendár alebo spodné riadky');
  await page.click('.phonetabs button:nth-child(2)');
  await until(page, () => !!document.querySelector<HTMLElement>('.calendar.cal-list')?.offsetHeight && !!document.querySelector<HTMLElement>('.sidefoot')?.offsetHeight
    && !document.querySelector<HTMLElement>('.sidelist')!.offsetHeight, 'Karta Kalendár neukázala zoznam udalostí s riadkami pod ním');
  await page.click('.phonetabs button:nth-child(1)');
  await openChat('Lucia');
  const text = await seen('.ccompose textarea');
  if (!text || text.w < 250) fail(`Na písanie je v chate len ${text?.w ?? 0} bodov`);
  await page.click('.chat .back');
  await until(page, () => !!document.querySelector<HTMLElement>('.sidelist')?.offsetHeight, 'Zo chatu sa nedá vrátiť na zoznam');
  await page.click('.mailbtn');
  await until(page, () => !!document.querySelector<HTMLElement>('.mailpane')?.offsetHeight && !!document.querySelector<HTMLElement>('.sidelist')?.offsetHeight, 'V Mailoch na telefóne nie je zoznam odosielateľov');
  await page.click('button.boxname');
  await until(page, () => !document.querySelector('.mailpane') && !!document.querySelector<HTMLElement>('.phonetabs')?.offsetHeight, 'Z Mailov sa na telefóne nedá vrátiť');
  await page.setViewport({ width: 1366, height: 768 });
}
