// html.unescape of Python 3.13: the HTML5 named references (also those without ";"), numeric ones with the
// replacements of the HTML5 spec. Shared by the feed and weft.
import HTML5 from './html5.json' with { type: 'json' };

const { html5, invalidCharrefs, invalidCodepoints } = HTML5 as { html5: Record<string, string>; invalidCharrefs: Record<string, string>; invalidCodepoints: number[] };
const INVALID = new Set(invalidCodepoints);
const CHARREF = /&(#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[^\t\n\f <&#;]{1,32};?)/gu;

/** html.unescape. */
export function unescape(s: string) {
  if (!s.includes('&')) return s;
  return s.replace(CHARREF, (_, ref: string) => {
    if (ref[0] === '#') {
      const hex = ref[1] === 'x' || ref[1] === 'X';
      const digits = ref.slice(hex ? 2 : 1).replace(/;$/, '');
      const num = hex ? parseInt(digits, 16) : Number(digits);
      if (Object.hasOwn(invalidCharrefs, String(num))) return invalidCharrefs[String(num)]!;
      if ((num >= 0xd800 && num <= 0xdfff) || num > 0x10ffff) return '�';
      if (INVALID.has(num)) return '';
      return String.fromCodePoint(num);
    }
    if (Object.hasOwn(html5, ref)) return html5[ref]!;
    const chars = [...ref];
    for (let x = chars.length - 1; x > 1; x--) {
      const name = chars.slice(0, x).join('');
      if (Object.hasOwn(html5, name)) return html5[name]! + chars.slice(x).join('');
    }
    return `&${ref}`;
  });
}
