import { T } from '../i18n.ts';
import type { Room } from '../types.ts';
import { h } from './all.ts';
// ------------------------------------------------------------------ who a connector's chat is with

/* A connector's chat with one person (Co-Founder Matching) carries their profile in the room state
 * `sk.karchi.connect.profile`, which the connector host reads from the platform's mails (server/connect/types.ts
 * Profile): the chat shows it at its top under the name, never as a message (Karchi, 2026-12-14: „ten profil a info
 * ohľadne neho nech je na začiatku konverzácie v tom profile a nie ako správa“). A chat whose room has
 * `sk.karchi.connect.reply` takes messages like any other: the host mails each as the answer to the person's newest
 * mail that takes replies (server/connect/answer.ts), and its ✓ or reason comes as from a bridge. */
export const PROFILE = 'sk.karchi.connect.profile';
export const REPLY = 'sk.karchi.connect.reply';
export type ConnectorProfile = { location?: string; about?: string; facts?: [string, string][]; sections?: [string, string][] };

export function connectorProfile(r: Room | null | undefined): ConnectorProfile | null {
  const p = r?.state.get(`${PROFILE}|`) as ConnectorProfile | undefined;
  return p && typeof p === 'object' && (p.location || p.about || p.facts?.length || p.sections?.length) ? p : null;
}

/** The chat takes Karchi's messages (its mails take replies). */
export const connectorTakes = (r: Room) => !!r.state.get(`${REPLY}|`);

/** Under the chat of a person who only invited Karchi: why he cannot write yet, and their invitation on the platform
 *  (the host's INVITE). „Prijať“ opens the address that accepts it in his browser, where he is signed in (Karchi,
 *  2026-12-18: „tak aby som ich mohol prijať“); Weft itself never asks the platform. Their first mail that takes replies brings the message box instead. */
export const INVITE = 'sk.karchi.connect.invite';
export function inviteNote(r: Room) {
  const { link, accept } = (r.state.get(`${INVITE}|`) ?? {}) as { link?: unknown; accept?: unknown };
  const page = (x: unknown): x is string => typeof x === 'string' && /^https:\/\//.test(x);
  if (!page(link)) return null;
  const open = (href: string, cls: string, words: string) => h('a', { class: cls, href, target: '_blank', rel: 'noopener noreferrer' }, words);
  return h('div', { class: 'cnote cinvite', 'data-key': 'invite' },
    h('span', {}, T('Odtiaľto sa dá písať, až keď pozvánku prijmeš a príde odpoveď. Prvú správu pošli na ich stránke.')),
    h('div', { class: 'cinvitego' }, page(accept) ? open(accept, 'primary', T('Prijať')) : null, open(link, page(accept) ? 'ghost' : 'primary', T('Otvoriť pozvánku'))));
}

/** The platform's labels in Weft's words; one it does not know stays as the platform wrote it. */
function label(k: string) {
  const words: Record<string, string> = {
    'Has idea': T('Nápad'), Technical: T('Technický'), Timing: T('Kedy'), Education: T('Vzdelanie'), Employment: T('Práca'),
    'Impressive accomplishment': T('Na čo je hrdý'), 'Life story': T('Životný príbeh'), 'Free time': T('Voľný čas'), 'Other comments': T('Ďalej píše'),
    'Equity expectations': T('Podiel vo firme'), 'Ideal co-founder': T('Koho hľadá'), Responsibilities: T('Chce mať na starosti'), Interests: T('Záujmy'),
  };
  return words[k] ?? k;
}

/** The site's fixed answers in Weft's words; what the person wrote stays theirs. */
function answer(v: string) {
  const words: Record<string, string> = {
    Yes: T('Áno'), No: T('Nie'), 'Committed to an idea': T('Má nápad a ide do neho'), 'Has some ideas, but open to exploring other ideas': T('Má nápady, ale je otvorený iným'),
    'Not set on an idea': T('Zatiaľ nemá nápad'), "I'm already full-time on my startup": T('Už na tom robí naplno'),
    "I'm planning to go full-time in the next year": T('Naplno do roka'), "I'm planning to go full-time in the next 6 months": T('Naplno do pol roka'),
  };
  return words[v] ?? v;
}

/** Under the name at the top of the chat: the place, what they say about themself, then the rest by its labels. */
export function profileBlock(p: ConnectorProfile) {
  return h('div', { class: 'cprofile' },
    p.location ? h('small', { class: 'cploc' }, p.location) : null,
    p.about ? h('p', {}, p.about) : null,
    p.facts?.length ? h('dl', {}, p.facts.flatMap(([k, v]) => [h('dt', {}, label(k)), h('dd', {}, answer(v))])) : null,
    (p.sections || []).map(([k, v]) => h('section', {}, h('h4', {}, label(k)), h('p', {}, v))));
}
