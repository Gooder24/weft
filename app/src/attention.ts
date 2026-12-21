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

const HOUR = 3600000;
export function replyWindow(sent: number, read: number | undefined, now: number) {
  if (!read || read < sent || read > now) return null;
  const from = read + 2 * HOUR, until = sent + 7 * 24 * HOUR;
  return from < until && now < until ? { due: now >= from, next: now < from ? from : until } : null;
}
