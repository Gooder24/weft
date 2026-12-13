import { fail, type Weft } from './weft.ts';

export default async function ({ page, openChat }: Weft) {
  // Tomáš wrote twice in a row: „Lístky sú ešte na stránke, ale miznú“ and „Zajtra o 17:00 pred vchodom?“.
  await openChat('Tomáš Hruška');
  const rows = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-scroll=chat] .msg:not(.mine)')]
    .map((m) => ({ text: m.querySelector('.bubble')?.textContent || '', pic: !!m.querySelector('.mavbtn, img.mav, .mav.initials') })));
  const first = rows.find((r) => r.text.includes('Lístky sú ešte'));
  const last = rows.find((r) => r.text.includes('Zajtra o 17:00'));
  if (!first || !last) fail('v chate s Tomášom chýbajú jeho dve správy za sebou');
  if (first!.pic) fail('fotka je pri prvej správe skupiny, nie dole');
  if (!last!.pic) fail('pri poslednej správe skupiny chýba fotka');
  // A message alone keeps its picture.
  const alone = rows.find((r) => r.text.includes('Ideš v sobotu'));
  if (!alone?.pic) fail('osamotená správa nemá fotku');
}
