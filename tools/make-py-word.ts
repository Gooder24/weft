// Writes tools/py-word.ts: Python's \w, str.isalpha() and \d as character class ranges, asked of the python3 the tools
// are checked against.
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
const version = Bun.spawnSync(['python3', '-I', '-c', 'import sys, unicodedata; print(f"{sys.version_info[0]}.{sys.version_info[1]}", unicodedata.unidata_version)']).stdout.toString().trim().split(' ');
await Bun.write(new URL('py-word.ts', import.meta.url), `// Python ${version[0]}'s character classes (Unicode ${version[1]}) as ranges for a character class: \\w (a word character),
// str.isalpha() and \\d (a decimal digit). Written out because Bun's \\p{L} follows a newer Unicode and would count
// letters Python does not know. Made by tools/make-py-word.ts; run it again when the Python the tools were checked
// against changes.

export const PY_WORD =
${ask('w.match(chr(c))')};

export const PY_ALPHA =
${ask('chr(c).isalpha()')};

export const PY_DIGIT =
${ask('d.match(chr(c))')};
`);
