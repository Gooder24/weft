import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fail, type Weft } from './weft.ts';

// The link window lives in the desktop shell (Electron), not in the page: its self-test (desktop/selftest-link.js,
// SPRAVY_SELFTEST=link) opens stand-in sites through a fake tunnel, nothing leaves the machine, and presses real mouse
// buttons, the wheel and keys. Its video/reel/picture checks are this feature; the rest keeps the window's lock honest.
const ELECTRON = [process.env.WEFT_ELECTRON, join(import.meta.dir, '../desktop/node_modules/electron/dist/electron'),
  join(homedir(), '.cache/weft-electron/node_modules/electron/dist/electron')].find((p) => p && existsSync(p));

export default async function ({ naozaj }: Weft) {
  if (naozaj) return; // the shell, not the page: real data adds nothing
  if (!ELECTRON) fail('Electron na skúšku okna odkazu tu nie je (WEFT_ELECTRON, desktop/node_modules alebo ~/.cache/weft-electron)');
  const d = mkdtempSync(join(tmpdir(), 'weft-odkaz-'));
  const free = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() }); // a free port for its stand-ins
  const port = free.port;
  free.stop(true);
  try {
    const env = { ...process.env, XDG_CONFIG_HOME: d, XDG_CACHE_HOME: d, SPRAVY_HOSTS: join(d, 'hosts'), SPRAVY_POLICIES: join(d, 'policies'),
      SPRAVY_URL: `http://127.0.0.1:${port}/`, SPRAVY_SELFTEST: 'link' };
    const cmd = [ELECTRON!, '--no-sandbox', join(import.meta.dir, '../desktop')];
    const proc = Bun.spawn(process.env.DISPLAY ? cmd : ['xvfb-run', '-a', '-s', '-screen 0 1366x900x24', ...cmd], { env, stdout: 'pipe', stderr: 'ignore' });
    const out = await new Response(proc.stdout).text();
    await proc.exited;
    const lines = out.split('\n').filter((l) => /^(PASS|FAIL)/.test(l));
    const mine = lines.filter((l) => /len video|short a live|video:|video po|reel:|fotka:|bez videa/.test(l));
    const bad = lines.filter((l) => l.startsWith('FAIL'));
    if (bad.length) fail(`okno odkazu: ${bad.join(' | ')}`);
    if (mine.length < 11 || !/ALL PASS/.test(out)) fail(`okno odkazu neprešlo celé (${mine.length} kontrol videa): ${out.slice(-400)}`);
  } finally { rmSync(d, { recursive: true, force: true }); }
}
