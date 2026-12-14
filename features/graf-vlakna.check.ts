import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, openChat }: Weft) {
  await openChat('Adam Novák');
  await until(page, () => document.querySelectorAll('.crail .rtick').length >= 3, 'vedľa dlhého chatu nie je graf s čiarkou na každý rozhovor');
  await until(page, () => !!document.querySelector('.crail .rtick.on'), 'žiadna čiarka nesvieti, hoci jej rozhovor je na obrazovke');
  // Resting: a busier block's strip is longer, and the card says so.
  const ticks = await page.$$eval('.crail .rtick', (els) => els.map((e) => ({ w: Math.round(e.getBoundingClientRect().width * 10) / 10, y: e.getBoundingClientRect().top + 1, x: e.getBoundingClientRect().right - 3 })));
  const widths = ticks.map((t) => t.w);
  if (Math.max(...widths) - Math.min(...widths) < 2) fail(`všetky čiarky sú rovnako dlhé (${widths.join(', ')}), graf neukazuje, kde sa viac písalo`);
  if (Math.max(...widths) >= 24) fail('čiarka je v pokoji už plne natiahnutá, pod myšou nemá kam narásť');
  const card = async () => page.$eval('.crail .rcard', (e) => ({ on: e.classList.contains('on'), text: (e as HTMLElement).innerText, n: Number(/· (\d+) správ/.exec((e as HTMLElement).innerText)?.[1] ?? NaN) }));
  const long = ticks.reduce((a, b) => (b.w > a.w ? b : a)), short = ticks.reduce((a, b) => (b.w < a.w ? b : a));
  await page.mouse.move(long.x, long.y);
  const many = await card();
  await page.mouse.move(short.x, short.y);
  const few = await card();
  if (!many.on || !few.on) fail('myš na čiarke neukáže kartu');
  if (!(many.n > few.n)) fail(`dlhšia čiarka nemá viac správ než kratšia (${many.n} a ${few.n})`);

  // Under the pointer: the strip at full length, its neighbours grown part of the way, the card beside it.
  const mid = ticks[Math.floor(ticks.length / 2)]!;
  await page.mouse.move(mid.x, mid.y);
  await new Promise((ok) => setTimeout(ok, 300));
  const hover = await page.evaluate(() => {
    const near = (d: string) => document.querySelector<HTMLElement>(`.crail .rtick[data-near="${d}"]`);
    const c = document.querySelector('.crail .rcard') as HTMLElement;
    const lines = [...c.children].map((e) => ({ tag: e.tagName, h: e.getBoundingClientRect().height, text: (e as HTMLElement).innerText }));
    return { full: near('0')?.getBoundingClientRect().width ?? 0, one: near('1') ? near('1')!.getBoundingClientRect().width : -1, lines,
      cardRight: c.getBoundingClientRect().right, railLeft: document.querySelector('.crail .rstrip')!.getBoundingClientRect().left };
  });
  if (Math.abs(hover.full - 24) > 0.5) fail(`čiarka pod myšou nie je natiahnutá naplno (${hover.full} px)`);
  if (hover.one !== -1 && !(hover.one > 8 && hover.one < 24)) fail(`susedná čiarka pod myšou nenarástla ako v T3 (${hover.one} px)`);
  const [when, first, answer] = hover.lines;
  if (!when || !/\d{1,2}:\d{2} · \d+ správ/.test(when.text)) fail(`karta nepovie kedy a koľko správ („${when?.text}“)`);
  if (!first || first.tag !== 'B' || !/: /.test(first.text) || first.h > 20) fail(`karta nemá prvú správu v jednom riadku („${first?.text}“)`);
  if (answer && answer.tag !== 'SPAN') fail('pod prvou správou v karte nie je odpoveď');
  if (hover.cardRight > hover.railLeft) fail('karta zakrýva čiarky');

  // A click brings that block under the header.
  const box = await page.$('[data-scroll=chat]');
  const target = await page.$eval('.crail .rtick[data-near="0"]', (e) => (e as HTMLElement).dataset.key!);
  await page.mouse.click(mid.x, mid.y);
  const atTop = (id: string) => page.waitForFunction((id) => {
    const b = document.querySelector('[data-scroll=chat]')!.getBoundingClientRect();
    const m = document.querySelector(`.msg[data-event="${CSS.escape(id)}"]`)?.getBoundingClientRect();
    return !!m && m.top >= b.top && m.top < b.top + 140;
  }, { timeout: 5000 }, id).then(() => true, () => false);
  if (!(await atTop(target))) fail('klik na čiarku nedal jej rozhovor hore pod hlavičku');

  // The chevrons: shown under the pointer, saying what they do, stepping one block.
  await page.mouse.move(5, 5);
  const prevBtn = await page.$('.crail .rnav.prev');
  if (!prevBtn) fail('nad čiarkami nie je šípka na predošlý rozhovor');
  if ((await prevBtn!.evaluate((e) => getComputedStyle(e).opacity)) !== '0') fail('šípka je vidno aj bez myši (v T3 sa ukáže až pod myšou)');
  await prevBtn!.hover();
  await new Promise((ok) => setTimeout(ok, 250));
  if ((await prevBtn!.evaluate((e) => getComputedStyle(e).opacity)) !== '1') fail('šípka sa pod myšou neukáže');
  const prevCard = await card();
  if (!/Predošlý rozhovor|Načítať staršie správy/.test(prevCard.text)) fail(`horná šípka nepovie, čo robí („${prevCard.text}“)`);
  const keys = await page.$$eval('.crail .rtick', (els) => els.flatMap((e) => { const a = Number((e as HTMLElement).dataset.a), b = Number((e as HTMLElement).dataset.b); return a === b ? [(e as HTMLElement).dataset.key!] : []; }));
  const k = keys.indexOf(target);
  if (k > 0) {
    await prevBtn!.click();
    if (!(await atTop(keys[k - 1]!))) fail('horná šípka neskočila na predošlý rozhovor');
    const next = await page.$('.crail .rnav.next');
    await next!.hover();
    await new Promise((ok) => setTimeout(ok, 250));
    if (!/Ďalší rozhovor/.test((await card()).text)) fail('dolná šípka nepovie „Ďalší rozhovor“');
    await next!.click();
    if (!(await atTop(target))) fail('dolná šípka neskočila na ďalší rozhovor');
  }

  // The wheel over the strips scrolls the chat.
  const before = await box!.evaluate((e) => e.scrollTop);
  await page.mouse.move(mid.x, mid.y);
  await page.mouse.wheel({ deltaY: 300 });
  await page.waitForFunction((b) => Math.abs(document.querySelector('[data-scroll=chat]')!.scrollTop - b) > 50, { timeout: 3000 }, before).catch(() => fail('koliesko nad čiarkami neroluje chat'));

  // At the newest messages the lower chevron has nowhere to go.
  await box!.evaluate((e) => { e.scrollTop = e.scrollHeight; });
  await page.waitForFunction(() => (document.querySelector('.crail .rnav.next') as HTMLButtonElement | null)?.disabled === true, { timeout: 3000 })
    .catch(() => fail('pri najnovších správach dolná šípka stále niekam vedie'));
  await page.mouse.move(mid.x, mid.y);
  await new Promise((ok) => setTimeout(ok, 300));

  // A mouse held down elsewhere (selecting text) passes over the chevrons without waking them.
  await page.mouse.move(5, 5);
  const up = await page.$eval('.crail .rnav.prev', (e) => { const a = e.getBoundingClientRect(); return { x: a.left + a.width / 2, y: a.top + a.height / 2 }; });
  const from = await page.$eval('[data-scroll=chat] .msg[data-event] .bubble', (e) => { const a = e.getBoundingClientRect(); return { x: a.left + 10, y: a.top + 8 }; });
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(up.x, up.y, { steps: 8 });
  await new Promise((ok) => setTimeout(ok, 250));
  const woke = await page.evaluate(() => ({ card: document.querySelector('.crail .rcard')!.classList.contains('on'), op: getComputedStyle(document.querySelector('.crail .rnav.prev')!).opacity }));
  await page.mouse.up();
  if (woke.card || woke.op !== '0') fail('myš držaná odinakiaľ (označovanie textu) zobudí šípku a kartu');
  // Let go over the chevron, then moved: now it shows, with its card.
  await page.mouse.move(up.x, up.y + 2);
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.crail .rnav.prev')!).opacity === '1' && document.querySelector('.crail .rcard')!.classList.contains('on'), { timeout: 2000 })
    .catch(() => fail('po pustení tlačidla nad šípkou sa šípka pod myšou neukáže'));
  await page.mouse.move(5, 5);

  // A window made short, without scrolling: neighbouring strips merge at once, none closer than 5 px.
  await page.setViewport({ width: 1366, height: 300 });
  await page.waitForFunction(() => {
    const ys = [...document.querySelectorAll('.crail .rtick')].map((e) => e.getBoundingClientRect().top);
    return ys.length >= 2 && ys.every((y, i) => i === 0 || y - ys[i - 1]! >= 4.5);
  }, { timeout: 3000 }).catch(() => fail('po zmenšení okna sú čiarky natlačené na sebe, susedné sa nezlúčili'));
  await page.setViewport({ width: 1366, height: 768 });
  await page.waitForFunction((n) => document.querySelectorAll('.crail .rtick').length === n, { timeout: 3000 }, ticks.length)
    .catch(() => fail('po zväčšení okna ostali čiarky zlúčené, hoci je miesto pre každú'));
}
