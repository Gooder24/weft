import { plain } from './words.ts';

export type Importance = 'high' | 'normal' | 'low';
export type Estimate = { level: Importance; reason: 'urgent' | 'deadline' | 'ack' | 'other' };

// The classifier has no UI or storage dependencies. A new estimator can replace it
// without changing explicit choices or putting the text in account data.
const words = (body: string) => plain(body.replace(/https?:\/\/\S+/gi, ' ')).trim();
export function asksForReply(body: string) {
  const text = words(body);
  return /[\p{L}\p{N}]/u.test(text) && (/\?/.test(text) ||
    /\b(posli(te)?|daj(te)? (mi )?vediet|potvrd(te)?|napis(te)? mi|ozvi(te)? sa|prosim (ta )?o|please (send|confirm|reply)|let me know)\b/.test(text));
}

export function estimateImportance(body: string): Estimate {
  const text = words(body);
  if (/\b(suri to|ponahla to|urgent(ne|ny|na|ly)?|asap|naliehave|dolezite|surne)\b/.test(text)
    && !/\b(nie je|nie su|not) (to )?(urgent\w*|dolezite|naliehave)\b/.test(text)) return { level: 'high', reason: 'urgent' };
  if (asksForReply(body) && /\b(dnes|zajtra|do (pondelka|utorka|stredy|stvrtka|piatka|soboty|nedele|\d+)|today|tomorrow|by \d+)\b/.test(text))
    return { level: 'high', reason: 'deadline' };
  if (/^(ok(ay)?|jasne|dik(y)?|dakujem|vdaka|thanks|thank you|super)[!.\s]*$/.test(text)) return { level: 'low', reason: 'ack' };
  return { level: 'normal', reason: 'other' };
}

/** A bare „ok“, a thanks or only emoji: nobody waits for an answer to that. „??“ does ask. */
export const needsNoReply = (body: string) => estimateImportance(body).reason === 'ack' || !/[\p{L}\p{N}?]/u.test(words(body));

const DAY = 86400000;
/** How many days a read question waits before it is suggested, until another number is picked in Labs. */
export const REPLY_DAYS = 7;
/** When a question read at `read` is suggested: `days` later, until it is 30 days old. */
export function replyWindow(sent: number, read: number | undefined, now: number, days = REPLY_DAYS) {
  if (!read || read < sent || read > now) return null;
  const from = read + days * DAY, until = sent + 30 * DAY;
  return from < until && now < until ? { due: now >= from, next: now < from ? from : until } : null;
}
