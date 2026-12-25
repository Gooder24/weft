import { fail, until, type Weft } from './weft.ts';

// Window widths whose 24 % is no whole pixel: Karchi's tiled one and his 1280 px monitor in full screen; 1366 is the laptop.
const WIDTHS = [1256, 1280, 1100, 1366];

export default async function ({ page, openChat }: Weft) {
  await openChat('Marek');
  await page.focus('.ccompose textarea');
  await page.keyboard.type('teraz chcem skúsiť iné komunity');
  const bad: string[] = [];
  for (const width of WIDTHS) {
    await page.setViewport({ width, height: 956 });
    await until(page, () => !!document.querySelector('.ccompose textarea'), 'pole na písanie zmizlo');
    await Bun.sleep(300);
    const x = await page.evaluate(() => document.querySelector('.ccompose textarea')!.getBoundingClientRect().x);
    if (Math.abs(x - Math.round(x)) > 0.01) bad.push(`${width} px: ${x.toFixed(2)}`);
  }
  if (bad.length) fail(`písmo v poli na písanie je rozmazané, leží na zlomku pixelu (okno ${bad.join(', ')})`);
}
