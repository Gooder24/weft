// A feed's XML as Python's xml.etree.ElementTree gave it to feed.py: elements with their namespace-free tag, attributes
// and `text` (the character data before the first child), refusing what expat refuses (undefined entities, a bare &,
// unbound prefixes, characters XML does not allow, two roots). fast-xml-parser reads the structure.
//
//   const root = parseXml(bytes);           // throws XmlError
//   root.tag, root.attrib.href, findtext(root, 'channel/title'), findall(root, 'item')
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import CHARSETS from './charsets.json' with { type: 'json' };

export type El = { tag: string; attrib: Record<string, string>; text: string | null; children: El[] };
export class XmlError extends Error {
  override name = 'ParseError';
}

const parser = new XMLParser({
  preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: '', removeNSPrefix: false, parseTagValue: false,
  parseAttributeValue: false, trimValues: false, processEntities: false, ignoreDeclaration: true, ignorePiTags: true,
  commentPropName: '#comment', cdataPropName: '#cdata', allowBooleanAttributes: false,
});

const PREDEFINED: Record<string, string> = { lt: '<', gt: '>', amp: '&', apos: "'", quot: '"' };
const allowed = (c: number) => c === 0x9 || c === 0xa || c === 0xd || (c >= 0x20 && c <= 0xd7ff) || (c >= 0xe000 && c <= 0xfffd) || (c >= 0x10000 && c <= 0x10ffff);

/** Character and entity references as expat reads them: the five predefined ones and numbers of allowed characters. */
function references(s: string) {
  return s.replace(/&([^;&]*);?/g, (all, name: string) => {
    if (!all.endsWith(';')) throw new XmlError('not well-formed (invalid token)');
    const num = /^#x([0-9a-fA-F]+)$/.exec(name) ?? /^#([0-9]+)$/.exec(name);
    if (num) {
      const c = parseInt(num[1]!, name[1] === 'x' ? 16 : 10);
      if (!allowed(c)) throw new XmlError('reference to invalid character number');
      return String.fromCodePoint(c);
    }
    if (Object.hasOwn(PREDEFINED, name)) return PREDEFINED[name]!;
    if (/^[A-Za-z_:][\w.:-]*$/.test(name)) throw new XmlError('undefined entity');
    throw new XmlError('not well-formed (invalid token)');
  });
}

type Node = Record<string, unknown>;
type Scope = Map<string, string>;
const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const QNAME = /^[^:]+(?::[^:]+)?$/;
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';

/** What expat's addBinding refuses in a namespace declaration (ElementTree's parser never allows XML 1.1 undeclaring). */
function bind(prefix: string, uri: string) {
  if (!uri && prefix) throw new XmlError('must not undeclare prefix');
  if (prefix === 'xmlns') throw new XmlError('reserved prefix (xmlns) must not be declared or undeclared');
  // ElementTree's parser separates namespace and name with "}", so expat refuses a namespace containing one.
  if (uri.includes('}')) throw new XmlError('syntax error');
  if (prefix === 'xml' && uri !== XML_NS) throw new XmlError('reserved prefix (xml) must not be undeclared or bound to another namespace name');
  if ((prefix !== 'xml' && uri === XML_NS) || uri === XMLNS_NS) throw new XmlError('prefix must not be bound to one of the reserved namespace names');
}

function element(node: Node, scope: Scope): El {
  const name = Object.keys(node).find((k) => k !== ':@')!;
  const raw = (node[':@'] ?? {}) as Record<string, string>;
  // With namespaces on, expat's names are QNames: at most one colon, with something on both sides.
  for (const qname of [name, ...Object.keys(raw)]) if (!QNAME.test(qname)) throw new XmlError('not well-formed (invalid token)');
  const inner = new Map(scope);
  const attrs: [string, string][] = [];
  for (const [k, v] of Object.entries(raw)) {
    if (v.includes('<')) throw new XmlError('not well-formed (invalid token)');
    // End-of-line handling, then tabs and newlines in an attribute become spaces (before references: &#10; stays).
    const value = references(v.replace(/[\t\n]/g, ' '));
    if (k === 'xmlns' || k.startsWith('xmlns:')) {
      const prefix = k === 'xmlns' ? '' : k.slice(6);
      bind(prefix, value);
      inner.set(prefix, value);
    } else attrs.push([k, value]);
  }
  const local = (qname: string, attribute: boolean) => {
    const at = qname.indexOf(':');
    if (at < 0) return attribute || !inner.get('') ? qname : `{${inner.get('')}}${qname}`;
    const prefix = qname.slice(0, at);
    if (prefix === 'xml') return `{http://www.w3.org/XML/1998/namespace}${qname.slice(at + 1)}`;
    const uri = inner.get(prefix);
    if (!uri) throw new XmlError('unbound prefix');
    return `{${uri}}${qname.slice(at + 1)}`;
  };
  const attrib: Record<string, string> = {};
  for (const [k, v] of attrs) {
    const key = local(k, true);
    // Two prefixes of one namespace name the same attribute (unprefixed ones are told apart by the validator).
    if (Object.hasOwn(attrib, key)) throw new XmlError('duplicate attribute');
    Object.defineProperty(attrib, key, { value: v, enumerable: true, writable: true, configurable: true });
  }
  // feed.py strips the namespace of every tag (rsplit('}')); attribute names keep theirs. The prefix must be bound.
  local(name, false);
  const tag = name.includes(':') ? name.slice(name.indexOf(':') + 1) : name;
  const children: El[] = [];
  let text: string | null = null;
  for (const child of node[name] as Node[]) {
    if ('#text' in child) {
      // Text after a child (ElementTree's tail) is dropped, but expat reads its references all the same.
      const t = String(child['#text']);
      if (t.includes(']]>')) throw new XmlError('not well-formed (invalid token)');
      const read = references(t);
      if (!children.length) text = (text ?? '') + read;
    } else if ('#cdata' in child) {
      if (!children.length) text = (text ?? '') + (child['#cdata'] as Node[]).map((c) => String(c['#text'] ?? '')).join('');
    } else if (!('#comment' in child)) children.push(element(child, inner));
  }
  return { tag, attrib, text, children };
}

const { aliases, high } = CHARSETS as { aliases: Record<string, string>; high: Record<string, string> };
const NATIVE = new Map([['utf-8', 'utf-8'], ['utf-16', 'utf-16'], ['utf-16le', 'utf-16'], ['utf-16be', 'utf-16'], ['iso-8859-1', 'latin1'], ['us-ascii', 'ascii']]);

/** Python's LookupError and ValueError, raised by pyexpat's handler of an encoding expat does not know itself. */
class NamedError extends Error {
  constructor(override readonly name: string, message: string) {
    super(message);
  }
}

/** codecs.lookup's name: lower case, runs of other characters than letters, digits and dots one "_". */
const normalize = (name: string) => name.toLowerCase().replace(/[^a-z0-9.]+/g, '_').replace(/^_+|_+$/g, '');

/** The upper half of a one-byte codec Python knows by this name (U+FFFD: a byte it does not decode). */
function codecTable(name: string) {
  const norm = normalize(name);
  const codec = aliases[norm] ?? aliases[norm.replace(/\./g, '_')];
  if (codec === undefined) throw new NamedError('LookupError', `unknown encoding: ${name}`);
  if (codec === 'multi') throw new NamedError('ValueError', 'multi-byte encodings are not supported');
  if (codec === 'unknown') throw new XmlError('unknown encoding');
  return high[codec]!;
}

/** The encoding an XML declaration names; expat refuses a malformed declaration before it looks the name up. */
function declaredEncoding(text: string) {
  if (!new RegExp(`^<\\?xml${S}`).test(text)) return undefined;
  const m = DECL.exec(text);
  if (!m) throw new XmlError('XML declaration not well-formed');
  return m[3]?.slice(1, -1);
}

/** The document's text the way expat (as pyexpat sets it up) reads its bytes: a BOM or UTF-16's "<" pattern, else the
 *  declared encoding; UTF-8, UTF-16, ISO-8859-1 and US-ASCII are expat's own, any other goes through Python's codec,
 *  which must be one byte per character (else ValueError) and known (else LookupError). */
function decodeDocument(data: Uint8Array) {
  const bom8 = data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf;
  let wide: 'utf-16le' | 'utf-16be' | null = null;
  let skip = 0;
  if (data[0] === 0xfe && data[1] === 0xff) [wide, skip] = ['utf-16be', 2];
  else if (data[0] === 0xff && data[1] === 0xfe) [wide, skip] = ['utf-16le', 2];
  else if (data[0] === 0x3c && data[1] === 0x00) wide = 'utf-16le';
  else if (data[0] === 0x00 && data[1] === 0x3c) wide = 'utf-16be';
  if (wide) {
    let text: string;
    try {
      text = new TextDecoder(wide, { fatal: true, ignoreBOM: true }).decode(data.subarray(skip));
    } catch {
      throw new XmlError('not well-formed (invalid token)');
    }
    const declared = declaredEncoding(text)?.toLowerCase();
    if (declared && NATIVE.get(declared) !== 'utf-16') {
      if (!NATIVE.has(declared)) codecTable(declared); // Python's LookupError or ValueError first
      throw new XmlError('encoding specified in XML declaration is incorrect');
    }
    return text;
  }
  const body = bom8 ? data.subarray(3) : data;
  const head = Buffer.from(body.subarray(0, 300)).toString('latin1');
  const name = declaredEncoding(head);
  const native = name === undefined ? 'utf-8' : NATIVE.get(name.toLowerCase());
  if (native === 'utf-16') throw new XmlError('encoding specified in XML declaration is incorrect');
  if (native === 'utf-8') {
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body);
    } catch {
      throw new XmlError('not well-formed (invalid token)');
    }
  }
  if (native === 'latin1') return Buffer.from(body).toString('latin1');
  const chars = [...(native === 'ascii' ? '\ufffd'.repeat(128) : codecTable(name!))];
  let out = '';
  for (const b of body) {
    if (b < 0x80) out += String.fromCharCode(b);
    else {
      const ch = chars[b - 0x80]!;
      if (ch === '�') throw new XmlError('not well-formed (invalid token)');
      out += ch;
    }
  }
  return out;
}

const S = '[ \\t\\r\\n]';
const DECL = new RegExp(`^<\\?xml${S}+version${S}*=${S}*("1\\.[0-9]+"|'1\\.[0-9]+')(${S}+encoding${S}*=${S}*("[A-Za-z][A-Za-z0-9._-]*"|'[A-Za-z][A-Za-z0-9._-]*'))?(${S}+standalone${S}*=${S}*("(yes|no)"|'(yes|no)'))?${S}*\\?>`);
const PI = /^<\?([A-Za-z_:À-￿][\w.:·À-￿-]*)(?:[ \t\r\n][\s\S]*?)?\?>/;

/** What expat checks that fast-xml-parser lets through: the XML declaration only first and well-formed, processing
 *  instructions with a name and no reserved one (xml in any case), and only markup and white space around the root. */
function checkMarkup(text: string) {
  for (let i = text.indexOf('<'); i >= 0; i = text.indexOf('<', i + 1)) {
    if (text.startsWith('<!--', i)) {
      const end = text.indexOf('-->', i + 4);
      if (end < 0) return;
      i = end;
    } else if (text.startsWith('<![CDATA[', i)) {
      const end = text.indexOf(']]>', i + 9);
      if (end < 0) return;
      i = end;
    } else if (text.startsWith('<?', i)) {
      const m = PI.exec(text.slice(i));
      if (!m) throw new XmlError('not well-formed (invalid token)');
      const target = m[1]!;
      if (target === 'xml') {
        if (i !== 0) throw new XmlError('XML or text declaration not at start of entity');
        if (!DECL.test(text)) throw new XmlError('XML declaration not well-formed');
      } else if (target.toLowerCase() === 'xml') throw new XmlError('not well-formed (invalid token)');
      i += m[0].length - 1;
    }
  }
  if (!/^(?:[ \t\r\n]|<!--[\s\S]*?-->|<\?[\s\S]*?\?>)*</.test(text)) throw new XmlError('not well-formed (invalid token)');
}

/** The document's root element, from its bytes (decodeDocument). */
export function parseXml(data: Uint8Array): El {
  let text = decodeDocument(data).replace(/\r\n?/g, '\n');
  for (const ch of text) if (!allowed(ch.codePointAt(0)!)) throw new XmlError('not well-formed (invalid token)');
  checkMarkup(text);
  const valid = XMLValidator.validate(text);
  if (valid !== true) throw new XmlError(/is repeated/.test(valid.err.msg) ? 'duplicate attribute' : 'not well-formed (invalid token)');
  let top: Node[];
  try {
    top = parser.parse(text) as Node[];
  } catch {
    throw new XmlError('not well-formed (invalid token)');
  }
  const roots = top.filter((n) => !('#text' in n) && !('#comment' in n));
  if (top.some((n) => '#text' in n && /[^ \t\n\r]/.test(String(n['#text']))) || roots.length !== 1) throw new XmlError(roots.length ? 'junk after document element' : 'no element found');
  return element(roots[0]!, new Map());
}

/** ElementTree's findall for a path of plain tags ("item", "group/description"). */
export function findall(el: El, path: string): El[] {
  let found = [el];
  for (const step of path.split('/')) found = found.flatMap((e) => e.children.filter((c) => c.tag === step));
  return found;
}

export const find = (el: El, path: string): El | null => findall(el, path)[0] ?? null;

/** ElementTree's findtext: the first match's text ('' when it has none), null when nothing matches. */
export function findtext(el: El, path: string): string | null {
  const e = find(el, path);
  return e ? (e.text ?? '') : null;
}
