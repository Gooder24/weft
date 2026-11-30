// A feed's XML as Python's xml.etree.ElementTree gave it to feed.py: elements with their namespace-free tag, attributes
// ("{uri}name" when namespaced) and `text` (the character data before the first child). It is read by the very library
// Python's pyexpat uses, the system's libexpat (Debian's python3.13 links /lib/x86_64-linux-gnu/libexpat.so.1), set up
// as ElementTree sets it up: namespaces with "}" as separator, a default handler that refuses entities nobody declared,
// and pyexpat's handler for encodings expat does not know itself (Python's one-byte codecs, from charsets.json).
// So what it accepts, refuses and builds is expat's own, message included (without ElementTree's ": line …").
//
//   const root = parseXml(bytes);           // throws XmlError (ElementTree's ParseError), LookupError or ValueError
//   root.tag, root.attrib.href, findtext(root, 'channel/title'), findall(root, 'item')
import { CString, dlopen, FFIType, JSCallback, read, toArrayBuffer, type Pointer } from 'bun:ffi';
import CHARSETS from './charsets.json' with { type: 'json' };

export type El = { tag: string; attrib: Record<string, string>; text: string | null; children: El[] };
export class XmlError extends Error {
  override name = 'ParseError';
}

/** Python's LookupError and ValueError, raised by pyexpat's handler of an encoding expat does not know itself. */
class NamedError extends Error {
  constructor(override readonly name: string, message: string) {
    super(message);
  }
}

const expat = dlopen('libexpat.so.1', {
  XML_ParserCreateNS: { args: [FFIType.ptr, FFIType.u8], returns: FFIType.ptr },
  XML_ParserFree: { args: [FFIType.ptr], returns: FFIType.void },
  XML_SetElementHandler: { args: [FFIType.ptr, FFIType.function, FFIType.function], returns: FFIType.void },
  XML_SetCharacterDataHandler: { args: [FFIType.ptr, FFIType.function], returns: FFIType.void },
  XML_SetDefaultHandlerExpand: { args: [FFIType.ptr, FFIType.function], returns: FFIType.void },
  XML_SetUnknownEncodingHandler: { args: [FFIType.ptr, FFIType.function, FFIType.ptr], returns: FFIType.void },
  XML_Parse: { args: [FFIType.ptr, FFIType.ptr, FFIType.i32, FFIType.i32], returns: FFIType.i32 },
  XML_GetErrorCode: { args: [FFIType.ptr], returns: FFIType.i32 },
  XML_ErrorString: { args: [FFIType.i32], returns: FFIType.cstring },
}).symbols;

const utf8 = (p: Pointer | null, length: number) => (p && length ? Buffer.from(toArrayBuffer(p, 0, length)).toString('utf8') : '');
/** "uri}name" (expat's name with a namespace) as ElementTree writes it: "{uri}name". */
const universal = (name: string) => (name.includes('}') ? `{${name}` : name);

// One parse at a time (it is synchronous), so the handlers share this state.
type State = { stack: El[]; root: El | null; afterChild: boolean[]; error: Error | null };
const fresh = (): State => ({ stack: [], root: null, afterChild: [], error: null });
let state = fresh();

const onStart = new JSCallback(
  (_user: Pointer, name: Pointer, atts: Pointer) => {
    if (state.error) return;
    const attrib: Record<string, string> = {};
    for (let i = 0; ; i += 2) {
      const key = read.ptr(atts, i * 8) as Pointer | 0;
      if (!key) break;
      // An object's own data property, so a name like __proto__ is a plain key as in a Python dict.
      const value = new CString(read.ptr(atts, (i + 1) * 8) as Pointer).toString();
      Object.defineProperty(attrib, universal(new CString(key).toString()), { value, enumerable: true, writable: true, configurable: true });
    }
    const full = universal(new CString(name).toString());
    // feed.py strips the namespace of every tag (rsplit('}')); attribute names keep theirs.
    const el: El = { tag: full.slice(full.lastIndexOf('}') + 1), attrib, text: null, children: [] };
    const parent = state.stack.at(-1);
    if (parent) {
      parent.children.push(el);
      state.afterChild[state.afterChild.length - 1] = true;
    } else state.root = el;
    state.stack.push(el);
    state.afterChild.push(false);
  },
  { args: [FFIType.ptr, FFIType.ptr, FFIType.ptr], returns: FFIType.void },
);

const onEnd = new JSCallback(
  () => {
    if (state.error) return;
    state.stack.pop();
    state.afterChild.pop();
  },
  { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.void },
);

// Text before an element's first child is its text; after one, ElementTree keeps it as that child's tail (unused).
const onData = new JSCallback(
  (_user: Pointer, s: Pointer, length: number) => {
    if (state.error) return;
    const el = state.stack.at(-1);
    if (el && !state.afterChild.at(-1)) el.text = (el.text ?? '') + utf8(s, length);
  },
  { args: [FFIType.ptr, FFIType.ptr, FFIType.i32], returns: FFIType.void },
);

// ElementTree's expat_default_handler: an entity reference expat passes on (a DTD left it open) is refused, since
// ElementTree declares none of its own; it reports the first error, not the last.
const onDefault = new JSCallback(
  (_user: Pointer, s: Pointer, length: number) => {
    if (state.error || length < 2) return;
    const text = utf8(s, length);
    if (text[0] === '&') state.error = new XmlError('undefined entity ' + utf8(s, Math.min(length, 100)));
  },
  { args: [FFIType.ptr, FFIType.ptr, FFIType.i32], returns: FFIType.void },
);

const charsets: { aliases: Record<string, string>; modules: Record<string, number | string[]>; maps: string[] } = CHARSETS;
const own = <T>(table: Record<string, T>, key: string): T | undefined => (Object.hasOwn(table, key) ? table[key] : undefined);

/** The codec lookup's name (encodings.normalize_encoding): lower case, runs of other characters than letters, digits
 * and dots one "_" (expat lets only ASCII letters, digits, ".", "_" and "-" into an encoding name). */
const normalize = (name: string) => name.toLowerCase().replace(/[^a-z0-9.]+/g, '_').replace(/^_+|_+$/g, '');

/** encodings.search_function: the alias of the name (or of it with "." as "_"), then the name itself; a name with a
 * dot is never a module. */
function codec(declared: string): number | string[] {
  const norm = normalize(declared);
  const alias = own(charsets.aliases, norm) || own(charsets.aliases, norm.replace(/\./g, '_'));
  for (const name of alias ? [alias, norm] : [norm]) {
    if (!name || name.includes('.')) continue;
    const found = own(charsets.modules, name);
    if (found !== undefined) return found;
  }
  return ['LookupError', 'unknown encoding: {name}'];
}

// pyexpat's PyUnknownEncodingHandler: Python decodes bytes 0–255 with "replace"; a result of another length is
// ValueError, an unknown or non-text codec LookupError; U+FFFD marks a byte that is no character. Expat itself then
// refuses a table that moves ASCII's markup characters ("unknown encoding").
const onEncoding = new JSCallback(
  (_data: Pointer, name: Pointer, info: Pointer) => {
    const declared = new CString(name).toString();
    const found = codec(declared);
    if (Array.isArray(found)) {
      const [kind = 'LookupError', message = ''] = found;
      state.error ??= new NamedError(kind === 'UnicodeError' ? 'ValueError' : kind, message.replace('{name}', declared));
      return 0;
    }
    const chars = [...charsets.maps[found]!];
    const map = new Int32Array(toArrayBuffer(info, 0, 256 * 4));
    for (let i = 0; i < 256; i++) map[i] = chars[i] === '�' ? -1 : chars[i]!.codePointAt(0)!;
    // data, convert and release stay NULL: every byte is one character.
    new BigUint64Array(toArrayBuffer(info, 256 * 4, 24)).fill(0n);
    return 1;
  },
  { args: [FFIType.ptr, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
);

/** The document's root element, as ElementTree.fromstring(bytes) builds it (a feed, then the closing empty one). */
export function parseXml(data: Uint8Array): El {
  const parser = expat.XML_ParserCreateNS(null, '}'.charCodeAt(0));
  if (!parser) throw new Error('libexpat: no parser');
  state = fresh();
  try {
    expat.XML_SetElementHandler(parser, onStart.ptr, onEnd.ptr);
    expat.XML_SetCharacterDataHandler(parser, onData.ptr);
    expat.XML_SetDefaultHandlerExpand(parser, onDefault.ptr);
    expat.XML_SetUnknownEncodingHandler(parser, onEncoding.ptr, null);
    const buffer = Buffer.from(data);
    let ok = expat.XML_Parse(parser, buffer.length ? buffer : null, buffer.length, 0);
    if (ok && !state.error) ok = expat.XML_Parse(parser, null, 0, 1);
    if (state.error) throw state.error;
    if (!ok) throw new XmlError(String(expat.XML_ErrorString(expat.XML_GetErrorCode(parser))));
    return state.root!;
  } finally {
    expat.XML_ParserFree(parser);
    state = fresh();
  }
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
