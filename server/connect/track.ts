// The state of a shipment, folded from what each of its mails says (a connector's Item `track`). The host keeps it per
// chat and puts it into the room as the state event `sk.karchi.connect.track`, so Weft shows where a parcel is, how far
// along, whether it waits for Karchi and whether it is late, instead of the mails themselves. Pure: no clock, no I/O.

export const TRACK = 'sk.karchi.connect.track';

/** Where a shipment is, in the order it gets there. A domestic one (a Slovak shop, Packeta, Vinted) skips the four
 *  stages of an international one between `shipped` and `local`. */
export const STAGES = ['ordered', 'shipped', 'left', 'arrived', 'customs', 'cleared', 'local', 'out', 'ready', 'delivered'] as const;
export type Stage = (typeof STAGES)[number] | 'cancelled';
const ABROAD: Stage[] = ['left', 'arrived', 'customs', 'cleared'];

/** What one mail says. Without `stage` it only adds to the state (a problem, a place). */
export type Track = {
  stage?: Stage;
  needs?: string; // what Karchi has to do, one sentence: pick it up (where, until when, the code), pay, look at a problem
  until?: number; // the deadline of `needs` (a box's last day)
  due?: number; // when the platform promised the next step (Vinted's estimate); else the stage's usual time counts
  where?: string; // the box or pick-up point
  carrier?: string; // „SPS“, „Packeta“
  parcel?: string; // the carrier's number
  abroad?: boolean; // ships from outside the EU's customs area (AliExpress)
};

/** A chat's shipment, as the room's state carries it. Texts are Slovak, like the connectors' items. */
export type TrackState = {
  stage: Stage;
  label: string; // the stage in words: „Na colnici“
  percent: number;
  since: number; // when it got to this stage
  at: number; // the newest news
  due: number | null; // late when nothing moves by then
  next: string; // what comes next: „preclenie“
  why: string; // where it waits and why, said when late
  needs?: string; until?: number; where?: string; carrier?: string; parcel?: string; abroad?: boolean;
  warned?: Stage; // the stage whose lateness the chat was told (host.ts)
};

const DAY = 86_400_000;
/** After this long past its due time a shipment with no news is history: no longer late, no notice. */
export const STALE = 14 * DAY;

type Info = { label: string; next: string; why: string; days: number; percent: number; home?: { next?: string; why?: string; days?: number; percent?: number } };
// days: how long a stage usually lasts at most; past it the shipment counts as late. `home` overrides for a domestic one.
const INFO: Record<Stage, Info> = {
  ordered: { label: 'Objednaná', next: 'predajca ju odošle', why: 'predajca ju ešte neodoslal', days: 5, percent: 5, home: { days: 3 } },
  shipped: {
    label: 'Odoslaná', next: 'opustí krajinu odoslania', why: 'ešte neopustila krajinu odoslania', days: 10, percent: 15,
    home: { next: 'doručenie', why: 'dopravca ju ešte nedoručil', days: 4, percent: 30 },
  },
  left: { label: 'Na ceste do Slovenska', next: 'príde na Slovensko', why: 'je na ceste do Európy, táto časť trvá najdlhšie', days: 14, percent: 30 },
  arrived: { label: 'Na Slovensku', next: 'colnica', why: 'čaká, kým ju preberie colnica', days: 4, percent: 50 },
  customs: { label: 'Na colnici', next: 'preclenie', why: 'colnica ju ešte nepustila', days: 3, percent: 60 },
  cleared: { label: 'Preclená', next: 'prevezme ju kuriér na Slovensku', why: 'po preclení ju ešte neprevzal kuriér na Slovensku', days: 4, percent: 70 },
  local: { label: 'U kuriéra', next: 'doručenie', why: 'kuriér ju ešte nedoručil', days: 3, percent: 80, home: { percent: 60 } },
  out: { label: 'Dnes na ceste k tebe', next: 'doručenie dnes', why: 'kuriér ju v ten deň nedoručil', days: 1, percent: 90, home: { percent: 85 } },
  ready: { label: 'Na vyzdvihnutie', next: 'vyzdvihneš ju', why: '', days: 0, percent: 95, home: { percent: 90 } },
  delivered: { label: 'Doručená', next: '', why: '', days: 0, percent: 100 },
  cancelled: { label: 'Zrušená', next: '', why: '', days: 0, percent: 0 },
};

const rank = (s: Stage) => (s === 'cancelled' ? -1 : STAGES.indexOf(s));

/** The words and numbers of a stage, for an international or a domestic shipment. */
export function info(stage: Stage, abroad: boolean) {
  const i = INFO[stage];
  return abroad ? i : { ...i, ...i.home };
}

/** The state after one more mail at `ts`. A mail about an earlier stage (they come out of order: „shipped“ after
 *  „collected by the carrier“) changes nothing but adds what it knows; a later stage starts its clock. A cancelled
 *  shipment that moves on again (paid on a second try) follows the news. */
export function fold(prev: TrackState | null, t: Track, ts: number): TrackState {
  const abroad = !!(prev?.abroad || t.abroad || (t.stage && ABROAD.includes(t.stage)));
  const moves = !!t.stage && (!prev || prev.stage === 'cancelled' || t.stage === 'cancelled' || rank(t.stage) > rank(prev.stage));
  const stage: Stage = moves ? t.stage! : prev?.stage ?? 'ordered';
  const since = moves || !prev ? ts : prev.since;
  const i = info(stage, abroad);
  // A need lasts until the shipment moves on; a new one replaces it.
  const needs = t.needs ?? (moves ? undefined : prev?.needs);
  const until = t.needs ? t.until : moves ? undefined : prev?.until;
  const due = t.due && (moves || stage === prev?.stage) ? t.due : moves || !prev ? (i.days ? since + i.days * DAY : null) : prev.due;
  const keep = <K extends 'where' | 'carrier' | 'parcel'>(k: K) => t[k] ?? prev?.[k];
  const out: TrackState = {
    stage, label: i.label, percent: i.percent, since, at: Math.max(ts, prev?.at ?? 0), due: stage === 'ready' ? until ?? null : due,
    next: i.next, why: i.why,
    ...(needs ? { needs } : {}), ...(until ? { until } : {}),
    ...(keep('where') ? { where: keep('where') } : {}), ...(keep('carrier') ? { carrier: keep('carrier') } : {}),
    ...(keep('parcel') ? { parcel: keep('parcel') } : {}), ...(abroad ? { abroad } : {}),
    ...(prev?.warned && !moves ? { warned: prev.warned } : {}),
  };
  return out;
}

/** Whole days past due at `now` (0 when on time), or null when it is not waiting on anyone but Karchi or is history. */
export function lateBy(s: TrackState, now: number) {
  if (s.due === null || s.stage === 'ready' || s.stage === 'delivered' || s.stage === 'cancelled') return null;
  if (now <= s.due) return 0;
  if (now - s.due > STALE) return null;
  return Math.max(1, Math.floor((now - s.due) / DAY));
}

/** The chat's one line when it becomes late: where it is stuck, for how long, and why. */
export function lateNotice(s: TrackState, now: number) {
  const days = Math.max(1, Math.round((now - s.since) / DAY));
  const usual = s.due !== null ? Math.max(1, Math.round((s.due - s.since) / DAY)) : 0;
  return `Mešká: ${dni(days)} je v stave „${s.label}“${usual ? ` (zvyčajne najviac ${dni(usual)})` : ''}. Uviazla, lebo ${s.why}.`;
}

export const dni = (n: number) => `${n} ${n === 1 ? 'deň' : n < 5 ? 'dni' : 'dní'}`;
