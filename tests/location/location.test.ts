import { expect, test } from 'bun:test';
import { beaconSpots, liveNow, mapUrl, newestBy, parseGeo, placeWords, spotOf, type LooseEvent } from '../../app/src/location.ts';

// Made-up places; the event shapes are those the bridges and MSC3488/3489 send.
const T0 = Date.UTC(2026, 11, 15, 12, 0);
const ev = (over: Partial<LooseEvent>): LooseEvent => ({ event_id: '$e', type: 'm.room.message', sender: '@a:x', origin_server_ts: T0, content: {}, ...over });

test('geo URIs and what bridges put after geo:', () => {
  expect(parseGeo('geo:48.14388,17.10773')).toEqual({ lat: 48.14388, lon: 17.10773 });
  expect(parseGeo('geo:48.1,17.1;u=35')).toEqual({ lat: 48.1, lon: 17.1, accuracy: 35 });
  expect(parseGeo('geo:48.1,17.1,140;crs=wgs84')).toEqual({ lat: 48.1, lon: 17.1 });
  expect(parseGeo('geo:messenger://location_share?lat=48.100000&long=17.200000')).toEqual({ lat: 48.1, lon: 17.2 });
  expect(parseGeo('https://maps.google.com/?q=48.1,17.2')).toEqual({ lat: 48.1, lon: 17.2 });
  for (const bad of ['geo:', 'geo:91,17', 'geo:48,181', 'geo:0,0', 'geo:abc', 42, null, 'https://example.com/']) expect(parseGeo(bad)).toBeNull();
});

test('a one-time location from WhatsApp keeps its place words, not its maps address', () => {
  const s = spotOf(ev({ content: { msgtype: 'm.location', geo_uri: 'geo:48.14388,17.10773',
    body: 'Location: Hlavné námestie\nHlavné námestie 1, Mesto\nhttps://maps.google.com/?q=48.14388,17.10773' } }), '!r');
  expect(s).toEqual({ room: '!r', event: '$e', who: '@a:x', at: T0, lat: 48.14388, lon: 17.10773, name: 'Hlavné námestie, Hlavné námestie 1, Mesto', kind: 'once' });
  expect(placeWords('Location: 48.1439° N 17.1077° E\n\nhttps://maps.google.com/?q=48.14388,17.10773')).toBe('');
});

test('MSC3488 extensible location and its timestamp', () => {
  const s = spotOf(ev({ content: { msgtype: 'm.location', body: 'x', 'org.matrix.msc3488.location': { uri: 'geo:48.2,17.3', description: 'Pri jazere' }, 'org.matrix.msc3488.ts': T0 - 5000 } }), '!r');
  expect(s?.lat).toBe(48.2);
  expect(s?.name).toBe('Pri jazere');
  expect(s?.at).toBe(T0 - 5000);
});

test('the WhatsApp bridge\'s live-location notice is a live share seen only in the app', () => {
  const s = spotOf(ev({ content: { msgtype: 'm.notice', body: 'Started sharing live location: idem domov\n\nUse the WhatsApp app to see the location.' } }), '!r');
  expect(s).toMatchObject({ kind: 'live', appOnly: true, name: 'idem domov' });
  expect(s?.lat).toBeUndefined();
  expect(liveNow(s!, T0)).toBe(false); // no position here: never shown as running on a map
  expect(spotOf(ev({ content: { msgtype: 'm.notice', body: 'Packeta ju prevzala.' } }), '!r')).toBeNull();
  expect(spotOf(ev({ content: { msgtype: 'm.location', geo_uri: 'geo:48,17', 'm.relates_to': { rel_type: 'm.replace' } } }), '!r')).toBeNull();
});

test('MSC3489 beacons: the sharer\'s newest position within the share', () => {
  const info = ev({ event_id: '$info', type: 'org.matrix.msc3672.beacon_info', state_key: '@a:x', content: { live: true, timeout: 3600e3, description: 'Cesta', 'org.matrix.msc3488.ts': T0, 'org.matrix.msc3488.asset': { type: 'm.self' } } });
  const beacon = (id: string, sender: string, ts: number, uri: string) => ev({ event_id: id, type: 'org.matrix.msc3672.beacon', sender, origin_server_ts: ts,
    content: { 'm.relates_to': { rel_type: 'm.reference', event_id: '$info' }, 'org.matrix.msc3488.location': { uri }, 'org.matrix.msc3488.ts': ts } });
  const spots = beaconSpots('!r', [info], [beacon('$b1', '@a:x', T0 + 60e3, 'geo:48.1,17.1'), beacon('$b2', '@a:x', T0 + 120e3, 'geo:48.2,17.2;u=10'),
    beacon('$forged', '@b:x', T0 + 180e3, 'geo:10,10'), beacon('$late', '@a:x', T0 + 2 * 3600e3, 'geo:11,11')]);
  expect(spots).toEqual([{ room: '!r', event: '$b2', who: '@a:x', at: T0 + 120e3, lat: 48.2, lon: 17.2, accuracy: 10, name: 'Cesta', kind: 'live', until: T0 + 3600e3 }]);
  expect(liveNow(spots[0]!, T0 + 30 * 60e3)).toBe(true);
  expect(liveNow(spots[0]!, T0 + 2 * 3600e3)).toBe(false);
  // Stopped by a later beacon_info with live false: it ended then.
  const stop = ev({ event_id: '$stop', type: 'org.matrix.msc3672.beacon_info', state_key: '@a:x', content: { live: false, timeout: 3600e3, 'org.matrix.msc3488.ts': T0 + 10 * 60e3 } });
  expect(beaconSpots('!r', [info, stop], [beacon('$b1', '@a:x', T0 + 60e3, 'geo:48.1,17.1')])[0]?.until).toBe(T0 + 10 * 60e3);
  // A beacon sent after the stop is not where they are: the last one before it stays.
  const afterStop = beaconSpots('!r', [info, stop], [beacon('$b1', '@a:x', T0 + 60e3, 'geo:48.1,17.1'), beacon('$b9', '@a:x', T0 + 30 * 60e3, 'geo:12,12')]);
  expect(afterStop.map((s) => s.event)).toEqual(['$b1']);
  // Element stops a share by sending its beacon_info again with live false and the start's own time in it: the stop
  // is when the server got it, and the share ends there with its last position, not at its start.
  const elementStop = ev({ event_id: '$estop', type: 'org.matrix.msc3672.beacon_info', state_key: '@a:x', origin_server_ts: T0 + 10 * 60e3,
    content: { ...info.content, live: false } });
  const stopped = beaconSpots('!r', [info, elementStop], [beacon('$b1', '@a:x', T0 + 2 * 60e3, 'geo:48.1,17.1'), beacon('$b9', '@a:x', T0 + 30 * 60e3, 'geo:12,12')]);
  expect(stopped.map((s) => [s.event, s.until])).toEqual([['$b1', T0 + 10 * 60e3]]);
  expect(liveNow(stopped[0]!, T0 + 11 * 60e3)).toBe(false);
  // A dropped pin is a place, not the sharer.
  const pin = ev({ ...info, content: { ...info.content, 'org.matrix.msc3488.asset': { type: 'm.pin' } } });
  expect(beaconSpots('!r', [pin], [beacon('$b1', '@a:x', T0 + 60e3, 'geo:48.1,17.1')])).toEqual([]);
});

test('newest per person: a running live share wins, old ones are left out', () => {
  const once = { room: '!r', event: '$1', who: '@a:x', at: T0 + 50 * 60e3, lat: 1, lon: 1, kind: 'once' as const };
  const live = { room: '!r', event: '$2', who: '@a:x', at: T0 + 40 * 60e3, lat: 2, lon: 2, kind: 'live' as const, until: T0 + 90 * 60e3 };
  const old = { room: '!r', event: '$3', who: '@b:x', at: T0 - 9 * 864e5, lat: 3, lon: 3, kind: 'once' as const };
  const got = newestBy([once, live, old], (s) => s.who, T0 - 7 * 864e5, T0 + 60 * 60e3);
  expect(got.get('@a:x')?.event).toBe('$2');
  expect(got.has('@b:x')).toBe(false);
  expect(newestBy([once, live], (s) => s.who, 0, T0 + 2 * 3600e3).get('@a:x')?.event).toBe('$1'); // ended: the newer one
  expect(mapUrl({ lat: 48.1, lon: 17.2 })).toBe('https://www.openstreetmap.org/?mlat=48.10000&mlon=17.20000#map=17/48.10000/17.20000');
});
