// An account as large as a real one that is years old, over the pretend server (tests/fixtures/homeserver.ts): every
// name, address and line is made up and the same in every run, only the counts are those of a real account:
// ~540 live chats (30 of them groups, the largest 187 people), 40 newest messages of each in the first sync and the
// rest page by page, ~10 MB of first sync, ~6600 old chats and mail threads only the archive has, a calendar of
// ~650 events, a people map of 400 and hundreds of thousands of old messages for the search on the device.
import type { Json, MEvent, Room, World } from '../fixtures/homeserver.ts';
import { HS, ME } from '../fixtures/homeserver.ts';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const FIRST = ['Adam', 'Alena', 'Barbora', 'Beáta', 'Cyril', 'Dana', 'Denis', 'Eliška', 'Erik', 'Filip', 'Gabriela', 'Gustáv', 'Hana', 'Hugo', 'Igor', 'Ivana', 'Jakub', 'Jana', 'Kamil', 'Katka', 'Lenka', 'Lukáš',
  'Matej', 'Miriam', 'Nina', 'Norbert', 'Oskar', 'Oľga', 'Petra', 'Pavol', 'Róbert', 'Radka', 'Simona', 'Samuel', 'Tibor', 'Tereza', 'Uršuľa', 'Viktor', 'Veronika', 'Zoltán'];
const STEM = ['Horn', 'Kováľ', 'Barn', 'Malin', 'Cedr', 'Lipov', 'Vrbov', 'Javor', 'Sokol', 'Holub', 'Dubov', 'Jasen', 'Krištof', 'Mlyn'];
const TAIL = ['ík', 'áč', 'ovič', 'inský', 'ák', 'ec', 'ánek', 'enko'];
const WORDS = ('ahoj zajtra dnes večer ráno prídem neprídem autobus vlak škola tréning koncert výlet hora chata kľúč lístok peniaze obed večera káva čaj film kniha úloha projekt '
  + 'stretnutie termín piatok sobota nedeľa pondelok utorok streda štvrtok fakt dobre jasné super ďakujem prosím pošli odkaz fotka video hudba pesnička hra zápas výsledok počasie dážď slnko sneh '
  + 'kde kedy prečo koľko niekto nikto všetci mama otec brat sestra babka dedko kamarát učiteľ trieda izba dom byt mesto dedina cesta auto bicykel lopta stôl okno dvere').split(' ');
const NETS = ['messenger', 'whatsapp', 'instagram', 'discord', 'teams', 'messenger', 'instagram', 'whatsapp'] as const;
const PROTOCOL: Record<string, [string, string]> = { messenger: ['facebook', 'Messenger'], whatsapp: ['whatsapp', 'WhatsApp'], instagram: ['instagram', 'Instagram'], discord: ['discord', 'Discord'], teams: ['teams', 'Microsoft Teams'] };
const ghost = (net: string, n: number) => ({ messenger: `@facebook_${500000 + n}:${HS}`, whatsapp: `@whatsapp_4219022${String(n).padStart(5, '0')}:${HS}`, instagram: `@instagram_${600000 + n}:${HS}`,
  discord: `@discord_9200000000000${String(n).padStart(5, '0')}:${HS}`, teams: `@teams_8f1c2a4e-0000-4000-8000-${String(n).padStart(12, '0')}:${HS}` })[net]!;

export type Size = { chats: number; groups: number; mails: number; /** Messages of the longest chat. */ long: number; /** Messages of the largest group. */ group: number; /** Messages of all the other chats together. */ rest: number; edupage: number };
/** A real account's counts. */
export const REAL: Size = { chats: 480, groups: 34, mails: 6600, long: 38_000, group: 15_000, rest: 250_000, edupage: 1100 };
/** The names the checks look for. */
export const HUGE_GROUP = 'Celá škola', LONG_CHAT = 'Zita Dlhá', RARE = 'ornitológ';

/** Fills `world` up to `size`. The first sync then brings each chat's newest 40 messages, as asus does. */
export function grow(world: World, size: Size = REAL) {
  let seed = 11;
  const next = (n: number) => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) % n;
  const pick = <T>(xs: readonly T[]) => xs[next(xs.length)]!;
  const name = (i: number) => `${FIRST[i % FIRST.length]!} ${STEM[Math.floor(i / FIRST.length) % STEM.length]!}${TAIL[(i * 7 + Math.floor(i / 560)) % TAIL.length]!}`;
  const line = () => { const n = next(10) ? 2 + next(12) : 30 + next(40); let s = pick(WORDS); for (let i = 1; i < n; i++) s += ` ${pick(WORDS)}`; return s[0]!.toUpperCase() + s.slice(1); };
  let id = 0;
  const event = (room: string, sender: string, ts: number, type: string, content: Json, stateKey?: string): MEvent => ({ event_id: `$velky${(id++).toString(36).padStart(8, '0')}AbCdEfGhIjKlMnOpQrStUvWxYz`, room_id: room, sender, origin_server_ts: ts, type, content,
    unsigned: { age: world.now - ts, membership: 'join' }, ...(stateKey === undefined ? {} : { state_key: stateKey }) });
  /** What every bridge room carries: who may do what with a message (com.beeper.room_features, about 2 kB). */
  const features = { id: 'fi.mau.big.capabilities.2026_11', reply: 2, edit: 2, edit_max_count: 5, edit_max_age: 900, delete: 2, delete_max_age: 600, reaction: 2, reaction_count: 1, read_receipts: true, typing_notifications: true, max_text_length: 20000,
    formatting: Object.fromEntries(['bold', 'italic', 'strikethrough', 'inline_code', 'code_block', 'blockquote', 'inline_link', 'user_link', 'unordered_list', 'ordered_list'].map((k) => [k, 2])),
    file: Object.fromEntries(['m.image', 'm.video', 'm.audio', 'm.file', 'org.matrix.msc3245.voice', 'fi.mau.gif', 'm.sticker'].map((k) => [k, { mime_types: { 'image/jpeg': 2, 'image/png': 2, 'image/gif': 2, 'video/mp4': 2, 'audio/ogg': 1, 'application/pdf': 2 }, caption: 2, max_caption_length: 20000, max_size: 26214400, max_width: 2048, max_height: 2048, max_duration: 3600 }])) };
  const room = (rid: string, net: string, people: [string, string][], title: string | undefined, count: number, newest: number, photos: boolean) => {
    const bot = `@${net}bot:${HS}`, created = newest - 900 * DAY;
    const r: Room = { id: rid, state: [], timeline: [], members: new Map([[ME, 'Ty'], ...people]), receipts: new Map() };
    r.state.push(event(rid, bot, created, 'm.room.create', { creator: bot, room_version: '11' }, ''));
    for (const [uid, display] of r.members) r.state.push(event(rid, uid, created, 'm.room.member', { membership: 'join', displayname: display, ...(uid === ME ? {} : { avatar_url: `mxc://${HS}/tvar${next(40)}`, 'com.beeper.bridge.identifiers': [`${net}:${display.toLowerCase().replace(/\s/g, '.')}`], 'com.beeper.bridge.remote_id': uid.slice(1, 24) }) }, uid));
    if (title) r.state.push(event(rid, bot, created, 'm.room.name', { name: title }, ''));
    r.state.push(event(rid, bot, created, 'm.bridge', { bridgebot: bot, creator: bot, protocol: { id: PROTOCOL[net]![0], displayname: PROTOCOL[net]![1], avatar_url: `mxc://${HS}/znak-${net}`, external_url: 'https://example.org/' },
      channel: { id: title ?? people[0]![0], displayname: title ?? people[0]![1], receiver: 'login-1' }, 'com.beeper.room_type.v2': title ? 'group_dm' : 'dm' }, `fi.mau.${net}:${rid}`));
    r.state.push(event(rid, bot, created, 'com.beeper.room_features', features, bot));
    // The newest 60 within days, the older ones over years.
    let ts = newest;
    const back: MEvent[] = [];
    let last: MEvent | null = null;
    for (let k = 0; k < count; k++) {
      const sender = next(3) ? pick(people)[0] : ME;
      const pic = photos && next(12) === 0;
      const e: MEvent = event(rid, sender, ts, 'm.room.message', pic ? { msgtype: 'm.image', body: `foto-${k}.jpg`, url: `mxc://${HS}/snimka${next(60)}`, info: { mimetype: 'image/jpeg', w: 1200, h: 900, size: 240000 } } : { msgtype: 'm.text', body: line(), 'm.mentions': {} });
      if (last && next(9) === 0) back[back.length - 1]!.content = { ...last.content, 'm.relates_to': { 'm.in_reply_to': { event_id: e.event_id } } };
      if (sender === ME) back.push(event(rid, bot, ts + 900, 'com.beeper.message_send_status', { 'm.relates_to': { rel_type: 'm.reference', event_id: e.event_id }, network: net, status: 'SUCCESS', delivered_to_users: [people[0]![0]] }));
      if (next(6) === 0) back.push(event(rid, pick(people)[0], ts + 30_000, 'm.reaction', { 'm.relates_to': { rel_type: 'm.annotation', event_id: e.event_id, key: pick(['👍', '❤️', '😂', '😮']) } }));
      back.push(e);
      last = pic ? null : e;
      ts -= k < 60 ? MIN + next(3 * HOUR) : MIN + next(count > 5000 ? 4 * HOUR : 2 * DAY);
    }
    r.timeline = back.reverse();
    world.rooms.set(rid, r);
    return r;
  };
  const read = (r: Room) => { for (const [i, u] of [...r.members.keys()].entries()) if (u === ME || i < 25) r.receipts.set(u, r.timeline.at(-1)!.event_id); };

  world.paged = 40;
  const people = Array.from({ length: 900 }, (_, i) => name(i));
  let who = 0;
  const some = (net: string, n: number): [string, string][] => Array.from({ length: n }, () => { const i = who++ % 900; return [ghost(net, i), people[i]!]; });
  // The chat of a hundred screens and the group of a whole school, both talked in now.
  read(room(`!dlha:${HS}`, 'messenger', [[ghost('messenger', 99001), LONG_CHAT]], undefined, size.long, world.now - 4 * MIN, true));
  read(room(`!skola:${HS}`, 'whatsapp', some('whatsapp', 186), HUGE_GROUP, size.group, world.now - 3 * MIN, true));
  for (let i = 0; i < size.groups; i++) {
    const net = NETS[i % NETS.length]!;
    const n = i < 4 ? 90 - i * 8 : 4 + next(34);
    read(room(`!velka-skupina-${i}:${HS}`, net, some(net, n), `Skupina ${pick(WORDS)} ${i}`, 400 + next(1600), world.now - (i + 1) * 7 * HOUR, true));
  }
  // A few chats of thousands, most of a few hundred, many of a handful.
  const share = Array.from({ length: size.chats }, (_, i) => 1 / (i + 3));
  const sum = share.reduce((a, b) => a + b, 0);
  for (let i = 0; i < size.chats; i++) {
    const net = NETS[i % NETS.length]!;
    // every 16th is the person of the chat before it, on another network: a merged chat
    const person: [string, string] = i % 16 === 1 ? [ghost(net, 5000 + i), people[(i - 1) % 900]!] : [ghost(net, 5000 + i), people[i % 900]!];
    const r = room(`!velky-${i}:${HS}`, net, [person], undefined, Math.max(6, Math.round(size.rest * share[i]! / sum)), world.now - (i + 1) * (i < 60 ? 2 : 17) * HOUR, i % 3 === 0);
    if (i % 20 !== 3) read(r); // the others wait for him
  }
  // One word only one old message has.
  const old = world.rooms.get(`!velky-7:${HS}`)!.timeline.findLast((e, i, all) => i < all.length / 2 && e.content.msgtype === 'm.text')!;
  old.content = { ...old.content, body: `Ten ${RARE} hovoril o bocianoch.` };

  // The school's notices, all of them loaded.
  const edu = world.rooms.get(`!edupage:${HS}`)!;
  const teachers = [...edu.members.keys()].filter((u) => u !== ME);
  const notices: MEvent[] = [];
  for (let i = 0; i < size.edupage; i++) {
    const root = event(edu.id, pick(teachers), world.now - 2 * DAY - (size.edupage - i) * 6 * HOUR, 'm.room.message', { msgtype: 'm.text', body: line(), 'sk.karchi.edupage': { id: `n${i}`, kind: 'message' } });
    notices.push(root);
    if (i % 5 === 0) notices.push(event(edu.id, ME, root.origin_server_ts + HOUR, 'm.room.message', { msgtype: 'm.text', body: line(), 'm.relates_to': { rel_type: 'm.thread', event_id: root.event_id } }));
  }
  edu.timeline.unshift(...notices);
  world.account.set('sk.karchi.edupage.seen', Object.fromEntries(notices.map((e) => [e.event_id, e.origin_server_ts + DAY])));

  // Mail threads and old chats only the archive has, as its list gives them.
  world.more.chats = Array.from({ length: size.mails }, (_, i) => {
    const net = i % 13 === 0 ? 'instagram' : i % 10 < 3 ? 'outlook' : 'gmail';
    const from = people[(i * 31) % 900]!, addr = `${from.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/ /g, '.')}@firma${i % 240}.example`;
    const mail = net !== 'instagram', ts = world.now - 9 * DAY - i * 5 * HOUR, subject = line().slice(0, 60);
    let body = line();
    while (mail && body.length < 480) body += ` ${line()}`;
    return { id: `archive:${net}:velky-${i}`, network: net, title: mail ? `ty@example.com · ${subject}` : from,
      to: mail ? { app: net, mail: addr, subject: `Re: ${subject}`, account: 'ty@example.com' } : { app: 'instagram', query: from },
      last: { id: `stary-${i}`, ts, sender: mail ? `${from} <${addr}>` : from, me: false, body: body.slice(0, 500), preview: true, ...(mail ? { code: false } : {}) } };
  });
  const byId = new Map(world.more.chats.map((c) => [String(c.id), c]));
  world.more.messages = (chat) => {
    const c = byId.get(chat);
    if (!c) return null;
    const last = c.last as { id: string; ts: number; sender: string; body: string };
    return Array.from({ length: 6 }, (_, k) => ({ id: k === 5 ? last.id : `${last.id}-${k}`, ts: last.ts - (5 - k) * DAY, sender: k % 2 ? last.sender : 'Ty', me: k % 2 === 0, body: k === 5 ? last.body : line() }));
  };
  world.more.search = (q) => {
    const stems = q.toLowerCase().split(/\s+/).filter(Boolean);
    const out: Json[] = [];
    for (const c of world.more.chats) {
      const last = c.last as { body: string };
      if (stems.every((s) => last.body.toLowerCase().includes(s))) out.push({ ...(c.last as Json), room: c.id });
      if (out.length >= 100) break;
    }
    return out;
  };

  // A calendar with a year of lessons and more, and Feed's last days.
  const iso = (ts: number) => new Date(ts).toISOString().slice(0, 19) + 'Z';
  const monday = world.now - ((new Date(world.now).getDay() + 6) % 7) * DAY;
  const cals = (world.calendar.doc as { calendars: Json[] }).calendars;
  for (let c = 0; c < 10; c++) cals.push({ id: `velky-${c}`, name: `Kalendár ${c}`, color: pick(['#628790', '#4fae6b', '#e2c08d', '#a1d289']), visible: true, events: Array.from({ length: c === 9 ? 272 : 42 }, (_, i) => {
    const start = Math.floor((monday + (c === 9 ? (i % 60) - 7 : next(300) - 150) * DAY) / DAY) * DAY + (7 + next(11)) * HOUR;
    return { uid: `velky-${c}-${i}`, title: line().slice(0, 40), start: iso(start), end: iso(start + (30 + next(90)) * MIN), allDay: false, rrule: c < 3 && i % 2 ? { FREQ: 'WEEKLY', BYDAY: [pick(['MO', 'TU', 'WE', 'TH', 'FR'])] } : null, exdates: [], alarmMinutes: '', description: line(), notes: '', location: pick(WORDS) };
  }) });
  world.more.feed = Array.from({ length: 160 }, (_, i) => ({ id: `velky-${i}`, source: ['blog', 'kanal', 'x'][i % 3], kind: ['rss', 'youtube', 'x'][i % 3], at: world.now - (i + 1) * 40 * MIN, author: `${people[i % 30]}`, title: line().slice(0, 80), text: line(), url: 'https://example.org/', ...(i % 3 === 2 ? { name: people[i % 30] } : {}), ...(i % 2 ? { media: [{ type: 'image' }] } : {}) }));

  // The people map.
  const branches = Array.from({ length: 9 }, (_, b) => ({ id: `vetva${b}`, name: `Vetva ${b}`, color: pick(['#628790', '#4fae6b', '#e2c08d', '#a1d289', '#abe7e6']), subs: Array.from({ length: 4 }, (_, k) => ({ id: `s${k}`, name: `Časť ${k}` })) }));
  world.account.set('sk.karchi.friends', { at: world.now, branches, people: Array.from({ length: 400 }, (_, i) => ({ id: `clovek${i}`, name: people[i], b: [`vetva${i % 9}/s${next(4)}`, ...(next(4) ? [] : [`vetva${next(9)}`])], n: next(4000), first: '2021-03-01', last: '2026-11-01', rooms: i < size.chats ? [`!velky-${i}:${HS}`] : [] })) });
  world.account.set('m.direct', Object.fromEntries([...world.rooms.values()].filter((r) => r.members.size === 2).map((r) => [[...r.members.keys()][1], [r.id]])));
  // Every old chat and most of the live ones he once put away.
  world.account.set('sk.karchi.inbox', Object.fromEntries([...world.rooms.keys()].filter((_, i) => i % 3 === 2).map((k) => [k, { done: world.now - 400 * DAY }])));
  for (let i = 0; i < 60; i++) world.media.set(i < 40 ? `tvar${i}` : `x${i}`, world.media.get('av-tomas-m')!);
  for (let i = 0; i < 60; i++) world.media.set(`snimka${i}`, world.media.get('foto1')!);
}

/** What Labs lists: a chat with oneself of 300 links, notes and files in 30 days, and 40 people whose read question waits. */
export function growLabs(world: World) {
  world.ownThings();
  const own = [...world.rooms.values()].find((r) => r.id.startsWith('!ja-instagram'))!, words = (i: number, n: number) => Array.from({ length: n }, (_, k) => WORDS[(i * 13 + k * 7) % WORDS.length]).join(' ');
  own.timeline.unshift(...Array.from({ length: 300 }, (_, i): MEvent => ({ event_id: `$vec${i}`, room_id: own.id, sender: ME, type: 'm.room.message', origin_server_ts: world.now - (300 - i) * 2 * HOUR,
    content: i % 5 === 4 ? { msgtype: 'm.text', body: words(i, 9) } : { msgtype: 'm.text', body: i % 3 ? `https://example.com/clanok-${i}` : `${words(i, 5)} https://example.com/clanok-${i}`,
      'com.beeper.linkpreviews': [{ matched_url: `https://example.com/clanok-${i}`, 'og:title': words(i + 3, 7), 'og:description': words(i, 30) }] }, unsigned: {} })));
  own.timeline.sort((a, b) => a.origin_server_ts - b.origin_server_ts);
  world.account.set('sk.karchi.labs', { things: true, replies: true });
  let asked = 0;
  for (const r of world.rooms.values()) {
    if (!r.id.startsWith('!velky-') || r.members.size !== 2 || ++asked % 12) continue;
    const last = r.timeline.findLast((e) => e.type === 'm.room.message')!;
    last.sender = [...r.members.keys()].find((u) => u !== ME)!;
    last.origin_server_ts = Math.max(...r.timeline.map((e) => e.origin_server_ts), world.now - 12 * DAY);
    last.content = { msgtype: 'm.text', body: asked % 24 ? 'Prídeš v sobotu na skúšku?' : 'Tie noty by som potreboval čím skôr.' };
    r.timeline = [...r.timeline.filter((e) => e !== last && e.origin_server_ts <= last.origin_server_ts), last];
    world.readAt(r, ME, last.event_id, world.now - 9 * DAY);
  }
}

/** The next message that comes to the account: somebody writes into `room` (a chat's short id), or into any chat. */
export function arrive(world: World, n: number, room?: string) {
  const r = room ? world.rooms.get(`!${room}:${HS}`)! : [...world.rooms.values()][30 + (n * 37) % 400]!;
  const from = [...r.members.keys()].filter((u) => u !== ME);
  return world.say(r.id, from[n % from.length]!, `Prišla správa číslo ${n} a je v nej pár slov navyše.`, '');
}
