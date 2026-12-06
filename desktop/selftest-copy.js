// Self-test of „Kopírovať“ on a message's file in the shell (main.js copy-file, preload.js copyFile): SPRAVY_SELFTEST=copy.
// A local page stands in for Weft and hands the shell a file's bytes; the system clipboard must then hold that file as
// text/uri-list, as file managers and browsers paste it. Reads the clipboard through xclip (XCLIP, else `xclip`) on
// X11. Prints PASS/FAIL lines, exits 1 on any FAIL. Run under Xvfb with a throwaway profile:
//   XDG_CONFIG_HOME=/tmp/x SPRAVY_URL=http://127.0.0.1:18434/ SPRAVY_SELFTEST=copy xvfb-run -a electron --no-sandbox desktop
const { app } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { fileURLToPath } = require('node:url');

module.exports = async function selftestCopy(t) {
  let fails = 0;
  const check = (name, ok, detail = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`); };
  // Asynchronous: the clipboard's owner is this very process, which must stay free to answer xclip.
  const xclip = (...args) => new Promise((ok, no) => execFile(process.env.XCLIP || 'xclip', ['-selection', 'clipboard', ...args], { timeout: 5000 }, (e, out) => (e ? no(e) : ok(out))));
  const page = '<!doctype html><meta charset="utf-8"><title>copy</title>';
  const server = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end(page); });
  await new Promise((r) => server.listen(Number(new URL(t.APP_URL).port), '127.0.0.1', r));
  try {
    t.openMain();
    const main = t.getMain();
    await new Promise((r) => main.webContents.once('did-finish-load', r));
    const run = (js) => main.webContents.executeJavaScript(js);
    check('okno má kopírovanie súboru (preload)', await run(`typeof window.desktop?.copyFile === 'function'`));
    await run(`window.desktop.copyFile({ name: 'Video od Jany 6.12.mp4', bytes: new Uint8Array([0, 1, 2, 250, 251]) })`);
    const targets = String(await xclip('-t', 'TARGETS', '-o')).split('\n').filter(Boolean);
    check('schránka ponúka súbor (text/uri-list)', targets.includes('text/uri-list'), targets.join(' '));
    const uri = String(await xclip('-t', 'text/uri-list', '-o')).trim();
    const file = uri.startsWith('file://') ? fileURLToPath(uri) : '';
    check('súbor má meno správy', file.endsWith('/Video od Jany 6.12.mp4'), uri);
    check('súbor má obsah správy', !!file && Buffer.compare(fs.readFileSync(file), Buffer.from([0, 1, 2, 250, 251])) === 0);
    await run(`window.desktop.copyFile({ name: 'druhy.pdf', bytes: new Uint8Array([7]) })`);
    check('ďalšie kopírovanie zmaže predošlý súbor', !fs.existsSync(file));
    let refused = false;
    try { await run(`window.desktop.copyFile({ name: '..', bytes: new Uint8Array([1]) })`); } catch { refused = true; }
    check('meno „..“ neprejde', refused);
    const sub = String(await xclip('-t', 'text/uri-list', '-o')).trim();
    check('meno s lomkou ostane v priečinku schránky', await run(`window.desktop.copyFile({ name: '../../von.txt', bytes: new Uint8Array([1]) }).then(() => true)`)
      && fileURLToPath(String(await xclip('-t', 'text/uri-list', '-o')).trim()).startsWith(fileURLToPath(sub).replace(/[^/]*$/, '')));
    await run(`window.desktop.copyFile({ name: '${'ž'.repeat(300)}.pdf', bytes: new Uint8Array([3]) })`);
    const long = path.basename(fileURLToPath(String(await xclip('-t', 'text/uri-list', '-o')).trim()));
    check('dlhé meno s diakritikou sa skráti a ostane .pdf', long.endsWith('.pdf') && Buffer.byteLength(long) <= 255 && long.startsWith('žž'), `${Buffer.byteLength(long)} B`);
    await run(`window.desktop.copyFile({ name: '${'ž'.repeat(300)}.zaloha-2026-12-06', bytes: new Uint8Array([3]) })`);
    const ext = path.basename(fileURLToPath(String(await xclip('-t', 'text/uri-list', '-o')).trim()));
    check('dlhá prípona ostane', ext.endsWith('.zaloha-2026-12-06') && Buffer.byteLength(ext) <= 255, ext.slice(-24));
  } catch (e) {
    check('beh', false, String(e && e.stack || e));
  } finally {
    server.close();
    console.log(fails ? `FAILED ${fails}` : 'ALL PASS');
    app.exit(fails ? 1 : 0);
  }
};
