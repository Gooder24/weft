import { fail, type Weft } from './weft.ts';

export default async function ({ page, openChat }: Weft) {
  await openChat('Výlet na Kriváň');
  const got = await page.evaluate(() => {
    const chat = document.querySelector('[data-scroll=chat]')!.getBoundingClientRect();
    const boxes = (sel: string) => [...document.querySelectorAll(`[data-scroll=chat] ${sel} .bubble`)].map((b) => { const r = b.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width }; }).filter((r) => r.width > 0);
    return { chat: { left: chat.left, right: chat.right, width: chat.width }, mine: boxes('.msg.mine'), theirs: boxes('.msg:not(.mine)') };
  });
  if (!got.mine.length || !got.theirs.length) fail('v chate chýbajú moje alebo ich správy');
  const mid = got.chat.left + got.chat.width / 2;
  // A short message's bubble stays narrow: a bubble as wide as the chat means its row lost its layout.
  if (got.mine.some((r) => r.left < mid || got.chat.right - r.right > 60)) fail('moje správy nie sú pri pravom okraji chatu');
  if (got.theirs.some((r) => r.right > mid + got.chat.width * 0.3 || r.left - got.chat.left > 120)) fail('ich správy nie sú bubliny pri ľavom okraji chatu');
}
