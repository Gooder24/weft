#!/usr/bin/env bun
// Builds app/emoji.json, the emoji list of the picker, from Unicode and CLDR data:
//
//     bun tools/make-emoji.ts > app/emoji.json
//
// It downloads emoji-test.txt of Emoji EMOJI and the Slovak and English annotations of CLDR CLDR (each pinned, so the
// same command gives the same file), or reads them from a folder given as its argument, named emoji-test.txt and
// <sk|en>-annotations.json, <sk|en>-annotationsDerived.json. Skin tone variants are left out, and so are emoji newer
// than MAX_VERSION, which fonts do not draw yet.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { combining, lower, splitLines, WORD } from './py-text.ts';

const EMOJI = '18.0.0';
const CLDR = '49.0.0';
const MAX_VERSION = 15.1;
const GROUPS: Record<string, string> = {
  'Smileys & Emotion': 'Smajlíky',
  'People & Body': 'Ľudia',
  'Animals & Nature': 'Zvieratá a príroda',
  'Food & Drink': 'Jedlo a pitie',
  'Travel & Places': 'Cestovanie',
  'Activities': 'Aktivity',
  'Objects': 'Predmety',
  'Symbols': 'Symboly',
  'Flags': 'Vlajky',
};
const TONES = /[\u{1F3FB}-\u{1F3FF}]/u;
const SPLIT = new RegExp(`[^${WORD}]+`, 'u');

type Note = { default?: string[]; tts?: string[] };
type Annotations = Record<string, Note>;

const from = process.argv[2];
async function read(file: string, url: string): Promise<string> {
  if (from) return readFileSync(join(from, file), 'utf8');
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.text();
}
const cldr = (kind: 'full' | 'derived-full', dir: string, lang: string) =>
  `https://raw.githubusercontent.com/unicode-org/cldr-json/${CLDR}/cldr-json/cldr-annotations-${kind}/${dir}/${lang}/annotations.json`;

// lower case without accents, as the picker's search compares
const norm = (text: string) => [...lower(text).normalize('NFD')].filter((c) => !combining(c)).join('');

const notes: Record<string, Annotations> = {};
for (const lang of ['sk', 'en']) {
  const plain = JSON.parse(await read(`${lang}-annotations.json`, cldr('full', 'annotations', lang)));
  const derived = JSON.parse(await read(`${lang}-annotationsDerived.json`, cldr('derived-full', 'annotationsDerived', lang)));
  notes[lang] = { ...plain.annotations.annotations, ...derived.annotationsDerived.annotations };
}
const note = (lang: string, char: string): Note => {
  const has = (n: Note | undefined) => n && Object.keys(n).length ? n : undefined;
  return has(notes[lang]![char]) ?? has(notes[lang]![char.replaceAll('️', '')]) ?? {};
};

const groups: [string, [string, string, string][]][] = [];
let current: [string, [string, string, string][]] | null = null;
for (const line of splitLines(await read('emoji-test.txt', `https://unicode.org/Public/${EMOJI}/emoji/emoji-test.txt`))) {
  if (line.startsWith('# group: ')) {
    const name = GROUPS[line.slice(9).trim()];
    current = name ? [name, []] : null;
    if (current) groups.push(current);
    continue;
  }
  const m = /^[0-9A-F ]+; fully-qualified\s+# (\S+) E(\d+\.\d+) (.+)$/u.exec(line);
  if (!m || !current || parseFloat(m[2]!) > MAX_VERSION || TONES.test(m[1]!)) continue;
  const char = m[1]!, english = m[3]!;
  const sk = note('sk', char), en = note('en', char);
  const name = (sk.tts?.length ? sk.tts : [english])[0]!;
  const words: string[] = [];
  for (const text of [name, ...(sk.default ?? []), english, ...(en.tts ?? []), ...(en.default ?? [])]) {
    for (const w of norm(text).split(SPLIT)) if (w && !words.includes(w)) words.push(w);
  }
  current[1].push([char, name, words.join(' ')]);
}
process.stdout.write(JSON.stringify({ groups }));
