// Which account a new mail goes from (app/src/mail-account.ts).
import { expect, test } from 'bun:test';
import { accountFor, choseAccount, oneAddress } from '../../app/src/mail-account.ts';

const HOME = { key: 'gmail:ja@example.com', name: 'ja@example.com' }, WORK = { key: 'outlook:1', name: 'Ja@firma.example' };
const ALL = [HOME, WORK];

test('a colleague gets the mail from the company account, others from the first one', () => {
  expect(accountFor(ALL, 'uctaren@Firma.example', undefined)).toBe(WORK);
  expect(accountFor(ALL, 'Účtovníčka <uctaren@firma.example>, x@inde.example', undefined)).toBe(WORK);
  expect(accountFor(ALL, 'niekto@inde.example', undefined)).toBe(HOME);
  expect(accountFor(ALL, 'niekto@nie-firma.example', undefined)).toBe(HOME);
  expect(accountFor(ALL, '', undefined)).toBe(HOME);
  expect(accountFor([], 'uctaren@firma.example', undefined)).toBeNull();
});

test('the account he last wrote to that address from wins, while it is connected', () => {
  const chosen = choseAccount(choseAccount(undefined, 'Zakaznik@inde.example', WORK.key, 1), 'uctaren@firma.example', HOME.key, 2);
  expect(accountFor(ALL, 'zakaznik@inde.example', chosen)).toBe(WORK);
  expect(accountFor(ALL, 'uctaren@firma.example', chosen)).toBe(HOME);
  expect(accountFor([HOME], 'zakaznik@inde.example', chosen)).toBe(HOME);
  expect(accountFor(ALL, 'zakaznik@inde.example', { 'zakaznik@inde.example': null })).toBe(HOME);
});

test('only the newest 500 addresses are kept', () => {
  let chosen: unknown;
  for (let i = 0; i < 510; i++) chosen = choseAccount(chosen, `a${i}@inde.example`, WORK.key, i);
  expect(Object.keys(chosen as object).length).toBe(500);
  expect(accountFor(ALL, 'a509@inde.example', chosen)).toBe(WORK);
  expect(accountFor(ALL, 'a0@inde.example', chosen)).toBe(HOME);
});

test('only a whole address offers a mail', () => {
  expect(oneAddress(' uctaren@firma.example ')).toBe('uctaren@firma.example');
  for (const t of ['uctaren', 'uctaren@', 'uctaren@firma', '@name:server.example x', 'a@b.c']) expect(oneAddress(t)).toBe('');
});
