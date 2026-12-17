import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fail, until, type Weft } from './weft.ts';

// The desktop shell stands in with a board of four items: four photos from a phone today (they arrive while the board is
// closed), a text from yesterday, a send to the laptop that went, one the phone declined and one to three devices that
// each say something else.
export default async function ({ page, key, naozaj }: Weft) {
  if (naozaj) return; // the board lives in the desktop app; the pretend shell is the same on real data
  const jpg = readFileSync(join(import.meta.dir, '../tests/fixtures/board/fotka.jpg')).toString('base64');
  await page.evaluateOnNewDocument((jpg: string) => {
    const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(jpg), (c) => c.charCodeAt(0))], { type: 'image/jpeg' }));
    // Today's items stay today also just after midnight (they lie up to 50 minutes back).
    const day = 864e5, now = Math.max(Date.now(), new Date().setHours(1, 0, 0, 0));
    const photos = { id: 'fotky', dir: 'in', at: now - 60_000, status: 'done', device: { alias: 'Telefón' },
      files: ['IMG_20261213_204512.jpg', 'IMG_20261213_204530.jpg', 'IMG_20261213_204541.jpg', 'IMG_20261213_204555.jpg'].map((name) => ({ name, size: 8429, type: 'image/jpeg', done: true })) };
    const state = {
      me: { listening: true, port: 53318, dir: '/home/ja/Stiahnuté/Weft', lan: false, tailnet: true },
      devices: [{ fingerprint: 'f1', alias: 'Telefón', default: true, online: true, seen: now, via: 'tailnet', ip: '100.64.0.2' }], ask: null,
      items: [
        { id: 'poslane', dir: 'out', at: now - 30 * 60_000, status: 'done', text: 'https://example.com/rozvrh/2026/zimny-semester/trieda-a/tyzden-51/pondelok-az-piatok?zobrazit=vsetko&tlac=nie&jazyk=sk', targets: [{ alias: 'Notebook', status: 'done' }] },
        { id: 'odmietnute', dir: 'out', at: now - 40 * 60_000, status: 'failed', files: [{ name: 'zadanie.pdf', size: 120_000 }], targets: [{ alias: 'Telefón', status: 'declined' }] },
        { id: 'viac', dir: 'out', at: now - 50 * 60_000, status: 'failed', files: [{ name: 'fotky-z-vyletu.zip', size: 48_000_000 }],
          targets: [{ alias: 'Notebook v obývačke', status: 'done' }, { alias: 'Tablet doma', status: 'pin' }, { alias: 'Telefón', status: 'offline' }] },
        { id: 'vcera', dir: 'in', at: now - day - 60_000, status: 'done', device: { alias: 'Telefón' }, text: 'kúpiť mlieko' },
      ] as unknown[],
    };
    let listener: ((ev: unknown) => void) | null = null;
    const w = window as unknown as Record<string, unknown>;
    w.__arrive = () => { state.items.unshift(photos); listener?.({ type: 'arrived', state, item: photos }); };
    const call = async (op: string, id?: string) => (op === 'media' ? (id === 'fotky' ? url : null) : op === 'state' || op === 'scan' ? state : null);
    w.desktop = { board: { call, send: async () => null, on: (f: (ev: unknown) => void) => { listener = f; return () => {}; } }, focus: async () => {}, callNetworks: [], followNetworks: [] };
  }, jpg);
  await page.reload();
  await page.waitForSelector('.side .item', { timeout: 20000 });

  // Four photos arrive while the board is closed: the corner window shows them as pictures, all inside it.
  await page.evaluate(() => (window as unknown as { __arrive: () => void }).__arrive());
  await until(page, () => [...document.querySelectorAll('.boardpop-pics img')].filter((i) => (i as HTMLImageElement).naturalWidth > 0).length === 4,
    'rohové okno neukázalo prijaté fotky ako obrázky');
  const out = await page.evaluate(() => {
    const pop = document.querySelector('.boardpop')!.getBoundingClientRect();
    return [...document.querySelectorAll('.boardpop-pics img')].map((i) => i.getBoundingClientRect()).filter((r) => r.left < pop.left || r.right > pop.right).length;
  });
  if (out) fail(`${out} fotky trčia z rohového okna`);
  await key('Escape');

  await key('Control+B');
  await until(page, () => document.querySelectorAll('.board-item').length === 5, 'Nástenka sa neotvorila s piatimi položkami');
  const seen = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.board-items > *')].map((e) => ({ day: e.classList.contains('board-day'), text: (e as HTMLElement).innerText.trim() }));
    const by = (id: string) => document.querySelector(`.board-item[data-key="${id}"] .board-by`) as HTMLElement;
    const tiles = [...document.querySelectorAll('.board-item[data-key="fotky"] .board-tile')].map((t) => t.getBoundingClientRect());
    const acts = (id: string) => getComputedStyle(document.querySelector(`.board-item[data-key="${id}"] .board-acts`)!).opacity;
    return {
      days: rows.filter((r) => r.day).map((r) => r.text), order: rows.map((r) => (r.day ? r.text : '·')).join(' '),
      photos: by('fotky').innerText.replace(/\s+/g, ' ').trim(), sent: by('poslane').innerText.replace(/\s+/g, ' ').trim(),
      declined: { text: by('odmietnute').innerText, err: by('odmietnute').classList.contains('err') },
      tiles: tiles.map((r) => [Math.round(r.top), Math.round(r.left)]), pics: [...document.querySelectorAll('.board-item[data-key="fotky"] .board-pic img')].map((i) => (i as HTMLImageElement).naturalWidth),
      status: !!document.querySelector('.board-status'), acts: acts('fotky'),
    };
  });
  if (seen.days.join() !== 'Dnes,Včera' || seen.order !== 'Dnes · · · · Včera ·') fail(`položky nie sú pod nadpismi dní: ${seen.order}`);
  if (!/^Telefón \d{1,2}:\d{2}$/.test(seen.photos)) fail(`pod fotkami nie je len od koho a hodina: „${seen.photos}“`);
  if (!/^Notebook \d{1,2}:\d{2}$/.test(seen.sent)) fail(`pod poslaným nie je len komu a hodina: „${seen.sent}“`);
  if (!seen.declined.err || !seen.declined.text.includes('odmietnuté')) fail(`odmietnuté poslanie nehovorí, že nevyšlo: „${seen.declined.text}“`);
  if (seen.pics.length !== 4 || seen.pics.some((w) => w !== 320)) fail(`fotky na Nástenke nie sú obrázky: ${seen.pics.join(', ')}`);
  if (seen.tiles.length !== 4 || seen.tiles[0]![0] !== seen.tiles[1]![0] || seen.tiles[1]![1]! <= seen.tiles[0]![1]!) fail(`fotky nie sú vedľa seba: ${JSON.stringify(seen.tiles)}`);
  if (seen.status) fail('hore je stavový riadok, hoci príjem funguje');
  if (seen.acts !== '0') fail('tlačidlá nevybranej položky sú vidno aj bez myši');

  // The keyboard picks the first item: its buttons come out.
  await page.mouse.move(1, 1);
  await page.focus('[data-root="__boardText"]');
  await key('ArrowDown');
  await until(page, () => {
    const sel = document.querySelector('.board-item.sel');
    return sel?.getAttribute('data-key') === 'fotky' && getComputedStyle(sel.querySelector('.board-acts')!).opacity === '1';
  }, 'vybraná položka neukázala svoje tlačidlá');
  // Shown, they cover none of its content: on the link sent to the laptop they stay off its text.
  await key('ArrowDown');
  await until(page, () => document.querySelector('.board-item.sel')?.getAttribute('data-key') === 'poslane', 'šípka nešla na ďalšiu položku');
  const cover = await page.evaluate(() => {
    const a = document.querySelector('.board-item.sel .board-acts')!.getBoundingClientRect();
    const t = document.querySelector('.board-item.sel .board-text a')!.getBoundingClientRect();
    return a.left < t.right && a.right > t.left && a.top < t.bottom && a.bottom > t.top;
  });
  if (cover) fail('tlačidlá vybranej položky zakrývajú jej text');
  // Whichever item they show on, they cover none of its words: not a long state of several devices either.
  const hidden = await page.evaluate(() => {
    document.head.append(Object.assign(document.createElement('style'), { textContent: '.board-acts { opacity: 1 !important; }' }));
    const hits: string[] = [];
    const meet = (a: DOMRect, b: DOMRect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    for (const item of document.querySelectorAll('.board-item')) {
      const acts = item.querySelector('.board-acts')!.getBoundingClientRect();
      const range = document.createRange();
      for (const el of item.querySelectorAll('.board-by > *, .board-text, .board-cap, .board-tile')) {
        range.selectNodeContents(el);
        if ([...range.getClientRects()].some((r) => r.width && meet(acts, r))) hits.push(`${item.getAttribute('data-key')}: ${(el as HTMLElement).innerText.slice(0, 40)}`);
      }
    }
    return hits;
  });
  if (hidden.length) fail(`tlačidlá zakrývajú text: ${hidden.join('; ')}`);
}
