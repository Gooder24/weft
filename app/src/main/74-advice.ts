import { T } from '../i18n.ts';
import { kindWord, truthLine } from '../picks.ts';
import { isKind, isLevel, type Truth } from '../truth.ts';
import type { CallError, Obj } from '../types.ts';
import { S, call, h, kvDo, linkVer, notOffered, refreshNews } from './all.ts';
// ------------------------------------------------------------------ what the AI says to what he sent himself

/* Under each thing of his own chat, what his AI says to it: what it is and whether it is worth it (Karchi, 2026-12-30).
 * asus writes it by itself a few minutes after the message (server/cli/advice.ts) and says so by the account's data, so
 * every open window asks at once for what is new. It is no message: nothing of it is on any network. The device keeps all
 * of them for reading offline. */
export const ADVICE = 'sk.karchi.advice'; // {at}: when the newest one was written
type Advice = { id: string; verdict: string; text: string; by: string; kind?: string; truth?: Truth };
type Kept = { user: string; at: number; all: Advice[] };

let kept: Kept | null = null, under = new Map<string, Advice[]>(); // event id -> its answers, one for each of its links
let busy = false, loaded: string | null = null, again: ReturnType<typeof setTimeout> | undefined;

const labels = (): Record<string, string> => ({
  worth: T('Oplatí sa'), skip: T('Neoplatí sa'), have: T('Už máš'), unsure: T('Neviem'), failed: T('Nedá sa posúdiť'),
  started: T('Už sa na tom robí'), you: T('Krok je na tebe'), night: T('V nočnej fronte'), note: T('Na zapamätanie'),
});

function take(next: Kept, changed: Advice[]) {
  kept = next;
  under = new Map();
  for (const a of next.all) if (a.verdict !== 'none') {
    const id = a.id.split('#')[0]!;
    under.set(id, [...(under.get(id) || []), a]);
  }
  for (const a of changed) { const id = a.id.split('#')[0]!; linkVer.set(id, (linkVer.get(id) || 0) + 1); } // its bubble is drawn again
  if (changed.length) refreshNews();
}

/** Asks for what is newer than this device has; also at the start, from the copy it keeps. */
export async function adviceSoon() {
  const user = S.userId;
  if (busy || !user || !S.token) return;
  busy = true;
  try {
    if (loaded !== user) {
      loaded = user;
      kept = null; under = new Map();
      const had = await kvDo<Kept | undefined>('readonly', (st) => st.get('advice')).catch(() => undefined);
      if (S.userId === user && had?.user === user) take(had, had.all);
    }
    const newest = Number((S.account[ADVICE] as Obj | undefined)?.at) || 0;
    if (!newest || (kept && kept.at >= newest)) return;
    const got = await call<{ at: number; answers: Advice[] }>('GET', `/advice?since=${kept?.at || 0}`, undefined, '/_things', AbortSignal.timeout(20e3));
    if (S.userId !== user) return;
    const all = new Map((kept?.all || []).map((a) => [a.id, a]));
    for (const a of got.answers) all.set(a.id, a);
    // What is known is as new as the account's data said, so an answer kept back does not make it ask again and again.
    const next: Kept = { user, at: Math.max(got.at, newest), all: [...all.values()] };
    take(next, got.answers);
    kvDo('readwrite', (st) => st.put(next, 'advice')).catch(() => {});
  } catch (e) {
    if (notOffered((e as CallError).status)) return;
    clearTimeout(again);
    again = setTimeout(() => void adviceSoon(), 30e3); // also while offline: the copy stays shown meanwhile
    return;
  } finally { busy = false; }
  if (Number((S.account[ADVICE] as Obj | undefined)?.at) > kept!.at) void adviceSoon(); // one more was written meanwhile
}

/** The answers under a message, as plain words: what a page said through the AI is never a link here. The one link is the
 *  page that proved it or proved it false, which the service opened itself (server/cli/truth.ts). */
export function adviceUnder(id: string) {
  if (loaded !== S.userId) void adviceSoon();
  const all = under.get(id);
  if (!all) return null;
  return all.map((a) => h('div', { class: `advice ${a.verdict}`, 'data-key': `advice:${a.id}` },
    h('small', {}, h('b', {}, labels()[a.verdict] || ''), a.by ? ` · AI (${a.by})` : '', isKind(a.kind) ? ` · ${kindWord(a.kind)}` : ''),
    h('p', {}, a.text), a.truth && isLevel(a.truth.level) ? truthLine(h, a.truth) : null));
}
