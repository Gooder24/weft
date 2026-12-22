#!/usr/bin/env bun
// The pictures of the public page (server/landing): the real client with the demo's made-up people, in both languages,
// showing only the networks an invited account gets. Run it again when Weft's look changes:
//
//   tools/browser-slot bun tools/landing-shots.ts [folder]     default server/landing/img
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import puppeteer, { type Page } from 'puppeteer-core';
import { buildApp, serve } from '../tests/fixtures/homeserver.ts';

const ROOT = join(import.meta.dir, '..');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'server/landing/img'));
const HOSTED = ['facebookgo', 'instagramgo', 'whatsapp', 'discord', 'discordgo'];
mkdirSync(OUT, { recursive: true });
const stage = mkdtempSync(join(tmpdir(), 'weft-landing-'));
buildApp(ROOT, stage);
const demo = serve({ app: stage, port: 0, answer: false });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/chromium', headless: true,
  args: ['--no-sandbox', '--password-store=basic', '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4'] });

/** One picture, as WebP without loss (flat colours and pixel letters: small and sharp). */
async function shot(page: Page, name: string, clip?: { x: number; y: number; width: number; height: number }) {
  const png = join(stage, `${name}.png`) as `${string}.png`;
  await page.screenshot({ path: png, ...(clip ? { clip } : {}) });
  const r = Bun.spawnSync(['magick', png, '-define', 'webp:lossless=true', '-define', 'webp:method=6', join(OUT, `${name}.webp`)]);
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
}

/** The other networks' rooms and bridges are not there, as for an invited account. */
function onlyHosted(hosted: string[]) {
  const real = window.fetch;
  window.fetch = (async (...a: Parameters<typeof fetch>) => {
    const url = a[0] instanceof Request ? a[0].url : String(a[0]);
    if (/\/_bridges\/(teams|outlook|gmail|edupage|matrix|twitter|telegram)\//.test(url)) return new Response('{}', { status: 404 });
    const res = await real(...a);
    if (!/\/sync\b/.test(url) || !res.ok) return res;
    const body = await res.json();
    const join = body.rooms?.join ?? {};
    for (const [id, room] of Object.entries<any>(join)) {
      const bridge = [...(room.state?.events ?? []), ...(room.timeline?.events ?? [])].find((e: any) => e.type === 'm.bridge');
      if (bridge ? !hosted.includes(bridge.content.protocol?.id) : true) delete join[id];
    }
    return new Response(JSON.stringify(body), { status: res.status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
}

/** Weft open as an invited account sees it, in a browser profile of its own. */
async function weft(lang: string, width: number, height: number) {
  const page = await (await browser.createBrowserContext()).newPage();
  await page.setViewport({ width, height, deviceScaleFactor: 2 });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  await page.evaluateOnNewDocument((l) => localStorage.setItem('ep_lang', l), lang);
  await page.evaluateOnNewDocument(onlyHosted, HOSTED);
  await page.goto(`${demo.url}/demo?guest`);
  await page.waitForSelector('.side .item', { timeout: 20_000 });
  await Bun.sleep(2000);
  return page;
}
const LANGS = ['sk', 'en'];

try {
  await Promise.all(LANGS.map(async (lang) => {
    const page = await weft(lang, 1180, 664);
    await shot(page, `inbox-${lang}`);
    // One person on two networks, his time offered to the calendar.
    await page.setViewport({ width: 940, height: 460, deviceScaleFactor: 2 });
    await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.side .item')].find((e) => e.innerText.includes('Tomáš Hruška'))!.click());
    await page.waitForSelector('.ccompose textarea', { timeout: 10_000 });
    await Bun.sleep(1500);
    await shot(page, `chat-${lang}`, { x: 240, y: 0, width: 700, height: 460 });
  }));
  // The reading window ended two hours ago: what came since waits.
  const end = Date.now() - 2 * 3_600_000;
  demo.world.account.set('sk.karchi.window', { day: new Date().toLocaleDateString('sv'), start: end - 600_000, end, used: 1, count: 3, minutes: 10 });
  await Promise.all(LANGS.map(async (lang) => {
    const page = await weft(lang, 800, 380);
    await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.side .item')].find((e) => e.innerText.includes('Lucia'))!.click());
    await page.waitForSelector('.held', { timeout: 10_000 });
    await Bun.sleep(1500);
    await shot(page, `wait-${lang}`, { x: 240, y: 0, width: 560, height: 380 });
  }));
} finally {
  await browser.close();
  demo.server.stop(true);
  rmSync(stage, { recursive: true, force: true });
}
