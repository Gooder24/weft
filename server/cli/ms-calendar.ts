// The Outlook and Teams calendar for `weft cal*`, read and changed live through the Microsoft bridge as Weft's own
// calendar view does (app/src/main/64-microsoft-calendar.ts). Only what tells nobody anything is done from here: an
// event other people are invited to is changed in Weft, where Karchi sees that Microsoft will write to them.
import type { Rule } from '../../app/src/calendar.ts';
import { msRecurrence } from '../../app/src/ms-calendar.ts';
import { isRecord } from '../lib/py.ts';
import * as z from './zoned.ts';

type Json = Record<string, unknown>;
export type Bridge = (method: string, path: string, body?: unknown) => Promise<unknown>;
const ZONE = 'Europe/Bratislava'; // the CLI's clock (zoned.ts)
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isRecord) : []);
const text = (v: unknown) => (typeof v === 'string' ? v : '');

export type MsEvent = {
  /** Short and stable, as Microsoft's own id is 150 characters long. */
  uid: string; id: string; title: string; start: z.Zoned; end: z.Zoned; allDay: boolean; location: string; joinUrl: string;
  organizer: string; people: string[]; mine: boolean; waits: boolean; cancelled: boolean; series: boolean; online: boolean;
};
export type MsCalendar = { id: string; name: string; canEdit: boolean; mine: boolean; isDefault: boolean; product: string; login: string; events: MsEvent[] };

const uidOf = (id: string) => `ms-${new Bun.CryptoHasher('sha256').update(id).digest('hex').slice(0, 12)}`;
/** The bridge's days are bare for a whole day, else moments in UTC. */
const timeOf = (v: unknown): z.Zoned => {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text(v));
  return d ? z.local(+d[1]!, +d[2]!, +d[3]!) : z.fromUtc(Date.parse(text(v)));
};
const person = (p: unknown) => (isRecord(p) ? text(p.name) || text(p.address) : '');

function eventOf(e: Json): MsEvent {
  const own = isRecord(e.organizer) ? text(e.organizer.address).toLowerCase() : '';
  const mine = e.isOrganizer === true;
  return {
    uid: uidOf(text(e.id)), id: text(e.id), title: text(e.title) || 'Bez názvu', start: timeOf(e.start), end: timeOf(e.end), allDay: e.allDay === true,
    location: text(e.location), joinUrl: text(e.joinUrl), organizer: mine ? '' : person(e.organizer), mine,
    people: list(e.attendees).filter((p) => text(p.address).toLowerCase() !== own).map(person).filter(Boolean),
    waits: !mine && e.cancelled !== true && ['', 'none', 'notResponded'].includes(text(e.answer)), cancelled: e.cancelled === true,
    series: !!text(e.series), online: e.online === true,
  };
}

/** Every Outlook and Teams calendar with what touches [from, to); `missing` says in a sentence what could not be read. */
export async function msCalendars(bridge: Bridge, from: z.Zoned, to: z.Zoned): Promise<{ calendars: MsCalendar[]; missing: string[] }> {
  const utc = (t: z.Zoned) => encodeURIComponent(z.strftime(z.toUtc(t), '%Y-%m-%dT%H:%M:%SZ'));
  let answer: unknown;
  try {
    answer = await bridge('GET', `/calendar?from=${utc(from)}&to=${utc(to)}`);
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 403 || status === 404) return { calendars: [], missing: [] }; // turned off in Settings, or no such bridge
    return { calendars: [], missing: [`Teams kalendár sa nedá prečítať (${e instanceof Error ? e.message : String(e)})`] };
  }
  const accounts = list(isRecord(answer) ? answer.accounts : null);
  const calendars: MsCalendar[] = [], missing: string[] = [];
  for (const a of accounts) {
    if (a.error) missing.push(a.errcode === 'SK.KARCHI.NEEDS_CONSENT' ? `Teams kalendár ${text(a.name)} čaká na súhlas správcu firmy (weft ms-consent)` : `Teams kalendár ${text(a.name)}: ${text(a.error)}`);
    for (const c of list(a.calendars)) {
      const mine = c.mine === true, owner = text(c.owner);
      const name = !mine ? (owner && !text(c.name).includes(owner) ? `${text(c.name)} (${owner})` : text(c.name))
        : c.isDefault !== true ? text(c.name) : accounts.length > 1 ? `Teams kalendár · ${text(a.name)}` : 'Teams kalendár';
      if (c.error) missing.push(`${name}: ${text(c.error)}`);
      calendars.push({ id: `ms:${text(c.id)}`, name, canEdit: c.canEdit === true, mine, isDefault: c.isDefault === true, product: text(a.product), login: text(a.login), events: list(c.events).map(eventOf) });
    }
  }
  return { calendars, missing };
}

/** The event `uid` between a season back and most of a year ahead. */
export async function msFind(bridge: Bridge, uid: string) {
  const { calendars, missing } = await msCalendars(bridge, z.addMs(z.now(), -90 * z.DAY), z.addMs(z.now(), 300 * z.DAY));
  for (const c of calendars) for (const e of c.events) if (e.uid === uid) return { c, e, missing };
  return { missing };
}

/** Why this event may not be changed from here, or ''. */
export const msRefuses = (c: MsCalendar, e: MsEvent) =>
  !e.mine ? `„${e.title}“ zvolal niekto iný (${e.organizer || 'iný organizátor'}): odpovedať na pozvánku vie Karchi vo Wefte`
    : !c.mine || !c.canEdit ? `kalendár ${c.name} patrí niekomu inému`
      : e.people.length ? `na „${e.title}“ sú pozvaní ľudia (${e.people.join(', ')}) a Microsoft by im o zmene napísal: nech to zmení Karchi vo Wefte` : '';

const at = (t: z.Zoned) => z.strftime(t, '%Y-%m-%dT%H:%M:%S');
export const msTimes = (start: z.Zoned, end: z.Zoned, allDay: boolean): Json => ({ start: at(start), end: at(end), zone: ZONE, allDay });
export const msOp = (bridge: Bridge, c: MsCalendar, op: string, more: Json) => bridge('POST', '/calendar', { op, product: c.product, login: c.login, calendar: c.id.slice(3), ...more });

/** Weft's repeat rule as Microsoft writes it. */
export function msRepeat(rule: unknown, start: z.Zoned): Json {
  if (!isRecord(rule)) return {};
  const f = z.fields(start);
  const made = msRecurrence(rule as Rule, new Date(f.year, f.month - 1, f.day, f.hour, f.minute));
  return made ? { recurrence: { ...made, range: { ...(made.range as Json), recurrenceTimeZone: ZONE } } } : {};
}
