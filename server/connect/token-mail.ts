// Mails that only carried a sign-in token (a one-time code, a sign-in link): worth nothing an hour later, so the host
// moves them to Trash (Karchi, 2026-12-22: „tie tokeny sa musia vymazávať“), and never forwards one (forward.ts).
// Stricter than app/src/mail-code.ts, which only decides what the inbox shows: that one also finds a parcel's pick-up
// code, an eSIM's activation code, a meeting's passcode or a card's PIN, all of which Karchi still needs. So here the
// subject itself must speak of signing in or verifying, and nothing in it may speak of anything else. When in doubt
// the mail stays.
import { findCode } from '../../app/src/mail-code.ts';
import { flatten } from './mail.ts';

/** How long a token's mail stays in the mailbox. */
export const TOKEN_KEEP = 60 * 60_000;

// Subjects are compared without accents, in lower case.
const bare = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const SIGN_IN = new RegExp([
  '\\bverification (?:code|pin)', '\\bverif(?:y|ication)\\b', '\\bone[- ]time\\b', '\\botp\\b', '\\bpasscode\\b', '\\b(?:log|sign)[ -]?in\\b', '\\bsign[ -]?up\\b',
  '\\b(?:login|security|access|launch|confirmation) code\\b', '\\bpassword (?:recovery|assistance)\\b', '\\breset password\\b', '\\bhere.s your pin\\b',
  '\\b(?:beeper|express) code\\b', '\\baccess from new\\b', '\\bconfirm your (?:account|e-?mail)\\b',
  '\\b(?:overovac|prihlasovac|bezpecnostn|potvrdzovac|potvrzovac|jednorazov)\\w*(?: \\w+)? kod', '\\bkod na obnovenie uctu', '\\bprihlas(?:te|it) sa\\b', '\\bprihlaste se\\b',
  '\\boverovaci kod\\b', '\\bpristup z noveho\\b', '\\boverenie e-?mail',
].join('|'));
const OTHER = new RegExp([
  '^\\s*(?:re|fw|fwd|odp|preposlane)\\s*:', '\\bzasielk', '\\bparcel\\b', '\\bpackage\\b', '\\border\\b', '\\bobjednav', '\\bvyzdvih', '\\bvydaj', '\\bpick[ -]?up\\b', '\\brezerv', '\\breserv', '\\bbooking\\b',
  '\\besim\\b', '\\baktivacn', '\\bactivat', '\\bkart[ea]\\b', '\\bcard\\b', '\\byour id\\b', '\\bid check\\b', '\\bidentity\\b', '\\binvitation\\b', '\\bpozvank', '\\breminder\\b', '\\bwebinar\\b', '\\bmeeting\\b',
  '\\bstretnuti', '\\bregistraci', '\\bprofile\\b', '\\binvoice\\b', '\\bfaktur', '\\bzmluv', '\\bcontract\\b', '\\bcomplete your verification\\b',
].join('|'));
/** A sign-in link instead of a code (Claude's „secure link“). */
const LINK = /\b(?:secure|magic|sign[ -]?in|log[ -]?in)[ -]link\b|\bprihlasovac\w* odkaz/;

/** Whether the mail (as the archive keeps it: the subject on its first line) only carried a sign-in token. */
export function isToken(body: string, files = false) {
  if (files) return false;
  const subject = bare(flatten(body.slice(0, 1000)).subject);
  if (OTHER.test(subject)) return false;
  if (LINK.test(subject)) return true;
  if (!SIGN_IN.test(subject)) return false;
  const nl = body.indexOf('\n');
  return !!findCode(nl < 0 ? body : body.slice(0, nl), body.slice(0, 8000));
}
