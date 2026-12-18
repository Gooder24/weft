// Builds the page of weft.dvoriste.xyz („Prehľad sietí“) into one folder a static server can serve as it is:
//   index.html, app.js (web/app.ts bundled), app.css, icon.svg, fonts/ (Departure Mono from app/fonts),
//   obrazky/ (each network's picture from app/, by Siet.id) and siete.json (KATALOG of ./siete.ts).
// stav.json is not made here: zber.ts writes it on asus and the server serves it from where that lands.
//
//   bun tools/prehlad/build.ts [--out <folder>]   default tools/prehlad/dist (emptied first; another folder is
//                                                 only written into)
//   bun tools/prehlad/build.ts --ukazka           the made-up ukazka/siete.json and ukazka/stav.json instead, to
//                                                 look at the page without the catalog or a collector
//   bun tools/prehlad/build.ts --jeden <file>     the whole page in one HTML file that opens from the disk without a
//                                                 network: everything inlined, the catalog too, and in place of stav.json
//                                                 the mark __STAV__, which zber.ts fills (the copy on x270)
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Katalog } from './typy.ts';

const TU = import.meta.dir;
const APP = join(TU, '..', '..', 'app');
const WEB = join(TU, 'web');
const args = process.argv.slice(2);
const ukazka = args.includes('--ukazka');
const outAt = args.indexOf('--out');
const jedenAt = args.indexOf('--jeden');
const jeden = jedenAt >= 0 ? args[jedenAt + 1] : undefined;
if (jedenAt >= 0 && !jeden) throw new Error('--jeden needs a file');
const out = jeden ? mkdtempSync(join(tmpdir(), 'prehlad-')) : outAt >= 0 ? args[outAt + 1] : join(TU, 'dist');
if (!out) throw new Error('--out needs a folder');
const dataUrl = (file: string) => {
  const typ: Record<string, string> = { svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp', ico: 'image/x-icon', woff2: 'font/woff2' };
  return `data:${typ[file.split('.').pop() ?? '']};base64,${readFileSync(file).toString('base64')}`;
};

const katalog: Katalog = ukazka
  ? (JSON.parse(readFileSync(join(TU, 'ukazka', 'siete.json'), 'utf8')) as Katalog)
  : (await import('./siete.ts')).KATALOG;

if (outAt < 0 && !jeden) rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'fonts'), { recursive: true });
mkdirSync(join(out, 'obrazky'), { recursive: true });

// A network wears the picture Weft itself shows for it (app/<id>.<ext>), else the logo znacky.ts kept from its own
// site (znacky/<id>.png|svg); one without either gets its initial on the page.
const obrazky: Record<string, string> = {};
for (const s of katalog.siete) {
  if (!/^[a-z0-9-]+$/.test(s.id)) throw new Error(`network id ${JSON.stringify(s.id)}: only a-z, 0-9 and - (it names a file and a link)`);
  const file = [...['svg', 'png', 'webp', 'ico'].map((e) => join(APP, `${s.id}.${e}`)), ...['png', 'svg'].map((e) => join(TU, 'znacky', `${s.id}.${e}`))].find((f) => existsSync(f));
  if (!file) continue;
  const name = `${s.id}.${file.split('.').pop()}`;
  cpSync(file, join(out, 'obrazky', name));
  obrazky[s.id] = jeden ? dataUrl(file) : `obrazky/${name}`;
}

const r = await Bun.build({
  entrypoints: [join(WEB, 'app.ts')],
  outdir: out,
  target: 'browser',
  format: 'esm',
  naming: { entry: 'app.js' },
  minify: false,
  sourcemap: 'none',
  define: { OBRAZKY: JSON.stringify(obrazky), ZNACKA: JSON.stringify(jeden ? dataUrl(join(APP, 'icon.svg')) : 'icon.svg') },
});
if (!r.success) throw new AggregateError(r.logs, 'bun build failed');

cpSync(join(WEB, 'app.css'), join(out, 'app.css'));
cpSync(join(APP, 'icon.svg'), join(out, 'icon.svg'));
for (const f of ['DepartureMono-Regular.woff2', 'DepartureMono-LICENSE']) cpSync(join(APP, 'fonts', f), join(out, 'fonts', f));
cpSync(join(APP, 'pixelarticons-LICENSE'), join(out, 'pixelarticons-LICENSE'));

// The script and the style carry their content's hash in the address, so a new build is never mixed with a cached one.
const hash = (f: string) => createHash('sha256').update(readFileSync(join(out, f))).digest('hex').slice(0, 12);
const html = readFileSync(join(WEB, 'index.html'), 'utf8')
  .replace('href="app.css"', `href="app.css?v=${hash('app.css')}"`)
  .replace('src="app.js"', `src="app.js?v=${hash('app.js')}"`);
if (!html.includes('app.css?v=') || !html.includes('app.js?v=')) throw new Error('index.html no longer names app.css and app.js');
writeFileSync(join(out, 'index.html'), html);

writeFileSync(join(out, 'siete.json'), JSON.stringify(katalog));
if (ukazka) cpSync(join(TU, 'ukazka', 'stav.json'), join(out, 'stav.json'));

if (jeden) {
  // Inside <script> nothing may close it early: JSON gets its < escaped, the bundle its </script.
  const json = (v: unknown) => JSON.stringify(v).replaceAll('<', '\\u003c');
  const css = readFileSync(join(out, 'app.css'), 'utf8')
    .replace("url('fonts/DepartureMono-Regular.woff2')", `url('${dataUrl(join(APP, 'fonts', 'DepartureMono-Regular.woff2'))}')`);
  if (css.includes("url('fonts/")) throw new Error('app.css names a font the single file does not inline');
  const js = readFileSync(join(out, 'app.js'), 'utf8').replaceAll('</script', '<\\/script');
  const stav = ukazka ? json(JSON.parse(readFileSync(join(TU, 'ukazka', 'stav.json'), 'utf8'))) : '__STAV__';
  const subor = readFileSync(join(WEB, 'index.html'), 'utf8')
    .replace('href="icon.svg"', `href="${dataUrl(join(APP, 'icon.svg'))}"`)
    .replace('<link rel="stylesheet" href="app.css">', () => `<style>${css}</style>`)
    .replace('<script type="module" src="app.js"></script>', () =>
      `<script type="application/json" id="vlozene-siete">${json(katalog)}</script>\n<script type="application/json" id="vlozene-stav">${stav}</script>\n<script type="module">${js}</script>`);
  if (!subor.includes('id="vlozene-stav"') || !subor.includes('<style>')) throw new Error('index.html no longer names app.css and app.js');
  writeFileSync(jeden, subor);
  rmSync(out, { recursive: true, force: true });
  console.log(`${jeden}: ${katalog.siete.length} networks in one file, ${Math.round(subor.length / 1024)} kB`);
  process.exit(0);
}

console.log(`${out}: ${katalog.siete.length} networks, ${Object.keys(obrazky).length} with a picture${ukazka ? ' (made-up data)' : ''}`);
