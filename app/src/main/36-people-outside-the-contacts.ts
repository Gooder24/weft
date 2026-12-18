import { T } from '../i18n.ts';
import type { CallError, LinkApp, Login, Overlay, RemoteClosed, RemoteResult, RemoteStatus } from '../types.ts';
import { LINKS, S, avatar, call, cmdInput, dmGhosts, followWindow, h, listScroll, profileLink, q, render, resultRow, startChat, togglePanel } from './all.ts';
// ------------------------------------------------------------------ people outside the contacts

/* Ctrl+N filters only what Weft already has. Looking someone up on a network is its own mode ("Hľadať mimo
 * kontaktov"): one network and login at a time, and only when Karchi presses Enter. What each bridge can do was
 * read from its /v3/capabilities on 16. 11. 2026 (mautrix-meta v26.10+dev, mautrix-whatsapp v26.10):
 *   Messenger, Instagram: search by name or username (search_users), a numeric id (resolve_identifier), new DM;
 *                          no username or phone lookup, no friend or follow requests. What tells the people found
 *                          apart is Weft's own route in both (server/bridges/*-weft-profile.patch). Instagram's
 *                          search_users asks instagram.com's search box too, and whom it found but nobody outside
 *                          their circle may write to comes from /weft/search/closed (instagram-weft-search.patch):
 *                          shown with their profile, so a person who exists is never „nobody found“.
 *   WhatsApp:            only a full phone number (lookup_phone, resolve_identifier), new DM; no search.
 *   Teams (server/microsoft): people of Karchi's school or work directory by name or mail, a full address, new DM. */
export const HOME_CC = '421'; // the country code of a number typed without one
export const REMOTE: Record<string, { hint: string; note: string }> = {
  instagram: { hint: T('Meno, @používateľ alebo odkaz na profil'), note: T('Kto ťa nesleduje, dostane správu ako žiadosť o správu. Sledovať ho Weft nevie: to sa dá iba v Instagrame.') },
  messenger: { hint: T('Meno na Facebooku alebo číselné ID profilu'), note: T('Kto nie je tvoj priateľ, dostane správu ako žiadosť o správu, ak ju jeho súkromie pustí. Žiadosť o priateľstvo Weft poslať nevie: to sa dá iba na Facebooku.') },
  whatsapp: { hint: T('Celé číslo, napr. 0900 123 456 alebo +421 900 123 456'), note: T('WhatsApp nájde človeka iba podľa celého čísla; mená a priateľstvá tu nie sú.') },
  teams: { hint: T('Meno alebo e-mail v škole či firme'), note: T('Teams nájde ľudí z adresára tvojej školy alebo firmy; ľudí mimo nej Weft nepridá.') },
};
// The same notes when profiles open in Weft's follow window (Settings → Prístupnosť).
export const FOLLOW_NOTE: Record<string, string> = {
  instagram: T('Kto ťa nesleduje, dostane správu ako žiadosť o správu. Sledovať ho môžeš v okne Weftu: klikni na „Sledovať…“ pri človeku.'),
  messenger: T('Kto nie je tvoj priateľ, dostane správu ako žiadosť o správu, ak ju jeho súkromie pustí. Žiadosť o priateľstvo pošleš v okne Weftu cez „Pridať priateľa…“ pri človeku.'),
};
export const REMOTE_TIMEOUT = 15e3;
export const REMOTE_TTL = 60e3; // the same question to the same login is answered from memory this long
export const REMOTE_MAX = 20;
export const remoteCache = new Map<string, { at: number; results: RemoteResult[]; closed?: RemoteClosed[] }>(); // `${app}|${login}|${kind}:${value}` → what it found
/** What a bridge says about one person found (GET /weft/profile/{id}): Instagram who of the people Karchi follows follows
 *  them (`mutual`, the few it names, of `mutual_count`), Messenger the line its own search shows under the name. */
type RemoteInfo = { mutual?: string[]; mutual_count?: number; you_follow?: boolean; follows_you?: boolean; context?: string; at?: number };
const INFO_TTL = 10 * 60e3;
/** How many rows are asked about by themselves: Instagram answers one person a request, the bridge one in 1.5 s. The
 *  rest are asked about once marked. Messenger's line came with the search, so all its rows have it at once. */
const INFO_ROWS: Record<string, number> = { instagram: 5, messenger: REMOTE_MAX };
const remoteInfo = new Map<string, RemoteInfo>(); // `${target}|${id}` → what the network said
let infoAsking = ''; // the key asked about now, one at a time

/** What tells two people of one name apart: an @username, a phone number or a mail address (a bridge's identifiers:
 *  "instagram:x", "tel:+421…", "teams:x@school"). An internal number is not shown. */
export const reachHandle = (ids: string[] | undefined) => (ids || []).map(String).map((x) => {
  const [, kind, value] = /^([^:]+):(.+)$/.exec(x) || [];
  return !value ? '' : kind === 'tel' || value.includes('@') ? value : /^\d+$/.test(value) ? '' : `@${value}`;
}).find(Boolean) || '';

/** Asks about the next person of the list who has no line yet, the marked one first; the answer draws and asks on. */
function remoteInfoNext(o: Overlay, t: RemoteTarget, rows: RemoteResult[]) {
  const rem = o.remote!;
  if (infoAsking || rem.infoDown !== undefined || !INFO_ROWS[t.app.id] || !t.login) return;
  const key = (c: RemoteResult) => `${rem.target}|${c.id}`;
  const c = [rows[o.index!], ...rows.slice(0, INFO_ROWS[t.app.id])].find((x) => x && !(Date.now() - (remoteInfo.get(key(x))?.at || 0) < INFO_TTL));
  if (!c) return;
  const asked = infoAsking = key(c);
  const seq = rem.seq;
  call<RemoteInfo>('GET', `/weft/profile/${q(c.id)}?user_id=${q(S.userId!)}&login_id=${q(t.login.id)}`, undefined, t.app.base, AbortSignal.timeout(REMOTE_TIMEOUT))
    .then((info) => { if (remoteInfo.size > 500) remoteInfo.clear(); remoteInfo.set(asked, { ...info, at: Date.now() }); },
      (err: CallError) => { if (rem.seq === seq) rem.infoDown = err.status === 404 ? '' : err.status === 429 ? T`${t.app.name} teraz viac profilov neukáže, skús o hodinu.` : T`Spoločných sledovateľov ${t.app.name} teraz neukázal.`; })
    .finally(() => { infoAsking = ''; if (S.overlay?.kind === 'new' && S.overlay.remote) render(); } /* also a window opened again meanwhile: it waits for its turn */);
}
/** The line under a found person's name: who it is, then what the network says of them. */
function remoteLine(o: Overlay, app: string, c: RemoteResult, room: string | undefined, marked: boolean) {
  const key = `${o.remote!.target}|${c.id}`;
  const info = remoteInfo.get(key);
  const handle = reachHandle(c.identifiers);
  const more = info?.mutual ? info.mutual_count ? T`spoloční sledovatelia: ${info.mutual.join(', ') || info.mutual_count}` + (info.mutual.length && info.mutual_count > info.mutual.length ? ` +${info.mutual_count - info.mutual.length}` : '') : T('žiadni spoloční sledovatelia')
    : info?.context || (infoAsking === key && app === 'instagram' ? T('zisťujem spoločných sledovateľov…') : marked && o.remote!.infoDown || '');
  const parts = [handle, room ? T('Už máte chat · otvorí ho') : '', more, info?.you_follow ? T('sleduješ') : '', info?.follows_you ? T('sleduje ťa') : ''].filter(Boolean);
  // Without anything of the person's own, what a new chat there means.
  return parts.length ? parts.join(' · ') : app === 'whatsapp' ? T('Nový chat') : T('Nový chat · môže prísť ako žiadosť o správu');
}

export let remoteLast = ''; // the network chosen last, offered first next time

/** What remoteAsk() makes of the typed text: a request (its `kind`, `value`, `user` for Instagram's own @name) or an `error`. */
export type RemoteAsk = { kind: 'id' | 'search'; value: string; user?: string; error?: undefined } | { kind?: undefined; value?: undefined; user?: undefined; error: string };
/** A network's answer to a search: a person, or `results` of one (a search). */
type RemoteAnswer = RemoteResult & { results?: RemoteResult[] };
/** One login a network mode may ask: its app, the login (null when none is connected) and why it cannot be asked (`down`). */
export type RemoteTarget = { app: LinkApp; login: Login | null; down: string };

/** What Karchi typed, as the one request this network supports for it, or why it has none. */
export function remoteAsk(app: string, text: string): RemoteAsk {
  const t = text.trim();
  if (app === 'teams') {
    if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(t)) return { kind: 'id', value: t };
    return t.length < 2 ? { error: T('Napíš aspoň dve písmená.') } : { kind: 'search', value: t, user: '' };
  }
  if (app === 'whatsapp') {
    const n = t.replace(/^(?:https?:\/\/)?(?:api\.)?wa\.me\//i, '+').replace(/[\s\-().\/]/g, '');
    const m = n.match(/^(?:\+|00)([1-9]\d{7,14})$/); // no country code starts with 0
    if (m) return { kind: 'id', value: m[1]! };
    // A number written as at home (0900 123 456) is a Slovak one.
    const home = n.match(/^0([1-9]\d{7,9})$/);
    return home ? { kind: 'id', value: `${HOME_CC}${home[1]}` } : { error: T('WhatsApp nájde človeka iba podľa celého čísla, napr. 0900 123 456 alebo +421 900 123 456.') };
  }
  const fb = t.match(/^(?:https?:\/\/)?(?:[a-z]+\.)?(?:facebook\.com\/profile\.php\?(?:.*&)?id=|messenger\.com\/t\/|m\.me\/)(\d+)/i);
  if (app === 'messenger' && fb) return { kind: 'id', value: fb[1]! };
  if (app === 'messenger' && /facebook\.com\//i.test(t)) return { error: T('Adresu profilu s menom most nepozná. Napíš meno alebo číselné ID profilu.') };
  const ig = app === 'instagram' && t.match(/^(?:https?:\/\/)?(?:www\.)?instagram\.com\/([A-Za-z0-9._]+)/i);
  const name = ig ? ig[1]! : t.replace(/^@(?=[A-Za-z0-9._]+$)/, '');
  if (/^\d{5,}$/.test(name)) return { kind: 'id', value: name };
  if (name.length < 2) return { error: T('Napíš aspoň dve písmená.') };
  return { kind: 'search', value: name, user: ig || /^@?[A-Za-z0-9._]+$/.test(t) && /[._]|^@/.test(t) ? name : '' };
}

/** The networks Ctrl+N can look people up on, each login its own choice. */
export function remoteTargets(): RemoteTarget[] {
  return LINKS.filter((a) => REMOTE[a.id]).flatMap((app): RemoteTarget[] => {
    const logins = S.links[app.id];
    if (!logins?.length) return [{ app, login: null, down: logins === null ? T('nedostupný') : T('nepripojený') }];
    return logins.map((l) => ({ app, login: l, down: ['CONNECTED', 'CONNECTING', 'BACKFILLING'].includes((l.state?.state_event || 'CONNECTED') as string) ? '' : T('odpojený') }));
  });
}
export const targetKey = (t: RemoteTarget) => `${t.app.id}|${t.login?.id || ''}`;

/** `app`: the network Karchi chose; it stays chosen when it is disconnected (the mode then says so), only the last
 *  used one gives way to a network that works. */
export function openRemote(o: Overlay, app?: string) {
  const all = remoteTargets();
  const want = app || remoteLast;
  const t = all.find((x) => x.app.id === want && !x.down) || (app && all.find((x) => x.app.id === app)) || all.find((x) => !x.down) || all[0]!;
  o.remote = { target: targetKey(t), seq: 0, state: 'idle', results: [], asked: '' };
  o.index = 0;
  render();
}
/** Leaves the network mode or switches it: an answer still on its way is no longer wanted. */
export function remoteDrop(o: Overlay | null) {
  const rem = o?.remote;
  if (!rem) return;
  rem.seq++;
  rem.abort?.abort();
  rem.abort = null;
}
export function remoteSwitch(o: Overlay, key: string) {
  remoteDrop(o);
  Object.assign(o.remote!, { target: key, state: 'idle', results: [], asked: '', error: '' });
  o.index = 0;
  remoteLast = key.split('|')[0]!;
  render();
}

/** Enter in the network mode: one request to the chosen login. The same question while it runs sends nothing. */
export async function remoteSearch(o: Overlay) {
  const rem = o.remote!;
  const t = remoteTargets().find((x) => targetKey(x) === rem.target);
  if (!t) return;
  remoteLast = t.app.id;
  const ask = remoteAsk(t.app.id, o.query!);
  const key = ask.kind ? `${rem.target}|${ask.kind}:${ask.value.toLowerCase()}` : '';
  if (key && rem.state === 'loading' && rem.asked === key) return;
  remoteDrop(o);
  const seq = rem.seq;
  Object.assign(rem, { asked: key, query: o.query!.trim(), user: ask.user || '', error: '', code: 0, results: [], closed: [], infoDown: undefined });
  o.index = 0;
  if (t.down) { rem.state = 'down'; return render(); }
  if (ask.error) { rem.state = 'unsupported'; rem.error = ask.error; return render(); }
  const hit = remoteCache.get(key);
  if (hit && Date.now() - hit.at < REMOTE_TTL) { rem.state = 'done'; rem.results = hit.results; rem.closed = hit.closed || []; return render(); }
  rem.state = 'loading';
  render();
  const abort = rem.abort = new AbortController();
  const timer = setTimeout(() => abort.abort('timeout'), REMOTE_TIMEOUT);
  const path = ask.kind === 'id' ? `/resolve_identifier/${q(ask.value)}` : '/search_users';
  let state: RemoteStatus = 'done';
  let results: RemoteResult[] = [];
  let closed: RemoteClosed[] = [];
  try {
    const data = await call<RemoteAnswer>(ask.kind === 'id' ? 'GET' : 'POST', `${path}?user_id=${q(S.userId!)}&login_id=${q(t.login!.id)}`,
      ask.kind === 'id' ? undefined : { query: ask.value }, t.app.base, abort.signal);
    results = (ask.kind === 'id' ? [data] : data.results || []).filter((c) => typeof c?.id === 'string')
      .slice(0, REMOTE_MAX).map((c) => ({ id: c.id, name: c.name || '', avatar_url: c.avatar_url, dm_room_mxid: c.dm_room_mxid, identifiers: c.identifiers }));
    if (t.app.id === 'instagram' && ask.kind === 'search') closed = await remoteClosed(t, ask.value, results, abort.signal);
    remoteCache.set(key, { at: Date.now(), results, closed });
  } catch (err) {
    if (abort.signal.aborted && abort.signal.reason !== 'timeout') return; // Karchi moved on
    state = abort.signal.reason === 'timeout' ? 'timeout'
      : (err as CallError).status === 404 ? 'done'
      : (err as CallError).status === 429 ? 'limit'
      : (err as CallError).status === 403 || (err as CallError).errcode === 'FI.MAU.NOT_LOGGED_IN' ? 'down'
      : 'error';
    if (state === 'done') remoteCache.set(key, { at: Date.now(), results });
    rem.error = state === 'error' ? (err as CallError).message : '';
    rem.code = (err as CallError).status || 0;
  } finally {
    clearTimeout(timer);
  }
  if (S.overlay !== o || o.remote !== rem || rem.seq !== seq) return;
  rem.abort = null;
  rem.state = state;
  rem.results = results;
  rem.closed = closed;
  render();
}

/** Whom the search just asked found on Instagram but cannot be written to. Asks Instagram nothing; an older bridge
 *  without the route, or any failure, means none. */
async function remoteClosed(t: RemoteTarget, query: string, results: RemoteResult[], signal: AbortSignal): Promise<RemoteClosed[]> {
  const have = new Set(results.map((c) => reachHandle(c.identifiers).toLowerCase()));
  try {
    const data = await call<{ people?: RemoteClosed[] }>('GET', `/weft/search/closed?user_id=${q(S.userId!)}&login_id=${q(t.login!.id)}&query=${q(query)}`, undefined, t.app.base, signal);
    return (data.people || []).filter((c) => typeof c?.username === 'string' && c.username && !have.has(`@${c.username.toLowerCase()}`)).slice(0, REMOTE_MAX);
  } catch {
    return [];
  }
}

/** The network mode of Ctrl+N: which network, what to look for, and what it found. */
export function remoteView(o: Overlay) {
  const rem = o.remote!;
  const targets = remoteTargets();
  const t = (targets.find((x) => targetKey(x) === rem.target) || targets[0])!;
  const app = t.app;
  const ask = remoteAsk(app.id, o.query!);
  const askKey = ask.kind ? `${rem.target}|${ask.kind}:${ask.value.toLowerCase()}` : '';
  const fresh = rem.state !== 'idle' && rem.asked === askKey && rem.query === o.query!.trim();
  const dms = dmGhosts();
  const rows = fresh && rem.state === 'done' ? rem.results : [];
  const closed = fresh && rem.state === 'done' ? rem.closed || [] : [];
  // Enter on someone nobody may write to opens their profile, as the link beside them does.
  const closedKey = (c: RemoteClosed) => `closed:${c.username}`;
  o.flat = [...rows.map((c) => () => startChat({ app: app.id, login: t.login?.id, contact: { ...c, dm_room_mxid: c.dm_room_mxid || dms.get(`${app.id}:${c.id}`) } })),
    ...closed.map((c) => () => document.querySelector<HTMLElement>(`.cmd.new .rrow[data-key="${CSS.escape(closedKey(c))}"] .rlink`)?.click())];
  if (o.index! >= o.flat.length) o.index = 0;
  remoteInfoNext(o, t, rows);
  const many = targets.filter((x) => x.app.id === app.id).length > 1;
  const label = (x: RemoteTarget) => `${x.app.name}${targets.filter((y) => y.app === x.app).length > 1 ? ` · ${x.login?.name || x.login?.id}` : ''}${x.down ? ` · ${x.down}` : ''}`;
  const where = many ? label(t) : app.name;
  const retry = h('button', { class: 'linkbtn', onclick: () => { remoteSearch(o); document.querySelector<HTMLInputElement>('.cmd.new .cmdinput')?.focus(); } }, T('Skúsiť znova'));
  const status = !fresh
    ? h('div', { class: 'rnote' }, o.query!.trim() ? T`Enter hľadá na ${where}.` : `${REMOTE[app.id]!.hint}.`, T(' Tab prepne sieť, Esc sa vráti k tvojim kontaktom.'))
    : rem.state === 'loading' ? h('div', { class: 'rnote' }, T`Hľadám na ${where}…`)
    : rem.state === 'down' ? h('div', { class: 'rnote' }, `${app.name} ${t.down === T('nepripojený') ? T('nie je pripojený') : t.down === T('nedostupný') ? T('teraz neodpovedá') : T('je odpojený')}. `,
      h('button', { class: 'linkbtn', onclick: () => togglePanel('settings', 'accounts') }, T('Nastavenia → Účty')))
    : rem.state === 'unsupported' ? h('div', { class: 'rnote' }, rem.error)
    : rem.state === 'timeout' ? h('div', { class: 'rnote' }, T`${app.name} neodpovedal do ${REMOTE_TIMEOUT / 1000} s. `, retry)
    : rem.state === 'limit' ? h('div', { class: 'rnote' }, T`${app.name} teraz obmedzuje hľadanie. Skús o chvíľu. `, retry)
    // WhatsApp answers an unknown number with an internal error (500 M_UNKNOWN, checked live 16. 11.), not 404.
    : rem.state === 'error' && app.id === 'whatsapp' && rem.code === 500 ? h('div', { class: 'rnote' }, T('WhatsApp toto číslo nepozná (alebo práve neodpovedá). '), retry)
    : rem.state === 'error' ? h('div', { class: 'rnote' }, T`Hľadanie zlyhalo: ${rem.error || T('neznáma chyba')}. `, retry)
    : !rows.length && !closed.length ? h('div', { class: 'rnote' }, app.id === 'whatsapp' ? T('Toto číslo WhatsApp nemá, alebo ho most nenašiel.') : T`Na ${where} sa nikto nenašiel.`)
    : null;
  // A profile page in the network's own app, for what Weft cannot do (follow, friend request). Only links that are
  // certain: an Instagram username (the bridge's, or the one Karchi typed), a Facebook profile by its id.
  const profile = (c: RemoteResult) => {
    const user = app.id === 'instagram' ? reachHandle(c.identifiers).slice(1) : '';
    return user ? profileLink('instagram', user, `https://www.instagram.com/${encodeURIComponent(user)}/`, { class: 'rlink', title: T`Profil @${user}` }, T('Profil ↗'), T('Sledovať…'))
      : app.id === 'messenger' && /^\d+$/.test(c.id) ? profileLink('facebook', c.id, `https://www.facebook.com/profile.php?id=${c.id}`, { class: 'rlink', title: T('Profil na Facebooku') }, T('Profil ↗'), T('Pridať priateľa…')) : null;
  };
  const typedUser = fresh && app.id === 'instagram' && rem.user;
  return [
    cmdInput(o, REMOTE[app.id]!.hint),
    h('div', { class: 'chips' }, targets.map((x) => h('button', {
      class: `chip${targetKey(x) === rem.target ? ' on' : ''}`, onclick: () => { remoteSwitch(o, targetKey(x)); document.querySelector<HTMLInputElement>('.cmd.new .cmdinput')?.focus(); },
    }, label(x))), h('button', { class: 'chip go', disabled: rem.state === 'loading' && fresh, onclick: () => { remoteSearch(o); document.querySelector<HTMLInputElement>('.cmd.new .cmdinput')?.focus(); } }, T('Hľadať'))),
    h('div', { class: 'results', ...listScroll(o) },
      status,
      rows.length ? [h('div', { class: 'rsec' }, T`Na ${where}`), rows.map((c, i) => {
        const room = c.dm_room_mxid || dms.get(`${app.id}:${c.id}`);
        return h('div', { class: 'rrow', 'data-key': c.id },
          resultRow(o, c, i, [
            h('div', { class: 'avwrap' }, avatar(c.avatar_url!, c.name || c.id, 40), h('img', { class: 'badge', src: app.icon, alt: '' })),
            h('div', { class: 'rmeta' }, h('b', {}, c.name || c.id),
              h('small', {}, remoteLine(o, app.id, c, room, i === o.index))),
          ]),
          profile(c));
      })] : null,
      closed.length ? [h('div', { class: 'rsec' }, T`${where}: napísať sa im nedá`), closed.map((c, i) => h('div', { class: 'rrow', 'data-key': closedKey(c) },
        resultRow(o, c, rows.length + i, [
          h('div', { class: 'avwrap' }, avatar('', c.name || c.username, 40), h('img', { class: 'badge', src: app.icon, alt: '' })),
          h('div', { class: 'rmeta' }, h('b', {}, c.name || c.username),
            h('small', {}, `@${c.username} · ${T('správy prijíma len od svojich ľudí')}`)),
        ]),
        profileLink('instagram', c.username, `https://www.instagram.com/${encodeURIComponent(c.username)}/`, { class: 'rlink', title: T`Profil @${c.username}` }, T('Profil ↗'), T('Sledovať…'))))] : null,
      typedUser ? profileLink('instagram', rem.user!, `https://www.instagram.com/${encodeURIComponent(rem.user!)}/`, { class: 'rnote rlink' }, T`Profil @${rem.user} v Instagrame ↗`, T`Sledovať @${rem.user}…`) : null,
      h('div', { class: 'rnote dim' }, (followWindow(app.id === 'messenger' ? 'facebook' : app.id) && FOLLOW_NOTE[app.id]) || REMOTE[app.id]!.note)),
  ];
}
