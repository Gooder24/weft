// Records every path of onboarding.html as <path>.gif beside it.
//   tools/browser-slot bun docs/navrhy/2026-11-onboarding/ukazky/record.ts [path…]
// Needs ffmpeg. Frames go to a temporary folder that is removed afterwards. The pre-push scan reads GIF bytes too and a
// short private string can turn up in them by chance: then re-encode that GIF with fewer colours (palettegen max_colors).
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import puppeteer from 'puppeteer-core';

// The globals onboarding.html sets (window.PATHS = PATHS; window.draw = draw).
declare global {
  interface Window {
    PATHS: Record<string, { frames: unknown[] }>;
    draw(name: string, k: number): { hold: number };
  }
}

const here = import.meta.dir;
// ?path= keeps the page out of its clickable mode, which would add a border and timers of its own.
const page_url = `file://${path.join(here, 'onboarding.html')}?path=vlastny&frame=0`;

(async () => {
  const browser = await puppeteer.launch({ executablePath: '/usr/bin/chromium', headless: true, args: ['--allow-file-access-from-files'] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 680, height: 500, deviceScaleFactor: 2 });
    await page.goto(page_url);
    await page.evaluate(() => document.fonts.load("11px 'Departure Mono'").then(() => document.fonts.ready));
    const names: string[] = process.argv.slice(2).length ? process.argv.slice(2) : await page.evaluate(() => Object.keys(window.PATHS));
    for (const name of names) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), `weft-gif-${name}-`));
      try {
        const count = await page.evaluate((n: string) => window.PATHS[n]!.frames.length, name);
        const list: string[] = [];
        for (let i = 0; i < count; i++) {
          const { hold } = await page.evaluate((n: string, k: number) => window.draw(n, k), name, i);
          await page.evaluate(() => Promise.all([...document.images].map(img => img.decode().catch(() => {}))));
          const file = path.join(dir, `${String(i).padStart(3, '0')}.png`);
          await (await page.$('#stage'))!.screenshot({ path: file });
          list.push(`file '${file}'`, `duration ${(hold / 1000).toFixed(2)}`);
        }
        list.push(list[list.length - 2]!); // the concat demuxer drops the last duration without a repeated file
        fs.writeFileSync(path.join(dir, 'list.txt'), `${list.join('\n')}\n`);
        const out = path.join(here, `${name}.gif`);
        execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', path.join(dir, 'list.txt'),
          '-vf', 'scale=1020:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64:stats_mode=full[p];[b][p]paletteuse=dither=none',
          '-loop', '0', out]);
        console.log(`${name}.gif ${count} frames ${(fs.statSync(out).size / 1024).toFixed(0)} kB`);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  } finally {
    await browser.close();
  }
})().catch((e: unknown) => { console.error(e); process.exit(1); });
