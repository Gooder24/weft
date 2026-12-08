import { fail, until, type Weft } from './weft.ts';

export default async function ({ page, key }: Weft) {
  const look = async (where: string) => {
    await Bun.sleep(300);
    const m = await page.evaluate(() => {
      const head = document.querySelector('.sidehead')!.getBoundingClientRect();
      const cut = (sel: string) => { const e = document.querySelector(sel) as HTMLElement | null; return !e || e.scrollWidth > e.clientWidth; };
      return { h: head.height, title: (document.querySelector('.sidehead .boxname b') as HTMLElement).innerText,
        titleCut: cut('.sidehead .boxname b'), subCut: cut('.sidehead .boxname small') };
    });
    if (m.h !== 34) fail(`${where}: hlavička nie je jeden riadok (${m.h} px)`);
    if (m.titleCut || m.subCut) fail(`${where}: názov alebo podnadpis „${m.title}“ je odstrihnutý`);
  };
  await until(page, () => !!document.querySelector('.sidehead .reveal.on'), 'oko neukazuje otvorené okno');
  await look('Inbox');
  await key('Control+Shift+S');
  await until(page, () => (document.querySelector('.sidehead .boxname small') as HTMLElement)?.innerText === 'Neprečítané', 'Ctrl+Shift+S neukáže Neprečítané');
  await look('Neprečítané');
  await key('Control+Shift+S');
  await page.click('.mailbtn');
  await until(page, () => !!document.querySelector('.side .item.mailsender'), 'Maily sa neotvorili');
  await look('Maily');
  await key('Escape');
  await key('Control+J');
  await Bun.sleep(300);
  await page.keyboard.type('Nízka priorita');
  await Bun.sleep(300);
  await key('Enter');
  await until(page, () => (document.querySelector('.sidehead .boxname b') as HTMLElement)?.innerText === 'Nízka priorita', 'Ctrl+J neotvorí Nízku prioritu');
  await look('Nízka priorita');
}
