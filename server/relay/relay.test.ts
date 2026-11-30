import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type Call, HttpError, type Raw } from '../lib/hs.ts';
import { answer, dayLabel, Mx, page, processItems, render, type Settings, slug, timeLabel, TooLong } from './index.ts';
import { colours, crop, decode, encode } from './png.ts';

const ME = '@me:weft.test';
const T0 = Date.UTC(2026, 10, 16, 12, 0); // Monday 16.11.2026, 13:00 in Bratislava
const ev = (sender: string, ts: number, body: string, extra: Record<string, unknown> = {}) => ({
  event_id: `$${sender}-${ts}`, sender, origin_server_ts: ts, type: 'm.room.message', room_id: '!r', content: { msgtype: 'm.text', body, ...extra },
});

describe('the answer', () => {
  test('waits until it settles, ends when Karchi writes again, holds at most ten', () => {
    const asked = ev(ME, T0, 'otázka');
    const a = ev('@anna:weft.test', T0 + 1000, 'odpoveď');
    expect(answer([asked], ME, T0 + 1e6, 90_000)).toEqual([null, null, null]);
    expect(answer([asked, a], ME, T0 + 2000, 90_000)).toEqual([null, null, T0 + 91_000]);
    expect(answer([asked, a], ME, T0 + 91_000, 90_000)).toEqual([[asked], [a], null]);
    const again = ev(ME, T0 + 3000, 'ďakujem');
    expect(answer([asked, a, again], ME, T0 + 4000, 90_000)[1]).toEqual([a]);
    const many = Array.from({ length: 12 }, (_, i) => ev('@anna:weft.test', T0 + 10 + i, `${i}`));
    expect(answer([asked, ...many], ME, T0 + 100, 90_000)[1]).toHaveLength(10);
  });
  test("a bridge bot's message, a notice and a removed message are no answer", () => {
    const bot = ev('@whatsappbot:weft.test', T0 + 1, 'x');
    const notice = ev('@anna:weft.test', T0 + 2, 'x', { msgtype: 'm.notice' });
    const removed = { ...ev('@anna:weft.test', T0 + 3, ''), content: {} };
    expect(answer([ev(ME, T0, 'q'), bot, notice, removed], ME, T0 + 1e6, 1)).toEqual([null, null, null]);
  });
});

describe('the picture', () => {
  test('dates and times in Bratislava; a year only when it is not this one', () => {
    expect(dayLabel(T0, T0)).toBe('Pondelok 16.11.');
    expect(dayLabel(Date.UTC(2025, 2, 30, 0, 30), T0)).toBe('Nedeľa 30.03.2025');
    expect(timeLabel(Date.UTC(2026, 2, 29, 1, 0))).toBe('03:00'); // summer time began at 2:00
    expect(timeLabel(Date.UTC(2026, 9, 25, 0, 59))).toBe('02:59');
  });
  test('the file name, the page and its data cannot end the script', () => {
    expect(slug('Ján Kováč & spol.')).toBe('jan-kovac-spol');
    expect(slug('😀')).toBe('chat');
    const html = page({ text: '</script><b>' }, '/app "x"', '<link href="{{APP}}/app.css"><script>{{DATA}}</script>');
    expect(html).toBe('<link href="file:///app &quot;x&quot;/app.css"><script>{"text":"\\u003c/script>\\u003cb>"}</script>');
  });
  test('PNG: what is written reads back, cut and counted', () => {
    const rgb = new Uint8Array(5 * 4 * 3).map((_, i) => (i * 37) % 256);
    const img = decode(encode({ width: 5, height: 4, rgb }));
    expect(img).toEqual({ width: 5, height: 4, rgb });
    expect(crop(img, 2).rgb).toEqual(rgb.slice(0, 30));
    expect(colours(img, 8)).toBe(8);
  });
  const app = join(import.meta.dir, '..', '..', 'app');
  test.skipIf(!existsSync('/usr/bin/chromium'))('Chromium draws a chat as Weft does, cut at the end bar', async () => {
    const data = {
      title: 'WhatsApp', hidden: true, group: false, avatar: null, net: null,
      messages: [
        { kind: 'text', text: 'Prídeš zajtra?', mine: true, name: 'me', avatar: null, time: '13:00', grouped: false, day: 'Pondelok 16.11.' },
        { kind: 'text', text: 'Áno, o piatej.', mine: false, name: 'Osoba 1', avatar: null, time: '13:02', grouped: false, day: null },
      ],
    };
    const [png, w, h] = await render(page(data, app), { chromium: '/usr/bin/chromium', scope: false, slot: null });
    const img = decode(png);
    expect([img.width, img.height, w, h]).toEqual([840, h, 840, img.height]);
    expect(h).toBeGreaterThan(120);
    expect(h).toBeLessThan(1000);
    expect(colours(img, 8)).toBe(8);
  }, 60_000);
  test.skipIf(!existsSync('/usr/bin/chromium'))('a page that draws nothing is no picture', async () => {
    await expect(render('<body style="margin:0"><p style="margin:0;height:20px">x</p><div style="height:4px;background:rgb(255,0,255)"></div>', { chromium: '/usr/bin/chromium', scope: false, slot: null })).rejects.toThrow('prázdny obrázok');
  }, 60_000);
});

/** The homeserver of one person: account data, rooms with their messages and state, uploads. */
class FakeHS {
  data = new Map<string, unknown>();
  rooms: Record<string, { events: ReturnType<typeof ev>[]; state: unknown[] }> = {};
  uploads: { name: string; bytes: number }[] = [];
  refuse: number | null = null;
  call: Call = async (method, path, body) => {
    const url = new URL(path, 'http://hs');
    const p = decodeURIComponent(url.pathname);
    const acct = /^\/_matrix\/client\/v3\/user\/[^/]+\/account_data\/(.+)$/.exec(p);
    if (acct) {
      if (method === 'PUT') return this.data.set(acct[1]!, structuredClone(body)), {};
      if (!this.data.has(acct[1]!)) throw new HttpError(404, { errcode: 'M_NOT_FOUND' });
      return structuredClone(this.data.get(acct[1]!));
    }
    const room = /^\/_matrix\/client\/v3\/rooms\/([^/]+)\/(messages|state)$/.exec(p);
    if (room) {
      if (this.refuse) throw new HttpError(this.refuse, { errcode: 'M_FORBIDDEN', error: 'not in room' });
      const r = this.rooms[room[1]!] ?? { events: [], state: [] };
      if (room[2] === 'state') return r.state;
      return { chunk: [...r.events].reverse(), end: undefined };
    }
    throw new Error(`unexpected ${method} ${p}`);
  };
  raw: Raw = async (method, path, _token, opts) => {
    if (method === 'POST' && path.startsWith('/_matrix/media/v3/upload')) {
      this.uploads.push({ name: new URL(path, 'http://hs').searchParams.get('filename')!, bytes: opts?.data?.length ?? 0 });
      return { body: new TextEncoder().encode(JSON.stringify({ content_uri: 'mxc://weft.test/pic' })), type: 'application/json' };
    }
    throw new HttpError(404, {});
  };
  mx = () => new Mx(this.call, this.raw, 'tok', ME);
  list = () => (this.data.get('sk.karchi.relay') as { items: Record<string, unknown>[] }).items;
}

describe('the list', () => {
  const fakePng = async () => [new Uint8Array([1, 2, 3]), 840, 300] as [Uint8Array, number, number];
  const settings = (draw = fakePng): Settings => ({ settle: 90_000, appDir: '/app', draw: { chromium: '', scope: false, slot: null }, render: draw });
  const asked = ev(ME, T0, 'Ako to dopadlo?');
  const said = ev('@anna:weft.test', T0 + 1000, 'Dobre!');
  const state = [{ type: 'm.room.member', state_key: '@anna:weft.test', content: { membership: 'join', displayname: 'Anna Nováková' } },
    { type: 'm.room.member', state_key: ME, content: { membership: 'join', displayname: 'Ja' } }];

  test('a settled answer becomes a draft on the friend\'s chat, once', async () => {
    const hs = new FakeHS();
    hs.rooms['!r'] = { events: [asked, said], state };
    hs.data.set('sk.karchi.relay', { items: [{ id: 'a', room: '!r', to_room: '!f', from_ts: T0 - 1, note: 'pozri', who: true }] });
    expect(await processItems(hs.mx(), settings(), T0 + 2000)).toBe(T0 + 91_000);
    expect(hs.data.has('sk.karchi.drafts')).toBe(false);
    expect(await processItems(hs.mx(), settings(), T0 + 91_000)).toBeNull();
    expect(hs.list()[0]).toMatchObject({ status: 'captured', draft_id: 'relay-a', reply_events: [said.event_id] });
    expect(hs.data.get('sk.karchi.drafts')).toEqual({ items: [{
      id: 'relay-a', room: '!f', body: 'pozri', at: T0 + 91_000, by: 'relay',
      files: [{ url: 'mxc://weft.test/pic', name: 'odpoved-anna-novakova.png', mimetype: 'image/png', size: 3, w: 840, h: 300 }],
      relay: { id: 'a', room: '!r', title: 'Anna Nováková' },
    }] });
  });
  test('with send: the picture and the note go to send later, due now; hidden, the file has no name in it', async () => {
    const hs = new FakeHS();
    hs.rooms['!r'] = { events: [asked, said], state };
    hs.data.set('sk.karchi.relay', { items: [{ id: 'b', room: '!r', to_room: '!f', from_ts: T0 - 1, note: 'hotovo', send: true }] });
    await processItems(hs.mx(), settings(), T0 + 91_000);
    const later = (hs.data.get('sk.karchi.sendlater') as { items: Record<string, unknown>[] }).items;
    expect(later.map((x) => [x.id, x.seq, x.batch, x.at, (x.content as { msgtype: string }).msgtype])).toEqual([
      ['relay-b-0', 0, 'relay-b', T0 + 91_000, 'm.image'], ['relay-b-1', 1, 'relay-b', T0 + 91_000, 'm.text'],
    ]);
    expect(hs.uploads).toEqual([{ name: 'odpoved.png', bytes: 3 }]);
    expect(hs.list()[0]).toMatchObject({ status: 'captured', later: ['relay-b-0', 'relay-b-1'] });
  });
  test('expired, without a chat, refused by the server, the server busy', async () => {
    const hs = new FakeHS();
    hs.data.set('sk.karchi.relay', { items: [
      { id: 'old', room: '!r', to_room: '!f', expires: T0 }, { id: 'nowhere', room: '!r' }, { id: 'done', status: 'captured', done_at: T0 - 8 * 864e5 },
      { id: 'kept', status: 'captured', done_at: T0 - 864e5 }, { id: 'x', room: '!r', to_room: '!f', from_ts: T0 - 1 },
    ] });
    hs.refuse = 403;
    await processItems(hs.mx(), settings(), T0);
    expect(hs.list().map((it) => [it.id, it.status, it.error])).toEqual([
      ['old', 'expired', undefined], ['nowhere', 'failed', 'chýba chat'], ['kept', 'captured', undefined], ['x', 'failed', 'server: not in room'],
    ]);
    hs.data.set('sk.karchi.relay', { items: [{ id: 'y', room: '!r', to_room: '!f', from_ts: T0 - 1 }] });
    hs.refuse = 502;
    await processItems(hs.mx(), settings(), T0);
    expect(hs.list()).toEqual([{ id: 'y', room: '!r', to_room: '!f', from_ts: T0 - 1 }]);
  });
  test('a picture that fails is tried three times; one too long fails at once', async () => {
    const hs = new FakeHS();
    hs.rooms['!r'] = { events: [asked, said], state };
    hs.data.set('sk.karchi.relay', { items: [{ id: 'c', room: '!r', to_room: '!f', from_ts: T0 - 1 }] });
    const broken = async (): Promise<never> => {
      throw new Error('chromium exited 1');
    };
    expect(await processItems(hs.mx(), settings(broken), T0 + 91_000)).toBe(T0 + 151_000);
    expect(hs.list()[0]).toMatchObject({ tries: 1 });
    await processItems(hs.mx(), settings(broken), T0 + 91_000);
    await processItems(hs.mx(), settings(broken), T0 + 91_000);
    expect(hs.list()[0]).toMatchObject({ status: 'failed', error: 'obrázok sa nepodaril: Error' });
    hs.data.set('sk.karchi.relay', { items: [{ id: 'd', room: '!r', to_room: '!f', from_ts: T0 - 1 }] });
    await processItems(hs.mx(), settings(async () => {
      throw new TooLong('odpoveď je na obrázok príliš dlhá');
    }), T0 + 91_000);
    expect(hs.list()[0]).toMatchObject({ status: 'failed', error: 'odpoveď je na obrázok príliš dlhá' });
  });
});
