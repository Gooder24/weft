import { T } from '../i18n.ts';
import { icon } from '../icons.ts';
import { BEACON, BEACON_INFO, beaconSpots, coords, liveNow, mapUrl, newestBy, spotOf, type LooseEvent, type Spot } from '../location.ts';
import type { Content, Ev, Overlay, Room } from '../types.ts';
import { S, appOf, avatar, cmdInput, contentOf, dayLabel, dmPartner, entryOf, h, isBot, isChat, isHeld, isRedacted, jumpTo, keyOfRoom, listScroll,
  mediaInPlace, memberName, norm, openOverlay, putAccount, render, resultRow, roomCut, roomModel, roomTitle, select, sk, timeLabel } from './all.ts';
// ------------------------------------------------------------------ where people are (design docs/navrhy/2026-12-poloha/)
// One place for every position someone chose to share with Karchi: a location sent into a chat by any bridge, a
// Matrix live location (MSC3489 beacons) and a bridge's word that a live location runs only in its own app. Ctrl+J
// „Poloha ľudí“ lists each person once with their newest, a person's profile shows theirs, and a chat shows a sent
// one as a card. Every spot says where it came from and when. Nothing is stored beside the chats it came in, no map
// tile is fetched (a tile server would learn where people are): the map opens only on a click.
//
// Account data `sk.karchi.location`: { off?: true, days?: 1 | 7 | 30 } (Settings → Správy → Poloha ľudí). Off, the
// list and the profiles show nothing; the chats keep their cards, as they keep the messages.

export const LOCATION = 'sk.karchi.location';
type LocationPrefs = { off?: boolean; days?: number };
const prefs = () => (S.account[LOCATION] as LocationPrefs | undefined) || {};
export const locationOn = () => !prefs().off;
export const LOCATION_DAYS: [string, string][] = [['1', T('1 deň')], ['7', T('7 dní')], ['30', T('30 dní')]];
export const locationDays = () => ([1, 7, 30].includes(prefs().days!) ? prefs().days! : 7);
const saveLocation = (p: LocationPrefs) => putAccount(LOCATION, { ...prefs(), ...p }).catch(() => {}).finally(render);

/** Where a network's own app is, in a sentence: „vidno ju len vo WhatsAppe“. */
const NET_IN: Record<string, string> = { whatsapp: T('vo WhatsAppe'), messenger: T('v Messengeri'), instagram: T('na Instagrame'), teams: T('v Teams') };

// A room's spots are read again only when the room or what waits for a reading window changed.
const memo = new WeakMap<Room, { version: number; cut: number; spots: Spot[] }>();
export function roomSpots(r: Room): Spot[] {
  const cut = roomCut(r);
  const was = memo.get(r);
  if (was && was.version === r.version && was.cut === cut) return was.spots;
  const m = roomModel(r); // its messages leave out what waits for a reading window
  const spots: Spot[] = [];
  for (const ev of m.messages) {
    if (ev.pending || isRedacted(m, ev)) continue;
    const s = spotOf({ ...ev, content: contentOf(m, ev) } as LooseEvent, r.id);
    if (s) spots.push(s);
  }
  const infos: Ev[] = [], beacons: Ev[] = [];
  for (const ev of r.events.values()) {
    if (BEACON_INFO.includes(ev.type)) infos.push(ev);
    else if (BEACON.includes(ev.type) && !isHeld(ev, cut) && !m.redacted.has(ev.event_id)) beacons.push(ev);
  }
  if (beacons.length) spots.push(...beaconSpots(r.id, infos as LooseEvent[], beacons as LooseEvent[]));
  memo.set(r, { version: r.version, cut, spots });
  return spots;
}

type Person = { key: string; spot: Spot; name: string; avatar: string | undefined; room: Room };
/** Each person's newest spot of the last days Karchi set, newest first. A person with a one-to-one chat is that
 *  chat (a merged one is one person), also when their spot came in a group; others are who they are in the group. */
export function peopleSpots(now = Date.now()): Person[] {
  if (!locationOn()) return [];
  const dms = new Map<string, Room>();
  const all: Spot[] = [];
  for (const r of S.rooms.values()) {
    if (!isChat(r) || r.archiveOnly) continue;
    const p = dmPartner(r);
    if (p && !dms.has(p[0])) dms.set(p[0], r);
    all.push(...roomSpots(r));
  }
  const keyOf = (s: Spot) => { const dm = dms.get(s.who); return dm ? keyOfRoom(dm.id) : s.who; };
  const newest = newestBy(all.filter((s) => s.who !== S.userId && !isBot(s.who)), keyOf, now - locationDays() * 864e5, now);
  return [...newest].map(([key, spot]): Person => {
    const room = S.rooms.get(spot.room)!;
    const dm = dms.get(spot.who);
    return { key, spot, room, name: dm ? entryOf(key)?.title || roomTitle(dm) : memberName(room, spot.who), avatar: (dm || room).members.get(spot.who)?.avatar };
  }).sort((a, b) => (liveNow(b.spot, now) as unknown as number) - (liveNow(a.spot, now) as unknown as number) || b.spot.at - a.spot.at);
}

/** „pred 25 min“, „pred 3 h“, then the day and the hour. */
export function agoWords(ts: number, now = Date.now()) {
  const min = Math.round((now - ts) / 60e3);
  if (min < 1) return T('teraz');
  if (min < 60) return T`pred ${min} min`;
  if (min < 12 * 60) return T`pred ${Math.round(min / 60)} h`;
  return `${dayLabel(ts)} ${timeLabel(ts)}`;
}
/** Where a spot came from and when: „živá do 18:30 · WhatsApp · pred 3 min“. */
export function spotSource(s: Spot, now = Date.now()) {
  const net = appOf(S.rooms.get(s.room)?.app)?.name || '';
  const kind = s.appOnly ? T('živá poloha') : s.kind === 'live' ? (liveNow(s, now) ? T`živá do ${timeLabel(s.until!)}` : T('živá, skončila')) : T('poslaná poloha');
  return [kind, net, agoWords(s.at, now)].filter(Boolean).join(' · ');
}
/** The place in words: what the sender named it, else its coordinates. */
export function spotPlace(s: Spot) {
  const app = S.rooms.get(s.room)?.app || '';
  if (s.appOnly) return [s.name, T`Poloha je len ${NET_IN[app] || T('v appke siete')}`].filter(Boolean).join(' · ');
  return s.name || coords(s);
}
const fullTime = (ts: number) => new Date(ts).toLocaleString();

export const openLocations = () => openOverlay('poloha');
function openSpot(p: Person) {
  S.overlay = null;
  select(keyOfRoom(p.room.id));
  // A beacon is no message of the chat: the chat opens at its newest message.
  if (p.spot.kind === 'once' || p.spot.appOnly) jumpTo(p.room, p.spot.event); else render();
}

/** Ctrl+J → Poloha ľudí: each person once, their newest place, where from and when; Enter opens it in its chat. */
export function locationsView(o: Overlay) {
  const words = norm(o.query || '').split(/\s+/).filter(Boolean);
  const now = Date.now();
  const list = peopleSpots(now).filter((p) => words.every((w) => norm(p.name).includes(w)));
  o.flat = list.map((p) => () => openSpot(p));
  if (o.index! >= o.flat.length) o.index = 0;
  const empty = !locationOn() ? T('Poloha ľudí je vypnutá: Nastavenia → Správy → Poloha ľudí.')
    : words.length ? T('Taký človek polohu neposlal.') : T`Za ${LOCATION_DAYS.find(([d]) => d === String(locationDays()))![1]} ti nikto polohu neposlal.`;
  return [
    h('div', { class: 'rsec' }, T('Poloha ľudí')),
    cmdInput(o, T('Meno človeka')),
    h('div', { class: 'results loc-list', ...listScroll(o) }, list.length ? list.map((p, i) => resultRow(o, p, i, [
      avatar(p.avatar, p.name, 32),
      h('div', { class: 'rmeta' },
        h('b', {}, p.name, liveNow(p.spot, now) ? h('span', { class: 'loc-live' }, T('živá')) : null),
        h('small', { class: 'loc-place' }, spotPlace(p.spot)),
        h('small', { class: 'loc-src', title: fullTime(p.spot.at) }, spotSource(p.spot, now))),
      appOf(p.room.app) ? h('img', { class: 'loc-net', src: appOf(p.room.app)!.icon, alt: appOf(p.room.app)!.name }) : null,
    ])) : h('div', { class: 'empty' }, empty)),
    h('p', { class: 'loc-foot muted' }, T('Len polohy, ktoré ti ľudia sami poslali do chatu alebo zdieľajú cez Matrix. Mapa sa otvorí až na klik v chate.')),
  ];
}

/** A location in a chat: its place, coordinates and „Otvoriť na mape“; a live one the bridge cannot carry says where
 *  it can be seen. null when the message carries none. */
export function locationCard(r: Room, ev: Ev, c: Content) {
  const s = spotOf({ ...ev, content: c } as LooseEvent, r.id);
  if (!s) return null;
  if (s.appOnly) {
    return h('div', { class: 'mloc live' }, h('div', { class: 'mloc-text' }, icon('map-pin'),
      h('div', {}, h('b', {}, T('Zdieľa živú polohu')), s.name ? h('small', {}, s.name) : null,
        h('small', {}, T`Vidno ju len ${NET_IN[r.app || ''] || T('v appke siete')}, most ju do Weftu neprenáša.`))));
  }
  const thumb = c.info?.thumbnail_url as string | undefined;
  return h('div', { class: 'mloc' },
    thumb ? h('a', { class: 'mloc-map', href: mapUrl(s), target: '_blank', rel: 'noopener noreferrer', title: T('Otvoriť na mape') },
      mediaInPlace(thumb, 320, (url) => h('img', { src: url, alt: '' }), () => h('span', { class: 'mwait' }))) : null,
    h('div', { class: 'mloc-text' }, icon('map-pin'),
      h('div', {}, h('b', {}, s.name || T('Poloha')), h('small', {}, coords(s), s.accuracy ? T` · presnosť ${Math.round(s.accuracy)} m` : ''))),
    h('a', { class: 'mloc-open', href: mapUrl(s), target: '_blank', rel: 'noopener noreferrer' }, T('Otvoriť na mape')));
}

/** A person's profile: their newest place of the last days, with where from and when. `key` is their chat's entry,
 *  `user` the person when the profile came from a group. */
export function profileLocation(key: string | null | undefined, user: string | null | undefined) {
  if (!locationOn()) return null;
  const now = Date.now();
  const p = peopleSpots(now).find((x) => (key && x.key === key) || (user && (x.key === user || x.spot.who === user)));
  if (!p) return null;
  const s = p.spot;
  return h('section', { class: 'prof-sec', 'data-key': 'poloha' },
    h('h3', {}, icon('map-pin'), T('Poloha')),
    h('p', { class: 'loc-place' }, spotPlace(s)),
    h('p', { class: 'muted', title: fullTime(s.at) }, spotSource(s, now)),
    s.lat != null && !s.appOnly ? h('a', { class: 'mloc-open', href: mapUrl(s), target: '_blank', rel: 'noopener noreferrer' }, T('Otvoriť na mape')) : null);
}

/** Settings → Správy → Poloha ľudí: on or off, and how far back. */
export function locationSettings() {
  return sk.section(T('Poloha ľudí'),
    sk.toggle({ label: T('Ukázať, kde sú ľudia'), on: locationOn(), change: (on) => saveLocation({ off: on ? undefined : true }),
      note: locationOn() ? T('Ctrl+J → Poloha ľudí a profil ukážu polohu, ktorú ti poslali.') : T('Zoznam ani profily polohu neukazujú; správy v chate ostanú.') }),
    locationOn() ? sk.choice({ label: T('Ako dlho'), note: T('Staršiu polohu zoznam neukáže.'), value: String(locationDays()), options: LOCATION_DAYS,
      change: (d) => saveLocation({ days: Number(d) }) }) : null,
    sk.more({ id: 'loc-how', label: T('Odkiaľ poloha prichádza') }, () => [
      h('p', {}, T('Z polohy, ktorú ti niekto pošle do chatu (WhatsApp, Messenger, Instagram, Matrix), a zo živej polohy cez Matrix. Weft ju nikam neposiela a nič neukladá navyše: je v tých chatoch na tvojom serveri.')),
      h('p', {}, T('Živú polohu z WhatsAppu a Messengeru most neprenáša: chat povie, že beží, a kde ju vidno.'))]));
}
