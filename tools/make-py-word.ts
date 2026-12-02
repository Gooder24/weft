// Writes tools/py-word.ts: Python's \w, str.isalpha(), \d, what str.isprintable() refuses, cased, case-ignorable and
// combining characters as character class ranges, and the characters whose str.lower() or NFD Bun does not give,
// asked of the python3 the tools are checked against.
//   bun tools/make-py-word.ts

const ask = (test: string) => {
  const run = Bun.spawnSync(['python3', '-I', '-c', String.raw`
import re, unicodedata
w, d = re.compile(r"\w"), re.compile(r"\d")
print(" ".join(str(c) for c in range(0x110000) if not 0xD800 <= c <= 0xDFFF and (${test})))`]);
  if (!run.success) throw new Error(run.stderr.toString());
  const cps = run.stdout.toString().trim().split(' ').map(Number);
  const ranges: string[] = [];
  for (let i = 0; i < cps.length; ) {
    let j = i;
    while (j + 1 < cps.length && cps[j + 1] === cps[j]! + 1) j++;
    const u = (c: number) => `\\\\u{${c.toString(16)}}`;
    ranges.push(i === j ? u(cps[i]!) : `${u(cps[i]!)}-${u(cps[j]!)}`);
    i = j + 1;
  }
  const lines: string[] = [];
  for (const r of ranges) {
    if (!lines.length || lines.at(-1)!.length + r.length > 112) lines.push('');
    lines[lines.length - 1] += r;
  }
  return lines.map((l) => `  '${l}'`).join(' +\n');
};
// Python's lower() of each character it changes; kept are those where Bun's toLowerCase() says something else.
const lowerRun = Bun.spawnSync(['python3', '-I', '-c', String.raw`
import json
print(json.dumps({c: chr(c).lower() for c in range(0x110000) if not 0xD800 <= c <= 0xDFFF and chr(c).lower() != chr(c)}))`]);
if (!lowerRun.success) throw new Error(lowerRun.stderr.toString());
const pyLower: Record<string, string> = JSON.parse(lowerRun.stdout.toString());
const lowerDiff: string[] = [];
for (let c = 0; c < 0x110000; c++) {
  if (c >= 0xd800 && c <= 0xdfff) continue;
  const ch = String.fromCodePoint(c), py = pyLower[c] ?? ch;
  if (ch.toLowerCase() !== py) lowerDiff.push(`  0x${c.toString(16)}: ${JSON.stringify(py)},`);
}
// Python's NFD of each character where Bun's differs (a character Python's Unicode does not have stays itself).
const nfdRun = Bun.spawnSync(['python3', '-I', '-c', String.raw`
import json, unicodedata
print(json.dumps({c: unicodedata.normalize("NFD", chr(c)) for c in range(0x110000) if not 0xD800 <= c <= 0xDFFF}))`]);
if (!nfdRun.success) throw new Error(nfdRun.stderr.toString());
const pyNFD: Record<string, string> = JSON.parse(nfdRun.stdout.toString());
const nfdDiff: string[] = [];
for (let c = 0; c < 0x110000; c++) {
  if (c >= 0xd800 && c <= 0xdfff) continue;
  const ch = String.fromCodePoint(c);
  if (ch.normalize('NFD') !== pyNFD[c]) nfdDiff.push(`  0x${c.toString(16)}: ${JSON.stringify(pyNFD[c])},`);
}
const version = Bun.spawnSync(['python3', '-I', '-c', 'import sys, unicodedata; print(f"{sys.version_info[0]}.{sys.version_info[1]}", unicodedata.unidata_version)']).stdout.toString().trim().split(' ');
await Bun.write(new URL('py-word.ts', import.meta.url), `// Python ${version[0]}'s character classes (Unicode ${version[1]}) as ranges for a character class: \\w (a word character),
// str.isalpha(), \\d (a decimal digit), what str.isprintable() refuses, the classes of str.lower()'s final sigma,
// unicodedata.combining(), and str.lower() and NFD where Bun's differ. Written out because Bun follows a newer
// Unicode and would count letters and case pairs Python does not know.
// Made by tools/make-py-word.ts; run it again when the Python the tools were checked against changes.

export const PY_WORD =
${ask('w.match(chr(c))')};

export const PY_ALPHA =
${ask('chr(c).isalpha()')};

export const PY_DIGIT =
${ask('d.match(chr(c))')};

/** What str.isprintable() is false for: repr() escapes these. */
export const PY_UNPRINTABLE =
${ask('not chr(c).isprintable()')};

/** For str.lower()'s final sigma: characters Python counts as cased and not case-ignorable, and the case-ignorable
 * ones (which its look around a Σ skips). */
export const PY_CASED =
${ask("(chr(c) + 'Σ').lower()[-1] == 'ς'")};

export const PY_CASE_IGNORABLE =
${ask("('A' + chr(c) + 'Σ').lower()[-1] == 'ς' and (chr(c) + 'Σ').lower()[-1] != 'ς'")};

/** unicodedata.combining() is not 0. */
export const PY_COMBINING =
${ask('unicodedata.combining(chr(c))')};

/** unicodedata.normalize('NFD') of the characters whose normalize('NFD') differs in Bun (by code point). */
export const PY_NFD: Record<number, string> = {
${nfdDiff.join('\n')}
};

/** str.lower() of the characters whose toLowerCase() differs in Bun (by code point). */
export const PY_LOWER: Record<number, string> = {
${lowerDiff.join('\n')}
};
`);
