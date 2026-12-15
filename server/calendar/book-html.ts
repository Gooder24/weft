// The booking page's HTML and script (server/calendar/book-page.ts, transpiled once). Weft's palette and font
// (app/app.css, DESIGN.md), light when the visitor's system is light; the page asks nothing of the visitor's browser
// but this service.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let script: string | null = null;
export function bookScript() {
  script ??= new Bun.Transpiler({ loader: 'ts', target: 'browser' }).transformSync(readFileSync(join(import.meta.dir, 'book-page.ts'), 'utf8'));
  return script;
}

// The page's own files under /_calendar/, so the page works on any public name that routes only /_calendar/book…
// (the font is the client's, shipped beside the services by tools/deploy-api).
let font: Buffer<ArrayBuffer> | null | undefined;
export function bookAsset(path: string): Response | null {
  if (path === '/_calendar/book.js') return new Response(bookScript(), { headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' } });
  if (path !== '/_calendar/book.woff2') return null;
  if (font === undefined) {
    try { font = readFileSync(join(import.meta.dir, '../../app/fonts/DepartureMono-Regular.woff2')); } catch { font = null; }
  }
  return font ? new Response(font, { headers: { 'Content-Type': 'font/woff2', 'Cache-Control': 'max-age=86400' } }) : new Response(null, { status: 404 });
}

export const bookHtml = () => `<!DOCTYPE html>
<html lang="sk">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Weft</title>
<style>
@font-face { font-family: 'Departure Mono'; src: url('/_calendar/book.woff2') format('woff2'); font-display: swap; }
:root { --font: 'Departure Mono', ui-monospace, monospace; --fs: 14px; --lh: 19px; --radius: 10px; --radius-s: 6px; --bw: 2px;
  --page: #000a07; --panel: #0a1512; --soft: #1a2320; --hover: #26302c; --line: #26302c; --line-strong: #585f5d; --text: #f0f0eb;
  --muted: #b4b4b0; --accent: #628790; --accent-text: #000a07; --link: #a2cdc4; --error: #e5786d; --notice: #a1d289; --warning: #e2c08d;
  color-scheme: dark; }
@media (prefers-color-scheme: light) { :root { --page: #f4f6f3; --panel: #ffffff; --soft: #e4e9e5; --hover: #d8dfda; --line: #dde3de;
  --line-strong: #8f9893; --text: #0a1512; --muted: #4c5753; --accent: #3d6670; --accent-text: #ffffff; --link: #2f6670; --error: #b8443a;
  --notice: #3f7a2a; --warning: #8a6420; color-scheme: light; } }
* { box-sizing: border-box; }
body { margin: 0; font: var(--fs)/var(--lh) var(--font); color: var(--text); background: var(--page); }
main { max-width: 760px; margin: 0 auto; padding: 24px 16px 48px; }
h1 { font-size: 22px; line-height: 28px; font-weight: normal; margin: 0 0 6px; }
h2 { font-size: var(--fs); font-weight: normal; color: var(--muted); margin: 24px 0 8px; }
h3 { font-size: var(--fs); font-weight: normal; margin: 0 0 6px; color: var(--muted); }
p { margin: 6px 0; }
.meta, .muted { color: var(--muted); }
.note { white-space: pre-wrap; }
.err { color: var(--error); }
.week { display: grid; grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); gap: 8px; }
.day { background: var(--panel); border: var(--bw) solid var(--line); border-radius: var(--radius); padding: 8px; display: flex; flex-direction: column; gap: 6px; min-height: 64px; }
button, .button { font: inherit; color: var(--text); background: var(--soft); border: var(--bw) solid var(--line); border-radius: var(--radius-s); padding: 6px 10px; cursor: pointer; text-decoration: none; display: inline-block; }
button:hover, .button:hover { background: var(--hover); }
button:disabled { opacity: .4; cursor: default; }
button.primary, .button.primary, .slot.on { background: var(--accent); color: var(--accent-text); border-color: var(--accent); }
button.ghost { background: none; }
:focus-visible { outline: var(--bw) solid var(--text); outline-offset: 0; }
.row { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 12px; }
.pager { justify-content: space-between; }
form.who { margin-top: 24px; background: var(--panel); border: var(--bw) solid var(--line); border-radius: var(--radius); padding: 12px; display: flex; flex-direction: column; gap: 10px; }
label { display: flex; flex-direction: column; gap: 4px; color: var(--muted); }
input, textarea { font: inherit; color: var(--text); background: var(--page); border: var(--bw) solid var(--line-strong); border-radius: var(--radius-s); padding: 6px 8px; }
.trap { position: absolute; left: -9999px; width: 1px; height: 1px; }
.status { margin-top: 16px; background: var(--panel); border: var(--bw) solid var(--line); border-radius: var(--radius); padding: 12px; }
.state { font-size: 22px; line-height: 28px; }
.confirmed .state { color: var(--notice); }
.pending .state { color: var(--warning); }
.declined .state, .cancelled .state { color: var(--muted); }
.when { font-size: var(--fs); }
</style>
</head>
<body>
<main id="book" aria-live="polite"></main>
<script type="module" src="/_calendar/book.js"></script>
</body>
</html>
`;
