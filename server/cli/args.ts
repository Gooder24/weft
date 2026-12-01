// The command line as Python's argparse (3.13) read it for weft.py: sub-commands, positionals with ?, * and +, options
// with abbreviations (--sub for --subject), --opt=value, -n5, "--", negative numbers as positionals, and its messages:
// "usage: …" and "weft send: error: …" on standard error with exit code 2, -h prints the help and exits 0.
//
//   const top = new Parser('weft', { description, epilog });
//   top.flag('--json', { help: 'JSON instead of lines' });
//   const send = top.command('send'); send.positional('chat'); send.option('--file', { action: 'append', metavar: 'PATH' });
//   const a = top.parse(Bun.argv.slice(2));   // { json: false, cmd: 'send', chat: 'Mamka', file: null, … }
import { pyInt, PY_SPACE } from '../lib/py.ts';

export type Value = string | number | boolean | null | string[];
export type Parsed = Record<string, Value>;
type Nargs = null | '?' | '*' | '+';
type Kind = 'store' | 'store_true' | 'append';
type Convert = 'int' | 'float' | null;
type Opt = { seq: number; strings: string[]; dest: string; kind: Kind; metavar: string; type: Convert; default: Value; required: boolean; help: string | null };
type Pos = { seq: number; dest: string; nargs: Nargs; type: Convert; help: string | null };

/** argparse's exit: what goes to standard output or error, and the code. */
export class ArgExit extends Error {
  constructor(readonly code: number, readonly out: string, readonly err: string) {
    super(err || out);
  }
}

const WIDTH = Math.max((Number(process.env.COLUMNS) || 80) - 2, 11);
const len = (s: string) => [...s].length;

/** textwrap.wrap: greedy, on whitespace. */
function wrap(text: string, width: number) {
  const words = text.split(new RegExp(`[${PY_SPACE}]+`)).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    if (line && len(line) + 1 + len(w) > width) lines.push(line), (line = '');
    line = line ? `${line} ${w}` : w;
  }
  if (line) lines.push(line);
  return lines;
}

/** int() and float() as argparse's type= calls them. */
function convert(type: Convert, s: string): number {
  if (type === 'int') return pyInt(s);
  const t = s.trim().replace(/(?<=\d)_(?=\d)/g, '');
  if (/^[+-]?(inf|infinity)$/i.test(t)) return t.startsWith('-') ? -Infinity : Infinity;
  if (/^[+-]?nan$/i.test(t)) return NaN;
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) throw new Error('float');
  return Number(t);
}

const repr = (s: string) => (s.includes("'") && !s.includes('"') ? `"${s}"` : `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`);

export class Parser {
  private opts: Opt[] = [];
  private pos: Pos[] = [];
  private commands = new Map<string, Parser>();
  private commandHelp = new Map<string, string>();
  private commandDest = '';
  private seq = 0;
  private commandSeq = -1;

  constructor(readonly prog: string, private text: { description?: string; epilog?: string } = {}) {
    this.opts.push({ seq: this.seq++, strings: ['-h', '--help'], dest: 'help', kind: 'store_true', metavar: '', type: null, default: false, required: false, help: 'show this help message and exit' });
  }

  flag(name: string, o: { dest?: string; help?: string } = {}) {
    this.opts.push({ seq: this.seq++, strings: [name], dest: o.dest ?? name.replace(/^-+/, '').replace(/-/g, '_'), kind: 'store_true', metavar: '', type: null, default: false, required: false, help: o.help ?? null });
    return this;
  }

  option(name: string, o: { dest?: string; metavar?: string; type?: Convert; default?: Value; required?: boolean; action?: 'append'; help?: string } = {}) {
    const dest = o.dest ?? name.replace(/^-+/, '').replace(/-/g, '_');
    this.opts.push({ seq: this.seq++, strings: [name], dest, kind: o.action ?? 'store', metavar: o.metavar ?? dest.toUpperCase(), type: o.type ?? null, default: o.default ?? null, required: o.required ?? false, help: o.help ?? null });
    return this;
  }

  positional(dest: string, o: { nargs?: Nargs; type?: Convert; help?: string } = {}) {
    this.pos.push({ seq: this.seq++, dest, nargs: o.nargs ?? null, type: o.type ?? null, help: o.help ?? null });
    return this;
  }

  /** A sub-command (add_subparsers(dest=…, required=True).add_parser(name, help=…)). */
  command(name: string, help?: string) {
    if (!this.commandDest) (this.commandDest = 'cmd'), (this.commandSeq = this.seq++);
    const p = new Parser(`${this.prog} ${name}`);
    this.commands.set(name, p);
    if (help) this.commandHelp.set(name, help);
    return p;
  }

  private choices() {
    return `{${[...this.commands.keys()].join(',')}}`;
  }

  private optPart(o: Opt) {
    const inv = o.kind === 'store_true' ? o.strings[0]! : `${o.strings[0]} ${o.metavar}`;
    return o.required ? inv : `[${inv}]`;
  }

  private posPart(p: Pos) {
    if (p.nargs === '?') return `[${p.dest}]`;
    if (p.nargs === '*') return `[${p.dest} ...]`;
    if (p.nargs === '+') return `${p.dest} [${p.dest} ...]`;
    return p.dest;
  }

  usage() {
    const prefix = 'usage: ';
    const optParts = this.opts.map((o) => this.optPart(o));
    const posParts = [...this.pos.map((p) => this.posPart(p)), ...(this.commands.size ? [`${this.choices()} ...`] : [])];
    const all = [this.prog, ...optParts, ...posParts].join(' ');
    if (len(prefix) + len(all) <= WIDTH) return `${prefix}${all}\n`;
    const getLines = (parts: string[], indent: string, first?: string) => {
      const lines: string[] = [];
      let line: string[] = [];
      let lineLen = first !== undefined ? len(first) - 1 : len(indent) - 1;
      for (const part of parts) {
        if (lineLen + 1 + len(part) > WIDTH && line.length) lines.push(indent + line.join(' ')), (line = []), (lineLen = len(indent) - 1);
        line.push(part);
        lineLen += len(part) + 1;
      }
      if (line.length) lines.push(indent + line.join(' '));
      if (first !== undefined) lines[0] = lines[0]!.slice(indent.length);
      return lines;
    };
    let lines: string[];
    if (len(prefix) + len(this.prog) <= 0.75 * WIDTH) {
      const indent = ' '.repeat(len(prefix) + len(this.prog) + 1);
      if (optParts.length) lines = [...getLines([this.prog, ...optParts], indent, prefix), ...getLines(posParts, indent)];
      else lines = posParts.length ? getLines([this.prog, ...posParts], indent, prefix) : [this.prog];
    } else {
      const indent = ' '.repeat(len(prefix));
      lines = [this.prog, ...getLines(optParts, indent), ...getLines(posParts, indent)];
    }
    return `${prefix}${lines.join('\n')}\n`;
  }

  help() {
    type Item = { inv: string; help: string | null; indent: number };
    const posItems: Item[] = this.pos.map((p) => ({ inv: p.dest, help: p.help, indent: 2 }));
    if (this.commands.size) {
      posItems.push({ inv: this.choices(), help: null, indent: 2 });
      for (const [name, help] of this.commandHelp) posItems.push({ inv: name, help, indent: 4 });
    }
    const optItems: Item[] = this.opts.map((o) => ({ inv: o.kind === 'store_true' ? o.strings.join(', ') : o.strings.map((s) => `${s} ${o.metavar}`).join(', '), help: o.help, indent: 2 }));
    const longest = Math.max(...[...posItems, ...optItems].map((i) => len(i.inv) + i.indent));
    const at = Math.min(longest + 2, 24);
    const helpWidth = Math.max(WIDTH - at, 11);
    const item = (i: Item) => {
      if (!i.help) return `${' '.repeat(i.indent)}${i.inv}\n`;
      const width = at - i.indent - 2;
      const lines = wrap(i.help, helpWidth);
      const head = len(i.inv) <= width ? `${' '.repeat(i.indent)}${i.inv.padEnd(width)}  ${lines[0]}\n` : `${' '.repeat(i.indent)}${i.inv}\n${' '.repeat(at)}${lines[0]}\n`;
      return head + lines.slice(1).map((l) => `${' '.repeat(at)}${l}\n`).join('');
    };
    let out = this.usage();
    if (this.text.description) out += `\n${this.text.description}\n`;
    if (posItems.length) out += `\npositional arguments:\n${posItems.map(item).join('')}`;
    out += `\noptions:\n${optItems.map(item).join('')}`;
    if (this.text.epilog) out += `\n${this.text.epilog}\n`;
    return out;
  }

  private error(message: string): never {
    throw new ArgExit(2, '', `${this.usage()}${this.prog}: error: ${message}\n`);
  }

  /** What `arg` is: an option (with the value after "="), or null for a positional. Abbreviations as argparse. */
  private optionOf(arg: string): { opt: Opt | null; explicit: string | null; arg: string } | null {
    if (!arg.startsWith('-') || arg === '-') return null;
    const exact = this.opts.find((o) => o.strings.includes(arg));
    if (exact) return { opt: exact, explicit: null, arg };
    if (arg.includes('=')) {
      const [name = '', ...rest] = arg.split('=');
      const o = this.opts.find((x) => x.strings.includes(name));
      if (o) return { opt: o, explicit: rest.join('='), arg: name };
    }
    if (arg.startsWith('--')) {
      const [name = '', ...rest] = arg.split('=');
      const hits = this.opts.flatMap((o) => o.strings.filter((s) => s.startsWith('--') && s.startsWith(name)).map((s) => ({ o, s })));
      if (hits.length > 1) this.error(`ambiguous option: ${name} could match ${hits.map((h) => h.s).join(', ')}`);
      if (hits.length === 1) return { opt: hits[0]!.o, explicit: rest.length ? rest.join('=') : null, arg: hits[0]!.s };
    } else if (arg.length > 2) {
      // -n5: a one-letter option with its value attached
      const o = this.opts.find((x) => x.strings.includes(arg.slice(0, 2)));
      if (o && o.kind !== 'store_true') return { opt: o, explicit: arg.slice(2), arg: arg.slice(0, 2) };
    }
    if (/^-\d+$|^-\d*\.\d+$/.test(arg)) return null; // a negative number, since no option looks like one
    if (arg.includes(' ')) return null;
    return { opt: null, explicit: null, arg };
  }

  /** The values (and the sub-command's); throws ArgExit as argparse exits. */
  parse(argv: string[]): Parsed {
    const out: Parsed = {};
    const extras: string[] = [];
    this.parseInto(argv, out, extras);
    if (extras.length) this.error(`unrecognized arguments: ${extras.join(' ')}`);
    return out;
  }

  private parseInto(argv: string[], out: Parsed, extras: string[]) {
    for (const o of this.opts) if (o.dest !== 'help') out[o.dest] = o.default;
    for (const p of this.pos) out[p.dest] = p.nargs === '?' ? null : null;
    const seen = new Set<string>();
    const pending = [...this.pos];
    let commandSeen = false;
    // Split into options and runs of positionals, as argparse's "O" and "A" pattern.
    const kinds: ('O' | 'A' | '-')[] = [];
    let dashes = false;
    for (const arg of argv) {
      if (dashes) kinds.push('A');
      else if (arg === '--') kinds.push('-'), (dashes = true);
      else kinds.push(this.optionOf(arg) ? 'O' : 'A');
    }
    const value = (dest: string, type: Convert, s: string, flag: string) => {
      if (!type) return s;
      try {
        return convert(type, s);
      } catch {
        this.error(`argument ${flag}: invalid ${type} value: ${repr(s)}`);
      }
    };
    const takePositionals = (run: string[], beforeOption: boolean) => {
      // As many positionals as the run can fill, in order: each takes what its nargs wants, * and + take the rest
      // but what the following ones need at least.
      let i = 0;
      const plan: [Pos, string[]][] = [];
      for (const [n, p] of pending.entries()) {
        const left = run.length - i;
        const need = pending.slice(n + 1).reduce((s, x) => s + (x.nargs === null || x.nargs === '+' ? 1 : 0), 0);
        let take: number;
        if (p.nargs === null) take = left >= 1 ? 1 : -1;
        else if (p.nargs === '?') take = left >= 1 ? 1 : 0;
        else if (p.nargs === '*') take = Math.max(0, left - need);
        else take = left - need >= 1 ? left - need : -1;
        if (take < 0) break;
        plan.push([p, run.slice(i, i + take)]);
        i += take;
      }
      // Python 3.13: positionals that would match nothing right before an option wait for the run after it
      // (`send CHAT --yes text`).
      if (beforeOption) while (plan.length && !plan[plan.length - 1]![1].length) plan.pop();
      for (const [p, vals] of plan) {
        pending.shift();
        seen.add(p.dest);
        if (p.nargs === null || p.nargs === '?') out[p.dest] = vals.length ? value(p.dest, p.type, vals[0]!, p.dest) : null;
        else out[p.dest] = vals.map((v) => String(value(p.dest, p.type, v, p.dest)));
      }
      return i;
    };
    let k = 0;
    while (k < argv.length) {
      if (kinds[k] === '-') {
        k++;
        continue;
      }
      if (kinds[k] === 'A') {
        const run: string[] = [];
        let j = k;
        while (j < argv.length && kinds[j] !== 'O') {
          if (kinds[j] === 'A') run.push(argv[j]!);
          j++;
        }
        if (this.commands.size && !pending.length && !commandSeen) {
          const name = run[0]!;
          const sub = this.commands.get(name);
          if (!sub) this.error(`argument ${this.commandDest}: invalid choice: ${repr(name)} (choose from ${[...this.commands.keys()].join(', ')})`);
          commandSeen = true;
          out[this.commandDest] = name;
          // Everything after the command is the sub-command's (argparse's A... pattern of the subparsers action).
          const rest = argv.slice(argv.indexOf(name, k) + 1);
          sub!.parseInto(rest, out, extras);
          k = argv.length;
          break;
        }
        const used = takePositionals(run, j < argv.length);
        extras.push(...run.slice(used));
        k = j;
        continue;
      }
      const found = this.optionOf(argv[k]!)!;
      if (!found.opt) {
        extras.push(argv[k]!);
        k++;
        continue;
      }
      const o = found.opt;
      if (o.dest === 'help') throw new ArgExit(0, this.help(), '');
      const flag = o.strings.join('/');
      seen.add(o.dest);
      if (o.kind === 'store_true') {
        if (found.explicit !== null) this.error(`argument ${flag}: ignored explicit argument ${repr(found.explicit)}`);
        out[o.dest] = true;
        k++;
        continue;
      }
      let raw: string;
      if (found.explicit !== null) (raw = found.explicit), k++;
      else {
        if (k + 1 >= argv.length || kinds[k + 1] !== 'A') this.error(`argument ${flag}: expected one argument`);
        raw = argv[k + 1]!;
        k += 2;
      }
      const v = value(o.dest, o.type, raw, flag);
      if (o.kind === 'append') out[o.dest] = [...((out[o.dest] as string[] | null) ?? []), String(v)];
      else out[o.dest] = v as Value;
    }
    const missing = [
      ...this.opts.filter((o) => o.required && !seen.has(o.dest)).map((o) => [o.seq, o.strings.join('/')] as const),
      ...pending.filter((p) => p.nargs === null || p.nargs === '+').map((p) => [p.seq, p.dest] as const),
      ...(this.commands.size && !commandSeen ? [[this.commandSeq, this.commandDest] as const] : []),
    ].sort((a, b) => a[0] - b[0]).map(([, name]) => name);
    for (const p of pending) if (p.nargs === '*' && !(p.dest in out && out[p.dest] !== null)) out[p.dest] = [];
    if (missing.length) this.error(`the following arguments are required: ${missing.join(', ')}`);
  }
}
