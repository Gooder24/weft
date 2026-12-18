// Builds the page of weft.dvoriste.xyz („Prehľad sietí“) into one folder a static server can serve as it is:
//   index.html, app.js (web/app.ts bundled), app.css, icon.svg, fonts/ (Departure Mono from app/fonts),
//   obrazky/ (each network's picture from app/, by Siet.id) and siete.json (KATALOG of ./siete.ts).
// stav.json is not made here: zber.ts writes it on asus and the server serves it from where that lands.
//
//   bun tools/prehlad/build.ts [--out <folder>]   default tools/prehlad/dist (emptied first; another folder is
//                                                 only written into)
//   bun tools/prehlad/build.ts --ukazka           the made-up ukazka/siete.json and ukazka/stav.json instead, to
//                                                 look at the page without the catalog or a collector
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Katalog } from './typy.ts';

const TU = import.meta.dir;
const APP = join(TU, '..', '..', 'app');
const WEB = join(TU, 'web');
const args = process.argv.slice(2);
const ukazka = args.includes('--ukazka');
const outAt = args.indexOf('--out');
const out = outAt >= 0 ? args[outAt + 1] : join(TU, 'dist');
if (!out) throw new Error('--out needs a folder');

const katalog: Katalog = ukazka
  ? (JSON.parse(readFileSync(join(TU, 'ukazka', 'siete.json'), 'utf8')) as Katalog)
  : (await import('./siete.ts')).KATALOG;

if (outAt < 0) rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'fonts'), { recursive: true });
mkdirSync(join(out, 'obrazky'), { recursive: true });

// A network wears the picture Weft itself shows for it (app/<id>.<ext>); one without gets its initial on the page.
const obrazky: Record<string, string> = {};
for (const s of katalog.siete) {
  if (!/^[a-z0-9-]+$/.test(s.id)) throw new Error(`network id ${JSON.stringify(s.id)}: only a-z, 0-9 and - (it names a file and a link)`);
  const ext = ['svg', 'png', 'webp', 'ico'].find((e) => existsSync(join(APP, `${s.id}.${e}`)));
  if (!ext) continue;
  cpSync(join(APP, `${s.id}.${ext}`), join(out, 'obrazky', `${s.id}.${ext}`));
  obrazky[s.id] = `obrazky/${s.id}.${ext}`;
}

const r = await Bun.build({
  entrypoints: [join(WEB, 'app.ts')],
  outdir: out,
  target: 'browser',
  format: 'esm',
  naming: { entry: 'app.js' },
  minify: false,
  sourcemap: 'none',
  define: { OBRAZKY: JSON.stringify(obrazky) },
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

console.log(`${out}: ${katalog.siete.length} networks, ${Object.keys(obrazky).length} with a picture${ukazka ? ' (made-up data)' : ''}`);
