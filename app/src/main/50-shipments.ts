import { T } from '../i18n.ts';
import type { Room } from '../types.ts';
import { dayLabel, h, timeLabel } from './all.ts';
// ------------------------------------------------------------------ shipments: where a parcel is, not its mails

/* A connector's chat about a parcel or an order (Objednávky, Packeta, Vinted) carries the shipment's state in the room
 * state `sk.karchi.connect.track`, folded by the connector host from every tracking mail (server/connect/track.ts).
 * The inbox row shows that state instead of the newest mail's line: how far along („70 % · Preclená“), what Karchi has
 * to do („Treba ťa: …“), or that it is late and where it is stuck. The open chat shows it as a card over its lines.
 * Its words (label, what comes next, why it waits, what is needed) come from the host in Slovak, like the lines. */

export const TRACK = 'sk.karchi.connect.track';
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
  const needs = s.needs && !over && s.stage !== 'delivered' && s.stage !== 'cancelled' ? s.needs : '';
  const waits = typeof s.due === 'number' && !END.includes(s.stage);
  const past = waits ? now - s.due! : 0;
  return { needs, over, late: past > 0 && past <= STALE ? Math.max(1, Math.floor(past / DAY)) : 0, stale: past > STALE };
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
export function shipmentCard(r: Room) {
  const s = shipmentOf(r);
  if (!s) return null;
  const now = shipmentNow(s);
  const when = (ts: number) => `${dayLabel(ts)} ${timeLabel(ts)}`;
  return h('section', { class: 'shipcard', 'data-key': 'shipcard', 'aria-label': T('Stav zásielky') },
    h('div', { class: 'shiphead' }, h('b', {}, s.label), h('span', {}, `${s.percent} %`)),
    bar(s, true),
    s.stage === 'cancelled' ? null : steps(s),
    h('p', {}, T`Od ${when(s.since)}`, s.carrier || s.parcel ? h('span', { class: 'shipid' }, ` · ${[s.carrier, s.parcel].filter(Boolean).join(' ')}`) : null),
    now.needs ? h('p', { class: 'shipneed' }, h('b', {}, T('Treba ťa: ')), now.needs) : null,
    now.late ? h('p', { class: 'shiplate' }, h('b', {}, T`Mešká ${days(now.late)}. `), T`Uviazla v stave „${s.label}“, lebo ${s.why}.`) : null,
    !now.late && !now.stale && s.next && typeof s.due === 'number' && !END.includes(s.stage) ? h('p', {}, T`Ďalej: ${s.next}, zvyčajne do ${when(s.due)}.`) : null,
    now.over ? h('p', {}, T`Lehota na vyzdvihnutie uplynula ${when(s.until!)}. Ak si ju nevyzdvihol, vráti sa odosielateľovi.`) : null,
    now.stale ? h('p', {}, T`Bez správy od ${when(s.at)}. Ak neprišla, ozvi sa predajcovi.`) : null);
}
