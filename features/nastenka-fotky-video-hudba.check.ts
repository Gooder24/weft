import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fail, until, type Weft } from './weft.ts';

// The desktop shell stands in: its board holds one arrival from a phone (tests/fixtures/board: a test picture, a test
// video and a tone with a cover), and 'media' answers each file's address as the shell's weft-board:// would.
export default async function ({ page, key, naozaj }: Weft) {
  if (naozaj) return; // the board lives in the desktop app; the pretend shell is the same on real data
  const dir = join(import.meta.dir, '../tests/fixtures/board');
  const files = [['fotka.jpg', 'image/jpeg'], ['klip.webm', 'video/webm'], ['pesnicka.mp3', 'audio/mpeg']].map(([name, type]) =>
    ({ name: name!, type: type!, b64: readFileSync(join(dir, name!)).toString('base64') }));
  await page.evaluateOnNewDocument((files: { name: string; type: string; b64: string }[]) => {
    const urls = files.map((f) => URL.createObjectURL(new Blob([Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0))], { type: f.type })));
    const state = {
      me: { listening: true, port: 53318, dir: '/home/ja/Stiahnuté/Weft', lan: false, tailnet: true }, devices: [], ask: null,
      items: [{ id: 'z-mobilu', dir: 'in', at: Date.now() - 60_000, status: 'done', device: { alias: 'Telefón' },
        files: files.map((f) => ({ name: f.name, size: atob(f.b64).length, type: f.type, done: true })) }],
    };
    const call = async (op: string, id?: string, i?: number) => (op === 'media' ? (id === 'z-mobilu' && urls[i!]) || null : op === 'state' || op === 'scan' ? state : null);
    (window as unknown as { desktop: unknown }).desktop = { board: { call, send: async () => null, on: () => () => {} }, focus: async () => {}, callNetworks: [], followNetworks: [] };
  }, files);
  await page.reload();
  await page.waitForSelector('.side .item', { timeout: 20000 });
  await key('Control+B');
  await until(page, () => !!document.querySelector('.board-item'), 'Nástenka sa neotvorila alebo je prázdna');
  await until(page, () => (document.querySelector('.board-pic img') as HTMLImageElement | null)?.naturalWidth === 320, 'fotka nie je obrázok');
  await until(page, () => ((document.querySelector('video.board-video') as HTMLVideoElement | null)?.readyState ?? 0) >= 1, 'video sa nenačítalo');
  await until(page, () => (document.querySelector('.board-cover') as HTMLImageElement | null)?.naturalWidth === 128, 'pesnička nemá obal');
  await until(page, () => ((document.querySelector('.board-audio audio') as HTMLAudioElement | null)?.readyState ?? 0) >= 1, 'pesnička sa nedá pustiť');
  const v = await page.evaluate(() => {
    const vid = document.querySelector('video.board-video') as HTMLVideoElement;
    const box = vid.getBoundingClientRect();
    return { controls: vid.controls, w: box.width, h: box.height, names: [...document.querySelectorAll('.board-files li .linkbtn')].map((b) => b.textContent) };
  });
  if (!v.controls || v.w < 160 || v.h < 100) fail(`video nemá ovládanie alebo je malé (${v.w}×${v.h})`);
  if (v.names.join() !== 'fotka.jpg,klip.webm,pesnicka.mp3') fail(`pod médiami nie sú názvy súborov: ${v.names.join(', ')}`);
  // Playing it works and does not pick the row away from the keyboard's choice.
  const played = await page.evaluate(async () => {
    const vid = document.querySelector('video.board-video') as HTMLVideoElement;
    vid.muted = true;
    await vid.play();
    await new Promise((r) => setTimeout(r, 400));
    vid.pause();
    return vid.currentTime;
  });
  if (!(played > 0)) fail('video sa nepustí');
  await page.evaluate(() => document.querySelector('.board-cover')!.scrollIntoView({ block: 'end' }));
  await Bun.sleep(300); // the screenshot shows the video and the song as Karchi sees them
}
