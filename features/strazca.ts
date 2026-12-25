#!/usr/bin/env bun
// Guards the list of features (features/README.md): a commit that deletes a feature, marks a working one as missing or
// takes a line out of what Karchi does and sees goes in only with his yes, written as the trailer
// `Súhlas-Karchi: <his words>`. So does a new exception from what every account must do (zaklad-uctov.md). Changes to a
// check's code and to Oblasť are free; the verifier judges those.
//
//   bun features/strazca.ts <range>     e.g. origin/main..HEAD; CI passes the pushed range. Exit 1 names each commit.
const range = process.argv[2] ?? 'HEAD~1..HEAD';
const git = (...args: string[]) => {
  const r = Bun.spawnSync(['git', ...args]);
  if (r.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr.toString().trim()}`);
  return r.stdout.toString();
};
const LIST = /^features\/(?!README\.md$|KANDIDATI\.md$)[^/]+\.(md|check\.ts)$/;
// what may go away without his yes: the missing mark of a feature that now works, where its code lives, empty lines
const FREE = /^(Stav:\s*chýba|Oblasť:.*|- .+ (chýba|sieť nedovolí): .*|\s*)$/;
// what every account must do (zaklad-uctov.md) is all of it but these lines: a new one takes something away from Karchi
const LESS = /^- (\S+) (?:chýba|sieť nedovolí): (.*)$/;
const less = (line: string) => { const m = LESS.exec(line); return m ? m[2]!.replace(/\([^)]*\)/g, '').split(',').map((x) => `${m[1]}: ${x.trim()}`) : []; };

const bad: string[] = [];
for (const sha of git('rev-list', '--no-merges', range).split('\n').filter(Boolean)) {
  if (/^Súhlas-Karchi:\s*\S/m.test(git('show', '-s', '--format=%B', sha))) continue;
  const why: string[] = [];
  for (const line of git('show', '--format=', '--name-status', sha, '--', 'features/').split('\n').filter(Boolean)) {
    const [status, file = ''] = line.split('\t');
    if (status?.startsWith('D') && LIST.test(file)) why.push(`zmazaná ${file}`);
  }
  let file = '', isNew = false;
  const before = new Set<string>(), after: string[] = [];
  for (const line of git('show', '--format=', '-U0', sha, '--', 'features/*.md').split('\n')) {
    if (line.startsWith('-')) less(line.slice(1)).forEach((x) => before.add(x));
    if (line.startsWith('--- ')) isNew = line === '--- /dev/null';
    if (line.startsWith('+++ ')) file = line.slice(6);
    else if (!isNew && line.startsWith('+') && LIST.test(file)) after.push(...less(line.slice(1)));
    else if (line.startsWith('-') && !line.startsWith('--- ') && LIST.test(file) && !FREE.test(line.slice(1)))
      why.push(`${file}: zmizol riadok „${line.slice(1).slice(0, 80)}“`);
  }
  why.push(...after.filter((x) => !before.has(x)).map((x) => `pribudla výnimka „${x}“`));
  if (why.length) bad.push(`${sha.slice(0, 8)} ${git('show', '-s', '--format=%s', sha).trim()}\n  ${why.join('\n  ')}`);
}
if (bad.length) {
  console.error(`features/strazca: tieto commity oslabujú zoznam funkcií bez Karchiho súhlasu (trailer Súhlas-Karchi: <jeho slová>):\n${bad.join('\n')}`);
  process.exit(1);
}
console.log(`features/strazca: ${range} neoslabuje žiadnu funkciu`);
