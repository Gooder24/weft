// The one-time code in a mail, as the Gmail bridge finds it for the corner window (github.com/Gooder24/matrix-gmail,
// internal/codes/find.go, itself the Python bridge's rules): Weft uses it to keep code mails out of the inbox
// (Karchi, 2026-12-14: „všetky kódy sa nebudú zobrazovať v inboxe ak si v labs človek nevyberie“). Keep the two alike:
// tests/mail-code runs the bridge's corpus through this one. Patterns are written as there; `rx` gives `\w` and `\b`
// the Unicode meaning they have in Go's regexp2 and Python.

const W = '\\p{L}\\p{N}_';
/** A pattern in the bridge's spelling, with Unicode word characters and boundaries. */
function rx(src: string, flags = '') {
  let out = '';
  let inClass = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (c === '\\') {
      const n = src[i + 1]!;
      i++;
      if (n === 'w') out += inClass ? W : `[${W}]`;
      else if (n === 'b' && !inClass) out += `(?:(?<=[${W}])(?![${W}])|(?<![${W}])(?=[${W}]))`;
      else out += `\\${n}`;
      continue;
    }
    if (c === '[' && !inClass) inClass = true;
    else if (c === ']' && inClass) inClass = false;
    out += c;
  }
  return new RegExp(out, `${flags}u`);
}
const all = (r: RegExp, s: string) => [...s.matchAll(new RegExp(r.source, r.flags.includes('g') ? r.flags : `${r.flags}g`))];

const keyword = rx('\\bcodes?\\b|\\bpasscode\\b|\\botp\\b|\\bpin\\b|\\b2fa\\b|\\bverif\\w*|\\bone[- ]time\\b'
  + '|\\bk[oó]d\\w*|\\boverova\\w*|\\boveren\\w*|\\bpotvrdzova\\w*|\\bpotvrzova\\w*|\\bjednoraz\\w*|\\bprihlasova\\w*' // i18n-ignore
  + '|\\bověřov\\w*|\\bbest[äa]tigungs\\w*|\\bsicherheitscode\\w*|\\bc[oó]digo\\w*|\\bcodice\\w*', 'i'); // i18n-ignore
// Words that make a "code" something else: shopping, tracking, places.
const notOTP = rx('zľav\\w*|zlav\\w*|sleva\\w*|slev\\w*|discount|coupon|kup[oó]n\\w*|promo\\w*|voucher|gift|darček\\w*|rabatt\\w*|' // i18n-ignore
  + 'tracking|sledovan\\w*|zásielk\\w*|zasielk\\w*|parcel|package|order|objedn\\w*|faktúr\\w*|invoice|' // i18n-ignore
  + 'postal|zip|psč|poštov\\w*|qr|iban|swift|referral|booking|rezerv\\w*|reservation|ticket|letenk\\w*|vstupenk\\w*|' // i18n-ignore
  + 'zákazník\\w*|zakaznik\\w*|customer|klient\\w*|client|transakc\\w*|transaction|platb\\w*|payment|doklad\\w*|' // i18n-ignore
  + 'referen\\w*|variabil\\w*|symbol\\w*|account number|checkout|\\bsave\\b|ušetr\\w*|nákup\\w*|' // i18n-ignore
  + 'deliver\\w*|courier|kuriér\\w*|doruč\\w*|vyzdvihn\\w*|pickup|wi-?fi|wlan', 'i'); // i18n-ignore
// Keywords only a one-time code wears: right before a number they win over notOTP.
const strong = rx('\\bverif\\w*|\\bone[- ]time\\b|\\botp\\b|\\b2fa\\b|\\bpasscode\\b|\\bsecurity code|\\boverova\\w*|\\boveren\\w*'
  + '|\\bpotvrdzova\\w*|\\bpotvrzova\\w*|\\bjednoraz\\w*|\\bověřov\\w*|\\bbezpečnostn\\w* k[oó]d|\\bbest[äa]tigungs\\w*' // i18n-ignore
  + '|\\bsicherheitscode\\w*', 'i');
// A candidate: digits (4–8, or 3+3 split by a space or dash, or a letter prefix like G-123456), or 6–8 capitals and
// digits mixed.
const candidate = rx('(?<![\\w+€$£#./:,-])(?<!\\d )'
  + '(?<code>[A-Z]{1,3}-[0-9]{4,8}|[0-9]{3}[ -][0-9]{3}|[0-9]{4,8}|(?=[A-Z0-9]*[0-9])(?=[A-Z0-9]*[A-Z])[A-Z0-9]{6,8})'
  + '(?![\\w€$£%/:-]|[.,]\\d| \\d| ?(?:€|eur|kč|czk|usd|\\$|%|ks|min|km|kg|m\\b|h\\b))', 'i'); // i18n-ignore
const digit = '[0-9](?=\\s|$)';
// A parcel box's code: the words are any case, the code itself as it stands (the bridge's (?i:…) prefix).
const pickupWords = rx('(?:k[oó]d\\s+pr[eo]\\s+(?:otvorenie|otevření)\\s+schránky|heslo\\s+pr[eo]\\s+(?:vydanie|vydání)\\s+(?:zásielky|zásilky)' // i18n-ignore
  + '|vyzdvihnúť\\s+pomocou\\s+mobilnej\\s+aplikácie\\s+alebo\\s+kódu)\\s*(?:je\\s*)?:?\\s*', 'i'); // i18n-ignore
const pickupCode = rx(`(?<code>${digit}(?:\\s+${digit}){5}(?!\\s+${digit})|(?=[A-Z0-9]*[0-9])[A-Z0-9]{4,8}(?![\\w-]|[./:]\\w))`, 'y');
const labeled = rx('^(?<label>[^\\d\\n]{1,40})\\n[ \\t]*(?<code>[A-Z0-9]{5,8})[ \\t]*$', 'm');
const labelLogin = rx('\\b(?:log[ -]?in|sign[ -]?in|steam guard|prihlas\\w*|přihlaš\\w*)\\b', 'i'); // i18n-ignore
const labelWord = rx('\\b(?:code|k[oó]d|pin|otp|passcode)\\b', 'i'); // i18n-ignore
const labelAuth = rx('\\b(?:log[ -]?in|sign[ -]?in|verif\\w*|security|one[- ]time|2fa|otp|passcode|guard|authenticat\\w*|confirm\\w*'
  + '|prihlas\\w*|přihlaš\\w*|overov\\w*|ověřov\\w*|bezpečnost\\w*|potvrdzov\\w*|potvrzov\\w*|jednoraz\\w*|jednoráz\\w*)\\b', 'i'); // i18n-ignore
// A number right after these is a phone number to call, whatever the mail is about.
const phone = rx('\\bcall\\b|\\bzavolaj\\w*|\\bvolajte\\b|\\bphone\\b|\\btelef\\w*|\\btel\\b|\\bhotline\\b|\\blink[au]\\b|\\bmobil\\w*', 'i');

const scriptStyle = /<(script|style)\b[\s\S]*?<\/\1>/gi;
const blockquote = /<blockquote\b(?:(?!<blockquote\b)[\s\S])*?<\/blockquote>/gi;
const breaks = /<br\s*\/?>|<\/(p|div|tr|td|h\d|li|table)>/gi;
const tags = /<[^>]+>/g;
const quoted = /^\s*>.*$/gm;
const links = /\bhttps?:\/\/\S+|\bwww\.\S+|\S+@\S+\.\w+/g;
const spaces = /[ \t ​]+/g;
const blankLines = /\n\s*\n+/g;
const yearBefore = rx('\\b(pin|code|k[oó]d|passcode)\\s*(is|je|:)?\\s*$', 'i'); // i18n-ignore
const plainCode = /^(?:\d+|\d{3}[ -]\d{3}|[A-Z]{1,3}-\d+)$/;
const plainCode2 = /^(?:\d{3}[ -]\d{3}|[A-Z]{1,3}-\d+)$/;
const alnum68 = /^[A-Za-z0-9]{6,8}$/;
const noVowels = /^[B-DF-HJ-NP-TV-Z]{5,8}$/;
const labelBefore = /^[^\d\n]{0,40}:$/;
const NEAR = 80; // how far before a code its keyword may be (characters)

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const unescape = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
  return ENTITIES[e.toLowerCase()] ?? m;
});
const strip = (s: string, chars = '') => {
  const isOut = (c: string) => (chars ? chars.includes(c) : /\s/u.test(c));
  let a = 0, b = s.length;
  while (a < b && isOut(s[a]!)) a++;
  while (b > a && isOut(s[b - 1]!)) b--;
  return s.slice(a, b);
};
const isDigits = (s: string) => /^\d+$/.test(s);
const isUpper = (s: string) => /\p{Lu}/u.test(s) && !/[\p{Ll}\p{Lt}]/u.test(s);
const onlyDigits = (s: string) => s.replace(/\D/g, '');
const slice = (s: string, a: number, b: number) => { a = Math.max(0, Math.min(a, s.length)); return s.slice(a, Math.max(a, Math.min(b, s.length))); };

/** Mail text without HTML, quoted earlier mail, links and runs of blank space. */
export function plain(text: string) {
  text = text.replace(/\r\n|\r/g, '\n').replace(scriptStyle, ' ');
  for (;;) { const out = text.replace(blockquote, ' '); if (out === text) break; text = out; } // innermost first
  text = unescape(text.replace(breaks, '\n').replace(tags, ' '));
  text = text.replace(quoted, ' ').replace(links, ' ').replace(spaces, ' ');
  return strip(text.replace(blankLines, '\n'));
}
function plausible(code: string, before: string) {
  const digits = onlyDigits(code);
  if (isDigits(code) && code.length === 4) {
    const n = Number(code);
    if (n >= 1900 && n <= 2099 && !yearBefore.test(before)) return false; // a year, unless „PIN is“ or „kód:“ introduces it
  }
  if (digits.length >= 6 && [...digits].every((d) => d === digits[0])) return false; // 000000, a placeholder
  if (!isDigits(code) && !digits) return false;
  if (alnum68.test(code) && !isUpper(code) && !isDigits(code)) return false; // mixed-case words are words
  return true;
}
/** Whether the code at [start, end) stands on its own line (perhaps after a colon), as code mails print it. */
function alone(src: string, start: number, end: number) {
  const ls = src.lastIndexOf('\n', start - 1) + 1;
  const nl = src.indexOf('\n', end);
  const le = nl < 0 ? src.length : nl;
  const rest = strip(src.slice(ls, start) + src.slice(end, le), ' :.-–\t*');
  return rest.length <= 2 || labelBefore.test(strip(src.slice(ls, start)));
}
const bonus = (isAlone: boolean, six: boolean, digits: boolean, inBody: boolean) => (isAlone ? 3 : 0) + (six ? 2 : 0) + (digits ? 1 : 0) + (inBody ? 1 : 0);

/** The one-time code in a mail, or "". */
export function findCode(subject: string, text: string): string {
  subject = plain(subject);
  const body = plain(text).slice(0, 6000);
  const subjectSays = keyword.test(subject) && !notOTP.test(subject);
  let best: { score: number; code: string } | null = null;
  [subject, body].forEach((src, where) => {
    for (const m of all(candidate, src)) {
      const code = m.groups!.code!;
      const start = m.index!, end = start + m[0].length;
      if (!plausible(code, slice(src, start - 20, start))) continue;
      // Letters and digits mixed are mostly order or booking numbers: only one alone on its line counts.
      if (!plainCode.test(code) && !alone(src, start, end)) continue;
      const before = slice(src, start - NEAR, start);
      const after = slice(src, end, end + 40);
      const last40 = slice(before, before.length - 40, before.length);
      const around = `${last40} ${after}`;
      if (phone.test(slice(before, before.length - 25, before.length))) continue;
      const strongs = all(strong, last40);
      let isStrong = strongs.length > 0;
      if (isStrong) { const s = strongs.at(-1)!; isStrong = !notOTP.test(last40.slice(s.index! + s[0].length)); }
      if (notOTP.test(around) && !isStrong) continue;
      const nears = all(keyword, before);
      const follows = nears.length ? null : keyword.exec(slice(after, 0, 30));
      if (!nears.length && !follows && !(subjectSays && where === 1 && alone(src, start, end))) continue;
      if (nears.length && !isStrong) {
        const k = nears.at(-1)!.index!;
        if (notOTP.test(before.slice(k >= 20 ? k - 20 : 0))) continue;
      }
      const distance = nears.length ? before.length - (nears.at(-1)!.index! + nears.at(-1)![0].length) : 30;
      const score = bonus(alone(src, start, end), onlyDigits(code).length === 6, isDigits(code) || plainCode2.test(code), where === 1) - distance / 40;
      if (!best || score > best.score) best = { score, code };
    }
  });
  for (const m of all(labeled, body)) {
    const label = strip(m.groups!.label!, ' :\t');
    const code = m.groups!.code!;
    if (!labelWord.test(label) || !labelAuth.test(label) || label.split(/\s+/u).filter(Boolean).length > 4 || notOTP.test(label)) continue;
    if (!plausible(code, '') && !(labelLogin.test(label) && noVowels.test(code))) continue;
    if (isDigits(code) || (best && (best as { score: number }).score >= 4)) continue; // digits are the candidates' own; a better one already won
    best = { score: 4, code };
  }
  if (!best) {
    for (const m of all(pickupWords, body)) {
      pickupCode.lastIndex = m.index! + m[0].length;
      const c = pickupCode.exec(body);
      if (c) return c.groups!.code!.replace(/\s/g, '');
    }
    return '';
  }
  return (best as { code: string }).code;
}
