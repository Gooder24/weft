// Builds Weft's client into a staging folder the way asus serves it (tools/deploy-app publishes it):
//   <out>/releases/<id>/   the immutable release: bun build of app/src, app/'s static files, absolute asset paths
//                          pinned to /releases/<id>/ (also in index.html), so an open window never mixes releases;
//                          beside each text file its .br, which Caddy sends instead (a fifth less than its gzip)
//   <out>/                 the same files unpinned (stable copies for old windows), index.html and sw.js of the
//                          release, release.json ({ id }) and build.json ({ id, commit }: what --check rebuilds)
// The id is the first 20 hex of a SHA-256 over every release file and this builder, so the same source gives the same
// release.
//
//   bun tools/build-app.ts <new staging folder> [--commit <sha>]
//   bun tools/build-app.ts --flat [folder]   the client unpinned, no release (default dist/app; tests and tools/demo
//                                            serve it, `bun run build` makes it)
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';

const ROOT = join(import.meta.dir, '..');
const APP = join(ROOT, 'app'), SRC = join(APP, 'src');

const walk = (dir: string): string[] => readdirSync(dir).sort().flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? walk(p) : [p];
});

/** The client's files as served, unpinned: path under the root -> bytes. `min`: a release's code is minified (sw.js is
 *  not, `fill` writes into it); the tests' hooks need the names as written. */
export async function buildFiles(min = false) {
  const files = new Map<string, Uint8Array>();
  // static files beside the source (index.html and sw.js are made below)
  for (const p of walk(APP)) {
    const rel = relative(APP, p);
    if (rel.startsWith('src/') || rel === 'index.html') continue;
    files.set(rel, readFileSync(p));
  }
  const tmp = join(tmpdir(), `weft-build-${process.pid}-${Date.now()}`);
  try {
    const builds: [string, Parameters<typeof Bun.build>[0]][] = [
      ['', { entrypoints: [join(SRC, 'app.ts')], splitting: true, format: 'esm', naming: { entry: '[name].js', chunk: '[name]-[hash].js' } }],
      ['automatizacie', { entrypoints: [join(SRC, 'automatizacie.ts')], format: 'esm', naming: { entry: 'app.js' } }],
      ['', { entrypoints: [join(SRC, 'sw.ts')], format: 'iife', naming: { entry: 'sw.js' } }],
      ['', { entrypoints: [join(SRC, 'search-worker.ts')], format: 'iife', naming: { entry: 'search-worker.js' } }],
      ['', { entrypoints: [join(SRC, 'keep-worker.ts')], format: 'iife', naming: { entry: 'keep-worker.js' } }],
    ];
    for (const [i, [into, opts]] of builds.entries()) {
      const outdir = join(tmp, String(i));
      const r = await Bun.build({ ...opts, outdir, target: 'browser', minify: min && opts.entrypoints[0] !== join(SRC, 'sw.ts'), sourcemap: 'none' });
      if (!r.success) throw new AggregateError(r.logs, 'bun build failed');
      for (const p of walk(outdir)) files.set(join(into, relative(outdir, p)), readFileSync(p));
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return files;
}

/** Puts a value into one of sw.ts's constants that this builder fills (`RELEASE`, `RELEASE_FILES`, `FILES`), in
 *  whatever form bun printed it; a worker without it would cache nothing, so a missing one stops the build. */
export function fill(sw: string, name: string, value: unknown) {
  const re = new RegExp(`\\b(?:const|let|var) ${name} = (?:''|""|\\[\\]);`);
  if (!re.test(sw)) throw new Error(`sw.js has no empty ${name} to fill`);
  return sw.replace(re, `var ${name} = ${JSON.stringify(value)};`);
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Every place a .js or .css names one of the release's files by its absolute path gets the release's path. */
function pin(text: string, assets: string[], id: string) {
  for (const asset of [...assets].sort((a, b) => b.length - a.length)) {
    text = text.replace(new RegExp(`(?<=["'\`(])${escape(asset)}(?=[?#"'\`\\s)]|$)`, 'g'), `/releases/${id}${asset}`);
  }
  return text;
}

export async function build(out: string, commit: string) {
  if (existsSync(out)) throw new Error(`${out} exists; give a new folder`);
  const files = await buildFiles(true);
  const sw = new TextDecoder().decode(files.get('sw.js')!);
  files.delete('sw.js');
  const hash = createHash('sha256');
  for (const [rel, data] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) hash.update(`${rel}\0`).update(data).update('\0');
  // this file too: changed pinning rules make a new release, never new bytes under an old id
  hash.update(readFileSync(join(APP, 'index.html'))).update(sw).update(readFileSync(import.meta.path));
  const id = hash.digest('hex').slice(0, 20);
  const assets = [...files.keys()].map((rel) => `/${rel}`);
  const put = (rel: string, data: Uint8Array | string) => {
    mkdirSync(dirname(join(out, rel)), { recursive: true });
    writeFileSync(join(out, rel), data);
  };
  const html = readFileSync(join(APP, 'index.html'), 'utf8').replace('href="/app.css"', `href="/releases/${id}/app.css"`).replace('src="/app.js"', `src="/releases/${id}/app.js"`);
  for (const [rel, data] of files) {
    put(rel, data);
    const pinned = /\.(js|css)$/.test(rel) ? pin(new TextDecoder().decode(data), assets, id) : data;
    put(join('releases', id, rel), pinned);
  }
  put(join('releases', id, 'index.html'), html);
  put('index.html', html);
  const releaseFiles = walk(join(out, 'releases', id)).map((p) => `/${relative(out, p)}`);
  for (const f of releaseFiles) if (/\.(js|css|json|svg|html)$/.test(f)) {
    const data = readFileSync(join(out, f));
    put(`${f}.br`, brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_SIZE_HINT]: data.length, [constants.BROTLI_PARAM_LGWIN]: 24 } }));
  }
  put('sw.js', fill(fill(fill(sw, 'RELEASE', id), 'RELEASE_FILES', releaseFiles), 'FILES', ['/', ...assets]));
  put('release.json', `${JSON.stringify({ id })}\n`);
  put('build.json', `${JSON.stringify({ id, commit })}\n`);
  return id;
}

/** The client as one folder without a release (index.html loads /app.js): what tests serve. Replaces the folder. */
export async function buildFlat(out: string, min = false) {
  const files = await buildFiles(min);
  rmSync(out, { recursive: true, force: true });
  for (const [rel, data] of files) {
    mkdirSync(dirname(join(out, rel)), { recursive: true });
    const assets = ['/', ...[...files.keys()].filter((f) => f !== 'sw.js').map((f) => `/${f}`)];
    writeFileSync(join(out, rel), rel === 'sw.js' ? fill(new TextDecoder().decode(data), 'FILES', assets) : data);
  }
  cpSync(join(APP, 'index.html'), join(out, 'index.html'));
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args[0] === '--flat') {
    const out = args[1] ?? join(ROOT, 'dist', 'app');
    await buildFlat(out, args.includes('--min'));
    console.log(out);
    process.exit(0);
  }
  const at = args.indexOf('--commit');
  const commit = at >= 0 ? args.splice(at, 2)[1]! : Bun.spawnSync(['git', 'rev-parse', 'HEAD'], { cwd: ROOT }).stdout.toString().trim();
  const out = args[0];
  if (!out) throw new Error('usage: bun tools/build-app.ts <new staging folder> [--commit <sha>]');
  console.log(await build(out, commit));
}
