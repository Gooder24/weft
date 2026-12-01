// Python's mimetypes module as Weft's Python used it: its built-in table (mimetypes.json, taken from Python 3.13)
// plus the system's mime.types files read the same way, so a file gets the type and an extension the type the old
// services gave them.
//
//   guessType('Zjavené náboženstvá.pptx')   // 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
//   guessExtension('image/png')             // '.png'
import { readFileSync, statSync } from 'node:fs';
import { PY_SPACE, urlsplit } from './py.ts';
import MIME from './mimetypes.json' with { type: 'json' };

/** The extension → type map and, for each type, its extensions in the order Python added them (defaults, then files). */
const { byExt, byType } = (() => {
  const byExt: Record<string, string> = {};
  const byType = new Map<string, string[]>();
  const add = (type: string, ext: string) => {
    byExt[ext] = type;
    const exts = byType.get(type) ?? [];
    if (!exts.includes(ext)) exts.push(ext);
    byType.set(type, exts);
  };
  for (const [ext, type] of Object.entries(MIME.types as Record<string, string>)) add(type, ext);
  for (const file of MIME.files) {
    let text: string;
    try {
      if (!statSync(file).isFile()) continue;
      text = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      const words = line.split(new RegExp(`[${PY_SPACE}]+`)).filter(Boolean);
      const hash = words.findIndex((w) => w.startsWith('#'));
      const kept = hash >= 0 ? words.slice(0, hash) : words;
      if (!kept.length) continue;
      for (const suff of kept.slice(1)) add(kept[0]!, `.${suff}`);
    }
  }
  return { byExt, byType };
})();

/** os.path.splitext. */
export function splitext(p: string): [string, string] {
  const slash = p.lastIndexOf('/');
  const dot = p.lastIndexOf('.');
  if (dot <= slash + 1) return [p, ''];
  const name = p.slice(slash + 1, dot);
  if (!/[^.]/.test(name)) return [p, ''];
  return [p.slice(0, dot), p.slice(dot)];
}

/** mimetypes.guess_type(name)[0]. */
export function guessType(name: string): string | null {
  let path = name;
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(name);
  if (m && m[1]!.length > 1) {
    if (m[1]!.toLowerCase() === 'data') {
      const rest = urlsplit(name).path;
      const comma = rest.indexOf(',');
      if (comma < 0) return null;
      const semi = rest.slice(0, comma).indexOf(';');
      const type = semi >= 0 ? rest.slice(0, semi) : rest.slice(0, comma);
      return type.includes('=') || !type.includes('/') ? 'text/plain' : type;
    }
    path = urlsplit(name).path;
  }
  let [base, ext] = splitext(path);
  const suffixes: Record<string, string> = MIME.suffixes;
  while (Object.hasOwn(suffixes, ext.toLowerCase())) [base, ext] = splitext(base + suffixes[ext.toLowerCase()]);
  if (Object.hasOwn(MIME.encodings, ext)) [base, ext] = splitext(base);
  return Object.hasOwn(byExt, ext.toLowerCase()) ? byExt[ext.toLowerCase()]! : null;
}

/** mimetypes.guess_extension(type): the first extension Python knew for it, or null. */
export const guessExtension = (type: string) => byType.get(type.toLowerCase())?.[0] ?? null;
