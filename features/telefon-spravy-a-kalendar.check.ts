import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, openChat, base }: Weft) {
  const seen = (sel: string) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return r.width && r.height ? { w: r.width, h: r.height } : null; }).catch(() => null);
  if (await seen('.phonetabs')) fail('Karty telefónu sú aj na počítači');
  if (!(await seen('.home-calendar')) || !(await seen('.sidelist'))) fail('Na počítači nie sú chaty vedľa kalendára');
  await page.setViewport({ width: 320, height: 568 });
  const list = await seen('.sidelist');
  if (!list || list.h < 400) fail(`Zoznam chatov má na malom telefóne len ${list?.h ?? 0} bodov`);
  if (await seen('.home-calendar') || await seen('.sidefoot')) fail('Po otvorení na telefóne zaberá miesto kalendár alebo spodné riadky');
  await page.reload(); // started on the phone: the page out of sight is not even built, so it costs nothing
  await page.waitForSelector('.sidelist .item', { timeout: 20000 });
  if (await page.$('.home *, .sidefoot *')) fail('Telefón kreslí aj stránku, ktorú nevidno (spomaľuje zoznam)');
  await page.click('.phonetabs button:nth-child(2)');
  await until(page, () => !!document.querySelector<HTMLElement>('.calendar.cal-list')?.offsetHeight && !!document.querySelector<HTMLElement>('.sidefoot')?.offsetHeight
    && !document.querySelector<HTMLElement>('.sidelist')!.offsetHeight, 'Karta Kalendár neukázala zoznam udalostí s riadkami pod ním');
  await page.click('.phonetabs button:nth-child(1)');
  await openChat('Lucia');
  const text = await seen('.ccompose textarea');
  if (!text || text.w < 250) fail(`Na písanie je v chate len ${text?.w ?? 0} bodov`);
  await fetch(`${base}/_demo/say?chat=krivan&who=peter&text=Prichod%20o%20siedmej`); // the list under the chat is not drawn now
  await until(page, () => /^\(\d+\)/.test(document.title), 'V otvorenom chate sa v názve okna nezmenil počet neprečítaných');
  await page.click('.chat .back');
  await until(page, () => !!document.querySelector<HTMLElement>('.sidelist')?.offsetHeight, 'Zo chatu sa nedá vrátiť na zoznam');
  await until(page, () => [...document.querySelectorAll('.sidelist .item')].some((x) => x.textContent?.includes('Prichod o siedmej')), 'Po návrate z chatu chýba v zozname správa, ktorá medzitým prišla');
  await page.waitForSelector('.mailbtn', { timeout: 10000 }).catch(() => fail('nad inboxom nie je riadok Maily')); // it comes with the archive's answer
  await page.click('.mailbtn');
  await until(page, () => !!document.querySelector<HTMLElement>('.mailpane')?.offsetHeight && !!document.querySelector<HTMLElement>('.sidelist')?.offsetHeight, 'V Mailoch na telefóne nie je zoznam odosielateľov');
  await page.click('button.boxname');
  await until(page, () => !document.querySelector('.mailpane') && !!document.querySelector<HTMLElement>('.phonetabs')?.offsetHeight, 'Z Mailov sa na telefóne nedá vrátiť');
  await page.setViewport({ width: 1366, height: 768 });
  await until(page, () => ['.home-calendar .calendar', '.sidefoot .sidesec', '.sidelist .item'].every((s) => !!document.querySelector<HTMLElement>(s)?.offsetHeight), 'Po zväčšení okna chýba kalendár, zoznam alebo riadky pod ním');
}
