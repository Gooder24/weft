// Where people are, from every source Weft can read safely (design docs/navrhy/2026-12-poloha/): one shape for a
// position someone chose to share, whatever brought it. Pure: no DOM, no state; app/src/main/56-location.ts draws it.
//
// Sources, as they reach a Matrix room:
// - m.room.message msgtype m.location with geo_uri (a bridge's one-time location: WhatsApp, Messenger, Instagram,
//   Matrix and Priamo through the Matrix bridge, Element; MSC3488's m.location / org.matrix.msc3488.location too);
// - MSC3489 live location: the state event m.beacon_info (org.matrix.msc3672.beacon_info) under the sharer's user id
//   says it is live until start + timeout, and each m.beacon (org.matrix.msc3672.beacon) references it with a position;
// - a bridge's notice that someone started a live location it cannot carry (WhatsApp), with no position: it says
//   where to look, never a guessed place.

export type Spot = {
  /** The room and event that carried it (for a live one: its newest beacon, else its beacon_info). */
  room: string; event: string;
  /** Who shared it (Matrix user id). */
  who: string;
  /** When the position was taken (ms); for a notice without a position, when it came. */
  at: number;
  lat?: number; lon?: number; accuracy?: number;
  /** Words the sender gave the place (a name, an address, a beacon's description). */
  name?: string;
  /** 'once' a one-time location; 'live' a live share (until: its end; a notice's end is unknown). */
  kind: 'once' | 'live';
  until?: number;
  /** A live share the bridge cannot carry: the position is only in the network's own app. */
  appOnly?: boolean;
};

export type LooseEvent = { event_id: string; type: string; sender: string; origin_server_ts: number; state_key?: string; content?: Record<string, unknown> };

export const BEACON_INFO = ['m.beacon_info', 'org.matrix.msc3672.beacon_info'];
export const BEACON = ['m.beacon', 'org.matrix.msc3672.beacon'];
const LOC_KEYS = ['m.location', 'org.matrix.msc3488.location'];
const TS_KEYS = ['m.ts', 'org.matrix.msc3488.ts'];

const finite = (x: number) => Number.isFinite(x);
const inRange = (lat: number, lon: number) => finite(lat) && finite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);

/** A position from a geo URI (RFC 5870, `geo:48.14,17.10;u=35`) or from what bridges put after `geo:` instead
 *  (Meta's `messenger://location_share?lat=…&long=…`, a maps address with `q=lat,lon`); null when it is none. */
export function parseGeo(uri: unknown): { lat: number; lon: number; accuracy?: number } | null {
  if (typeof uri !== 'string' || uri.length > 2000) return null;
  const s = uri.trim();
  const plain = /^geo:\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)(?:,-?\d+(?:\.\d+)?)?((?:;[^;]*)*)$/i.exec(s);
  if (plain) {
    const lat = Number(plain[1]), lon = Number(plain[2]);
    const u = /;u=(\d+(?:\.\d+)?)/i.exec(plain[3] || '');
    return inRange(lat, lon) ? { lat, lon, ...(u ? { accuracy: Number(u[1]) } : {}) } : null;
  }
  const query = /[?&](?:lat|latitude)=(-?\d+(?:\.\d+)?)[^#]*?[?&](?:long|lng|lon|longitude)=(-?\d+(?:\.\d+)?)/i.exec(s)
    || /[?&](?:q|ll|query)=(-?\d+(?:\.\d+)?)(?:,|%2C)\s*(-?\d+(?:\.\d+)?)/i.exec(s);
  if (query) {
    const lat = Number(query[1]), lon = Number(query[2]);
    return inRange(lat, lon) ? { lat, lon } : null;
  }
  return null;
}

const firstOf = (c: Record<string, unknown>, keys: string[]) => keys.map((k) => c[k]).find((x) => x !== undefined && x !== null);
const textOf = (x: unknown) => (typeof x === 'string' ? x.trim() : '');

/** The place's own words from a bridge's body: WhatsApp's „Location: <name>\n<address>\n<maps url>“, Meta's
 *  „<title>\n<subtitle>“; never a bare address of a map. */
export function placeWords(body: unknown): string {
  return textOf(body).replace(/^Location:\s*/i, '').split('\n').map((l) => l.trim())
    .filter((l) => l && !/^https?:\/\//i.test(l) && !/^-?\d+\.\d+°\s*[NS]\s+-?\d+\.\d+°\s*[EW]$/.test(l)).slice(0, 2).join(', ').slice(0, 160);
}

/** WhatsApp's bridge says only that a live location started (its position stays in the WhatsApp app). */
const LIVE_NOTICE = /^Started sharing live location\b/;

/** The spot a message carries (a one-time location, a beacon, a bridge's live-location notice), or null. */
export function spotOf(ev: LooseEvent, room: string): Spot | null {
  const c = (ev.content || {}) as Record<string, unknown>;
  if (ev.type === 'm.room.message') {
    if (c['m.relates_to'] && (c['m.relates_to'] as { rel_type?: string }).rel_type === 'm.replace') return null;
    if (c.msgtype === 'm.location') {
      const loc = firstOf(c, LOC_KEYS) as { uri?: string; description?: string } | undefined;
      const pos = parseGeo(c.geo_uri) || parseGeo(loc?.uri);
      if (!pos) return null;
      const ts = Number(firstOf(c, TS_KEYS));
      const name = textOf(loc?.description) || placeWords(c.body);
      return { room, event: ev.event_id, who: ev.sender, at: finite(ts) && ts > 0 ? Math.min(ts, ev.origin_server_ts) : ev.origin_server_ts, ...pos, ...(name ? { name } : {}), kind: 'once' };
    }
    if (c.msgtype === 'm.notice' && LIVE_NOTICE.test(textOf(c.body))) {
      const caption = /^Started sharing live location:\s*([^\n]+)/.exec(textOf(c.body))?.[1]?.trim();
      return { room, event: ev.event_id, who: ev.sender, at: ev.origin_server_ts, kind: 'live', appOnly: true, ...(caption ? { name: caption.slice(0, 160) } : {}) };
    }
  }
  return null;
}

/** A live share as its beacon_info says (MSC3489): who, since when, until when, its words. */
export function beaconInfoOf(ev: LooseEvent) {
  if (!BEACON_INFO.includes(ev.type) || typeof ev.state_key !== 'string' || !ev.state_key) return null;
  const c = (ev.content || {}) as Record<string, unknown>;
  const start = Number(firstOf(c, TS_KEYS)) || ev.origin_server_ts;
  const timeout = Number(c.timeout);
  const asset = firstOf(c, ['m.asset', 'org.matrix.msc3488.asset']) as { type?: string } | undefined;
  // A pin someone dropped (m.pin) is a place, not where they are.
  if (asset?.type && asset.type !== 'm.self' && asset.type !== 'org.matrix.msc3488.asset.self') return null;
  return { who: ev.state_key, event: ev.event_id, live: c.live === true, start, sent: ev.origin_server_ts, until: start + (finite(timeout) && timeout > 0 ? timeout : 0), name: textOf(c.description).slice(0, 160) };
}

/** Each live share's newest position: `infos` are the room's beacon_info state events (current and earlier),
 *  `beacons` its m.beacon events. A share whose sharer stopped it (live false) or whose time ran out is still a
 *  spot of the past: `until` says when it ended. */
export function beaconSpots(room: string, infos: LooseEvent[], beacons: LooseEvent[]): Spot[] {
  const shares = new Map(infos.map(beaconInfoOf).filter((x): x is NonNullable<typeof x> => !!x).map((x) => [x.event, x]));
  // A share ends at its timeout, or earlier when its sharer stopped it: a later beacon_info of theirs with live false.
  // Element's stop repeats the share's own start in its content, so the stop's time is when the server got it.
  const endOf = new Map([...shares.values()].map((share) => {
    const stop = [...shares.values()].filter((x) => x.who === share.who && !x.live && x.start >= share.start && x.event !== share.event).map((x) => Math.max(x.start, x.sent));
    const timeout = share.until > share.start ? share.until : Infinity;
    return [share.event, Math.min(timeout, ...stop)];
  }));
  const newest = new Map<string, { at: number; lat: number; lon: number; accuracy?: number; event: string }>();
  for (const b of beacons) {
    if (!BEACON.includes(b.type)) continue;
    const c = (b.content || {}) as Record<string, unknown>;
    const rel = c['m.relates_to'] as { rel_type?: string; event_id?: string } | undefined;
    const share = rel?.rel_type === 'm.reference' && rel.event_id ? shares.get(rel.event_id) : undefined;
    // Only the sharer's own beacons count, and only within the share's time.
    if (!share || b.sender !== share.who) continue;
    const pos = parseGeo((firstOf(c, LOC_KEYS) as { uri?: string } | undefined)?.uri);
    const ts = Number(firstOf(c, TS_KEYS)) || b.origin_server_ts;
    if (!pos || ts < share.start - 60e3 || ts > endOf.get(share.event)! + 60e3) continue;
    const was = newest.get(share.event);
    if (!was || ts > was.at) newest.set(share.event, { at: ts, ...pos, event: b.event_id });
  }
  const out: Spot[] = [];
  for (const share of shares.values()) {
    const pos = newest.get(share.event);
    if (!pos) continue; // a share without a position yet says nothing about where they are
    const until = Math.min(share.until, endOf.get(share.event)!);
    out.push({ room, event: pos.event, who: share.who, at: pos.at, lat: pos.lat, lon: pos.lon, ...(pos.accuracy ? { accuracy: pos.accuracy } : {}),
      ...(share.name ? { name: share.name } : {}), kind: 'live', until: share.live ? until : Math.min(until, pos.at) });
  }
  return out;
}

/** Whether a spot is a live share running at `now`. */
export const liveNow = (s: Spot, now: number) => s.kind === 'live' && !s.appOnly && (s.until ?? 0) > now;

/** The newest spot of each key (a person), newer than `since`; a live share running now wins over an older one-time. */
export function newestBy(spots: Spot[], keyOf: (s: Spot) => string, since: number, now: number): Map<string, Spot> {
  const out = new Map<string, Spot>();
  const rank = (s: Spot) => (liveNow(s, now) ? 1 : 0);
  for (const s of spots) {
    if (s.at < since) continue;
    const k = keyOf(s);
    const was = out.get(k);
    if (!was || rank(s) > rank(was) || (rank(s) === rank(was) && (s.at > was.at || (s.at === was.at && !!s.lat && !was.lat)))) out.set(k, s);
  }
  return out;
}

/** OpenStreetMap at the spot, opened only on Karchi's click: nothing about the place leaves Weft by itself. */
export const mapUrl = (s: Pick<Spot, 'lat' | 'lon'>) => `https://www.openstreetmap.org/?mlat=${s.lat!.toFixed(5)}&mlon=${s.lon!.toFixed(5)}#map=17/${s.lat!.toFixed(5)}/${s.lon!.toFixed(5)}`;
/** Coordinates as people read them: 48.14388° N, 17.10773° E. */
export const coords = (s: Pick<Spot, 'lat' | 'lon'>) => `${Math.abs(s.lat!).toFixed(5)}° ${s.lat! < 0 ? 'S' : 'N'}, ${Math.abs(s.lon!).toFixed(5)}° ${s.lon! < 0 ? 'W' : 'E'}`; // i18n-ignore

