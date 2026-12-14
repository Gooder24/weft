import { T } from '../i18n.ts';
import type { Room } from '../types.ts';
import { sk, S, dayLabel, h, putAccount, render, roomTitle, select, timeLabel } from './all.ts';
// ------------------------------------------------------------------ shipments: where a parcel is, not its mails

/* A connector's chat about a parcel or an order (Objednávky, Packeta, Vinted) carries the shipment's state in the room
 * state `sk.karchi.connect.track`, folded by the connector host from every tracking mail (server/connect/track.ts).
 * The inbox row shows that state instead of the newest mail's line: how far along („70 % · Preclená“), what Karchi has
 * to do („Treba ťa: …“), or that it is late and where it is stuck. The open chat shows it as a card over its lines.
 * Its words (label, what comes next, why it waits, what is needed) come from the host in Slovak, like the lines.
 *
 * Settings → Labs picks where Karchi looks at them (account data `sk.karchi.labs` `shipments`, every device; Karchi,
 * 2026-12-11: „nechcem to ako správu ale ako informáciu“): „Vo Feede“ (default) keeps them out of the inbox and its
 * ringing, and Feed shows each as a card on top, also without a reading window; „V Správach“ is the inbox row and the
 * card over the chat. Ctrl+K finds the chat either way. */

export const TRACK = 'sk.karchi.connect.track';
export const LABS = 'sk.karchi.labs';
/** Shipments live in Feed, not in the inbox (a server without Feed for this account keeps them in the inbox). */
/** Mails with a one-time code come into the inbox too (Settings → Labs; off: only the corner window shows the code). */
export const codesInInbox = () => S.account[LABS]?.codes === true;
export const shipmentsInFeed = () => !S.feedAbsent && S.account[LABS]?.shipments !== 'messages';
/** Keeps a shipment's chat out of the inbox: in Feed's mode, unless it is the open chat. */
export const shipmentAway = (r: Room) => shipmentsInFeed() && r.id !== S.selected && !!shipmentOf(r);
const DAY = 864e5;
const STALE = 14 * DAY; // as server/connect/track.ts: so long past due with no news, a shipment is history

export type Shipment = {
  stage: string; label: string; percent: number; since: number; at: number; due: number | null; next: string; why: string;
  needs?: string; until?: number; where?: string; carrier?: string; parcel?: string; abroad?: boolean;
};

export function shipmentOf(r: Room | null | undefined): Shipment | null {
  const s = r?.state.get(`${TRACK}|`) as Partial<Shipment> | undefined;
  return s && typeof s.stage === 'string' && typeof s.label === 'string' && typeof s.percent === 'number' && typeof s.since === 'number' ? s as Shipment : null;
}

const END = ['ready', 'delivered', 'cancelled'];
/** What the state means at `now`: the need still open, whole days late, a pick-up whose time ran out, or no news for
 *  so long that it is history. */
export function shipmentNow(s: Shipment, now = Date.now()) {
  const over = s.stage === 'ready' && !!s.until && now > s.until;
  const waits = typeof s.due === 'number' && !END.includes(s.stage);
  const past = waits ? now - s.due! : 0;
  const stale = past > STALE; // history: what it asked of Karchi (pay an order) has gone with it
  const needs = s.needs && !over && !stale && s.stage !== 'delivered' && s.stage !== 'cancelled' ? s.needs : '';
  return { needs, over, late: past > 0 && !stale ? Math.max(1, Math.floor(past / DAY)) : 0, stale };
}

export const days = (n: number) => (n === 1 ? T`${n} deň` : n < 5 ? T`${n} dni` : T`${n} dní`);

const bar = (s: Shipment, big = false) =>
  h('span', { class: `shipbar${big ? ' big' : ''}${s.stage === 'cancelled' ? ' off' : ''}`, role: 'img', 'aria-label': `${s.percent} %` },
    h('i', { style: { width: `${s.percent}%` } }));

/** The inbox row's second line for a shipment. */
export function shipmentLine(s: Shipment) {
  const now = shipmentNow(s);
  if (now.needs) return [h('em', { class: 'shipneed' }, T('Treba ťa: ')), now.needs];
  const head = `${s.percent} % · ${s.label}`;
  if (now.late) return [bar(s), h('em', { class: 'shiplate' }, T`Mešká ${days(now.late)}`), ` · ${s.label}`];
  if (now.over) return [bar(s), head, ' · ', T`lehota uplynula ${dayLabel(s.until!)}`];
  if (now.stale) return [bar(s), head, ' · ', T`bez správy od ${dayLabel(s.at)}`];
  return [bar(s), head, typeof s.due === 'number' && !END.includes(s.stage) ? ` · ${T`ďalej do ${dayLabel(s.due)}`}` : ''];
}

// The way a shipment goes, in short words, for the card's steps. A domestic one has no customs.
const STEPS: Record<string, () => string> = {
  ordered: () => T('Objednaná'), shipped: () => T('Odoslaná'), left: () => T('Na ceste'), arrived: () => T('Na Slovensku'),
  customs: () => T('Colnica'), cleared: () => T('Preclená'), local: () => T('U kuriéra'), out: () => T('Doručuje sa'),
  ready: () => T('Na vyzdvihnutie'), delivered: () => T('Doručená'),
};
function steps(s: Shipment) {
  const last = s.stage === 'ready' ? 'ready' : 'out';
  const way = s.abroad ? ['ordered', 'shipped', 'left', 'arrived', 'customs', 'cleared', 'local', last, 'delivered'] : ['ordered', 'shipped', 'local', last, 'delivered'];
  const at = way.indexOf(s.stage);
  return h('ol', { class: 'shipsteps' }, way.map((id, i) => h('li', { class: i < at ? 'done' : i === at ? 'now' : '', 'aria-current': i === at ? 'step' : null }, STEPS[id]!())));
}

/** Over a shipment's lines in its open chat: where it is, since when, what comes next and by when, what Karchi has to
 *  do, and when it is late where it is stuck and why. */
export function shipmentCard(r: Room, inFeed = false) {
  const s = shipmentOf(r);
  if (!s) return null;
  const now = shipmentNow(s);
  const when = (ts: number) => `${dayLabel(ts)} ${timeLabel(ts)}`;
  return h(inFeed ? 'article' : 'section', { class: 'shipcard', 'data-key': inFeed ? `ship:${r.id}` : 'shipcard', 'aria-label': inFeed ? roomTitle(r) : T('Stav zásielky') },
    inFeed ? h('div', { class: 'shiptitle' }, h('b', {}, roomTitle(r)),
      h('button', { class: 'ghost', type: 'button', onclick: () => select(r.id) }, T('Otvoriť chat'))) : null,
    h('div', { class: 'shiphead' }, h(inFeed ? 'span' : 'b', {}, s.label), h('span', {}, `${s.percent} %`)),
    bar(s, true),
    s.stage === 'cancelled' ? null : steps(s),
    h('p', {}, T`Od ${when(s.since)}`, s.carrier || s.parcel ? h('span', { class: 'shipid' }, ` · ${[s.carrier, s.parcel].filter(Boolean).join(' ')}`) : null),
    now.needs ? h('p', { class: 'shipneed' }, h('b', {}, T('Treba ťa: ')), now.needs) : null,
    now.late ? h('p', { class: 'shiplate' }, h('b', {}, T`Mešká ${days(now.late)}. `), T`Uviazla v stave „${s.label}“, lebo ${s.why}.`) : null,
    !now.late && !now.stale && s.next && typeof s.due === 'number' && !END.includes(s.stage) ? h('p', {}, T`Ďalej: ${s.next}, zvyčajne do ${when(s.due)}.`) : null,
    now.over ? h('p', {}, T`Lehota na vyzdvihnutie uplynula ${when(s.until!)}. Ak si ju nevyzdvihol, vráti sa odosielateľovi.`) : null,
    now.stale ? h('p', {}, T`Bez správy od ${when(s.at)}. Ak neprišla, ozvi sa predajcovi.`) : null);
}

const ENDED_SHOWN = 3 * DAY; // an ended shipment (delivered, cancelled, its pick-up time out, no news) stays in Feed so long

/** The shipments Feed shows: what needs Karchi first, then the late ones, those on their way, and the ended ones of
 *  the last days, each group newest news first. */
export function feedShipments(now = Date.now()) {
  const list = [...S.rooms.values()].flatMap((r) => {
    const s = shipmentOf(r);
    if (!s) return [];
    const n = shipmentNow(s, now);
    // A shipment with no news long past its time is history too, shown a while with „Bez správy od…“, as in the inbox.
    const ended = s.stage === 'delivered' || s.stage === 'cancelled' ? s.at : n.over ? s.until! : n.stale ? s.due! + STALE : 0;
    if (ended && now - ended > ENDED_SHOWN) return [];
    return [{ r, s, rank: n.needs ? 0 : n.late ? 1 : ended ? 3 : 2 }];
  });
  return list.sort((a, b) => a.rank - b.rank || b.s.at - a.s.at);
}
/** How many shipments wait for Karchi: Feed's button says it, as they never ring in Feed's mode. */
export const shipmentsNeeding = () => (shipmentsInFeed() ? feedShipments().filter((x) => x.rank === 0).length : 0);

/** On top of Feed, outside its reading windows: every shipment as its card. */
export function shipmentsFeedView() {
  if (!shipmentsInFeed()) return null;
  const list = feedShipments();
  if (!list.length) return null;
  return h('section', { class: 'shipfeed', 'aria-label': T('Zásielky') },
    h('h3', {}, T('Zásielky')),
    h('div', { class: 'shipgrid' }, list.map(({ r }) => shipmentCard(r, true))));
}

/** Settings → Labs: features being tried, each with its way back. */
export function labsSettings() {
  const inFeed = shipmentsInFeed(); // a server without Feed for this account keeps them in Messages
  const pick = (feed: boolean) => {
    const next = { ...S.account[LABS], shipments: feed ? 'feed' : 'messages' };
    S.account[LABS] = next;
    render();
    putAccount(LABS, next).catch(() => alert(T('Nastavenie sa neuložilo.')));
  };
  const codes = (on: boolean) => {
    const next = { ...S.account[LABS], codes: on || undefined };
    S.account[LABS] = next;
    render();
    putAccount(LABS, next).catch(() => alert(T('Nastavenie sa neuložilo.')));
  };
  return [sk.section(T('Kódy z mailov'),
    sk.toggle({ label: T('Ukázať maily s kódom aj v inboxe'), on: codesInInbox(), input: { 'data-root': 'labs:codes' }, change: codes,
      note: T('Vypnuté: mail s kódom (overenie, prihlásenie) nepríde do inboxu ani do Maily. Kód ukáže rohové okno, mail nájde Ctrl+K.') })),
  sk.section(T('Zásielky'),
    sk.choice({ label: T('Kde ich vidím'), value: inFeed ? 'feed' : 'messages', options: [['feed', T('Vo Feede')], ['messages', T('V Správach')]],
      change: (v) => pick(v === 'feed'), disabled: (v) => v === 'feed' && !!S.feedAbsent, button: (v) => ({ 'data-root': `labs:ship:${v}` }),
      note: S.feedAbsent ? T('Tento server ti Feed neponúka, preto sú v Správach.') : inFeed
        ? T('Hore vo Feede, nie v inboxe a nezvonia; tlačidlo Feedu povie, keď ťa niektorá potrebuje.')
        : T('Každá je riadok v inboxe so stavom; neprečítaná len keď treba teba.') }),
    sk.more({ id: 'labs-ship-how', label: T('Čo zásielky ukazujú') }, () =>
      h('p', {}, T('Stav objednávok a balíkov z mailov e-shopov, Packety a Vintedu: kde je, na koľko percent, čo treba od teba, či mešká a prečo. Na všetkých zariadeniach; chat zásielky nájde Ctrl+K.'))))];
}
