// tools/deploy-app --check: is the client asus serves exactly a build from TypeScript? Reads the live build.json,
// builds that commit afresh (git archive, bun install --frozen-lockfile, tools/build-app.ts) and compares the SHA-256
// of every file Caddy serves from asus ~/matrix-spike/app/ with it: the root (index.html, sw.js, release.json,
// build.json, the stable copies) and the live release. Older releases (open windows), the dead demo copies (next*),
// overenie/, backups (*.bak*) and the server's own gifs.json (a key, not code) are left out. Prints OK only when
// every file is there with the same hash and nothing is extra; else each difference, and exits 1.
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dir, '..');
const sh = (cmd: string[], cwd = ROOT, input?: Uint8Array) => {
  const p = Bun.spawnSync(cmd, { cwd, stdin: input ?? 'ignore', stdout: 'pipe', stderr: 'pipe' });
  if (p.exitCode) throw new Error(`${cmd.join(' ')}: ${p.stderr.toString().trim()}`);
  return p.stdout.toString();
};

const served = sh(['ssh', 'asus', 'cat ~/matrix-spike/app/build.json 2>/dev/null || true']);
if (!served.trim()) {
  // only a root restored from before the TypeScript client (tools/deploy-app --restore) has none
  console.log('asus serves no build.json: a client from before tools/build-app.ts, nothing to rebuild');
  process.exit(1);
}
const live = JSON.parse(served) as { id: string; commit: string };
if (!/^[0-9a-f]{20}$/.test(live.id) || !/^[0-9a-f]{40}$/.test(live.commit)) throw new Error(`build.json: ${JSON.stringify(live)}`);
sh(['git', 'fetch', '-q', 'origin']);
const tmp = mkdtempSync(join(tmpdir(), 'weft-check-app-'));
let bad = 0;
try {
  const src = join(tmp, 'src');
  sh(['mkdir', src]);
  sh(['tar', '-x', '-C', src], ROOT, Bun.spawnSync(['git', 'archive', live.commit], { cwd: ROOT }).stdout);
  sh(['bun', 'install', '--frozen-lockfile', '--silent'], src);
  const out = join(tmp, 'out');
  const id = sh(['bun', 'tools/build-app.ts', out, '--commit', live.commit], src).trim();
  if (id !== live.id) {
    console.log(`release: asus serves ${live.id}, commit ${live.commit.slice(0, 12)} builds ${id}`);
    bad++;
  }
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));
  const want = new Map<string, string>();
  for (const p of walk(out)) {
    const rel = relative(out, p);
    if (rel.startsWith('releases/') && !rel.startsWith(`releases/${live.id}/`)) continue;
    want.set(rel, createHash('sha256').update(readFileSync(p)).digest('hex'));
  }
  const served = new Map<string, string>();
  const list = sh(['ssh', 'asus', `cd ~/matrix-spike/app && find . -type f \\( ! -path './releases/*' -o -path './releases/${live.id}/*' \\) ! -path './next*' ! -path './overenie/*' ! -name '*.bak*' ! -name gifs.json -print0 | xargs -0 -r sha256sum`]);
  for (const line of list.split('\n').filter(Boolean)) {
    const [hash, path] = [line.slice(0, 64), line.slice(66).replace(/^\.\//, '')];
    served.set(path, hash);
  }
  for (const [rel, hash] of [...want].sort()) {
    const has = served.get(rel);
    if (has === undefined) { console.log(`missing on asus: ${rel}`); bad++; }
    else if (has !== hash) { console.log(`differs: ${rel}`); bad++; }
  }
  for (const rel of [...served.keys()].sort()) if (!want.has(rel)) { console.log(`not from the build: ${rel}`); bad++; }
  console.log(bad ? `FAIL: ${bad} (release ${live.id}, commit ${live.commit.slice(0, 12)})` : `OK: ${want.size} files of release ${live.id} = commit ${live.commit.slice(0, 12)}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(bad ? 1 : 0);
