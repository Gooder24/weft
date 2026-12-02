// Writes tools/py-word.ts: Python's \w as character class ranges, asked of the python3 the tools are checked against.
//   bun tools/make-py-word.ts

const ask = Bun.spawnSync(['python3', '-I', '-c', String.raw`
import re
w = re.compile(r"\w")
print(" ".join(str(c) for c in range(0x110000) if not 0xD800 <= c <= 0xDFFF and w.match(chr(c))))`]);
if (!ask.success) throw new Error(ask.stderr.toString());
const version = Bun.spawnSync(['python3', '-I', '-c', 'import sys, unicodedata; print(f"{sys.version_info[0]}.{sys.version_info[1]}", unicodedata.unidata_version)']).stdout.toString().trim().split(' ');
const cps = ask.stdout.toString().trim().split(' ').map(Number);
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
await Bun.write(new URL('py-word.ts', import.meta.url), `// Python ${version[0]}'s \\w (Unicode ${version[1]}): the code points its re module counts as a word character, as ranges
// for a character class. Written out because Bun's \\p{L} follows a newer Unicode and would count letters Python does
// not know. Made by tools/make-py-word.ts; run it again when the Python the tools were checked against changes.

export const PY_WORD =
${lines.map((l) => `  '${l}'`).join(' +\n')};
`);
