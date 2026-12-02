// Writes tools/py-word.ts: Python's \w, str.isalpha(), \d and what str.isprintable() refuses as character class
// ranges, and the characters whose str.lower() Bun's toLowerCase() does not give, asked of the python3 the tools are
// checked against.
//   bun tools/make-py-word.ts

const ask = (test: string) => {
  const run = Bun.spawnSync(['python3', '-I', '-c', String.raw`
import re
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
const version = Bun.spawnSync(['python3', '-I', '-c', 'import sys, unicodedata; print(f"{sys.version_info[0]}.{sys.version_info[1]}", unicodedata.unidata_version)']).stdout.toString().trim().split(' ');
await Bun.write(new URL('py-word.ts', import.meta.url), `// Python ${version[0]}'s character classes (Unicode ${version[1]}) as ranges for a character class: \\w (a word character),
// str.isalpha(), \\d (a decimal digit) and what str.isprintable() refuses, and str.lower() where Bun's differs. Written
// out because Bun follows a newer Unicode and would count letters and case pairs Python does not know.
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

/** str.lower() of the characters whose toLowerCase() differs in Bun (by code point). */
export const PY_LOWER: Record<number, string> = {
${lowerDiff.join('\n')}
};
`);
