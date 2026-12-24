// A feed's XML as elements with their namespace-free tag, attributes ("{uri}name" when namespaced) and `text` (the
// character data before the first child), read by the system's libexpat. Entities nobody declared are refused.
//
//   const root = parseXml(bytes);           // throws XmlError
//   root.tag, root.attrib.href, findtext(root, 'channel/title'), findall(root, 'item')
import { CString, dlopen, FFIType, JSCallback, read, toArrayBuffer, type Pointer } from 'bun:ffi';

export type El = { tag: string; attrib: Record<string, string>; text: string | null; children: El[] };
export class XmlError extends Error {
  override name = 'ParseError';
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

// An encoding expat does not know itself: what each byte is, -1 for one that is no character (so only one-byte ones).
const onEncoding = new JSCallback(
  (_data: Pointer, name: Pointer, info: Pointer) => {
    let decoder: TextDecoder;
    try {
      decoder = new TextDecoder(new CString(name).toString() as Bun.Encoding);
    } catch {
      return 0;
    }
    const map = new Int32Array(toArrayBuffer(info, 0, 256 * 4));
    for (let i = 0; i < 256; i++) {
      const c = decoder.decode(Uint8Array.of(i));
      map[i] = c === '\ufffd' || c === '' ? -1 : c.codePointAt(0)!;
    }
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
