import { join } from 'node:path';
import { fail, until, type Weft } from './weft.ts';

/** The viewer's picture box and picture, as the page lays them out. */
const state = () => {
  const vp = document.querySelector<HTMLElement>('.veil.viewer .vzoom');
  const img = vp?.querySelector<HTMLElement>('img.vimg');
  if (!vp || !img) return null;
  const b = vp.getBoundingClientRect();
  return { left: b.left, top: b.top, w: b.width, h: b.height, imgW: img.getBoundingClientRect().width, sl: vp.scrollLeft, st: vp.scrollTop,
    sw: vp.scrollWidth, cw: vp.clientWidth, count: document.querySelector('.veil.viewer .vcount')?.textContent ?? '' };
};
type State = NonNullable<ReturnType<typeof state>>;

export default async function ({ page, openChat, key }: Weft) {
  const now = async () => (await page.evaluate(state)) ?? fail('prehliadač neukazuje fotku');
  // The photo in Tomáš's WhatsApp chat is 1600×1200 (tests/fixtures).
  await openChat('Tomáš Hruška');
  // His WhatsApp chat, where the photo is, joins the Messenger one by the suggestion under the title.
  if (!(await page.$('[data-scroll=chat] .mimg:not(.video)'))) await page.click('::-p-text(Spojiť)').catch(() => fail('chat s Tomášom sa nedá spojiť s jeho WhatsAppom'));
  await page.waitForSelector('[data-scroll=chat] .mimg:not(.video)', { timeout: 8000 }).catch(() => fail('v chate s Tomášom nie je fotka'));
  await page.click('[data-scroll=chat] .mimg:not(.video)');
  await until(page, () => !!document.querySelector('.veil.viewer .vzoom img.vimg'), 'fotka sa neotvorila veľká');
  // For the screenshots only: a picture with something on it in place of the fixture's one pixel (layout is untouched).
  await page.evaluate(() => {
    const c = Object.assign(document.createElement('canvas'), { width: 1600, height: 1200 });
    const g = c.getContext('2d')!;
    g.font = '48px monospace';
    for (let y = 0; y < 12; y++) for (let x = 0; x < 16; x++) {
      g.fillStyle = `hsl(${(x * 22 + y * 9) % 360} 55% ${35 + ((x + y) % 2) * 20}%)`;
      g.fillRect(x * 100, y * 100, 100, 100);
      g.fillStyle = '#fff';
      g.fillText(`${x},${y}`, x * 100 + 8, y * 100 + 60);
    }
    document.head.append(Object.assign(document.createElement('style'), { id: 'shot', textContent: `.vzoom img { content: url(${c.toDataURL()}); }` }));
  });
  const shot = async (name: string) => { await new Promise((r) => setTimeout(r, 200)); await page.screenshot({ path: join(import.meta.dir, 'out', `prehliadac-zoom-${name}.png`) }); };
  await shot('1-cela');
  const fit = await now();
  const win = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  if (fit.w > win.w || fit.h > win.h - 100 || fit.w < 300) fail(`fotka sa nezmestila do okna (${Math.round(fit.w)}×${Math.round(fit.h)} v ${win.w}×${win.h})`);
  if (fit.sw > fit.cw + 1) fail('nepriblížená fotka sa dá posúvať');

  // A click zooms 2× and the point clicked stays under the pointer.
  const at = { x: fit.left + fit.w * 0.25, y: fit.top + fit.h * 0.3 };
  await page.mouse.click(at.x, at.y);
  await until(page, () => !!document.querySelector('.vzoom.zoomed'), 'klik na fotku ju nepriblížil');
  const z2 = await now();
  if (Math.abs(z2.imgW / fit.imgW - 2) > 0.05) fail(`klik nepriblížil 2× (${(z2.imgW / fit.imgW).toFixed(2)}×)`);
  const spot = (s: State, p: { x: number; y: number }) => (s.sl + p.x - s.left) / s.imgW;
  if (Math.abs(spot(z2, at) - 0.25) > 0.02) fail(`priblížilo sa inde, než som klikol (${spot(z2, at).toFixed(3)} namiesto 0.25 šírky)`);
  if (z2.w > win.w || z2.h > win.h) fail('priblížená fotka vyliezla zo svojho rámčeka mimo okna');
  await shot('2-klik-2x');

  // A drag pans it and it stays zoomed.
  const mid = { x: z2.left + z2.w / 2, y: z2.top + z2.h / 2 };
  await page.mouse.move(mid.x, mid.y);
  await page.mouse.down();
  await page.mouse.move(mid.x - 60, mid.y - 50, { steps: 5 });
  await page.mouse.move(mid.x - 120, mid.y - 100, { steps: 5 });
  await page.mouse.up();
  const dragged = await now();
  await shot('3-potiahnuta');
  if (dragged.sl - z2.sl < 100 || dragged.st - z2.st < 80) fail(`ťahanie myšou priblíženú fotku neposunulo (o ${dragged.sl - z2.sl}, ${dragged.st - z2.st} px)`);
  if (!(await page.$('.vzoom.zoomed'))) fail('po ťahaní sa fotka odpriblížila');

  // The wheel pans it, it does not page on.
  await page.mouse.wheel({ deltaY: -60 });
  await page.waitForFunction((st: number) => document.querySelector('.vzoom')!.scrollTop < st, { timeout: 3000 }, dragged.st).catch(() => {});
  const wheeled = await now();
  if (wheeled.st >= dragged.st) fail('koliesko priblíženú fotku neposunulo');
  if (wheeled.count !== fit.count) fail('koliesko na priblíženej fotke prelistovalo na inú');

  // Arrows move it 40 px.
  await key('ArrowLeft');
  const arrowed = await now();
  if (Math.round(wheeled.sl - arrowed.sl) !== 40) fail(`šípka priblíženú fotku neposunula o 40 px (o ${wheeled.sl - arrowed.sl})`);
  if (arrowed.count !== fit.count || !(await page.$('.vzoom.zoomed'))) fail('šípka na priblíženej fotke prelistovala alebo ju odpriblížila');

  // Ctrl+wheel zooms more, at most 8×.
  await page.keyboard.down('Control');
  for (let i = 0; i < 6; i++) await page.mouse.wheel({ deltaY: -100 });
  await page.keyboard.up('Control');
  await page.waitForFunction((w: number) => document.querySelector('.vzoom img')!.getBoundingClientRect().width >= w, { timeout: 3000 }, fit.imgW * 7.9).catch(() => {});
  const big = await now();
  if (big.imgW / fit.imgW < 7.9 || big.imgW / fit.imgW > 8.05) fail(`Ctrl+koliesko nepriblížilo na 8× (${(big.imgW / fit.imgW).toFixed(2)}×)`);

  await shot('4-ctrl-koliesko-8x');
  // 0 fits it again; Enter zooms and Enter goes back; a click on the fitted picture zooms, another fits.
  await key('0');
  if ((await now()).imgW !== fit.imgW || (await page.$('.vzoom.zoomed'))) fail('0 nevrátilo fotku na celú');
  await key('Enter');
  if (!(await page.$('.vzoom.zoomed'))) fail('Enter fotku nepriblížil');
  await key('Enter');
  if (await page.$('.vzoom.zoomed')) fail('druhý Enter fotku nevrátil na celú');
  await page.mouse.click(fit.left + fit.w / 2, fit.top + fit.h / 2);
  await until(page, () => !!document.querySelector('.vzoom.zoomed'), 'klik na fotku ju nepriblížil (druhýkrát)');
  await new Promise((r) => setTimeout(r, 400)); // not a double click
  const z = await now();
  await page.mouse.click(z.left + z.w / 2, z.top + z.h / 2);
  await until(page, () => !document.querySelector('.vzoom.zoomed'), 'ďalší klik nevrátil fotku na celú');

  await page.evaluate(() => document.getElementById('shot')?.remove());
  // A click beside the picture closes the viewer.
  await page.mouse.click(win.w / 2, win.h - 8);
  await until(page, () => !document.querySelector('.veil.viewer'), 'klik vedľa fotky prehliadač nezavrel');
}
