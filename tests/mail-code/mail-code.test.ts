// app/src/mail-code.ts against the Gmail bridge's own corpus (matrix-gmail internal/codes/testdata/corpus.json,
// made-up mails): what the corner window calls a code, Weft keeps out of the inbox; nothing else.
import { expect, test } from 'bun:test';
import { findCode } from '../../app/src/mail-code.ts';
import corpus from './corpus.json';

const { hit, miss } = corpus as { hit: [string, string, string][]; miss: [string, string][] };

test.each(hit)('code: %s', (subject, body, code) => { expect(findCode(subject, body)).toBe(code); });
test.each(miss)('no code: %s', (subject, body) => { expect(findCode(subject, body)).toBe(''); });
test("the pretend server's mails: a newsletter numbered „Kód #412“ and a parcel box code are no one-time codes", () => {
  expect(findCode('Kód #412: Rust na mikrokontroléroch', 'Tento týždeň: Rust na mikrokontroléroch.')).toBe('');
  expect(findCode('Zásielka je pripravená na vyzdvihnutie', 'Vaša zásielka čaká v boxe Námestie 3, kód 4821, do piatka.')).toBe('');
  expect(findCode('Tvoj overovací kód', 'Tvoj overovací kód je 482913. Platí 10 minút.')).toBe('482913');
});
