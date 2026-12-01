// Splits app/app.js into TypeScript modules by its sections (`// ------ name` lines), keeping what the page does:
// every section is app/src/main/NN-name.ts with its top-level names exported, each imports what it uses of the
// others from one barrel (all.ts, `export *` of all of them in the file's order), so the browser and `bun build`
// run the sections in the same order as the one file did (a module's import of the barrel, already being
// evaluated, starts nothing). A top-level `let` that another section assigns gets a setter there (set<Name>).
// Phase 4 of docs/navrhy/2026-12-prepis: run again on a newer main until the split is committed.
//
//   bun tools/split-app.ts <app.js> [<out>, default app/src/main]   (app.js, e.g. `<(git show b549d92^:app/app.js)`)
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, dirname, resolve as absolute } from 'node:path';
import ts from 'typescript';

const ROOT = join(import.meta.dir, '..');
if (!process.argv[2]) throw new Error('usage: bun tools/split-app.ts <app.js> [<out>]');
const out = process.argv[3] ? absolute(process.argv[3]) : join(ROOT, 'app/src/main');
// read once (a pipe like <(git show …) reads only once), then a real file for the compiler
const text = readFileSync(process.argv[2], 'utf8');
const file = join(mkdtempSync(join(tmpdir(), 'split-app-')), 'app.js');
writeFileSync(file, text);

const program = ts.createProgram([file], { allowJs: true, checkJs: false, noEmit: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, noResolve: true });
const checker = program.getTypeChecker();
const sf = program.getSourceFile(file)!;

// ------------------------------------------------------------ sections
type Section = { start: number; end: number; title: string; slug: string };
const marks = [...text.matchAll(/^\/\/ -{10,} (.*)$/gm)].map((m) => ({ pos: m.index!, title: m[1]! }));
const sections: Section[] = [];
const slugOf = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\(.*?\)|„.*?“|:.*$/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').split('-').slice(0, 4).join('-') || 'part';
const firstAfterImports = sf.statements.find((s) => !ts.isImportDeclaration(s))!.getFullStart();
sections.push({ start: firstAfterImports, end: marks[0]?.pos ?? text.length, title: 'head', slug: 'head' });
marks.forEach((m, i) => sections.push({ start: m.pos, end: marks[i + 1]?.pos ?? text.length, title: m.title, slug: slugOf(m.title) }));
const sectionOf = (pos: number) => sections.findIndex((s) => pos >= s.start && pos < s.end);
const fileName = (i: number) => `${String(i).padStart(2, '0')}-${sections[i]!.slug}.ts`;

// ------------------------------------------------------------ top-level names
const owner = new Map<ts.Symbol, { name: string; section: number; kind: 'let' | 'other' }>();
const imported = new Map<ts.Symbol, { name: string; decl: ts.ImportDeclaration }>();
const names = (n: ts.BindingName, into: ts.Identifier[] = []) => {
  if (ts.isIdentifier(n)) into.push(n);
  else for (const e of n.elements) if (!ts.isOmittedExpression(e)) names(e.name, into);
  return into;
};
const sym = (id: ts.Identifier) => checker.getSymbolAtLocation(id);
for (const st of sf.statements) {
  if (ts.isImportDeclaration(st)) {
    const c = st.importClause!;
    const ids = [c.name, c.namedBindings && ts.isNamespaceImport(c.namedBindings) ? c.namedBindings.name : undefined,
      ...(c.namedBindings && ts.isNamedImports(c.namedBindings) ? c.namedBindings.elements.map((e) => e.name) : [])].filter(Boolean) as ts.Identifier[];
    for (const id of ids) imported.set(sym(id)!, { name: id.text, decl: st });
    continue;
  }
  const s = sectionOf(st.getStart());
  if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name) owner.set(sym(st.name)!, { name: st.name.text, section: s, kind: 'other' });
  else if (ts.isVariableStatement(st)) {
    const kind = st.declarationList.flags & ts.NodeFlags.Const ? 'other' : 'let';
    for (const d of st.declarationList.declarations) for (const id of names(d.name)) owner.set(sym(id)!, { name: id.text, section: s, kind });
  }
}

// ------------------------------------------------------------ uses, and assignments from other sections
const uses = sections.map(() => new Set<ts.Symbol>());
const usesImport = sections.map(() => new Set<ts.Symbol>());
type Edit = { start: number; end: number; text: string };
const edits = sections.map(() => [] as Edit[]);
const setters = new Map<ts.Symbol, string>();
const setterName = (name: string) => `set${name[0]!.toUpperCase()}${name.slice(1)}`;
const isDeclName = (id: ts.Identifier) => {
  const p = id.parent;
  return (ts.isVariableDeclaration(p) || ts.isFunctionDeclaration(p) || ts.isClassDeclaration(p) || ts.isBindingElement(p) && p.name === id) && (p as { name?: ts.Node }).name === id;
};
function resolve(id: ts.Identifier) {
  const p = id.parent;
  if (ts.isShorthandPropertyAssignment(p) && p.name === id) return checker.getShorthandAssignmentValueSymbol(p);
  return sym(id);
}
function visit(n: ts.Node) {
  if (ts.isIdentifier(n) && !isDeclName(n)) {
    const s = resolve(n);
    const at = sectionOf(n.getStart());
    if (s && at >= 0) {
      const own = owner.get(s);
      if (own && own.section !== at) {
        uses[at]!.add(s);
        const p = n.parent;
        const assigns = ts.isBinaryExpression(p) && p.left === n && p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && p.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
        const steps = (ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) && (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken);
        if (assigns || steps) {
          if (own.kind !== 'let') throw new Error(`${own.name} is assigned in ${sections[at]!.title} but is not a let`);
          const set = setterName(own.name);
          setters.set(s, set);
          const e = p as ts.BinaryExpression | ts.PrefixUnaryExpression | ts.PostfixUnaryExpression;
          const stmt = ts.isExpressionStatement(e.parent) || (ts.isParenthesizedExpression(e.parent) && false);
          let replacement: string;
          if (assigns) {
            const b = e as ts.BinaryExpression, rhs = b.right.getText();
            const op = b.operatorToken.kind;
            if (op === ts.SyntaxKind.EqualsToken) replacement = `${set}(${rhs})`;
            else if (op === ts.SyntaxKind.BarBarEqualsToken) replacement = `(${own.name} || ${set}(${rhs}))`;
            else if (op === ts.SyntaxKind.QuestionQuestionEqualsToken) replacement = `(${own.name} ?? ${set}(${rhs}))`;
            else if (op === ts.SyntaxKind.AmpersandAmpersandEqualsToken) replacement = `(${own.name} && ${set}(${rhs}))`;
            else replacement = `${set}(${own.name} ${b.operatorToken.getText().slice(0, -1)} (${rhs}))`;
          } else {
            if (!stmt) throw new Error(`${own.name}++ used as a value in ${sections[at]!.title}`);
            const plus = (e as ts.PrefixUnaryExpression).operator === ts.SyntaxKind.PlusPlusToken;
            replacement = `${set}(${own.name} ${plus ? '+' : '-'} 1)`;
          }
          edits[at]!.push({ start: e.getStart(), end: e.getEnd(), text: replacement });
          if (assigns) {
            // the right side may itself use other sections' names: they are found by visiting it below
            visit((e as ts.BinaryExpression).right);
            return;
          }
          return;
        }
      }
      if (imported.has(s)) usesImport[at]!.add(s);
    }
  }
  ts.forEachChild(n, visit);
}
for (const st of sf.statements) if (!ts.isImportDeclaration(st)) visit(st);

// `export` before each top-level declaration
for (const st of sf.statements) {
  if (ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isVariableStatement(st)) {
    const s = sectionOf(st.getStart());
    edits[s]!.push({ start: st.getStart(), end: st.getStart(), text: 'export ' });
  }
}

// ------------------------------------------------------------ write
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const spec = (from: string) => {
  // './i18n.js' of app/app.js -> the module's .ts beside the sections' folder (app/src), relative to it
  const target = join(dirname(out), from.replace(/^\.\//, '').replace(/\.js$/, '.ts'));
  const r = relative(out, target);
  return r.startsWith('.') ? r : `./${r}`;
};
const barrel = './all.ts';
sections.forEach((sec, i) => {
  let body = text.slice(sec.start, sec.end);
  for (const e of [...edits[i]!].sort((a, b) => b.start - a.start)) {
    body = body.slice(0, e.start - sec.start) + e.text + body.slice(e.end - sec.start);
  }
  // the vendored QR library became the npm package
  body = body.replaceAll("import('/qrcode.js')", "import('qrcode-generator')");
  for (const [s, set] of setters) {
    const own = owner.get(s)!;
    if (own.section === i) body += `\nexport const ${set} = (v: typeof ${own.name}) => (${own.name} = v);\n`;
  }
  const lines = ['// @ts-nocheck: typed module by module in phase 4 (docs/navrhy/2026-12-prepis)'];
  // external modules this section uses, as app.js imported them
  const byDecl = new Map<ts.ImportDeclaration, string[]>();
  for (const s of usesImport[i]!) {
    const { decl } = imported.get(s)!;
    const c = decl.importClause!;
    let part: string;
    if (c.namedBindings && ts.isNamespaceImport(c.namedBindings) && sym(c.namedBindings.name) === s) part = `* as ${c.namedBindings.name.text}`;
    else if (c.name && sym(c.name) === s) part = `default as ${c.name.text}`;
    else part = (c.namedBindings as ts.NamedImports).elements.find((e) => sym(e.name) === s)!.getText();
    (byDecl.get(decl) ?? byDecl.set(decl, []).get(decl)!).push(part);
  }
  for (const [decl, parts] of byDecl) {
    const ns = parts.find((p) => p.startsWith('* as '));
    const from = spec((decl.moduleSpecifier as ts.StringLiteral).text);
    if (ns) lines.push(`import ${ns} from '${from}';`);
    const named = parts.filter((p) => !p.startsWith('* as '));
    if (named.length) lines.push(`import { ${named.join(', ')} } from '${from}';`);
  }
  const mine = [...uses[i]!].map((s) => owner.get(s)!.name);
  const sets = [...setters].filter(([s]) => uses[i]!.has(s) && edits[i]!.some((e) => e.text.includes(`${setters.get(s)}(`))).map(([, n]) => n);
  const all = [...new Set([...mine, ...sets])].sort();
  if (all.length) lines.push(`import { ${all.join(', ')} } from '${barrel}';`);
  if (i === 0) lines.unshift(text.slice(0, sf.statements[0]!.getStart()).trimEnd());
  writeFileSync(join(out, fileName(i)), `${lines.join('\n')}\n${i === 0 ? '\n' : ''}${body.replace(/^\n+/, '').trimEnd()}\n`);
});
writeFileSync(join(out, 'all.ts'), `// The sections of app.js in its order: every one imports the others from here, so they run in this order.\n${sections.map((_, i) => `export * from './${fileName(i)}';`).join('\n')}\n`);
// The entry: the modules app.js imported first, in its order (so they run before every section, as they did), then
// the sections.
const firsts = sf.statements.filter(ts.isImportDeclaration).map((d) => `import '${relative(dirname(out), join(dirname(out), (d.moduleSpecifier as ts.StringLiteral).text.replace(/^\.\//, '').replace(/\.js$/, '.ts'))).replace(/^(?!\.)/, './')}';`);
writeFileSync(join(dirname(out), 'app.ts'), `// Weft's client: what app.js imported, then its sections in their order (main/all.ts).\n${firsts.join('\n')}\nimport './${relative(dirname(out), join(out, 'all.ts'))}';\n`);
rmSync(dirname(file), { recursive: true });
console.log(`${sections.length} sections, ${owner.size} top-level names, setters: ${[...setters.values()].join(', ') || 'none'}; files in ${relative(ROOT, out)} (${readdirSync(out).length})`);
