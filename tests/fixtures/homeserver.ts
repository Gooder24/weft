// A pretend Weft server: a homeserver, the bridges, archive, calendar and Feed in one Bun server on 127.0.0.1, filled
// with made-up people and chats on every network. `tools/demo` serves it for trying Weft; tests/bench measures the
// desktop shells against it (`extra` adds generated chats so the inbox is as long as a real one).
// Nothing leaves the machine: the page asks only this server, and it asks no one. What is sent stays in its memory;
// the people answer with canned lines. Every name, chat and mail here is invented.
import { existsSync, realpathSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { answer, BookError, bookType, cancel, editTypes, ownerView, request, slots, status, type Booking, type BookingStore } from '../../server/calendar/booking.ts';
import { bookAsset, bookHtml } from '../../server/calendar/book-html.ts';
import { HttpError } from '../../server/lib/hs.ts';
import { Mirror, type Event as MirrorEvent } from '../../server/mirror/index.ts';
import { MIRROR, MIRROR_STATE } from '../../app/src/mirror-text.ts';
import type { Pick, PickDay, PickDoc, PickFake, Truth } from '../../app/src/truth.ts';

export const HS = 'demo.localhost';
export const ME = `@you:${HS}`;
export const TOKEN = 'demo-token';
const MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;

/** A made-up grade book as the EduPage bridge writes it: a subject tested in points with its school's scale, two in marks. */
function gradeBook(now: number) {
  const scale = [{ upTo: 40, mark: '5' }, { upTo: 55, mark: '4' }, { upTo: 75, mark: '3' }, { upTo: 90, mark: '2' }, { upTo: 100, mark: '1' }];
  const pts = (id: string, days: number, title: string, value: number, max: number) => {
    const percent = Math.round(value / max * 1000) / 10;
    return { id, subject: '-7', title, date: now - days * DAY, value: String(value), max, percent, mark: scale.find((s) => percent <= s.upTo)!.mark, weight: 1, teacher: 'Mgr. Juraj Kollár', others: '', scale };
  };
  const mark = (id: string, subject: string, days: number, title: string, value: string, weight: number) =>
    ({ id, subject, title, date: now - days * DAY, value, weight, teacher: 'Mgr. Eva Šimková', others: '' });
  return {
    subjects: [{ id: '-7', name: 'Účtovníctvo', short: 'UCT', teacher: 'Mgr. Juraj Kollár' }, { id: '11', name: 'Matematika', short: 'MAT', teacher: 'Mgr. Eva Šimková' },
      { id: '12', name: 'Slovenský jazyk', short: 'SJL', teacher: 'Mgr. Eva Šimková' }, { id: '13', name: 'Dejepis', short: 'DEJ' }],
    grades: [pts('g1', 3, 'Test 3', 25, 37), mark('g2', '11', 5, 'Písomka', '2', 2), pts('g3', 9, 'Test 2', 21, 23), mark('g4', '12', 10, 'Diktát', '1', 1),
      mark('g5', '11', 14, 'Odpoveď', '3', 0.5), pts('g6', 20, 'Test 1', 9, 23), mark('g7', '11', 25, 'Test', '1', 1)],
  };
}

export type Json = Record<string, unknown>;
export type MEvent = { event_id: string; room_id: string; sender: string; origin_server_ts: number; type: string; content: Json; unsigned: Json; state_key?: string };
export type Room = { id: string; state: MEvent[]; timeline: MEvent[]; members: Map<string, string>; receipts: Map<string, string>;
  /** The server's count starts after this many events: any receipt of his that moves on starts it over (Tuwunel). */
  counted?: number };
type Change = { seq: number; room: string | null; kind: 'timeline' | 'typing' | 'receipt' | 'account' | 'join'; payload: unknown };
// content: what the message is beside its text (a file as a bridge brings it: msgtype, url, info).
type Said = [minutesAgo: number, who: string | null, text: string, content?: Json];
// track: a connector's shipment state (server/connect/track.ts), its times in minutes ago; its lines come as notices.
// profile: a connector's person (server/connect/types.ts Profile); such a chat also takes messages (its mails take replies).
type Chat = { id: string; net: string; people: string[]; name?: string; server?: [string, string]; messages: Said[]; track?: Json; profile?: Json };

// Each chat: its network (the m.bridge protocol the client knows), its people (ghost id, name) and its messages as
// (minutes ago, person or null for you, text). A group has a name; a one-to-one chat takes its person's.
const PEOPLE: Record<string, [string, string]> = {
  tomas_m: [`@facebook_100001:${HS}`, 'Tomáš Hruška'],
  tomas_w: [`@whatsapp_421900111222:${HS}`, 'Tomáš Hruška'],
  lucia: [`@instagram_200002:${HS}`, 'Lucia Králiková'],
  zuzka: [`@facebook_100003:${HS}`, 'Zuzana Poláková'],
  peter: [`@facebook_100004:${HS}`, 'Peter Malý'],
  marek: [`@whatsapp_421900333444:${HS}`, 'Marek Bielik'],
  jana: [`@whatsapp_421900888999:${HS}`, 'Jana Kováčová'],
  dano: [`@whatsapp_421900222333:${HS}`, 'Daniel Holý'],
  mama: [`@whatsapp_421900555666:${HS}`, 'Mama'],
  oco: [`@whatsapp_421900777888:${HS}`, 'Oco'],
  nova: [`@discord_900000000000000001:${HS}`, 'nova_byte'],
  kubo: [`@discord_900000000000000002:${HS}`, 'kubo'],
  vargova: [`@teams_6f1c2a4e-0000-4000-8000-000000000001:${HS}`, 'Ing. Jana Vargová'],
  ema: [`@matrix_ema=3aexample.org:${HS}`, 'Ema Rybárová'],
  kuba_x: [`@twitter_1500000001:${HS}`, 'Jakub Dev'],
  miro_tg: [`@telegram_77000001:${HS}`, 'Miro Kráľ'],
  hermes: [`@hermes:${HS}`, 'Hermes'],
  teacher: [`@edupage_ucitel_1001:${HS}`, 'Mgr. Eva Šimková'],
  teacher2: [`@edupage_ucitel_1002:${HS}`, 'Mgr. Juraj Kollár'],
  nina: [`@cx_cofounder_nina:${HS}`, 'Nina Horváthová'],
  yc: [`@cx_cofounder:${HS}`, 'Co-Founder Matching'], // the platform's own account, in every chat its connector makes (server/connect/host.ts ghost)
  rado: [`@cx_discordbot_7c1d2e3f4a5b:${HS}`, 'Rado Vývojár'], // writes to Karchi's own Discord bot
  zora_i: [`@instagram_200005:${HS}`, 'Zora Pekárová'],
  zora_s: [`@cx_snapchat_5a7a1b2c3d4e:${HS}`, 'Zora Pekárová'], // her Snapchat as the phone's notifications bring it
  ali: [`@cx_orders_ali:${HS}`, 'AliExpress'],
  packeta: [`@cx_packeta:${HS}`, 'Packeta'],
};
// Someone on Discord who is not Karchi's friend (GET /_demo/stranger makes their DM).
const STRANGER_ID = '900000000000000003';
const STRANGER: [string, string] = [`@discord_${STRANGER_ID}:${HS}`, 'riko_kocky'];
const STRANGER_ROOM = `!riko:${HS}`;
const BRIDGES: Record<string, [string, string]> = {
  messenger: ['facebookgo', 'Messenger'], instagram: ['instagramgo', 'Instagram'], whatsapp: ['whatsapp', 'WhatsApp'],
  discord: ['discord', 'Discord'], teams: ['teams', 'Microsoft Teams'], matrix: ['matrix', 'Matrix'], twitter: ['twitter', 'X'], telegram: ['telegram', 'Telegram'],
  cofounder: ['cofounder', 'Co-Founder Matching'], // a connector's chat (server/connect): read-only, made from mails
  orders: ['orders', 'Objednávky'], packeta: ['packeta', 'Packeta'],
  discordbot: ['discordbot', 'Discord bot'], // Karchi's own bot (server/connect/discord.ts)
  snapchat: ['snapchat', 'Snapchat'], // from the phone's notifications (server/connect/connectors/phone.ts SOCIAL)
};
// What each bridge announces of its rooms (com.beeper.room_features), as the real ones did on 2026-12-25; the legacy
// Discord bridge, Teams and the connectors announce nothing. `members` only in groups.
const META = { edit: 2, edit_max_age: 900, edit_max_count: 5, delete: 2, reaction: 2, reply: 2, members: { invite: 2, kick: 2 } };
const FEATURES: Record<string, Json> = {
  messenger: META, instagram: { ...META, members: { ...META.members, leave: 2 } },
  whatsapp: { edit: 2, edit_max_age: 900, delete: 2, delete_max_age: 172800, reaction: 2, reply: 2, members: { invite: 2, kick: 2, leave: 2 } },
  matrix: { edit: 2, delete: 2, reaction: 2, reply: 2 }, telegram: { edit: 2, delete: 2, reaction: 2, reply: 2 },
  twitter: { edit: -2, delete: -2, delete_for_me: true, reaction: 2, reply: 2 },
};
// WhatsApp contacts Karchi saved in his phone and has no chat with: Nikola can be added to a group, Lea's privacy says no.
const CONTACTS: Record<string, Json[]> = {
  whatsapp: [['421900666111', 'Nikola Vážna'], ['421900666222', 'Lea Tichá']].map(([id, name]) => ({ id, name: `${name} (WA)`, mxid: `@whatsapp_${id}:${HS}`, identifiers: [`tel:+${id}`] })),
  telegram: [{ id: '77000009', name: 'Tibor Telegramový', mxid: `@telegram_77000009:${HS}`, identifiers: ['telegram:tibor_tg'] }],
};
const PRIVATE = `@whatsapp_421900666222:${HS}`;
const CHATS: Chat[] = [
  { id: 'tomas-m', net: 'messenger', people: ['tomas_m'], messages: [
    [190, 'tomas_m', 'Ideš v sobotu na ten koncert?'], [186, null, 'Asi hej, ešte riešim lístok'],
    [40, 'tomas_m', 'Lístky sú ešte na stránke, ale miznú'], [39, 'tomas_m', 'Zajtra o 17:00 pred vchodom?']] },
  { id: 'tomas-w', net: 'whatsapp', people: ['tomas_w'], messages: [
    // files as a bridge brings them (FILES below): a photo, a video with its picture, a voice message and a document
    [4 * DAY / MIN + 4, 'tomas_w', 'vylet.png', { msgtype: 'm.image', url: `mxc://${HS}/foto1`, info: { mimetype: 'image/png', w: 1600, h: 1200, size: 68 } }],
    [4 * DAY / MIN + 3, 'tomas_w', 'vylet.mp4', { msgtype: 'm.video', url: `mxc://${HS}/video1`, info: { mimetype: 'video/mp4', w: 320, h: 240, size: 5, thumbnail_url: `mxc://${HS}/video1t` } }],
    [4 * DAY / MIN + 2, 'tomas_w', 'hlasovka.ogg', { msgtype: 'm.audio', url: `mxc://${HS}/hlas1`, info: { mimetype: 'audio/ogg', size: 4, duration: 3000 } }],
    [4 * DAY / MIN + 1, 'tomas_w', 'trasa.gpx', { msgtype: 'm.file', url: `mxc://${HS}/subor1`, info: { mimetype: 'application/gpx+xml', size: 5 } }],
    // a one-time location as the WhatsApp bridge sends it (geo_uri, a body with its name, address and maps address)
    [3 * DAY / MIN + 1, 'tomas_w', 'Location: Chata pod Kriváňom\nHorská 12, Podbanské\nhttps://maps.google.com/?q=49.14211,19.91234',
      { msgtype: 'm.location', geo_uri: 'geo:49.14211,19.91234' }],
    [3 * DAY / MIN, 'tomas_w', 'Pošli mi potom tie fotky z výletu'], [3 * DAY / MIN - 5, null, 'Jasné, večer']] },
  { id: 'lucia', net: 'instagram', people: ['lucia'], messages: [
    [300, 'lucia', 'videla si ten reel o kreslení svetla? 😄'], [290, null, 'hahaha áno, skúsim to cez víkend'],
    [12, 'lucia', 'tak čo, vyšlo to?']] },
  { id: 'krivan', net: 'messenger', name: 'Výlet na Kriváň', people: ['tomas_m', 'zuzka', 'peter'], messages: [
    [26 * 60, 'zuzka', 'Kto má na Kriváň čelovku navyše?'], [25 * 60, 'peter', 'Ja mám dve'], [25 * 60 - 3, null, 'Super, beriem jednu'],
    [95, 'zuzka', 'Odchod v piatok o 6:30 zo stanice'], [90, 'tomas_m', '👍']] },
  { id: 'marek', net: 'whatsapp', people: ['marek'], messages: [
    [8 * 60, 'marek', 'Máš ešte ten kábel na projektor?'], [7 * 60, null, 'Mám, prinesiem ho zajtra'],
    [6 * 60, 'marek', 'Ďakujem!']] },
  { id: 'rodina', net: 'whatsapp', name: 'Rodina', people: ['mama', 'oco'], messages: [
    [5 * 60, 'mama', 'Kto príde v nedeľu na obed?'], [4 * 60, 'oco', 'Ja určite'],
    // a live location the WhatsApp bridge cannot carry: only its notice comes
    [4 * 60 - 1, 'oco', 'Started sharing live location: idem z práce\n\nUse the WhatsApp app to see the location.', { msgtype: 'm.notice' }], [61, 'mama', 'Upečiem koláč 🍰']] },
  // After his receipt: a message Dano deleted (30 min ago) and then Jana's 👍 on Karchi's message (20 min ago).
  // Karchi wrote there days ago, so a closed reading window holds both (what answers him today would not wait).
  { id: 'kurz', net: 'whatsapp', name: 'Kurz kreslenia', people: ['jana', 'dano'], messages: [
    [3 * DAY / MIN, 'jana', 'Prinesiete si vlastné uhle?'], [3 * DAY / MIN - 4, null, 'Ja hej, mám dva'], [50, 'dano', 'Ja nie, požičiam si']] },
  { id: 'nova', net: 'discord', people: ['nova'], messages: [
    [2 * DAY / MIN, 'nova', 'gg, zajtra ďalšie kolo?'],
    // Discord channels as mautrix-discord names them: one Weft has (Pixel Club's #general), one it does not.
    [2 * DAY / MIN - 5, 'nova', `pravidlá sú v #general (https://matrix.to/#/!pixel:${HS}) a výsledky v #turnaj (https://matrix.to/#/!turnaj:${HS})`,
      { format: 'org.matrix.custom.html', formatted_body: `pravidlá sú v <a href="https://matrix.to/#/!pixel:${HS}">#general</a> a výsledky v <a href="https://matrix.to/#/!turnaj:${HS}">#turnaj</a>` }],
    [2 * DAY / MIN - 7, 'nova', `kto ide? #general (https://matrix.to/#/!pixel:${HS})`], [2 * DAY / MIN - 10, null, 'jasne, o ôsmej']] },
  { id: 'pixel', net: 'discord', name: '#general', server: ['800000000000000001', 'Pixel Club'], people: ['nova', 'kubo'], messages: [
    [70, 'kubo', 'nová verzia pixel editora je vonku'], [68, 'nova', 'konečne vrstvy!'], [20, 'kubo', 'kto robí výzvu na tento týždeň?']] },
  { id: 'vargova', net: 'teams', people: ['vargova'], messages: [
    [22 * 60, 'vargova', 'Dobrý deň, pošlete mi prosím do piatka prezentáciu?'], [21 * 60, null, 'Dobrý deň, áno, pošlem ju do štvrtka.']] },
  { id: 'ema', net: 'matrix', people: ['ema'], messages: [
    [9 * 60, 'ema', 'Skúšam ten tvoj most na Matrix, ide to aj šifrovane?'], [8 * 60, null, 'Áno, Weft má vlastné zariadenie s kľúčmi'],
    [50, 'ema', 'Paráda, tak píšem sem']] },
  // X direct messages (mautrix-twitter, its m.bridge protocol „twitter“).
  { id: 'kuba-x', net: 'twitter', people: ['kuba_x'], messages: [
    [2 * DAY / MIN, 'kuba_x', 'videl som tvoj post o Wefte, dá sa to niekde skúsiť?'], [2 * DAY / MIN - 15, null, 'jasné, pošlem ti odkaz']] },
  // Telegram messages (mautrix-telegram, its m.bridge protocol „telegram“).
  { id: 'miro-tg', net: 'telegram', people: ['miro_tg'], messages: [
    [2 * DAY / MIN + 5, 'miro_tg', 'pošleš mi na Telegrame tú adresu na sobotu?'], [2 * DAY / MIN - 10, null, 'jasné, píšem ju sem']] },
  // One person on Instagram and on Snapchat (the phone's notifications): the same full name merges them into one row.
  { id: 'zora-i', net: 'instagram', people: ['zora_i'], messages: [
    [3 * DAY / MIN, 'zora_i', 'pozri si môj príbeh'], [3 * DAY / MIN - 30, null, 'pozriem večer']] },
  { id: 'zora-s', net: 'snapchat', people: ['zora_s'], messages: [
    [3 * DAY / MIN + 20, 'zora_s', 'sent you a Snap'], [3 * DAY / MIN + 10, 'zora_s', 'ideš zajtra von?']] },
  // What Karchi's Discord bot brought: Rado wrote to the bot; then Karchi sent it Rado's message from another chat.
  { id: 'rado-bot', net: 'discordbot', people: ['rado'], messages: [
    [3 * DAY / MIN + 200, 'rado', 'ahoj, dá sa export aj do CSV?'], [3 * DAY / MIN + 190, null, 'áno, od verzie 1.4'],
    [3 * DAY / MIN + 100, 'rado', 'po aktualizácii mi appka padne hneď pri štarte', { 'sk.karchi.connect': { connector: 'discordbot', sent: 'https://discord.com/channels/@me/900000000000000071/900000000000000072' } }]] },
  { id: 'cofounder-nina', net: 'cofounder', name: 'Nina Horváthová', people: ['yc', 'nina'], messages: [
    [5 * DAY / MIN, 'nina', 'Ahoj, videla som tvoj profil. Máš čas na krátky hovor?'], [5 * DAY / MIN - 90, null, 'Ahoj, jasné, zajtra večer?'],
    [4 * DAY / MIN, 'nina', 'Zajtra o 19:00 mi vyhovuje.']],
    profile: { location: 'Brno, Czechia', about: 'Staviam appky pre školy, hľadám technického spoluzakladateľa.',
      facts: [['Has idea', 'Committed to an idea'], ['Technical', 'No']], sections: [['Education', 'Masarykova univerzita, 2027'], ['Interests', 'Education/Edtech, Consumer']] } },
  // Shipments: one stuck after customs for days (late), one waiting in a box for Karchi with its code and last day.
  { id: 'lampa', net: 'orders', name: 'Pixel Lamp Retro Desk Light…', people: ['ali'], messages: [
    [9 * DAY / MIN, 'ali', 'Objednávka 3000000000000001 je odoslaná.'], [6 * DAY / MIN, 'ali', 'Balík LP00123456789 prešiel colnicou.']],
    track: { stage: 'cleared', label: 'Preclená', percent: 70, since: 6 * DAY / MIN, at: 6 * DAY / MIN, due: 2 * DAY / MIN, next: 'prevezme ju kuriér na Slovensku',
      why: 'po preclení ju ešte neprevzal kuriér na Slovensku', abroad: true, parcel: 'LP00123456789' } },
  { id: 'zbox', net: 'packeta', name: 'Zásielka Z 111 2222 333 od Obchodík', people: ['packeta'], messages: [
    [2 * DAY / MIN, 'packeta', 'Packeta ju prevzala a doručí ju do Z-BOXu.'], [3 * 60, 'packeta', 'Pripravená na vyzdvihnutie: Z-BOX Námestie 3, do pondelka, kód 482913.']],
    track: { stage: 'ready', label: 'Na vyzdvihnutie', percent: 90, since: 3 * 60, at: 3 * 60, due: -2 * DAY / MIN, until: -2 * DAY / MIN, next: 'vyzdvihneš ju', why: '',
      needs: 'Vyzdvihni ju: Z-BOX Námestie 3, kód 482913.', where: 'Z-BOX Námestie 3', carrier: 'Packeta', parcel: 'Z1112222333' } },
  { id: 'hermes', net: 'hermes', people: ['hermes'], messages: [
    [30, 'hermes', 'Ranný prehľad: 3 nové správy, zajtra test z matematiky, v piatok výlet.']] },
];
const EDUPAGE: Said[] = [
  [2 * DAY / MIN, 'teacher', 'Dobrý deň, v pondelok píšeme test z derivácií. Prineste si kalkulačky.'],
  [DAY / MIN, 'teacher2', 'Exkurzia do planetária sa presúva na štvrtok, odchod o 8:00 pred školou.'],
  [150, 'teacher', 'Domáca úloha: príklady 4 až 9 na strane 112, do stredy.'],
];
// Gmail and Outlook threads, read-only archive chats: network, id, subject, messages (minutes ago, sender as the mail
// names it or null for Karchi's own, text). Maily groups them by the sender's address.
// A mail's files as the archive lists them (server/archive/core.ts): `here` false is one asus has not (a Discord
// attachment nobody opened), which Weft may ask for only on a click.
const MAIL: [string, string, string, [number, string | null, string, Json[]?][]][] = [
  ['gmail', 'kurz', 'Fotky z kurzu fotografie', [[9 * 60, 'Martin Novotný <martin.novotny@example.com>', 'Ahoj, posielam odkaz na fotky z kurzu. Najlepšie sú tie zo západu slnka.', [
    { id: 7001, name: 'zapad-slnka.png', kind: 'image', mime: 'image/png', size: 68, here: true, w: 320, h: 240 },
    { id: 7002, name: 'program-kurzu.pdf', kind: 'file', mime: 'application/pdf', size: 8, here: true },
    { id: 7003, name: 'stary-subor.bin', kind: 'file', mime: 'application/octet-stream', size: 5, here: false },
    { id: 7004, name: 'velka-mapa.png', kind: 'image', mime: 'image/png', size: 68, here: true, w: 4000, h: 3000 }]]]],
  ['gmail', 'kniznica', 'Pripomienka: vrátenie knihy', [[30 * 60, 'Mestská knižnica <kniznica@mesto.example>', 'Dobrý deň, výpožička „Malý princ“ končí o 3 dni.']]],
  ['outlook', 'rozvrh', 'Zmena rozvrhu na budúci týždeň', [[4 * 60, 'Študijné oddelenie <studijne@skola.example>', 'V utorok odpadá 3. hodina, náhradou je konzultácia v piatok.\n[Príloha: rozvrh-januar.png]\n[Príloha: konzultacie.docx]', [
    // Outlook gives a mail's files one by one, so asus takes each once it is opened
    { id: 7005, name: 'rozvrh-januar.png', kind: 'file', mime: 'image/png', size: 68, here: false },
    { id: 7006, name: 'konzultacie.docx', kind: 'file', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 9, here: false }]]]],
  ['gmail', 'kod-412', 'Kód #412: Rust na mikrokontroléroch', [[2 * 60, 'Týždenník Kód <newsletter@kod.example>', 'Tento týždeň: Rust na mikrokontroléroch, nový Bun a prečo sa oplatí čítať zdrojáky.']]],
  ['gmail', 'kod-411', 'Kód #411: SQLite všade', [[6 * DAY / MIN, 'Týždenník Kód <newsletter@kod.example>', 'SQLite v prehliadači, na serveri aj v telefóne.']]],
  ['gmail', 'kod-410', 'Kód #410: Malé webové appky', [[13 * DAY / MIN, 'Týždenník Kód <newsletter@kod.example>', 'Ako postaviť appku bez frameworku.']]],
  ['gmail', 'eshop-zlava', 'Zľava 20 % na všetky zdroje', [[20 * 60, 'E-shop Komponenty <novinky@komponenty.example>', 'Len do nedele: zľava 20 % na zdroje a káble.']]],
  ['gmail', 'balik', 'Zásielka je pripravená na vyzdvihnutie', [[50, 'Balíkobox <noreply@balikobox.example>', 'Vaša zásielka čaká v boxe Námestie 3, kód 4821, do piatka.']]],
  // A one-time code (the corner window's): never in the inbox or Maily unless Settings → Labs lets it in.
  ['gmail', 'overenie', 'Overenie prihlásenia', [[1, 'Účet Príklad <no-reply@ucet.example>', 'Tvoj overovací kód je 482913. Platí 10 minút.']]],
];
const MAIL_ACCOUNT: Record<string, string> = { gmail: 'ty@example.com', outlook: 'ty@skola.example' };
const addrOf = (sender: string | null) => /<([^<>]+)>/.exec(sender ?? '')?.[1] ?? '';
// Nechcem: how the made-up senders offer unsubscribing (server/connect/unsubscribe.ts answers so); nothing leaves.
const UNSUB: Record<string, { how: string; site: string; url?: string; error?: string; group?: string }> = {
  // writes through a discussion list: the host never leaves it by itself
  'studijne@skola.example': { how: 'mail', site: 'googlegroups.com', group: 'oznamy' },
  // every mail of theirs deleted in Gmail meanwhile: the host cannot read how they offer it
  'noreply@balikobox.example': { how: 'none', site: '', error: 'Ich maily už v schránke nie sú, takže sa nedá zistiť, ako sa odhlásiť.' },
  'newsletter@kod.example': { how: 'click', site: 'kod.example' },
  'novinky@komponenty.example': { how: 'mail', site: 'komponenty.example' },
  'kniznica@mesto.example': { how: 'web', site: 'mesto.example', url: 'https://mesto.example/odber' },
};
const REPLIES = ['Super, ďakujem!', 'Jasné 👍', 'Dobre, dám vedieť.', 'Haha, presne tak', 'Ok, platí.'];

// Generated chats for a long inbox (`extra`): names and lines picked by a fixed sequence, so every run is the same.
const FIRST = ['Adam', 'Barbora', 'Cyril', 'Dana', 'Erik', 'Filip', 'Gabriela', 'Hana', 'Igor', 'Jana', 'Kamil', 'Lenka', 'Matej', 'Nina', 'Oskar', 'Petra', 'Róbert', 'Simona', 'Tibor', 'Veronika'];
const LAST = ['Novák', 'Horváth', 'Kováč', 'Varga', 'Tóth', 'Nagy', 'Baláž', 'Molnár', 'Szabó', 'Lukáč', 'Kráľ', 'Gajdoš'];
const LINES = ['Ahoj, máš chvíľu?', 'Zajtra o 17:00 pri fontáne?', 'Poslal som ti tie poznámky.', 'Vďaka, presne toto som hľadal 🙂',
  'Kedy sa vrátiš z výletu?', 'Neviem, ešte uvidím podľa počasia.', 'Videl si ten nový film?', 'Hej, bol fakt dobrý, hlavne koniec.',
  'Prídeš v piatok na tréning?', 'Asi áno, ak stihnem autobus.', 'Pošli mi prosím ten odkaz ešte raz.', 'Super, dám vedieť večer.',
  'Toto je trochu dlhšia správa, aby sa bublina zalomila na viac riadkov a meranie videlo aj taký text v zozname aj v chate.',
  'ok', 'Haha 😄', 'Kde ste teraz?', 'Už idem, som tam o desať minút.', 'Máš ešte ten kábel?', 'Jasné, prinesiem ho.', 'Dobrú noc!'];
const NETS = ['messenger', 'whatsapp', 'instagram', 'discord', 'teams', 'matrix'];
const GHOST: Record<string, (n: number) => string> = {
  messenger: (n) => `@facebook_${110000 + n}:${HS}`, whatsapp: (n) => `@whatsapp_4219011${String(n).padStart(5, '0')}:${HS}`,
  instagram: (n) => `@instagram_${210000 + n}:${HS}`, discord: (n) => `@discord_9100000000000${String(n).padStart(5, '0')}:${HS}`,
  teams: (n) => `@teams_7f1c2a4e-0000-4000-8000-${String(n).padStart(12, '0')}:${HS}`, matrix: (n) => `@matrix_gen${n}=3aexample.org:${HS}`,
};

function generated(count: number, messages: number): { people: Record<string, [string, string]>; chats: Chat[] } {
  const people: Record<string, [string, string]> = {};
  const chats: Chat[] = [];
  let r = 7;
  const next = () => (r = (r * 1103515245 + 12345) % 2147483648);
  for (let i = 0; i < count; i++) {
    const net = NETS[i % NETS.length]!;
    const key = `gen${i}`;
    people[key] = [GHOST[net]!(i), `${FIRST[i % FIRST.length]!} ${LAST[Math.floor(i / FIRST.length) % LAST.length]!}`];
    // the newest message of chat i is i hours ago, its others before it, a few minutes apart
    const newest = 60 * (i + 1) + (next() % 50);
    const said: Said[] = [];
    for (let k = messages - 1; k >= 0; k--) said.push([newest + k * (3 + (next() % 40)), next() % 3 ? key : null, LINES[next() % LINES.length]!]);
    // two old messages of one minute in a long chat: their order is the one the server gave them in
    if (messages > 100) said[11]![0] = said[10]![0];
    // and nine of one minute over the 80th newest, where the device's small copy of a chat ends and its whole one goes on
    if (messages > 100) {
      const newestFirst = [...said].sort((a, b) => a[0] - b[0]);
      for (const s of newestFirst.slice(75, 84)) s[0] = newestFirst[79]![0];
    }
    // and an old message with words no other has: found only where the old messages are searched
    if (messages > 100) said[5]![2] = 'Kľúč od chaty je pod kvetináčom pri dverách.';
    // and one of Karchi's own (an edit of it from another device is never held for a reading window)
    if (messages > 100) said[14]![2] = 'Stan je v pivnici.';
    if (messages > 100) said[17]![2] = 'Lampa je v sklade.';
    if (messages > 100) said[23]![2] = 'Kanvica je v kuchyni.';
    // and an old reply: the words it quotes are not its own
    if (messages > 100) said[20] = [said[20]![0], said[20]![1], 'Dohodnuté, prídem.', { body: '> <@niekto:example.org> Vezmi aj karimatku.\n\nDohodnuté, prídem.' }];
    if (messages > 100) said[8] = [said[8]![0], null, 'Bicykel je požičaný u suseda do nedele.'];
    chats.push({ id: `gen-${i}`, net, people: [key], messages: said });
  }
  return { people, chats };
}

/** An ISO time `days` from today at hour:minute, local time. */
function dayAt(days: number, hour: number, minute = 0): string {
  const d = new Date();
  d.setHours(hour, minute, 0, 0);
  d.setDate(d.getDate() + days);
  const off = -d.getTimezoneOffset();
  const pad = (n: number) => String(Math.abs(n)).padStart(2, '0');
  const local = new Date(d.getTime() + off * MIN).toISOString().slice(0, 19);
  return off ? `${local}${off < 0 ? '-' : '+'}${pad(Math.trunc(off / 60))}${pad(off % 60)}` : `${local}Z`;
}

function calendarDoc() {
  const ev = (uid: string, title: string, days: number, h: number, m: number, mins: number, more: Json = {}) => ({
    uid, title, start: dayAt(days, h, m), end: dayAt(days, h + Math.floor((m + mins) / 60), (m + mins) % 60),
    allDay: false, rrule: null, exdates: [], alarmMinutes: '', description: '', notes: '', location: '', ...more });
  return { schema: 2, calendars: [
    { id: 'osobne', name: 'Osobné', color: '#628790', visible: true, events: [
      ev('koncert', 'Koncert', 1, 17, 0, 120, { location: 'Mestská hala' }),
      ev('zbor', 'Zbor', 0, 18, 0, 90, { rrule: { FREQ: 'WEEKLY', BYDAY: ['MO', 'WE'] } }),
      ev('krivan', 'Výlet na Kriváň', 3, 6, 30, 600)] },
    { id: 'skola', name: 'Škola', color: '#4fae6b', category: 'school', visible: true, events: [
      ev('mat', 'Matematika', 0, 8, 0, 45, { rrule: { FREQ: 'WEEKLY', BYDAY: ['MO', 'TU', 'TH'] } }),
      ev('fyz', 'Fyzika', 0, 9, 50, 45, { rrule: { FREQ: 'WEEKLY', BYDAY: ['MO', 'WE', 'FR'] } }),
      ev('test', 'Test: derivácie', 4, 10, 45, 45),
      ev('planetarium', 'Exkurzia: planetárium', 2, 8, 0, 240)] },
  ] };
}

/** The Outlook and Teams calendar as the Microsoft bridge answers it: Karchi's own (a series he calls, an invitation
 *  that waits for his answer) and a colleague's shared one he may only read. Times come in UTC. */
const MS_ME = 'ty@skola.example.org';
function msWorld() {
  const utc = (t: string) => new Date(t).toISOString().replace(/\.\d+Z$/, 'Z');
  const ev = (id: string, title: string, days: number, h: number, mins: number, more: Json = {}): Json => ({
    id, title, start: utc(dayAt(days, h)), end: utc(dayAt(days, h + Math.floor(mins / 60), mins % 60)), allDay: false, location: '', notes: '', reminder: 15, online: false, joinUrl: '',
    webLink: `https://outlook.office365.com/owa/?itemid=${id}`, organizer: { name: 'Ty', address: MS_ME }, isOrganizer: true, attendees: [], answer: 'organizer', series: '', cancelled: false, showAs: 'busy', ...more });
  const jana = { name: 'Ing. Jana Vargová', address: 'vargova@skola.example.org' };
  return [
    { id: 'ms-own', name: 'Calendar', color: '', canEdit: true, isDefault: true, owner: 'Ty', mine: true, events: [
      ...[0, 7, 14].map((d) => ev(`porada-${d}`, 'Porada tímu', d, 11, 60, { series: 'porada', online: true, joinUrl: 'https://teams.microsoft.com/l/meetup-join/porada', location: 'Microsoft Teams Meeting', attendees: [{ ...jana, answer: 'accepted' }] })),
      ev('kontrola', 'Kontrola projektu', 1, 12, 60, { isOrganizer: false, organizer: jana, answer: 'notResponded', attendees: [{ name: 'Ty', address: MS_ME, answer: 'none' }] })] },
    { id: 'ms-jana', name: 'Kalendár', color: '#c98f7a', canEdit: false, isDefault: false, owner: jana.name, mine: false, events: [ev('skolenie', 'Školenie Jany', 2, 13, 60, { organizer: jana })] },
  ] as { id: string; canEdit: boolean; events: Json[]; [k: string]: unknown }[];
}

/** Microsoft To Do and a team's channels as the bridge answers them (matrix-microsoft tasks.go, channels.go). */
function msParts() {
  const task = (id: string, title: string, days: number | null, more: Json = {}): Json => ({ id, title, notes: '', due: days === null ? '' : dayAt(days, 0).slice(0, 10), important: false, done: false, repeats: false, steps: 0, stepsDone: 0, ...more });
  return {
    lists: [
      { id: 'todo', name: 'Úlohy', isDefault: true, flagged: false, tasks: [task('odber', 'Skontrolovať odberné miesta', 0, { important: true, steps: 3, stepsDone: 1 }), task('cennik', 'Poslať cenník', -2), task('skolenie', 'Pripraviť školenie', 5, { notes: 'miestnosť 204' }), task('nazad', 'Zálohovať počítač', null)] },
      { id: 'flag', name: 'Flagged Emails', isDefault: false, flagged: true, tasks: [task('mail', 'Re: Zmluva', null)] },
    ] as { id: string; name: string; flagged: boolean; tasks: Json[]; [k: string]: unknown }[],
    teams: [{ id: 'tim-1', name: 'Projekt Mesto', channels: [{ id: '19:vseob@thread.tacv2', name: 'Všeobecné', on: false, room: '' }, { id: '19:data@thread.tacv2', name: 'Dáta', on: false, room: '' }] }],
    status: '',
  };
}

const SVG = (bg: string, fg: string, x: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640"><rect width="640" height="640" fill="${bg}"/><circle cx="${x}" cy="300" r="140" fill="${fg}"/><rect x="0" y="470" width="640" height="170" fill="${fg}" opacity=".5"/></svg>`;
// source, kind, minutes ago, author, title, text, picture colours or null
const FEED_ITEMS: [string, string, number, string, string, string, [string, string] | null][] = [
  ['blog', 'rss', 50, 'Malý technický blog', 'Prečo si postaviť vlastný domáci server', 'Stačí starý notebook, pár hodín a chuť skúšať. Tu je, čo sa nám osvedčilo.', ['#0a1512', '#628790']],
  ['kanal', 'youtube', 180, 'Kreslenie svetlom', 'Ako odfotiť svetelné kresby mobilom', '', ['#1a2320', '#e2c08d']],
  ['x', 'x', 240, 'opensource_sk', 'Open-source víkend v Bratislave: prihlasovanie je otvorené.', 'Open-source víkend v Bratislave: prihlasovanie je otvorené. Prídu aj ľudia z Matrixu.', null],
  ['blog', 'rss', 26 * 60, 'Malý technický blog', 'Matrix mosty v praxi', 'Ako spojiť chaty z rôznych sietí do jedného klienta a čo pritom stráži pred banom.', ['#26302c', '#abe7e6']],
  ['kanal', 'youtube', 30 * 60, 'Kreslenie svetlom', 'Dlhá expozícia bez statívu', '', ['#000a07', '#a1d289']],
];
const SOURCES = [{ id: 'blog', url: 'https://blog.example.org/feed.xml', name: 'Malý technický blog' },
  { id: 'kanal', url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCdemo', name: 'Kreslenie svetlom', kind: 'youtube' },
  { id: 'x', url: 'https://x.com/opensource_sk', name: '@opensource_sk', kind: 'x', category: 'Open-source platby' }];

const jana = (n: number, user: string, about?: Json) => ({ id: `77000${n}`, name: 'Jana Kováčová', identifiers: [`instagram:${user}`], about });
const FOUND: Record<string, ({ id: string; name: string; identifiers?: string[]; about?: Json })[]> = {
  instagram: [
    jana(1, 'jana.kvcv', { username: 'jana.kvcv', mutual_count: 5, mutual: ['evka.b', 'ivo_h'], you_follow: false, follows_you: true }),
    jana(2, 'kovacova_jana', { username: 'kovacova_jana', mutual_count: 0, mutual: [], you_follow: false, follows_you: false }),
    jana(3, 'janka.k', { username: 'janka.k', mutual_count: 1, mutual: ['tomas.r'], you_follow: true, follows_you: false }),
    jana(4, 'jk_foto', { username: 'jk_foto', mutual_count: 0, mutual: [] }),
    jana(5, 'jana5', { username: 'jana5', mutual_count: 0, mutual: [] }),
    jana(6, 'kovacovaj', { username: 'kovacovaj', mutual_count: 2, mutual: ['evka.b', 'tomas.r'] }),
    jana(7, 'jana.nikto'), // Instagram has had enough by then
  ],
  messenger: [{ id: '880001', name: 'Jana Kováčová', about: { context: 'Košice · 3 spoloční priatelia' } }, { id: '880002', name: 'Jana Kováčová', about: { context: '' } }],
  whatsapp: [],
};
const CLOSED = [{ username: 'jana.kovacova.art', name: 'Jana Kováčová', verified: false }];
const LOGINS: Record<string, Json[]> = {
  edupage: [{ id: 'demo', name: 'Ty (Gymnázium Príklad)', state: { state_event: 'CONNECTED' } }],
  messenger: [{ id: '100000', name: 'Ty', state: { state_event: 'CONNECTED' } }],
  instagram: [{ id: '200000', name: 'ty.demo', state: { state_event: 'CONNECTED' } }],
  whatsapp: [{ id: '421900000000', name: '+421 900 000 000', state: { state_event: 'CONNECTED' } }],
  teams: [{ id: 'demo-teams', name: 'ty@skola.example.org', state: { state_event: 'CONNECTED' } }],
  gmail: [{ id: 'ty@example.com', name: 'ty@example.com', state: { state_event: 'CONNECTED' } }],
  outlook: [{ id: 'demo-outlook', name: 'ty@skola.example.org', state: { state_event: 'CONNECTED' } }],
  matrix: [{ id: 'ty_example_org', name: '@ty:example.org', state: { state_event: 'CONNECTED' } }],
  twitter: [{ id: '1500000000', name: '@ty_demo', state: { state_event: 'CONNECTED' } }],
  telegram: [{ id: '77000000', name: '+421 900 111 222', state: { state_event: 'CONNECTED' } }],
};

// The files of the made-up messages: a 1×1 PNG for every picture, a few bytes for the rest.
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0)).buffer as ArrayBuffer;
const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
// Profile pictures: Tomáš has one on Messenger and another on WhatsApp (his merged chat's profile shows both).
const png = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer as ArrayBuffer;
const AVATARS: Record<string, string> = { [`@facebook_100001:${HS}`]: `mxc://${HS}/av-tomas-m`, [`@whatsapp_421900111222:${HS}`]: `mxc://${HS}/av-tomas-w` };
const FILES: [string, ArrayBuffer, string][] = [
  ['av-tomas-m', png('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGNwyzuBFTEMLQkA/mRfATt6QYoAAAAASUVORK5CYII='), 'image/png'],
  ['av-tomas-w', png('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGO4U2GDFTEMLQkAOxFkASW8RxQAAAAASUVORK5CYII='), 'image/png'],
  ['foto1', PNG, 'image/png'], ['video1', bytes('video'), 'video/mp4'], ['video1t', PNG, 'image/png'],
  ['hlas1', bytes('hlas'), 'audio/ogg'], ['subor1', bytes('trasa'), 'application/gpx+xml']];
/** A voice message of the archive: three seconds of a tone that swells and fades, so a player has something to play. */
const OLD_VOICE = (() => {
  const rate = 8000, n = rate * 3, out = new DataView(new ArrayBuffer(44 + n * 2));
  [...'RIFF'].forEach((c, i) => out.setUint8(i, c.charCodeAt(0))); out.setUint32(4, 36 + n * 2, true);
  [...'WAVEfmt '].forEach((c, i) => out.setUint8(8 + i, c.charCodeAt(0))); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, rate, true); out.setUint32(28, rate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
  [...'data'].forEach((c, i) => out.setUint8(36 + i, c.charCodeAt(0))); out.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) out.setInt16(44 + i * 2, Math.sin(i / 6) * Math.abs(Math.sin(i / 2600)) * 6000, true);
  return out.buffer;
})();
const ARCHIVE_FILES: Record<string, [ArrayBuffer, string]> = { 7001: [PNG, 'image/png'], 7002: [bytes('%PDF-1.4'), 'application/pdf'], 7003: [bytes('stary'), 'application/octet-stream'], 7004: [PNG, 'image/png'],
  7005: [PNG, 'image/png'], 7006: [bytes('docx'), 'application/octet-stream'], 7010: [OLD_VOICE, 'audio/wav'] };
/** Pictures the archive can make no thumbnail of (too large to decode there): the whole file comes, `?w=` answers 415. */
const NO_THUMBNAIL = new Set(['7004']);
/** An old Instagram chat of the export only the archive has: its folder ends with the thread's id, which the bridge
 *  opens (POST …/create_dm/thread:<id>) as the live room OLD_IG_ROOM; the archive then pages its history there. */
const OLD_IG = { chat: 'archive:instagram:inbox/lucka_1234567890', thread: '1234567890', title: 'Lucka Nováková', query: 'lucka',
  person: `@instagram_200009:${HS}`, messages: [[400 * DAY / MIN, 'Lucka Nováková', 'Ahoj, ideš budúci týždeň na ten workshop?'], [400 * DAY / MIN - 5, null, 'Kokšo, tie termíny sú divné']] as [number, string | null, string][] };
const OLD_IG_ROOM = `!lucka-ig:${HS}`;

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** Rooms, account data and every change in order: a sync after `since` gets the changes after it. */
export class World {
  readonly now = Date.now();
  private readTimes = new Map<string, number>();
  /** `who` read up to `event` at `ts`. */
  readAt(r: Room, who: string, event: string, ts: number) { r.receipts.set(who, event); this.readTimes.set(event, ts); }
  /** What the AI said to it (server/cli/advice.ts), and how often Weft asked. */
  readonly advice = { asked: 0, all: [] as (Json & { at: number })[] };
  /** The AI answers the message of one's own chat that has `text`, as `weft selfinbox --watch` does. */
  advise(text: string, verdict: string, words: string, nth: string, more: Json = {}) {
    const ev = this.rooms.get(`!ja-instagram:${HS}`)?.timeline.find((e) => String(e.content.body).includes(text));
    if (!ev) return null;
    const at = Date.now(), id = ev.event_id + (nth ? `#${nth}` : '');
    this.advice.all = [...this.advice.all.filter((a) => a.id !== id), { id, at, verdict, text: words, by: verdict === 'failed' || verdict === 'none' ? '' : 'Claude Opus 5.6', ...more }];
    this.account.set('sk.karchi.advice', { at });
    this.change(null, 'account', { type: 'sk.karchi.advice', content: { at } });
    return id;
  }
  /** What one sends to oneself, for „Moje veci“ in Labs: a chat with oneself has the account's own id on the network. */
  ownThings() {
    const own = (net: string, me: string) => {
      const b = BRIDGES[net]!;
      return this.room(`!ja-${net}:${HS}`, ME, [[`@${net}_${me}:${HS}`, 'Ty']], undefined, {
        bridgebot: `@${net}bot:${HS}`, protocol: { id: b[0], displayname: b[1] }, channel: { id: me, displayname: 'Ty', 'fi.mau.receiver': me },
      });
    };
    const r = own('instagram', '17840000000000001'), rid = r.id, reel = 'https://www.instagram.com/reel/';
    const say = (days: number, content: Json) => r.timeline.push(this.event(rid, ME, this.now - days * DAY, 'm.room.message', { msgtype: 'm.text', ...content }));
    const share = (id: string, words = '') => ({ msgtype: 'm.video', body: `${words}[${reel}${id}/](${reel}${id}/?id=1&is_sponsored=false)`, external_url: `${reel}${id}/?id=1&is_sponsored=false` });
    say(40, { body: 'staré, to tu už nemá byť' });
    say(6, share('agenti'));
    say(5, share('ticho'));
    say(4, share('investor', '**startup.tipy How I found my first investor…**\n'));
    say(3, { body: 'toto si pozri cez víkend https://example.com/navrh-appky?utm_source=x', 'com.beeper.linkpreviews': [{ matched_url: 'https://example.com/navrh-appky?utm_source=x', 'og:title': '500 app screens' }] });
    say(2, { body: 'Kúpiť struny na gitaru' });
    say(1, { msgtype: 'm.image', body: 'IMG_0042.png', url: `mxc://${HS}/foto1`, info: { mimetype: 'image/png', w: 1600, h: 1200, size: 68 } });
    // All of this one is younger than the 30 days the list shows: what is older only the network would have.
    const m = own('messenger', '61550000000000001');
    m.timeline.push(this.event(m.id, ME, this.now - 2.5 * DAY, 'm.room.message', { msgtype: 'm.text', body: 'Zavolať do servisu' }));
    for (const id of [rid, m.id]) this.change(id, 'join', null);
  }
  /** Direct chats for the Labs checks only. The reader and the time belong to the exact message. */
  replyExamples() {
    const cases = [
      ['Viera', false, 'Pošli mi prosím noty do zajtra.', 8],
      ['Samuel', true, 'Prídeš zajtra na skúšku?', 9],
      ['Lenka', true, 'Prinesieš gitaru?', 0],
      ['Ivan', false, 'Prosím o potvrdenie účasti.', 4],
      ['Anna', false, 'Ďakujem!', 8],
      ['Daniel', false, 'Program koncertu by som potreboval do piatka.', 8], // only the judge (/_when/reply) sees that he waits
    ] as const;
    for (const [name, mine, body, days] of cases) {
      const peer = `@labs-${name.toLowerCase()}:${HS}`, rid = `!labs-${name.toLowerCase()}:${HS}`;
      const r = this.room(rid, ME, [[peer, name]], undefined, {
        bridgebot: `@whatsappbot:${HS}`, protocol: { id: BRIDGES.whatsapp![0] },
        channel: { id: peer, displayname: name, 'fi.mau.receiver': ME },
      });
      const ev = this.event(rid, mine ? ME : peer, this.now - 10 * DAY, 'm.room.message', { msgtype: 'm.text', body });
      r.timeline.push(ev);
      if (days) {
        r.receipts.set(mine ? peer : ME, ev.event_id);
        this.readTimes.set(ev.event_id, this.now - days * DAY);
      }
      this.change(rid, 'join', null);
    }
  }
  seq = 0;
  changes: Change[] = [];
  rooms = new Map<string, Room>();
  account = new Map<string, unknown>();
  media = new Map<string, [ArrayBuffer, string]>(FILES.map(([id, data, type]) => [id, [data, type]]));
  /** Every file and thumbnail the page asked the homeserver or the archive for, as path and query (GET /_demo/media;
   *  ?reset=1 empties it). */
  asked: string[] = [];
  /** Old chats linked to a live room (POST /_archive/chats/link): chat → room. */
  linked = new Map<string, string>();
  /** How long a room the bridge opens takes to come by sync (GET /_demo/joinlag?ms=…), as on a busy homeserver. */
  joinLag = 0;
  calendar = { version: 1, doc: calendarDoc() };
  /** Booking links (server/calendar/booking.ts, the real code over this memory): one link and one request that waits
   *  for Potvrdiť tomorrow at 14:00. Teams meetings the page made through the Teams bridge: `meetings`. */
  booking: Booking = (() => {
    const t = { ...bookType({ title: 'Konzultácia', minutes: 30, mode: 'video', teams: true, days: [1, 2, 3, 4, 5, 6, 7], from: '08:00', to: '20:00', notice: 0, horizon: 21 }), id: 'demotype', slug: 'demokonzult' };
    // In the week on screen: tomorrow, or today when today is Sunday (the week view starts on Monday).
    const d = new Date().getDay() === 0 ? 0 : 1;
    const start = dayAt(d, 14, 0), end = dayAt(d, 14, 30);
    return { types: [t], requests: [{ id: 'demoreq', type: t.id, title: t.title, start, end, name: 'Eva Nová', contact: 'eva@example.org', note: 'K projektu',
      mode: 'video', state: 'pending', created: new Date().toISOString(), token: 'demotoken' }] };
  })();
  meetings: Json[] = [];
  /** The Outlook and Teams calendar; every change the page sent (GET /_demo/mscal, `?consent=0`: the admin has not said yes). */
  ms = { consent: true, calendars: msWorld(), ops: [] as Json[], ...msParts() };
  /** A channel of a team turned on: its room, with a post somebody answered, as the bridge makes it. */
  msChannel(id: string) {
    const c = this.ms.teams[0]!.channels.find((x) => x.id === id);
    if (!c) return '';
    c.on = true;
    if (c.room) return c.room;
    const rid = c.room = `!kanal-${c.name.length}:${HS}`, name = `#${c.name} · ${this.ms.teams[0]!.name}`, jana = PEOPLE.vargova!;
    const r = this.room(rid, `@teamsbot:${HS}`, [jana], name, { bridgebot: `@teamsbot:${HS}`, protocol: { id: 'teams', displayname: 'Microsoft Teams' }, channel: { id: `channel:tim-1/${id}`, displayname: name } });
    const post = this.event(rid, jana[0], Date.now() - 50 * MIN, 'm.room.message', { msgtype: 'm.text', body: 'Termín odovzdania\nposúvame na piatok' });
    const mine = this.event(rid, ME, Date.now() - 40 * MIN, 'm.room.message', { msgtype: 'm.text', body: 'Dobre, stihnem to', 'm.relates_to': { 'm.in_reply_to': { event_id: post.event_id } } });
    r.timeline.push(post, mine, this.taken(r, mine.event_id, mine.origin_server_ts + 1000)!);
    this.change(rid, 'join', null);
    return rid;
  }
  /** Whom the page asked a bridge about beside a search, as `net:id`, in order (GET /_demo/profiles). */
  profiles: string[] = [];
  /** How long a bridge takes to tell about one of them (GET /_demo/profiles?ms=…). */
  profileLag = 0;
  bookingStore(): BookingStore {
    const c = this.calendar;
    const cals = () => c.doc.calendars as { id: string; events: { uid: string }[] }[];
    return {
      read: () => structuredClone(this.booking), write: (b) => { this.booking = structuredClone(b); }, doc: () => c.doc as never,
      put: (cal, event) => {
        const to = cals().find((x) => x.id === cal) ?? cals()[0]!;
        to.events = [...to.events.filter((e) => e.uid !== event.uid), event as { uid: string }];
        c.version++;
        return to.id;
      },
      del: (uid) => { for (const x of cals()) x.events = x.events.filter((e) => e.uid !== uid); c.version++; },
      has: (uid) => cals().some((x) => x.events.some((e) => e.uid === uid)),
    };
  }
  writes = 0;
  /** What a large account adds (tests/speed/big.ts): old chats of the archive, a page of an old chat's messages, what
   *  the archive's search finds, and older Feed posts. */
  more: { chats: Json[]; messages?: (chat: string) => Json[] | null; search?: (q: string) => Json[]; feed: Json[] } = { chats: [], feed: [] };
  /** As a real homeserver: the first sync brings only each room's newest `paged` messages and the older ones come by
   *  /messages. 0 (the default): the first sync brings every message. A check turns it on with GET /_demo/paged?n=40. */
  paged = 0;
  botToken = ''; // the Discord bot's token given in Settings
  optoutAfter = Infinity; // Nechcem said after this is still within the host's grace: GET /_connect/unsubscribe lists nothing for it
  unsubscribed: string[] = []; // addresses Weft asked the connector host to unsubscribe from now (/_connect/unsubscribe)
  private n = 0;
  private waiting = new Set<() => void>();

  constructor(extra = 0, perChat = 30) {
    const start = this.now - 2 * MIN;
    this.account.set('sk.karchi.window', { day: today(), start, end: start + 8 * HOUR, used: 1, count: 3, minutes: 480 });
    this.account.set('sk.karchi.batches', { mode: 'manual', times: [], edupage: false });
    this.account.set('sk.karchi.edupage.grades', gradeBook(this.now));
    const gen = generated(extra, perChat);
    this.build({ ...PEOPLE, ...gen.people }, [...CHATS, ...gen.chats]);
    this.account.set(MIRROR_STATE, { items: {} });
  }

  /** The real group mirror (server/mirror/) over this world's rooms, as weft-api runs it on asus: made once Weft asks
   *  for the first copy, then given each event of every room. */
  private mirror: Mirror | null = null;
  private mirrorTxns = new Map<string, string>();
  private async mirrorCall(method: string, path: string, body?: unknown): Promise<Json> {
    const p = path.replace('/_matrix/client/v3', '').split('/').slice(1).map(decodeURIComponent);
    if (p[0] === 'user') { this.account.set(p[3]!, body as Json); this.change(null, 'account', { type: p[3], content: body }); return {}; }
    const r = p[0] === 'rooms' ? this.rooms.get(p[1]!) : undefined;
    if (!r) throw new HttpError(404, { errcode: 'M_NOT_FOUND', error: 'no such room in the demo' });
    if (p[2] === 'joined_members') return { joined: Object.fromEntries([...r.members].map(([u, n]) => [u, { display_name: n }])) };
    if (p[2] === 'event') { const e = r.timeline.find((x) => x.event_id === p[3]); if (e) return e as unknown as Json; throw new HttpError(404, {}); }
    if (p[2] === 'state' && method === 'PUT') { this.setState(r.id, p[3]!, body as Json); return {}; }
    if (p[2] === 'state') return r.state.findLast((e) => e.type === p[3] && e.state_key === (p[4] ?? ''))?.content ?? {};
    if (p[2]?.startsWith('messages')) return { chunk: [...r.timeline].reverse() as unknown as Json[] };
    if (p[2] !== 'send' && p[2] !== 'redact') throw new HttpError(404, {});
    const had = this.mirrorTxns.get(path);
    if (had) return { event_id: had };
    const e = p[2] === 'redact' ? this.event(r.id, ME, Date.now(), 'm.room.redaction', { redacts: p[3] }) : this.event(r.id, ME, Date.now(), p[3]!, body as Json);
    if (p[2] === 'redact') { const gone = r.timeline.find((x) => x.event_id === p[3]); if (gone) { gone.content = {}; gone.unsigned = { redacted_because: e }; } }
    this.mirrorTxns.set(path, e.event_id);
    r.timeline.push(e);
    this.change(r.id, 'timeline', e);
    return { event_id: e.event_id };
  }
  private async mirrored(room: string | null, kind: Change['kind'], payload: unknown) {
    if (kind === 'account' && (payload as Json).type === MIRROR) {
      this.mirror ??= new Mirror((method, path, body) => this.mirrorCall(method, path, body), { user: ME, token: TOKEN }, ':memory:', { gap: 50, reacts: 500, pastGap: 300, eye: 200, readers: 200,
        past: { archive: async () => new Response('{"messages":[]}'), upload: async () => { throw new Error('the demo has no archived files to send'); } } });
      this.mirror.take((payload as Json).content);
    } else if (kind === 'timeline' && this.mirror) this.mirror.ingest(new Map([[room!, [payload as MirrorEvent]]]));
    else return;
    await Bun.sleep(0);
    await this.mirror.work();
    await this.mirror.report();
    void this.history();
  }
  /** Someone reads a chat to its end (GET /_demo/read?chat=…&who=marek): their read receipt comes by sync. */
  read(chat: string, who: string) {
    const r = this.rooms.get(chat.startsWith('!') ? chat : `!${chat}:${HS}`)!;
    const user = PEOPLE[who]![0], event = r.timeline.at(-1)!.event_id;
    r.receipts.set(user, event);
    this.mirror?.receipts(r.id, { [event]: { 'm.read': { [user]: { ts: Date.now() } } } });
    void this.mirror?.work().then(() => this.history());
    return event;
  }
  private telling = false;
  private idle = 0;
  /** The history, as the service's own loop sends it. */
  private async history() {
    this.idle = 0; // asked again: the loop that runs goes on for it
    if (this.telling) return;
    this.telling = true;
    try {
      while (this.idle < 5) {
        if (await this.mirror!.past!.step()) { this.idle = 0; await this.mirror!.work(); await this.mirror!.report(); } else this.idle++;
        if (await this.mirror!.work()) await this.mirror!.report(); // a sign of who read the group moves on by its own time
        await Bun.sleep(100);
      }
    } finally { this.telling = false; }
  }
  setState(rid: string, type: string, content: Json, key = '', by = ME) {
    const r = this.rooms.get(rid)!;
    const e = this.event(rid, by, Date.now(), type, content, key);
    r.state = [...r.state.filter((x) => x.type !== type || x.state_key !== key), e];
    r.timeline.push(e);
    this.change(rid, 'timeline', e);
    return e.event_id;
  }
  /** Someone invited into a group: the bridge adds them there and they join, or the network refuses (their privacy). */
  inviteTo(rid: string, user: string, content: Json) {
    const id = this.setState(rid, 'm.room.member', content, user);
    if (content.membership !== 'invite') return id;
    setTimeout(() => {
      const r = this.rooms.get(rid)!, name = (Object.values(CONTACTS).flat().find((c) => c.mxid === user)?.name ?? Object.values(PEOPLE).find(([u]) => u === user)?.[1] ?? user) as string;
      if (user !== PRIVATE) { r.members.set(user, name); this.setState(rid, 'm.room.member', { membership: 'join', displayname: name }, user, user); }
      const said = this.taken(r, id, Date.now(), user === PRIVATE ? 'failed to change participant: code 403' : '');
      if (said) { r.timeline.push(said); this.change(rid, 'timeline', said); }
    }, this.takeLag);
    return id;
  }
  /** A message deleted: Karchi's own redaction, or (`by`) what the bridge takes out of the room after „delete for me“. */
  redact(rid: string, target: string, txn?: string, by = ME) {
    const r = this.rooms.get(rid)!;
    const e = this.event(rid, by, Date.now(), 'm.room.redaction', { redacts: target });
    (e as MEvent & { redacts?: string }).redacts = target;
    if (txn) e.unsigned = { transaction_id: txn };
    const gone = r.timeline.find((x) => x.event_id === target);
    if (!gone) return null;
    gone.content = {};
    gone.unsigned = { redacted_because: e };
    r.timeline.push(e);
    this.change(rid, 'timeline', e);
    return e.event_id;
  }
  /** A bridge makes a group of these people (POST …/create_group/group); what it was asked for is in `groups`. */
  groups: Json[] = [];
  createGroup(net: string, ask: Json) {
    const rid = `!group${this.groups.push({ net, ...ask })}:${HS}`;
    const people = (ask.participants as string[]).map((id): [string, string] => [id, [...this.rooms.values()].map((r) => r.members.get(id)).find(Boolean) ?? id]);
    const name = (ask.name as { name?: string } | undefined)?.name;
    const b = BRIDGES[net]!;
    const r = this.room(rid, `@${net}bot:${HS}`, people, name, { bridgebot: `@${net}bot:${HS}`, protocol: { id: b[0], displayname: b[1] }, channel: { id: `1203630@g.us`, displayname: name ?? '' } }, Date.now());
    const avatar = (ask.avatar as { url?: string } | undefined)?.url;
    if (avatar) r.state.push(this.event(rid, ME, Date.now(), 'm.room.avatar', { url: avatar }, ''));
    this.change(rid, 'join', null);
    return rid;
  }
  /** Old history the archive has of live rooms (oldHistory), by room. */
  old = new Map<string, Json[]>();
  /** Two Messenger chats, „Turistický oddiel“ and Hugo Benko, with old history as the archive has it (GET /_demo/oldhistory):
   *  voice messages with a file and without one, and lines the network wrote about the chat itself among what people said. */
  oldHistory() {
    const b = BRIDGES.messenger!, hugo: [string, string] = [`@facebook_190011:${HS}`, 'Hugo Benko'], ela: [string, string] = [`@facebook_190012:${HS}`, 'Ela Kováčová'], ivo: [string, string] = [`@facebook_190013:${HS}`, 'Ivo Tichý'];
    const chat = (id: string, people: [string, string][], name: string | undefined, last: string, old: [string, number, string | null, string, Json?][]) => {
      const rid = `!${id}:${HS}`;
      const r = this.room(rid, ME, people, name, { bridgebot: `@facebookbot:${HS}`, protocol: { id: b[0], displayname: b[1] }, channel: { id, displayname: name ?? people[0]![1] } });
      r.timeline.push(this.event(rid, people[0]![0], Date.now() - 2 * MIN, 'm.room.message', { msgtype: 'm.text', body: last }));
      this.old.set(rid, old.map(([mid, ago, who, body, more]) => ({ id: `bridge:${rid}:fb:${mid}`, ts: this.now - ago * MIN, sender: who ?? '', me: who === null, body, ...more })));
      this.change(rid, 'join', null);
      return rid;
    };
    const day = DAY / MIN, voice = '[Zvuková správa]', file = { files: [{ id: 7010, name: 'audioclip.wav', kind: 'audio', mime: 'audio/wav', size: OLD_VOICE.byteLength, here: true, dur: 3000 }] };
    return [chat('turisti', [hugo, ela, ivo], 'Turistický oddiel', 'Tak v sobotu o ôsmej', [
      ['o1', 90 * day, 'Hugo Benko', 'Zakladám nám skupinu na túry'], ['o2', 90 * day - 1, 'Hugo Benko', 'Hugo Benko added Ela Kováčová and Ivo Tichý to the group.'],
      ['o3', 80 * day, 'Ela Kováčová', 'Ela Kováčová changed the group photo.'], ['o4', 80 * day - 2, 'Ela Kováčová', 'Pekná fotka, nie?'],
      ['o5', 80 * day - 3, 'Ivo Tichý', 'Reacted 😂 to your message'], ['o6', 60 * day, 'Ivo Tichý', voice, file], ['o7', 60 * day - 4, 'Hugo Benko', voice],
      ['o8', 60 * day - 5, null, 'Vypočujem doma'], ['o9', 40 * day, 'Hugo Benko', 'Hugo Benko nastavil prezývku pre Ivo Tichý na Ivko.'],
      ['o10', 40 * day - 1, 'Ivo Tichý', 'Ivo Tichý got a new badge.', { note: true }], ['o11', 40 * day - 2, 'Ela Kováčová', 'V nedeľu má pršať']]),
    chat('hugo', [hugo], undefined, 'Dík za požičanie', [['h1', 50 * day, 'Hugo Benko', 'Hugo changed the theme to Ocean.'], ['h2', 50 * day - 1, 'Hugo Benko', 'Požičiaš mi čelovku?'], ['h3', 50 * day - 2, null, voice, file]])];
  }
  /** An Instagram group without a picture of its own, two of its people with theirs (GET /_demo/facegroup). */
  faceGroup() {
    const b = BRIDGES.instagram!, rid = `!partia:${HS}`;
    const people = ['Filip Kráľ', 'Nina Hudáková', 'Oto Švec'].map((name, i): [string, string] => [`@instagram_30000${i}:${HS}`, name]);
    const r = this.room(rid, ME, people, 'Partia z hôr', { bridgebot: `@instagrambot:${HS}`, protocol: { id: b[0], displayname: b[1] }, channel: { id: 'partia', displayname: 'Partia z hôr' } });
    for (const [uid, pic] of [[people[0]![0], 'av-tomas-m'], [people[1]![0], 'av-tomas-w']] as const) (r.state.find((e) => e.state_key === uid)!.content as Json).avatar_url = `mxc://${HS}/${pic}`;
    r.timeline.push(this.event(rid, people[1]![0], Date.now() - 5 * MIN, 'm.room.message', { msgtype: 'm.image', body: 'chata.png', url: `mxc://${HS}/foto1`, info: { mimetype: 'image/png', w: 1600, h: 1200, size: 68 } }),
      this.event(rid, people[0]![0], Date.now(), 'm.room.message', { msgtype: 'm.text', body: 'V sobotu na Rysy?' }));
    this.change(rid, 'join', null);
    return rid;
  }
  /** Nova reacts in Pixel Club with the server's own emoji, as the Discord bridge brings it (GET /_demo/ownemoji). */
  ownEmoji() {
    const rid = `!pixel:${HS}`, r = this.rooms.get(rid)!, on = r.timeline.find((e) => String((e.content as Json).body).startsWith('kto robí výzvu'))!;
    const at = (n: number) => this.event(rid, r.timeline.find((e) => String((e.content as Json).body) === 'konečne vrstvy!')!.sender, Date.now() - n, 'm.reaction',
      { 'com.beeper.reaction.shortcode': ':pixelsrdce:', 'm.relates_to': { rel_type: 'm.annotation', event_id: on.event_id, key: `mxc://${HS}/av-tomas-m` } });
    r.timeline.push(at(MIN));
    this.change(rid, 'join', null);
    return rid;
  }
  /** Files of the mails asus took from the mailbox (this server's only: the checks run beside each other). */
  fetched = new Set<string>();
  files = (list?: Json[]) => list?.map((f) => (this.fetched.has(String(f.id)) ? { ...f, here: true } : f));
  /** The Matrix bridge's second login, Priamo (basics). */
  priamo = false;
  /** One chat and one group on every network a person has an account on, all alike (GET /_demo/basics): what every account
   *  must do is tried in them (features/zaklad-uctov). In each their words, a picture and a file, the way bridges bring them. */
  basics() {
    this.priamo = true;
    const at = (rid: string, who: string, ago: number, content: Json) => this.event(rid, who, Date.now() - ago * MIN, 'm.room.message', content);
    const ghost: Record<string, string> = { messenger: 'facebook_190001', instagram: 'instagram_290001', whatsapp: 'whatsapp_421900190001', telegram: 'telegram_77190001', discord: 'discord_900000000000190001',
      teams: 'teams_6f1c2a4e-0000-4000-8000-000000190001', matrix: 'matrix_zoe=3aexample.org', twitter: 'twitter_1500190001', priamo: 'matrix_zoe=3a=5b200=3aabcd=3a=3a1=5d' };
    for (const [net, local] of Object.entries(ghost)) {
      const b = BRIDGES[net === 'priamo' ? 'matrix' : net]!, zoe = `@${local}:${HS}`, bot = `@${net === 'priamo' ? 'matrix' : net}bot:${HS}`, name = `Zoe ${net}`;
      for (const group of [false, true]) {
        const id = `zaklad-${net}${group ? '-skupina' : ''}`, rid = `!${id}:${HS}`;
        const r = this.room(rid, ME, group ? [[zoe, name], [`${zoe.replace(':', '9:')}`, `Yvo ${net}`]] : [[zoe, name]], group ? `Skupina ${net}` : undefined,
          { bridgebot: bot, protocol: { id: b[0], displayname: b[1] }, channel: { id, displayname: group ? `Skupina ${net}` : name, ...(net === 'priamo' ? { 'fi.mau.receiver': '@you:[200:abcd::2]' } : {}) } });
        const says = FEATURES[net === 'priamo' ? 'matrix' : net];
        if (says) {
          const { members: may, ...f } = says;
          r.state.push(this.event(rid, bot, this.now - DAY, 'com.beeper.room_features', { ...f, ...(group && may ? { member_actions: may } : {}) }, id));
        }
        r.timeline.push(at(rid, zoe, 9, { msgtype: 'm.image', body: 'fotka.png', url: `mxc://${HS}/foto1`, info: { mimetype: 'image/png', w: 1600, h: 1200, size: 68 } }),
          at(rid, zoe, 8, { msgtype: 'm.file', body: 'subor.gpx', url: `mxc://${HS}/subor1`, info: { mimetype: 'application/gpx+xml', size: 5 } }), at(rid, zoe, 7, { msgtype: 'm.text', body: `Ahoj z ${net}` }));
        this.change(rid, 'join', null);
      }
    }
    const edu = this.rooms.get(`!edupage:${HS}`)!, said = at(edu.id, PEOPLE.teacher![0], 6, { msgtype: 'm.text',
      body: 'Ahoj z edupage\n\nPrílohy:\n- fotka.png: https://demo.edupage.org/files/fotka.png\n- subor.pdf: https://demo.edupage.org/files/subor.pdf' });
    edu.timeline.push(said);
    this.change(edu.id, 'timeline', said);
    return Object.keys(ghost);
  }
  /** Someone of a chat writes (GET /_demo/say?chat=krivan&who=peter&text=…[&answer=…]): `chat` is its id here or a whole room id,
   *  `answer` words of the message it replies to. Gives the new event's id. */
  say(chat: string, who: string, text: string, answer: string) {
    const r = this.rooms.get(chat.startsWith('!') ? chat : `!${chat}:${HS}`);
    const sender = PEOPLE[who]?.[0] ?? (r?.members.has(who) ? who : undefined);
    if (!r || !sender) return false;
    const to = answer && r.timeline.findLast((e) => String(e.content.body ?? '').includes(answer));
    const e = this.event(r.id, sender, Date.now(), 'm.room.message', { msgtype: 'm.text', body: text, ...(to ? { 'm.relates_to': { 'm.in_reply_to': { event_id: to.event_id } } } : {}) });
    r.timeline.push(e);
    this.change(r.id, 'timeline', e);
    return e.event_id;
  }

  /** Someone votes in the newest poll of a chat (GET /_demo/vote?chat=…&who=marek&answer=react), as the bridge brings it. */
  vote(chat: string, who: string, answer: string) {
    const r = this.rooms.get(chat.startsWith('!') ? chat : `!${chat}:${HS}`);
    const sender = PEOPLE[who]?.[0];
    const poll = r?.timeline.findLast((e) => e.type === 'org.matrix.msc3381.poll.start');
    if (!r || !sender || !poll) return false;
    const e = this.event(r.id, sender, Date.now(), 'org.matrix.msc3381.poll.response', { 'org.matrix.msc3381.poll.response': { answers: [answer] }, 'm.relates_to': { rel_type: 'm.reference', event_id: poll.event_id } });
    r.timeline.push(e);
    this.change(r.id, 'timeline', e);
    return true;
  }

  private eid() { return `$demo${++this.n}`; }

  private event(room: string, sender: string, ts: number, type: string, content: Json, stateKey?: string): MEvent {
    const e: MEvent = { event_id: this.eid(), room_id: room, sender, origin_server_ts: ts, type, content, unsigned: {} };
    if (stateKey !== undefined) e.state_key = stateKey;
    return e;
  }

  private room(rid: string, creator: string, members: [string, string][], name?: string, bridge?: Json, created = this.now - 30 * DAY): Room {
    const r: Room = { id: rid, state: [], timeline: [], members: new Map(), receipts: new Map() };
    r.state.push(this.event(rid, creator, created, 'm.room.create', { creator, room_version: '10' }, ''));
    for (const [uid, display] of [[ME, 'Ty'] as [string, string], ...members]) {
      r.state.push(this.event(rid, uid, created, 'm.room.member', { membership: 'join', displayname: display, ...AVATARS[uid] ? { avatar_url: AVATARS[uid] } : {} }, uid));
      r.members.set(uid, display);
    }
    if (name) r.state.push(this.event(rid, creator, created, 'm.room.name', { name }, ''));
    if (bridge) r.state.push(this.event(rid, creator, created, 'm.bridge', bridge, String((bridge.channel as Json).id)));
    this.rooms.set(rid, r);
    return r;
  }

  private build(people: Record<string, [string, string]>, chats: Chat[]) {
    const person = (k: string): [string, string] => {
      const p = people[k];
      if (!p) throw new Error(`no person ${k}`);
      return p;
    };
    const edu = this.room(`!edupage:${HS}`, `@edupagebot:${HS}`, [person('teacher'), person('teacher2')]);
    for (const [ago, who, text] of EDUPAGE) edu.timeline.push(this.event(edu.id, person(who ?? '')[0], this.now - ago * MIN, 'm.room.message', { msgtype: 'm.text', body: text }));
    for (const c of chats) {
      const rid = `!${c.id}:${HS}`;
      const members = c.people.map(person);
      const [first] = members as [[string, string]];
      let bridge: Json | undefined;
      const b = BRIDGES[c.net];
      if (b) {
        bridge = { bridgebot: `@${c.net}bot:${HS}`, protocol: { id: b[0], displayname: b[1] }, channel: { id: c.name ?? first[0], displayname: c.name ?? first[1] } };
        if (c.server) bridge.network = { id: c.server[0], displayname: c.server[1] };
      }
      const r = this.room(rid, ME, members, c.name, bridge);
      if (FEATURES[c.net]) {
        const { members: may, ...f } = FEATURES[c.net]!;
        r.state.push(this.event(rid, String(bridge!.bridgebot), this.now - 30 * DAY, 'com.beeper.room_features', { ...f, ...(c.name ? { member_actions: may } : {}) }, String((bridge!.channel as Json).id)));
      }
      for (const [ago, who, text, content] of c.messages) r.timeline.push(this.event(rid, who ? person(who)[0] : ME, this.now - ago * MIN, 'm.room.message', { msgtype: c.track ? 'm.notice' : 'm.text', body: text, ...content }));
      // Old messages edited long ago: the edit follows its message in the timeline, so the devices' copies hold both.
      // (one of them twice)
      for (const [said, ...then] of [['Stan je v pivnici.', 'Stan je na povale.'], ['Lampa je v sklade.', 'Lampa je v dielni.'], ['Kanvica je v kuchyni.', 'Kanvica je v komore.', 'Kanvica je v aute.']]) {
        const was = r.timeline.find((e) => e.content.body === said);
        if (!was) continue;
        r.timeline.splice(r.timeline.indexOf(was) + 1, 0, ...then.map((now, i) => this.event(rid, was.sender, was.origin_server_ts + 1000 * (i + 1), 'm.room.message', { msgtype: 'm.text', body: `* ${now}`,
          'm.new_content': { msgtype: 'm.text', body: now }, 'm.relates_to': { rel_type: 'm.replace', event_id: was.event_id } })));
      }
      if (c.id === 'ema') {
        // Ema shares her live location over Matrix (MSC3489): her beacon_info, live for an hour, and her newest beacon.
        const ema = person('ema')[0];
        const info = this.event(rid, ema, this.now - 20 * MIN, 'org.matrix.msc3672.beacon_info', { live: true, timeout: HOUR, description: 'Na ceste do mesta',
          'org.matrix.msc3488.ts': this.now - 20 * MIN, 'org.matrix.msc3488.asset': { type: 'm.self' } }, ema);
        r.state.push(info);
        for (const [ago, geo] of [[15, 'geo:48.71640,21.26110;u=20'], [5, 'geo:48.72050,21.25790;u=12']] as const)
          r.timeline.push(this.event(rid, ema, this.now - ago * MIN, 'org.matrix.msc3672.beacon', { 'm.relates_to': { rel_type: 'm.reference', event_id: info.event_id },
            'org.matrix.msc3488.location': { uri: geo }, 'org.matrix.msc3488.ts': this.now - ago * MIN }));
      }
      if (c.profile) {
        r.state.push(this.event(rid, `@connectbot:${HS}`, this.now, 'sk.karchi.connect.profile', c.profile, ''));
        r.state.push(this.event(rid, `@connectbot:${HS}`, this.now, 'sk.karchi.connect.reply', { how: 'mail' }, ''));
      }
      if (c.track) {
        const at = (k: string) => (typeof c.track![k] === 'number' ? { [k]: this.now - (c.track![k] as number) * MIN } : {});
        r.state.push(this.event(rid, `@connectbot:${HS}`, this.now, 'sk.karchi.connect.track', { ...c.track, ...at('since'), ...at('at'), ...at('due'), ...at('until') }, ''));
      }
      // What you wrote last, and everything before it, counts as read; what came after waits for you.
      const mine = r.timeline.findLast((e) => e.sender === ME);
      if (mine) r.receipts.set(ME, mine.event_id);
      if (c.id === 'kurz') {
        // He read Dano's message; then Dano sent one and deleted it (the server still counts it, as Tuwunel does), and
        // Jana reacted to his message: neither is a message for the inbox unless he wants them there.
        const [, , dano] = r.timeline as [MEvent, MEvent, MEvent];
        r.receipts.set(ME, dano.event_id);
        const gone = this.event(rid, person('dano')[0], this.now - 30 * MIN, 'm.room.message', {});
        const redaction = this.event(rid, person('dano')[0], this.now - 30 * MIN + 4000, 'm.room.redaction', { redacts: gone.event_id });
        gone.unsigned = { redacted_because: redaction };
        const mineMsg = r.timeline[1]!;
        const like = this.event(rid, person('jana')[0], this.now - 20 * MIN, 'm.reaction', { 'm.relates_to': { rel_type: 'm.annotation', event_id: mineMsg.event_id, key: '👍' } });
        r.timeline.push(gone, redaction, like);
      }
      // Each network said it took what he wrote.
      r.timeline = r.timeline.flatMap((e) => {
        const said = e.sender === ME && e.type === 'm.room.message' && this.taken(r, e.event_id, e.origin_server_ts + 1);
        return said ? [e, said] : [e];
      });
    }
  }

  change(room: string | null, kind: Change['kind'], payload: unknown) {
    this.changes.push({ seq: ++this.seq, room, kind, payload });
    for (const wake of this.waiting) wake();
    this.waiting.clear();
    void this.mirrored(room, kind, payload);
  }

  /** The other side removes the message that says `text` (GET /_demo/remove?text=…): its removal comes by sync, and
   *  the message is empty from then on, as a homeserver gives it. */
  remove(text: string) {
    let removed = 0;
    for (const r of this.rooms.values()) {
      for (const gone of r.timeline.filter((e) => String(e.content.body ?? '').includes(text))) {
        const by = this.event(r.id, gone.sender, Date.now(), 'm.room.redaction', { redacts: gone.event_id });
        gone.content = {};
        gone.unsigned = { redacted_because: by };
        r.timeline.push(by);
        this.change(r.id, 'timeline', by);
        removed++;
      }
    }
    return removed;
  }

  /** People of a chat type (GET /_demo/typing?chat=krivan&who=tomas_m,zuzka; empty `who` stops them): it comes by sync
   *  as the bridges' typing does, and stays until the next call. */
  typing(chat: string, who: string[]) {
    const r = this.rooms.get(`!${chat}:${HS}`);
    if (!r) return 0;
    const ids = who.map((k) => [...r.members.entries()].find(([, name]) => name === PEOPLE[k]?.[1])?.[0]).filter((x): x is string => !!x);
    this.change(r.id, 'typing', ids);
    return ids.length;
  }

  /** The sender of the message that says `text` edits it to `to` (GET /_demo/edit?text=…&to=…): the edit comes by sync. */
  edit(text: string, to: string) {
    let edited = 0;
    for (const r of this.rooms.values()) {
      for (const was of r.timeline.filter((e) => e.type === 'm.room.message' && !e.content['m.relates_to'] && String(e.content.body ?? '').includes(text))) {
        const by = this.event(r.id, was.sender, Date.now(), 'm.room.message', { msgtype: 'm.text', body: `* ${to}`,
          'm.new_content': { msgtype: 'm.text', body: to }, 'm.relates_to': { rel_type: 'm.replace', event_id: was.event_id } });
        r.timeline.push(by);
        this.change(r.id, 'timeline', by);
        edited++;
      }
    }
    return edited;
  }

  /** The Instagram bridge opens the old chat's thread: its live room comes by sync, whole, as a new room does. */
  openThread(thread: string) {
    if (thread !== OLD_IG.thread) return null;
    if (!this.rooms.has(OLD_IG_ROOM)) {
      this.room(OLD_IG_ROOM, `@instagrambot:${HS}`, [[OLD_IG.person, OLD_IG.title]], undefined,
        { bridgebot: `@instagrambot:${HS}`, protocol: { id: 'instagramgo', displayname: 'Instagram' }, channel: { id: OLD_IG.person, displayname: OLD_IG.title } });
      setTimeout(() => this.change(OLD_IG_ROOM, 'join', null), this.joinLag);
    }
    return OLD_IG_ROOM;
  }

  /** The old chats' list as it was at each mark given out (`?since=`): chat id to its row's hash. */
  archiveMarks = new Map<string, Map<string, number | bigint>>();

  /** How long a network takes to take his message (GET /_demo/taken?ms=…), and whether it refuses it (&refuse=why). */
  takeLag = 150;
  refuse = '';

  /** What a chat's bridge says of his message `id`: as its bot, the legacy Discord bridge in a DM as the other person. */
  private taken(r: Room, id: string, ts: number, refused = ''): MEvent | null {
    const bridge = r.state.find((s) => s.type === 'm.bridge')?.content;
    if (!bridge) return null;
    const others = [...r.members.keys()].filter((u) => u !== ME);
    const by = (bridge.protocol as Json).id === 'discord' && others.length === 1 && !bridge.network ? others[0]! : String(bridge.bridgebot);
    return this.event(r.id, by, ts, 'com.beeper.message_send_status', { 'm.relates_to': { rel_type: 'm.reference', event_id: id },
      ...(refused ? { status: 'FAIL_PERMANENT', reason: 'm.event_not_handled', message: refused } : { status: 'SUCCESS' }) });
  }

  /** Discord people who are not Karchi's friends and whom he allowed in Weft (discord-weft-strangers.patch): id → ms. */
  strangers = new Map<string, number>();
  /** A Discord DM with someone who is not his friend, who wrote to him (GET /_demo/stranger): the legacy bridge
   *  refuses his message there until he allows that person (PUT …/v1/strangers/<id>). */
  stranger() {
    const rid = STRANGER_ROOM;
    if (!this.rooms.has(rid)) {
      const r = this.room(rid, ME, [STRANGER], undefined, { bridgebot: `@discordbot:${HS}`, protocol: { id: 'discord', displayname: 'Discord' }, channel: { id: STRANGER[0], displayname: STRANGER[1] } });
      r.timeline.push(this.event(rid, STRANGER[0], Date.now() - 2 * MIN, 'm.room.message', { msgtype: 'm.text', body: 'ahoj, videl som tvoj build na serveri, máš ho niekde?' }));
      this.change(rid, 'join', null);
    }
    return rid;
  }
  /** What the legacy Discord bridge says of a message to a non-friend nobody allowed. */
  private strangerRefuses(r: Room) {
    return r.id === STRANGER_ROOM && !this.strangers.has(STRANGER_ID) ? "You can't message users who aren't on your friends list. Use the Discord app to chat or add them as a friend to continue." : '';
  }

  /** Someone of Co-Founder Matching who only invited him: no message box, their invitation's page (GET /_demo/invite). */
  invite() {
    const rid = `!cofounder-oto:${HS}`;
    const yc: [string, string] = [`@cx_cofounder:${HS}`, 'Co-Founder Matching']; // he wrote nothing yet, so he has no account here
    const r = this.room(rid, ME, [yc], 'Oto Kováčik', { bridgebot: `@connectbot:${HS}`, protocol: { id: 'cofounder', displayname: 'Co-Founder Matching' }, channel: { id: 'person:oto kováčik', displayname: 'Oto Kováčik' } });
    r.state.push(this.event(rid, `@connectbot:${HS}`, Date.now(), 'sk.karchi.connect.invite', { link: 'https://www.startupschool.org/cofounder-matching/inbox?conversation=demo1', accept: 'https://www.startupschool.org/cofounder-matching/update-request/demo1?type=accept' }, ''));
    r.timeline.push(this.event(rid, yc[0], Date.now(), 'm.room.message', { msgtype: 'm.text', body: 'Chce sa s tebou spojiť. Prijmeš alebo odmietneš na stránke.' }));
    this.change(rid, 'join', null);
    return rid;
  }

  send(rid: string, type: string, content: Json, txn: string, answer: boolean): string {
    const r = this.rooms.get(rid)!;
    const e = this.event(rid, ME, Date.now(), type, content);
    e.unsigned = { transaction_id: txn };
    r.timeline.push(e);
    r.receipts.set(ME, e.event_id);
    this.change(rid, 'timeline', e);
    const refused = this.refuse || this.strangerRefuses(r);
    if (type === 'm.room.message') setTimeout(() => {
      const said = this.taken(r, e.event_id, Date.now(), refused);
      if (said) { r.timeline.push(said); this.change(rid, 'timeline', said); }
    }, this.takeLag);
    const other = [...r.members.keys()].find((u) => u !== ME);
    if (answer && type === 'm.room.message' && other && !rid.startsWith('!edupage')) void this.answer(rid, other);
    return e.event_id;
  }

  /** `who` sends a location into `chat` now, as the WhatsApp bridge does (GET /_demo/location?chat=…&who=…&geo=…&name=…). */
  location(chat: string, who: string, geo: string, name: string) {
    const rid = `!${chat}:${HS}`;
    const r = this.rooms.get(rid);
    const sender = PEOPLE[who]?.[0];
    if (!r || !sender) return false;
    const e = this.event(rid, sender, Date.now(), 'm.room.message', { msgtype: 'm.location', geo_uri: geo, body: `Location: ${name}` });
    r.timeline.push(e);
    this.change(rid, 'timeline', e);
    return true;
  }

  /** The other side types for a moment and answers with a canned line. */
  private async answer(rid: string, who: string) {
    await Bun.sleep(1200);
    this.change(rid, 'typing', [who]);
    await Bun.sleep(2000);
    this.change(rid, 'typing', []);
    const e = this.event(rid, who, Date.now(), 'm.room.message', { msgtype: 'm.text', body: REPLIES[this.n % REPLIES.length] });
    this.rooms.get(rid)!.timeline.push(e);
    this.change(rid, 'timeline', e);
  }

  /** His receipt, the page's or a bridge's, as Tuwunel takes it: one older than the present is refused, any other starts
   *  the count over, also when newer messages stand after it. */
  receipt(rid: string, eid: string) {
    const r = this.rooms.get(rid)!;
    const at = (id: string | undefined) => r.timeline.findIndex((e) => e.event_id === id);
    if (at(eid) <= at(r.receipts.get(ME))) return false;
    r.receipts.set(ME, eid);
    r.counted = r.timeline.length;
    this.change(rid, 'receipt', eid);
    return true;
  }
  /** Karchi reads `chat` on the network itself, up to the message that says `text`, and its bridge says so
   *  (GET /_demo/seen?chat=…&text=…); false when the server refuses it, as it already has a later receipt. */
  seenThere(chat: string, text: string) {
    const rid = chat.startsWith('!') ? chat : `!${chat}:${HS}`;
    const e = this.rooms.get(rid)?.timeline.findLast((x) => x.type === 'm.room.message' && String(x.content.body).includes(text));
    return !!e && this.receipt(rid, e.event_id);
  }

  private unread(r: Room) {
    const read = r.receipts.get(ME);
    // His own message starts the count over, also one sent in his name (the group mirror's).
    const at = Math.max((r.counted || 0) - 1, r.timeline.findIndex((e) => e.event_id === read), r.timeline.findLastIndex((e) => e.sender === ME && e.type === 'm.room.message'));
    // Messages notify (a deleted one too: it was counted when it came); reactions, redactions and notices do not
    // (the default push rule .m.rule.suppress_notices).
    return r.timeline.slice(at + 1).filter((e) => e.sender !== ME && e.type === 'm.room.message' && e.content.msgtype !== 'm.notice').length;
  }

  private joined(r: Room, all: MEvent[]) {
    const cut = this.paged > 0 && all.length > this.paged;
    const events = cut ? all.slice(-this.paged) : all;
    const out = { state: { events: r.state }, timeline: { events, limited: cut, prev_batch: cut ? `p_${all.length - this.paged}` : `p_${r.id}` },
      ephemeral: { events: [] as Json[] }, account_data: { events: [] }, unread_notifications: { notification_count: this.unread(r), highlight_count: 0 } };
    if (r.receipts.size) out.ephemeral.events.push({ type: 'm.receipt', content: Object.fromEntries([...r.receipts].map(([u, eid]) => [eid, { 'm.read': { [u]: { ts: this.readTimes.get(eid) ?? this.now } } }])) });
    return out;
  }

  async sync(since: string | null, timeout: number, signal?: AbortSignal) {
    if (since === null) {
      return { next_batch: String(this.seq), account_data: { events: [...this.account].map(([type, content]) => ({ type, content })) },
        rooms: { join: Object.fromEntries([...this.rooms].map(([rid, r]) => [rid, this.joined(r, r.timeline)])) } };
    }
    const after = Number(since);
    if (this.seq <= after && timeout > 0) {
      await new Promise<void>((resolve) => {
        const done = () => { clearTimeout(t); this.waiting.delete(done); resolve(); };
        const t = setTimeout(done, Math.min(timeout, 30_000));
        this.waiting.add(done);
        signal?.addEventListener('abort', done);
      });
    }
    const out = { next_batch: String(this.seq), account_data: { events: [] as unknown[] }, rooms: { join: {} as Record<string, { timeline: { events: unknown[]; limited: boolean }; ephemeral: { events: Json[] }; unread_notifications: Json }> } };
    for (const c of this.changes) {
      if (c.seq <= after) continue;
      if (c.kind === 'account') { out.account_data.events.push(c.payload); continue; }
      if (c.kind === 'join') { const r = this.rooms.get(c.room!)!; out.rooms.join[c.room!] = this.joined(r, r.timeline); continue; }
      const r = this.rooms.get(c.room!)!;
      const j = (out.rooms.join[c.room!] ??= { timeline: { events: [], limited: false }, ephemeral: { events: [] }, unread_notifications: { notification_count: this.unread(r), highlight_count: 0 } });
      if (c.kind === 'timeline') j.timeline.events.push(c.payload);
      else if (c.kind === 'typing') j.ephemeral.events.push({ type: 'm.typing', content: { user_ids: c.payload } });
      else if (c.kind === 'receipt') j.ephemeral.events.push({ type: 'm.receipt', content: { [String(c.payload)]: { 'm.read': { [ME]: { ts: Date.now() } } } } });
    }
    return out;
  }

  search(term: string) {
    const t = term.toLowerCase();
    const hits = [...this.rooms.values()].flatMap((r) => r.timeline).filter((e) => String(e.content.body ?? '').toLowerCase().includes(t))
      .sort((a, b) => b.origin_server_ts - a.origin_server_ts);
    return { search_categories: { room_events: { count: hits.length, results: hits.slice(0, 50).map((result) => ({ rank: 1, result })) } } };
  }

  /** Mail threads whose newest mail „arrives“ now (POST /_archive/test/arrive {cid}): a check of what waits. */
  arrived = new Map<string, number>();
  /** How long the archive's list of chats takes, in ms (POST /_archive/test/late {ms}): a slow start. */
  archiveLate = 0;
  archiveChats() {
    const old = this.linked.has(OLD_IG.chat) ? [] : [{ id: OLD_IG.chat, network: 'instagram', title: OLD_IG.title, to: { app: 'instagram', query: OLD_IG.query },
      last: { id: 'arch-ig-1', ts: this.now - OLD_IG.messages[1]![0] * MIN, sender: 'Ty', me: true, body: OLD_IG.messages[1]![2], preview: true } }];
    return [...old, ...this.more.chats, ...MAIL.map(([net, cid, subject, msgs]) => {
      const [ago, sender, body, files] = msgs[msgs.length - 1]!;
      const ts = this.arrived.get(cid) ?? this.now - ago * MIN;
      const from = msgs.findLast(([, who]) => who !== null)?.[1] ?? null;
      return { id: `archive:${net}:demo-${cid}`, network: net, title: `${MAIL_ACCOUNT[net]} · ${subject}`,
        to: { app: net, mail: addrOf(from), subject: `Re: ${subject}`, account: MAIL_ACCOUNT[net] },
        // preview: the list's row is the message cut short, with its files, as the archive's (server/archive/core.ts)
        last: { id: `arch-${cid}-${msgs.length - 1}${this.arrived.has(cid) ? `-${ts}` : ''}`, ts, sender: sender ?? 'Ty', me: sender === null, body, preview: true, ...(files ? { files: this.files(files) } : {}) } };
    })];
  }

  archiveMessages(room: string) {
    if (room === OLD_IG.chat || room === this.linked.get(OLD_IG.chat)) {
      return OLD_IG.messages.map(([ago, sender, body], i) => ({ id: `arch-ig-${i}`, ts: this.now - ago * MIN, sender: sender ?? 'Ty', me: sender === null, body }));
    }
    const more = this.old.get(room) ?? this.more.messages?.(room);
    if (more) return more;
    const m = MAIL.find(([net, cid]) => room === `archive:${net}:demo-${cid}`);
    return m ? m[3].map(([ago, sender, body, files], i) => ({ id: `arch-${m[1]}-${i}`, ts: this.now - ago * MIN, sender: sender ?? 'Ty', me: sender === null, body, ...(files ? { files: this.files(files) } : {}) })) : [];
  }

  /** The server takes this browser for Karchi's own phone (GET /_demo/phone, `?on=0` no more), and the token it gave last. */
  phone = false;
  phoneToken = '';
  /** What the AI chose from the feed (Labs, server/feed/pick.ts): off at first, a day once `/_demo/pick` makes one. */
  pick: PickDoc = { on: false, off: [], error: '', days: [] };
  pickToday(kind: string) {
    const url = (n: string) => `https://example.org/${n}`, read = { instagram: 24, instagramHome: 11, x: 31, youtube: 9, youtubeHome: 28, rss: 17 };
    const one = (id: string, kindOf: Pick['kind'], source: Pick['source'], author: string, title: string, text: string, truth: Truth): Pick => ({ id, kind: kindOf, source, author, title, text, url: url(id), at: Date.now() - 3 * 3600_000, truth });
    const day = (n: number, picks: Pick[], fakes: PickFake[], errors: string[] = []): PickDay => ({ day: new Date(Date.now() - n * DAY).toLocaleDateString('sv-SE'), at: Date.now() - n * DAY, read, picks, fakes, errors, usd: 0.62, tookMs: 7 * 60_000 });
    const before = day(1, [
      one('p-stary', 'learn', 'youtube', 'Kreslenie svetlom', 'Ako nafotiť hviezdy bez statívu', 'Opri telefón o kameň a nastav časovač na tri sekundy. Na výlet si tak nemusíš brať statív.', { level: 'unverified', why: 'Nenašiel som nezávislý zdroj.' }),
      { ...one('p-vybavene', 'look', 'x', 'Zora', 'Mapa tmavých miest', 'Mapa miest bez svetla.', { level: 'opinion', why: '' }), done: true },
    ], []);
    if (kind === 'empty') { this.pick.days = [day(0, [], [], ['Instagram: prihlásenie neplatí.'])]; return; }
    this.pick.days = [day(0, [
      one('p-uci', 'learn', 'instagramHome', 'dielna.napady', 'Nabrús nôž o dno hrnčeka', 'Neglazovaný okraj na dne keramického hrnčeka nabrúsi kuchynský nôž. Stačí desať ťahov pod uhlom dvadsať stupňov. V kuchyni to máš hneď poruke.',
        { level: 'verified', why: 'Test nožov nameral po desiatich ťahoch ostrejšiu čepeľ.', url: url('test-nozov'), site: 'example.org' }),
      one('p-pozri', 'look', 'youtube', 'Kreslenie svetlom', 'Celý film o maliarovi svetla <img src=x onerror=alert(1)>', 'Dvadsať minút o tom, ako vzniká jedna fotka. Prvých päť minút môžeš preskočiť.', { level: 'unverified', why: 'Nenašiel som nezávislý zdroj.' }),
      one('p-kup', 'buy', 'x', 'Zora', 'Čelovka za 12 €', 'Čelovka s červeným svetlom, ktoré pri fotení neoslepí. Stojí menej než tvoja náhradná batéria.', { level: 'verified', why: 'Cena aj červené svetlo sú na stránke výrobcu.', url: url('celovka'), site: 'example.org' }),
      one('p-idea', 'idea', 'instagram', 'majo.behava', 'Začni tým, čo odkladáš', 'Najprv sprav tú jednu vec, ktorú odkladáš, a správy otvor až potom.', { level: 'opinion', why: 'Je to rada, nedá sa overiť.' }),
    ], [{ id: 'p-fake', source: 'instagramHome', author: 'triky.denne', title: 'Telefón nabiješ v mikrovlnke', claim: 'Telefón sa dá nabiť v mikrovlnke.', url: url('mikrovlnka'), truth: { level: 'fake', why: 'Výrobca píše, že mikrovlnka telefón zničí.', url: url('vyrobca'), site: 'example.org' } }]), before];
  }
  pickChange(path: string, body: { on?: boolean; off?: PickDoc['off']; id?: string; mark?: 'yes' | 'no' | null; done?: boolean }) {
    if (path.endsWith('/settings')) { if (body.on !== undefined) this.pick.on = body.on; if (body.off) this.pick.off = body.off; return; }
    for (const p of this.pick.days.flatMap((d) => d.picks)) if (p.id === body.id) { if (body.mark !== undefined) p.mark = body.mark ?? undefined; if (body.done !== undefined) p.done = body.done; }
  }

  feedDoc(guest = false) {
    const items = FEED_ITEMS.map(([source, kind, ago, author, title, text, pic], n) => ({
      id: `demo-${n}`, source, kind, at: this.now - ago * MIN, author, title, text, url: 'https://example.org/',
      ...(kind === 'x' ? { name: author } : {}), ...(pic ? { media: [{ type: 'image' }] } : {}) }));
    // An unlisted stream only YouTube's notifications know of, in its channel's tile (server/feed ytItems).
    const stream = { id: 'ytn:demoStream1', source: 'kanal', kind: 'youtube', at: this.now - 12 * MIN, author: 'Kreslenie svetlom',
      title: 'Kreslíme svetlom naživo', text: '', url: 'https://www.youtube.com/watch?v=demoStream1', notice: true, live: true };
    const w = this.account.get('sk.karchi.window') as { count: number; minutes: number };
    return { day: today(), today: today(), at: this.now - 10 * MIN, due: false, items: [stream, ...items, ...this.more.feed], hiddenItems: [], users: [], errors: [],
      settings: { sources: SOURCES, instagram: false, hiddenStories: {} },
      policy: { count: w.count, minutes: w.minutes, next: null }, access: true, canOpen: false, locked: false,
      window: w, now: Date.now(), busy: false, instagramPaused: true, instagramConnected: false, youtubeConnected: true, ...(guest ? {} : { pick: { ...this.pick, days: this.pick.on ? this.pick.days : [] } }) };
  }
}

const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8', svg: 'image/svg+xml; charset=utf-8', png: 'image/png', ico: 'image/x-icon', webp: 'image/webp',
  woff2: 'font/woff2', webmanifest: 'application/manifest+json' };

export type Options = {
  /** A client built by `bun tools/build-app.ts --flat DIR`. */
  app: string;
  port?: number;
  /** Generated chats added to the made-up ones, and messages in each (a long inbox for tests/bench). */
  extra?: number;
  perChat?: number;
  /** The people answer what is sent (the demo); tests/bench keeps them quiet. */
  answer?: boolean;
  /** Changes the world before anyone signs in (tests/speed: an account as large as a real one). */
  grow?: (world: World) => void;
  /** Answers compressed as asus's Caddy does and counts what went out, by path (`sent`). */
  gzip?: boolean;
};

/** Serves the client and the pretend server on 127.0.0.1. `/demo` signs a browser in and opens Weft. */
export function serve(o: Options) {
  const world = new World(o.extra ?? 0, o.perChat ?? 30);
  o.grow?.(world);
  const app = realpathSync(o.app);
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body ?? {}), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
  const startPage = `<!doctype html><meta charset="utf-8"><title>Weft demo</title><script>
localStorage.setItem('ep_token', ${JSON.stringify(TOKEN)}); localStorage.setItem('ep_user', ${JSON.stringify(ME)});
if (localStorage.getItem('ep_show_all') === null) localStorage.setItem('ep_show_all', '1'); // the inbox lists every chat, not only unread ones
location.replace('/');
</script>`;

  function file(raw: string) {
    let rel = decodeURIComponent(raw).replace(/^\/+/, '') || 'index.html';
    // a window that updates loads /releases/<id>/: here the same client (features/aktualizacia-s-konceptmi), unless
    // `app` holds releases of its own (features/aktualizacia-len-rozdiel)
    if (!existsSync(join(app, rel))) rel = rel.replace(/^releases\/[a-f0-9]{20}\//, '');
    let full = join(app, rel);
    try { full = realpathSync(full); } catch { return new Response('not found', { status: 404 }); }
    if (!full.startsWith(app + sep) || !statSync(full).isFile()) return new Response('not found', { status: 404 });
    rel = full.split('.').pop() ?? '';
    return new Response(Bun.file(full), { headers: { 'Content-Type': TYPES[rel] ?? 'application/octet-stream', 'Cache-Control': 'no-store' } });
  }

  async function matrix(req: Request, path: string, q: URLSearchParams) {
    const p = path.replace(/^\/_matrix\/client\/(v3|r0|v1)/, '');
    const m = req.method;
    if (path === '/_matrix/client/versions') return json({ versions: ['v1.11', 'v1.12'] });
    if (p === '/login' && m === 'POST' && (await req.clone().json() as Json).type === 'm.login.token') { // Karchi's phone (/_phone/login)
      const ok = world.phoneToken && (await req.json() as Json).token === world.phoneToken;
      world.phoneToken = ''; // it signs in once
      return ok ? json({ access_token: TOKEN, user_id: ME, device_id: 'PHONE' }) : json({ errcode: 'M_FORBIDDEN', error: 'bad login token' }, 403);
    }
    if (p === '/login') return m === 'GET' ? json({ flows: [{ type: 'm.login.password' }] }) : json({ access_token: TOKEN, user_id: ME, device_id: 'DEMO' });
    if (req.headers.get('Authorization') !== `Bearer ${TOKEN}`) return json({ errcode: 'M_UNKNOWN_TOKEN', error: 'Sign in through /demo' }, 401);
    if (p === '/logout') return json({});
    if (p === '/account/whoami') return json({ user_id: ME, device_id: 'DEMO' });
    if (p === '/sync') return json(await world.sync(q.get('since'), Number(q.get('timeout') || 0), req.signal));
    if (p === '/pushrules/' || p === '/pushrules') return json({ global: {} });
    if (p === '/capabilities') return json({ capabilities: {} });
    const body = async () => { try { return (await req.json()) as Json; } catch { return {} as Json; } };
    if (p === '/search') {
      const b = await body();
      return json(world.search(String(((b.search_categories as Json | undefined)?.room_events as Json | undefined)?.search_term ?? '')));
    }
    if (p.startsWith('/profile/')) {
      const who = decodeURIComponent(p.split('/')[2] ?? '');
      for (const r of world.rooms.values()) if (r.members.has(who)) return json({ displayname: r.members.get(who) });
      return json({ displayname: null });
    }
    const acc = p.match(/^\/user\/([^/]+)\/account_data\/(.+)$/);
    if (acc) {
      const kind = decodeURIComponent(acc[2] ?? '');
      if (m === 'PUT') {
        world.writes++;
        world.account.set(kind, await body());
        world.change(null, 'account', { type: kind, content: world.account.get(kind) });
        return json({});
      }
      return world.account.has(kind) ? json(world.account.get(kind)) : json({ errcode: 'M_NOT_FOUND' }, 404);
    }
    const room = p.match(/^\/rooms\/([^/]+)\/(.+)$/);
    if (room) {
      const rid = decodeURIComponent(room[1] ?? '');
      const rest = room[2] ?? '';
      const r = world.rooms.get(rid);
      if (!r) return json({ errcode: 'M_NOT_FOUND', error: 'no such room in the demo' }, 404);
      if (m !== 'GET') world.writes++;
      // a paged world's token is how many of the room's messages are older than the page before it
      const below = world.paged ? /^p_(\d+)$/.exec(q.get('from') ?? '') : null;
      if (rest === 'messages' && below) {
        const to = Number(below[1]), from = Math.max(0, to - Math.max(1, Number(q.get('limit')) || 10));
        return json({ chunk: r.timeline.slice(from, to).reverse(), start: q.get('from'), ...(from > 0 ? { end: `p_${from}` } : {}), state: [] });
      }
      if (rest === 'messages') return json({ chunk: [], start: q.get('from') ?? '', state: [] });
      if (rest === 'joined_members') return json({ joined: Object.fromEntries([...r.members].map(([u, n]) => [u, { display_name: n }])) });
      if (rest === 'members') return json({ chunk: r.state.filter((e) => e.type === 'm.room.member') });
      if (rest.startsWith('state/') && m === 'PUT') {
        const type = decodeURIComponent(rest.split('/')[1]!), key = decodeURIComponent(rest.split('/')[2] ?? '');
        return json({ event_id: type === 'm.room.member' ? world.inviteTo(rid, key, await body()) : world.setState(rid, type, await body(), key) });
      }
      const redact = rest.match(/^redact\/([^/]+)\/(.+)$/);
      if (redact && m === 'PUT') return json({ event_id: world.redact(rid, decodeURIComponent(redact[1]!), redact[2]) ?? '$gone' });
      if (rest.startsWith('state')) return json(rest === 'state' ? r.state : {});
      const send = rest.match(/^send\/([^/]+)\/(.+)$/);
      if (send && m === 'PUT') return json({ event_id: world.send(rid, decodeURIComponent(send[1] ?? ''), await body(), send[2] ?? '', o.answer ?? true) });
      if (rest.startsWith('receipt/')) {
        world.receipt(rid, decodeURIComponent(rest.split('/').pop()!));
        return json({});
      }
      if (rest.startsWith('context/') || rest.startsWith('event/')) {
        const eid = decodeURIComponent(rest.split('/').slice(1).join('/'));
        const ev = r.timeline.find((e) => e.event_id === eid);
        if (!ev) return json({ errcode: 'M_NOT_FOUND' }, 404);
        return json(rest.startsWith('event/') ? ev : { event: ev, events_before: [], events_after: [], state: [] });
      }
      return json({});
    }
    return json({ errcode: 'M_UNRECOGNIZED', error: 'not in the demo' }, 404);
  }

  async function media(req: Request, path: string, asked: string) {
    if (path.endsWith('/upload') && req.method === 'POST') {
      world.writes++;
      const id = `demo${world.media.size + 1}`;
      world.media.set(id, [await req.arrayBuffer(), req.headers.get('Content-Type') ?? 'application/octet-stream']);
      return json({ content_uri: `mxc://${HS}/${id}` });
    }
    world.asked.push(asked);
    const got = world.media.get(path.replace(/\/+$/, '').split('/').pop()!);
    return got ? new Response(got[0], { headers: { 'Content-Type': got[1] } }) : json({ errcode: 'M_NOT_FOUND' }, 404);
  }

  /** The connector host's switches (Settings → Účty → Z mailov): every connector on, with what it made. */
  const CONNECTORS = [['vinted', 'Vinted', 0, 0], ['packeta', 'Packeta', 1, 2], ['orders', 'Objednávky', 1, 2], ['cofounder', 'Co-Founder Matching', 1, 3]] as const;
  const connectors = () => json({ connectors: [
    ...CONNECTORS.map(([id, name, chats, items]) => ({ id, name, on: true, chats, items, last: items ? Date.now() - 4 * DAY : null, trash: false, trashed: 0 })),
    { id: 'discordbot', name: 'Discord bot', on: true, chats: 1, items: 2, last: null },
    ...[['sms', 'SMS'], ['phone', 'Telefón'], ['snapchat', 'Snapchat'], ['tiktok', 'TikTok'], ['threads', 'Threads'], ['bump', 'Bump'], ['bereal', 'BeReal'], ['locket', 'Locket']]
      .map(([id, name]) => ({ id, name, on: true, chats: id === 'snapchat' ? 1 : 0, items: id === 'snapchat' ? 2 : 0, last: null })),
  ] });

  /** The connector host's /_connect/unsubscribe, as the real one answers once its rounds ran: every Nechcem sender
   *  unsubscribed the way it offers (none really: nothing leaves), a group or a page only noted. What Weft asked it to
   *  do now (Odísť zo skupiny) is in world.unsubscribed. */
  async function connect(req: Request, path: string) {
    if (req.method === 'GET' && path === '/_connect/unsubscribe') {
      const rules = (world.account.get('sk.karchi.mail.senders') ?? {}) as Record<string, { kind?: string; since?: number } | null>;
      const optout: Record<string, Json> = {}, trashed: Record<string, number> = {};
      for (const [addr, rule] of Object.entries(rules)) {
        if (rule?.kind !== 'hide' && rule?.kind !== 'unsub') continue;
        // Within the real host's two minutes it has noted nothing yet (a test sets world.optoutAfter for that).
        if ((rule.since ?? 0) > world.optoutAfter) continue;
        const o = UNSUB[addr] ?? { how: 'none', site: '' };
        const left = world.unsubscribed.includes(addr);
        const state = left || (!o.group && (o.how === 'click' || o.how === 'mail')) ? 'sent' : o.group ? 'group' : o.how === 'web' ? 'web' : 'none';
        optout[addr] = { state, how: o.how, site: o.site, url: o.url ?? '', group: o.group ?? '', error: o.error ?? '', at: rule.since ?? 0 };
        trashed[addr] = 2;
      }
      // What the forwarding rules did: each that is on sent two mails yesterday; six mails with a code went to Trash.
      const forward: Record<string, Json> = {};
      for (const [id, r] of Object.entries((world.account.get('sk.karchi.mail.forward') ?? {}) as Record<string, { off?: boolean } | null>)) if (r && !r.off) forward[id] = { sent: 2, last: Date.now() - DAY, error: '' };
      return json({ trashed, optout, codes: 6, forward });
    }
    const { addr } = (await req.json().catch(() => ({}))) as { addr?: string };
    const net = MAIL.find((m) => m[3].some(([, from]) => addrOf(from) === addr))?.[0] ?? 'gmail';
    const o = UNSUB[addr ?? ''] ?? { how: 'none', site: '' };
    if (path === '/_connect/unsubscribe/offer') return json({ ...o, net });
    if (path === '/_connect/unsubscribe') {
      world.unsubscribed.push(addr ?? '');
      return json({ how: o.how, sent: o.how === 'click' || o.how === 'mail', ...(o.how === 'web' ? { url: o.url } : {}), ...(o.group ? { group: o.group } : {}) });
    }
    return json({ errcode: 'M_UNRECOGNIZED' }, 404);
  }

  async function bridge(req: Request, path: string) {
    const net = path.split('/')[2] ?? '';
    if (net === 'discord' && path.endsWith('/ping')) return json({ Discord: { logged_in: true, connected: true, id: '900000000000000000' } });
    if (path.endsWith('/whoami')) return json({ logins: [...LOGINS[net] ?? [], ...(net === 'matrix' && world.priamo ? [{ id: '@you:[200:abcd::2]', name: '@you:[200:abcd::2]', state: { state_event: 'CONNECTED' } }] : [])] });
    if (CONTACTS[net] && path.endsWith('/v3/contacts')) return json({ contacts: CONTACTS[net] });
    // server/bridges/whatsapp-weft-delete.patch: the bridge takes the message out of the room by itself
    const forget = net === 'whatsapp' && req.method === 'POST' ? /\/v3\/weft\/delete-for-me\/([^/]+)\/([^/]+)$/.exec(path) : null;
    if (forget) {
      const [rid, target] = [decodeURIComponent(forget[1]!), decodeURIComponent(forget[2]!)];
      if (!world.rooms.has(rid) || !world.redact(rid, target, undefined, `@whatsappbot:${HS}`)) return json({ errcode: 'M_NOT_FOUND', error: 'No such message on WhatsApp' }, 404);
      return json({});
    }
    if (net === 'edupage' && path.endsWith('/weft/attachment')) { // its copy of a file, once Weft shows the message
      const name = String(((await req.json().catch(() => ({}))) as Json).url).split('/').pop()!, picture = name.endsWith('.png');
      return json({ name, url: `mxc://${HS}/${picture ? 'foto1' : 'subor1'}`, mimetype: picture ? 'image/png' : 'application/pdf', size: 68, ...(picture ? { w: 1600, h: 1200 } : {}) });
    }
    if (net === 'telegram' && path.endsWith('/login/start/qr')) {
      return json({
        login_id: 'tg-qr-1',
        type: 'display_and_wait',
        step_id: 'fi.mau.telegram.login.show_qr',
        display_and_wait: { type: 'qr', data: 'tg://login?token=demo-token' },
      });
    }
    if (net === 'telegram' && path.endsWith('/login/start/phone')) {
      return json({
        login_id: 'tg-phone-1',
        type: 'user_input',
        step_id: 'fi.mau.telegram.login.phone_number',
        user_input: { fields: [{ type: 'phone_number', id: 'fi.mau.telegram.login.phone_number', name: 'Phone number' }] },
      });
    }
    if (net === 'telegram' && path.includes('/display_and_wait')) {
      await Bun.sleep(5000);
      return json({ errcode: 'M_UNKNOWN', error: 'timeout' }, 504);
    }
    if (net === 'telegram' && path.includes('/login/cancel/')) return json({});
    if (net === 'gmail' && path.includes('/codes')) {
      await Bun.sleep(5000); // a long poll that never brings a code
      return json({ seq: 0, codes: [], ttl: 600, now: Date.now() });
    }
    // People of one name a search finds (Ctrl+N → Hľadať mimo kontaktov) and what each bridge tells about one of them.
    const found = FOUND[net];
    if (found && path.endsWith('/search_users')) return json({ results: found.map(({ about: _, ...c }) => c) });
    // Whom Instagram's search box found but nobody outside their circle may write to (instagram-weft-search.patch).
    if (net === 'instagram' && path.endsWith('/weft/search/closed')) return json({ people: CLOSED });
    const who = /\/v3\/weft\/profile\/([^/]+)$/.exec(path)?.[1];
    if (found && who) {
      world.profiles.push(`${net}:${who}`);
      await Bun.sleep(world.profileLag);
      const about = found.find((c) => c.id === who)?.about;
      return about ? json(about) : json({ errcode: 'M_LIMIT_EXCEEDED', error: 'Too many profiles in an hour' }, 429);
    }
    // The legacy Discord bridge with Weft's patches: friendships and the non-friends Karchi allowed.
    if (net === 'discord' && path.endsWith('/v1/contacts')) return json({ contacts: [
      { id: '900000000000000001', name: 'nova_byte', relationship: 'friend', dm_channel: '700000000000000001', dm_room_mxid: `!nova:${HS}` },
      ...world.rooms.has(STRANGER_ROOM) ? [{ id: STRANGER_ID, name: STRANGER[1], relationship: 'none', dm_channel: '700000000000000003', dm_room_mxid: STRANGER_ROOM }] : []] });
    if (net === 'discord' && path.endsWith('/v1/strangers')) return json({ strangers: [...world.strangers].map(([id, since]) => ({ id, name: id === STRANGER_ID ? STRANGER[1] : id, since, relationship: 'none', ...id === STRANGER_ID ? { dm_room_mxid: STRANGER_ROOM } : {} })) });
    const allow = net === 'discord' ? /\/v1\/strangers\/(\d+)$/.exec(path)?.[1] : undefined;
    if (allow && (req.method === 'PUT' || req.method === 'DELETE')) {
      world.writes++;
      if (req.method === 'DELETE') world.strangers.delete(allow);
      else if (allow !== STRANGER_ID || !world.rooms.has(STRANGER_ROOM)) return json({ errcode: 'M_NOT_FOUND', error: 'No Discord DM with this person' }, 404);
      else world.strangers.set(allow, Date.now());
      return json({ id: allow, allowed: req.method === 'PUT' });
    }
    if ((net === 'teams' || net === 'outlook') && path.endsWith('/v3/calendar')) return msCalendar(req, new URL(req.url).searchParams);
    const part = net === 'teams' || net === 'outlook' ? /\/v3\/(people|schedule|tasks|presence|channels)$/.exec(path)?.[1] : undefined;
    if (part) return msPart(part, req, new URL(req.url).searchParams);
    if (req.method === 'GET') return json({});
    world.writes++;
    if (net === 'teams' && /\/meeting\/[^/]+$/.test(path) && req.method === 'POST') {
      const b = (await req.json().catch(() => ({}))) as Json;
      world.meetings.push(b);
      return json({ id: `meeting-${world.meetings.length}`, joinUrl: `https://teams.microsoft.com/l/meetup-join/demo-${world.meetings.length}`, start: b.start, end: b.end, attendees: [] });
    }
    if (/\/create_group\/group$/.test(path) && req.method === 'POST') return json({ mxid: world.createGroup(net, (await req.json().catch(() => ({}))) as Json) });
    const thread = /^\/_bridges\/instagram\/_matrix\/provision\/v3\/create_dm\/thread:(\d+)$/.exec(path)?.[1];
    if (thread && req.method === 'POST') {
      const room = world.openThread(thread);
      return room ? json({ dm_room_mxid: room }) : json({ errcode: 'M_NOT_FOUND', error: 'no such thread' }, 404);
    }
    return json({ errcode: 'M_FORBIDDEN', error: 'Accounts cannot be changed in the demo.' }, 403);
  }

  /** What else the Microsoft bridge does: people, their time, To Do, who is available, channels. */
  async function msPart(part: string, req: Request, q: URLSearchParams) {
    const { ms } = world;
    const jana = { name: 'Ing. Jana Vargová', address: 'vargova@skola.example.org', from: 'people' };
    const account = { product: 'teams', login: 'demo-teams', name: MS_ME };
    const waits = { errcode: 'SK.KARCHI.NEEDS_CONSENT', error: 'Weft to ešte nesmie. Správca: https://login.example.org/demo/v2.0/adminconsent?client_id=demo' };
    if (!ms.consent) return part === 'tasks' ? json({ accounts: [{ ...account, ...waits, lists: [] }] }) : part === 'channels' ? json({ accounts: [{ ...account, ...waits, teams: [] }] }) : json(waits, 403);
    if (part === 'people') {
      const want = (q.get('q') ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
      return json({ people: [jana, { name: 'Peter Vargončík', address: 'varg.peter@skola.example.org', from: 'directory' }].filter((p) => p.name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().includes(want)) });
    }
    const b = req.method === 'POST' ? ((await req.json().catch(() => ({}))) as Json) : {};
    // Jana is taken 9–12 every day; whoever is not of the school shows nothing.
    if (part === 'schedule') {
      const from = Date.parse(String(b.from)), at = (d: number, h: number) => new Date(from + d * DAY + h * 60 * MIN).toISOString();
      return json({ people: String(b.who).split(', ').map((address) => (address.endsWith('@skola.example.org') ? { address, busy: Array.from({ length: 7 }, (_, d) => ({ start: at(d, 9), end: at(d, 12), status: 'busy' })) }
        : { address, busy: [], error: 'Microsoft nepovie, kedy má čas.' })) });
    }
    if (req.method === 'POST') { world.writes++; ms.ops.push({ part, ...b }); }
    if (part === 'presence') {
      if (req.method === 'POST') { ms.status = String(b.status); return json({}); }
      const ids = (q.get('ids') ?? '').split(',').filter(Boolean);
      return json({ people: Object.fromEntries(ids.map((id) => [id, { availability: 'Busy', activity: 'InAMeeting', away: '' }])), me: [{ login: 'demo-teams', name: MS_ME, chosen: ms.status, availability: 'Available', activity: 'Available' }] });
    }
    if (part === 'channels') {
      if (req.method === 'GET') return json({ accounts: [{ login: 'demo-teams', name: MS_ME, teams: ms.teams }] });
      if (b.op === 'on') return json({ room: world.msChannel(String(b.channel)) });
      const c = ms.teams[0]!.channels.find((x) => x.id === b.channel);
      if (b.op === 'off' && c) c.on = false;
      return json({});
    }
    if (req.method === 'GET') return json({ accounts: [{ ...account, lists: ms.lists.map((l) => ({ ...l, tasks: l.tasks.filter((t) => !t.done) })) }] });
    const l = ms.lists.find((x) => x.id === b.list), sent = (b.task ?? {}) as Json;
    if (!l) return json({ errcode: 'M_NOT_FOUND', error: 'Úloha medzitým zmizla.' }, 404);
    if ('due' in sent) sent.due ??= '';
    if (b.op === 'create') { const made: Json = { notes: '', due: '', important: false, done: false, repeats: false, steps: 0, stepsDone: 0, ...sent, id: `nova-${ms.ops.length}` }; l.tasks.push(made); return json({ task: made }); }
    if (b.op === 'delete') l.tasks = l.tasks.filter((t) => t.id !== b.id);
    else l.tasks = l.tasks.map((t) => (t.id === b.id ? { ...t, ...sent } : t));
    return json({ task: l.tasks.find((t) => t.id === b.id) });
  }

  /** The Microsoft bridge's calendar (matrix-microsoft, internal/bridge/calendar.go). */
  async function msCalendar(req: Request, q: URLSearchParams) {
    const { ms } = world;
    if (req.method === 'GET') {
      const from = Date.parse(q.get('from') ?? ''), to = Date.parse(q.get('to') ?? '');
      const account = { product: 'teams', login: 'demo-teams', name: MS_ME };
      if (!ms.consent) return json({ accounts: [{ ...account, errcode: 'SK.KARCHI.NEEDS_CONSENT', error: 'Kalendár Weft ešte nesmie čítať. Správca: https://login.example.org/demo/v2.0/adminconsent?client_id=demo', calendars: [] }] });
      return json({ accounts: [{ ...account, calendars: ms.calendars.map((c) => ({ ...c, events: c.events.filter((e) => Date.parse(String(e.start)) < to && Date.parse(String(e.end)) > from) })) }] });
    }
    world.writes++;
    const b = (await req.json().catch(() => ({}))) as Json;
    ms.ops.push(b);
    const c = ms.calendars.find((x) => x.id === b.calendar);
    if (!c?.canEdit) return json({ errcode: 'SK.KARCHI.REFUSED', error: 'Microsoft odmietol' }, 400);
    const sent = (b.event ?? {}) as Json;
    // The page's zone is this machine's: a time without one is read the same way here.
    const fields = (e: Json): Json => ({ ...('title' in e ? { title: e.title } : {}), ...('location' in e ? { location: e.location } : {}), ...('notes' in e ? { notes: e.notes } : {}), ...('reminder' in e ? { reminder: e.reminder } : {}),
      ...('start' in e ? { allDay: e.allDay, start: e.allDay ? String(e.start).slice(0, 10) : new Date(String(e.start)).toISOString(), end: e.allDay ? String(e.end).slice(0, 10) : new Date(String(e.end)).toISOString() } : {}),
      ...('attendees' in e ? { attendees: String(e.attendees).split(',').map((a) => a.trim()).filter(Boolean).map((address) => ({ name: '', address, answer: 'none' })) } : {}) });
    if (b.op === 'create') {
      const made = { ...msWorld()[0]!.events[0]!, id: `ms-new-${ms.ops.length}`, series: '', attendees: [], online: sent.online === true, joinUrl: sent.online ? `https://teams.microsoft.com/l/meetup-join/ms-${ms.ops.length}` : '', ...fields(sent) };
      c.events.push(made);
      return json({ event: made });
    }
    const mine = (e: Json) => e.id === b.id || e.series === b.id;
    if (!c.events.some(mine)) return json({ errcode: 'M_NOT_FOUND', error: 'Udalosť medzitým zmizla.' }, 404);
    if (b.op === 'update') c.events = c.events.map((e) => (mine(e) ? { ...e, ...fields(sent) } : e));
    else if (b.op === 'delete' || b.answer === 'no') c.events = c.events.filter((e) => !mine(e));
    else c.events = c.events.map((e) => (mine(e) ? { ...e, answer: b.answer === 'yes' ? 'accepted' : 'tentativelyAccepted' } : e));
    return json(b.op === 'update' ? { event: c.events.find(mine) } : {});
  }

  async function calendar(req: Request, path: string, q: URLSearchParams) {
    const c = world.calendar;
    try {
      const store = world.bookingStore();
      const asset = bookAsset(path);
      if (asset) return asset;
      const pub = /^\/_calendar\/book\/([a-z0-9]+)(\/slots|\/r\/([a-z0-9]+)(\/cancel)?)?$/.exec(path);
      if (pub) {
        const [, slug, rest, token, cancelling] = pub;
        if (req.method === 'GET' && !rest) return new Response(bookHtml(), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        if (rest === '/slots') return json(slots(store, slug!, q.get('from')));
        if (token && !cancelling) return json(status(store, slug!, token));
        world.writes++;
        if (token && cancelling) return json(cancel(store, slug!, token));
        return json(request(store, slug!, (await req.json().catch(() => ({}))) as Json));
      }
      if (path === '/_calendar/booking') {
        if (req.method === 'GET') return json(ownerView(store, new URL(req.url).origin));
        world.writes++;
        const b = (await req.json().catch(() => ({}))) as Json;
        if (b.op === 'answer') answer(store, b);
        else editTypes(store, b);
        return json({ ...ownerView(store, new URL(req.url).origin), version: c.version, doc: c.doc });
      }
    } catch (e) {
      if (e instanceof BookError) return json({ error: e.message }, e.status);
      throw e;
    }
    if (path === '/_calendar/doc') return q.get('have') === String(c.version) ? json({ version: c.version, same: true }) : json(c);
    if (path === '/_calendar/ops' && req.method === 'POST') {
      world.writes++;
      const b = (await req.json().catch(() => ({}))) as { ops?: { op?: string; cal?: string; uid?: string; event?: { uid: string } }[] };
      for (const op of b.ops ?? []) {
        const cal = c.doc.calendars.find((x) => x.id === op.cal) as { events: { uid: string }[] } | undefined;
        if (!cal) continue;
        if (op.op === 'put' && op.event) cal.events = [...cal.events.filter((e) => e.uid !== op.event!.uid), op.event];
        else if (op.op === 'del') cal.events = cal.events.filter((e) => e.uid !== op.uid);
      }
      c.version++;
      return json(c);
    }
    return json({ error: 'not in the demo' }, 404);
  }

  async function feed(req: Request, path: string, q: URLSearchParams) {
    const guest = /\bweft_guest=1\b/.test(req.headers.get('Cookie') || '');
    if (path === '/_feed/media') {
      const n = Number((q.get('id') ?? 'demo-0').split('-').pop()) || 0;
      const [bg, fg] = FEED_ITEMS[n]?.[6] ?? ['#0a1512', '#628790'];
      return new Response(SVG(bg, fg, 200 + 60 * n), { headers: { 'Content-Type': 'image/svg+xml' } });
    }
    if (['/_feed/doc', '/_feed/refresh', '/_feed/window', '/_feed/settings', '/_feed/policy', '/_feed/window/close'].includes(path)) return json(world.feedDoc(guest));
    if (['/_feed/pick/settings', '/_feed/pick/mark'].includes(path) && !guest) { world.pickChange(path, await req.json() as Json); return json(world.feedDoc()); }
    return json({ error: 'not in the demo' }, 404);
  }

  // An outage (`cut(true)`): asus's Caddy answers for a service that is down, also what waits for one at that moment.
  const gone = () => new Response('', { status: 502 });
  let isCut = false, endOutage: () => void = () => {};
  let outage = new Promise<void>((done) => { endOutage = done; });
  const cut = (on: boolean) => { isCut = on; if (on) { endOutage(); outage = new Promise((done) => { endOutage = done; }); } };
  const sent = new Map<string, number>();
  async function packed(req: Request, path: string, res: Response): Promise<Response> {
    if (!res.body || res.status === 304) return res;
    let body: Uint8Array<ArrayBuffer> = new Uint8Array(await res.arrayBuffer());
    const headers = new Headers(res.headers);
    if (/json|text|javascript|svg/.test(headers.get('Content-Type') ?? '') && /gzip/.test(req.headers.get('Accept-Encoding') ?? '') && body.length > 500) {
      body = Bun.gzipSync(body, { level: 5 });
      headers.set('Content-Encoding', 'gzip');
      headers.delete('Content-Length');
    }
    sent.set(path, (sent.get(path) ?? 0) + body.length);
    return new Response(body, { status: res.status, headers });
  }

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: o.port ?? 0,
    idleTimeout: 60,
    async fetch(req): Promise<Response> {
      const u = new URL(req.url);
      const got = isCut && u.pathname.startsWith('/_') ? gone() : await Promise.race([route(req), outage]) ?? gone();
      return o.gzip ? packed(req, u.pathname, got) : got;
    },
  });
  let sortAsks = 0; // /_things/sort: the first answer still lacks one topic, as on asus
  async function route(req: Request): Promise<Response> {
      const u = new URL(req.url);
      const path = decodeURIComponent(u.pathname);
      if (req.method === 'OPTIONS') return new Response(null, { status: 204 });
      if (path === '/_demo/paged') { world.paged = Number(u.searchParams.get('n')) || 0; return json({ paged: world.paged }); }
      if (path === '/_demo/profiles') { if (u.searchParams.has('ms')) world.profileLag = Number(u.searchParams.get('ms')); return json(world.profiles); }
      if (path === '/_demo/invite') return json({ room: world.invite() });
      if (path === '/_demo/stranger') return json({ room: world.stranger(), allowed: [...world.strangers.keys()] });
      if (path === '/_demo/taken') { world.takeLag = Number(u.searchParams.get('ms') ?? 150); world.refuse = u.searchParams.get('refuse') || ''; return json({ ms: world.takeLag }); }
      if (path === '/_demo/edit') return json({ edited: world.edit(u.searchParams.get('text') || '\0', u.searchParams.get('to') || '') });
      if (path === '/_demo/typing') return json({ typing: world.typing(u.searchParams.get('chat') || '', (u.searchParams.get('who') || '').split(',').filter(Boolean)) });
      // weft-api's typing service: every network shows Karchi's typing (Discord's chats are never asked)
      if (path === '/_typing/wait') { await Bun.sleep(200); return json({ state: 'shown', net: 'demo' }); }
      if (path === '/_demo/say') return json({ said: world.say(u.searchParams.get('chat') || '', u.searchParams.get('who') || '', u.searchParams.get('text') || '', u.searchParams.get('answer') || '') });
      if (path === '/_demo/vote') return json({ voted: world.vote(u.searchParams.get('chat') || '', u.searchParams.get('who') || '', u.searchParams.get('answer') || '') });
      if (path === '/_when/reply') return json({ reply: String(((await req.json()) as Json).text).includes('potreboval') });
      if (path === '/_demo/things') { world.ownThings(); return json({}); }
      if (path === '/_demo/advice') return json({ id: world.advise(u.searchParams.get('text') || '', u.searchParams.get('verdict') || '', u.searchParams.get('say') || '', u.searchParams.get('nth') || '', JSON.parse(u.searchParams.get('more') || '{}')), asked: world.advice.asked });
      if (path === '/_demo/pick') { world.pickToday(u.searchParams.get('day') || ''); return json(world.pick); }
      if (path === '/_things/advice') {
        world.advice.asked++;
        return json({ at: Math.max(0, ...world.advice.all.map((a) => a.at)), answers: world.advice.all.filter((a) => a.at > Number(u.searchParams.get('since'))) });
      }
      if (path === '/_things/sort') {
        const links = ((await req.json()) as { links: { url: string; text: string }[] }).links;
        const all = links.map(({ url, text }) => [url, /agent/i.test(url + text) ? { group: 'ai', title: 'Three agents that review each other' }
          : /reel\/ticho/.test(url) ? { group: 'none', title: '🫶' } : /investor/i.test(text) ? { group: 'firma', title: text.replace(/^\S+: /, '') } : { group: 'app', title: text }] as const);
        const part = sortAsks++ ? all : all.filter(([, one]) => one.group !== 'ai');
        return json({ sorted: Object.fromEntries(part), waiting: all.length - part.length });
      }
      if (path === '/_demo/replies') { world.replyExamples(); return json({}); }
      if (path === '/_demo/read') return json({ read: world.read(u.searchParams.get('chat') || '', u.searchParams.get('who') || '') });
      if (path === '/_demo/seen') return json({ taken: world.seenThere(u.searchParams.get('chat') || '', u.searchParams.get('text') || '') });
      if (path === '/_demo/room') { const r = world.rooms.get(u.searchParams.get('id') || ''); return json(r ? { state: r.state, timeline: r.timeline } : {}); }
      if (path === '/_demo/basics') return json({ nets: world.basics() });
      if (path === '/_demo/facegroup') return json({ room: world.faceGroup() });
      if (path === '/_demo/ownemoji') return json({ room: world.ownEmoji() });
      if (path === '/_demo/oldhistory') return json({ rooms: world.oldHistory() });
      if (path === '/_demo/groups') return json({ groups: world.groups });
      if (path === '/_demo/mscal') { if (u.searchParams.has('consent')) world.ms.consent = u.searchParams.get('consent') === '1'; return json(world.ms.ops); }
      if (path === '/_demo/joinlag') { world.joinLag = Number(u.searchParams.get('ms')) || 0; return json({ joinLag: world.joinLag }); }
      if (path === '/_demo/location') return json({ sent: world.location(u.searchParams.get('chat') || '', u.searchParams.get('who') || '', u.searchParams.get('geo') || '', u.searchParams.get('name') || '') });
      if (path === '/_demo/phone') { world.phone = u.searchParams.get('on') !== '0'; return json({ phone: world.phone }); }
      if (path === '/_phone/login') { // server/phonelogin: this device is Karchi's own phone
        if (!world.phone) return json({ error: 'not this device' }, 403);
        if (req.method === 'GET') return new Response(null, { status: 204 });
        return json({ login_token: world.phoneToken = `phone-${Date.now()}` });
      }
      if (path === '/_demo/remove') return json({ removed: world.remove(u.searchParams.get('text') || '\0') });
      if (path === '/_demo/media') { const asked = world.asked; if (u.searchParams.has('reset')) world.asked = []; return json({ asked }); }
      // /demo?guest: an invited person's account, which the server gives no archive (the cookie stays with the browser's profile)
      if (path === '/demo') return new Response(startPage, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...(u.searchParams.has('guest') ? { 'Set-Cookie': 'weft_guest=1; Path=/' } : {}) } });
      if (!path.startsWith('/_')) return file(u.pathname);
      if (path.startsWith('/_matrix/media/') || path.startsWith('/_matrix/client/v1/media/')) return media(req, path, u.pathname + u.search);
      if (path.startsWith('/_matrix/client/')) return matrix(req, path, u.searchParams);
      if (path.startsWith('/_bridges/')) return bridge(req, path);
      if (path.startsWith('/_connect/unsubscribe')) return connect(req, path);
      if (path === '/_connect/connectors' && req.method === 'GET') return connectors();
      // Karchi's Discord bot (Settings → Účty → Discord bot): none until a token is given, „zly“ is refused.
      if (path === '/_connect/discord-bot') {
        if (req.method === 'PUT') {
          world.botToken = String(((await req.json()) as { token?: string }).token);
          if (world.botToken.startsWith('zly')) { world.botToken = ''; return json({ error: 'Discord tento token neprijal.' }, 400); }
        } else if (req.method === 'DELETE') world.botToken = '';
        const on = !!world.botToken;
        return json({ connected: on, live: on, error: '', name: on ? 'agent-bot' : '', invite: on ? 'https://discord.com/oauth2/authorize?client_id=1' : '', content: false, command: 'Send to my agent' });
      }
      // One paired phone (Settings → Účty → Telefón), which brought Zora's Snapchat.
      if (path === '/_connect/phones' && req.method === 'GET') return json({ phones: [{ id: 'f1', name: 'Pixel', created: Date.now() - 9 * DAY, seen: Date.now() - 3 * DAY, items: 2 }] });
      // as the archive: its imports stamp beside the list, and `end` under the last page of a chat no bridge serves
      if (path.startsWith('/_archive/') && /\bweft_guest=1\b/.test(req.headers.get('Cookie') || '')) return json({ error: 'not found' }, 404);
      if (path === '/_archive/test/arrive' && req.method === 'POST') { const { cid } = await req.json() as { cid: string }; world.arrived.set(cid, Date.now()); return json({}); }
      if (path === '/_archive/test/late' && req.method === 'POST') { world.archiveLate = (await req.json() as { ms: number }).ms; return json({}); }
      if (path === '/_archive/chats' && world.archiveLate) await Bun.sleep(world.archiveLate);
      if (path === '/_archive/chats') { // as the archive: 304 to the tag of an unchanged list
        const chats = world.archiveChats(), body = JSON.stringify({ chats }), tag = `"${Bun.hash(body).toString(36)}"`;
        const same = req.headers.get('If-None-Match') === tag, was = world.archiveMarks.get(u.searchParams.get('since') ?? '');
        const now = new Map(chats.map((c) => [String(c.id), Bun.hash(JSON.stringify(c))]));
        world.archiveMarks.set(tag, now);
        const answer = was && !same ? JSON.stringify({ chats: chats.filter((c) => was.get(String(c.id)) !== now.get(String(c.id))), gone: [...was.keys()].filter((id) => !now.has(id)) }) : body;
        return new Response(same ? null : answer, { status: same ? 304 : 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Weft-Imports': '0', 'X-Weft-Mark': tag, ETag: tag } });
      }
      const msgs = path.match(/^\/_archive\/rooms\/(.+)\/messages$/);
      if (msgs?.[1]) {
        const before = Number(u.searchParams.get('before') || 9e15);
        return json({ messages: world.archiveMessages(msgs[1]).filter((x) => Number(x.ts) < before).reverse(), until: 0, ...(msgs[1].startsWith('archive:') ? { end: true } : {}) });
      }
      const held = path.match(/^\/_archive\/rooms\/(.+)\/media$/);
      if (held?.[1] && u.searchParams.get('limit') === '1') return json({ items: [], total: world.rooms.get(decodeURIComponent(held[1]))?.timeline.filter((e) => ['m.image', 'm.video', 'm.file', 'm.audio'].includes(String(e.content.msgtype))).length ?? 0 });
      if (held?.[1]) { // the gallery, newest first; its first page has every month's count
        const room = world.rooms.get(decodeURIComponent(held[1])), kind = u.searchParams.get('kind'), before = Number(u.searchParams.get('before') || 9e15);
        const pics = (room?.timeline ?? []).filter((e) => e.type === 'm.room.message' && (kind ? [`m.${kind}`] : ['m.image', 'm.video']).includes(String(e.content.msgtype))).reverse();
        const items = pics.filter((e) => e.origin_server_ts < before).slice(0, Number(u.searchParams.get('limit') || 500)).map((e) => {
          const info = (e.content.info ?? {}) as { w?: number; h?: number; duration?: number; thumbnail_url?: string };
          return { id: null, msg: e.event_id, ts: e.origin_server_ts, sender: e.sender === ME ? '' : room!.members.get(e.sender) ?? '', me: e.sender === ME, kind: String(e.content.msgtype).slice(2), w: info.w, h: info.h, dur: info.duration, mxc: e.content.url, thumb: info.thumbnail_url, body: e.content.body };
        });
        if (u.searchParams.has('before')) return json({ items });
        const months = new Map<string, number>();
        for (const e of pics) { const d = new Date(e.origin_server_ts), mon = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; months.set(mon, (months.get(mon) ?? 0) + 1); }
        return json({ items, months: [...months], total: pics.length });
      }
      if (path === '/_archive/stats') { const said = u.searchParams.getAll('room').flatMap((id) => world.rooms.get(id)?.timeline.filter((e) => e.type === 'm.room.message') ?? []); return json({ total: said.length, me: 0, them: 0, first: said[0]?.origin_server_ts ?? null, streak: 0, reply: { them: null, me: null }, months: [] }); }
      const kept = /^\/_archive\/media\/(\d+)$/.exec(path);
      if (kept) {
        world.asked.push(u.pathname + u.search);
        const got = ARCHIVE_FILES[kept[1]!];
        if (got && u.searchParams.has('w') && NO_THUMBNAIL.has(kept[1]!)) return json({ error: 'no thumbnail of this file' }, 415);
        if (got && Number(kept[1]) >= 7005) world.fetched.add(kept[1]!); // asus keeps what it took
        return got ? new Response(got[0], { headers: { 'Content-Type': got[1] } }) : json({ error: 'no such file' }, 404);
      }
      if (path.startsWith('/_archive/voice/')) { // an old voice message kept without its file: the bridge brings it now
        const id = decodeURIComponent(path.slice('/_archive/voice/'.length));
        world.asked.push(`/_archive/voice/${id}`);
        return [...world.old.values()].flat().some((m) => m.id === id) ? new Response(OLD_VOICE, { headers: { 'Content-Type': 'audio/wav' } }) : json({ error: 'no such voice message' }, 404);
      }
      if (path === '/_archive/search') return json({ results: world.more.search?.(u.searchParams.get('q') ?? '') ?? [] });
      if (path === '/_archive/chats/link' && req.method === 'POST') {
        world.writes++;
        const b = (await req.json().catch(() => ({}))) as { chat?: string; room?: string };
        if (b.chat !== OLD_IG.chat || !b.room || !world.rooms.has(b.room)) return json({ error: 'not in the demo' }, 409);
        const prev = world.linked.get(b.chat);
        if (prev !== undefined && prev !== b.room) return json({ room: prev }, 409);
        world.linked.set(b.chat, b.room);
        return json({ ok: true, room: b.room });
      }
      if (path.startsWith('/_archive/')) return json({});
      if (path.startsWith('/_calendar/')) return calendar(req, path, u.searchParams);
      if (path.startsWith('/_feed/')) return feed(req, path, u.searchParams);
      return json({ errcode: 'M_UNRECOGNIZED', error: 'not in the demo' }, 404);
  }
  return { server, world, sent, cut, url: `http://127.0.0.1:${server.port}` };
}

/** Builds the client from app/src into `dir` (the npm packages first, once). */
export function buildApp(root: string, dir: string) {
  if (!existsSync(join(root, 'node_modules', 'chrono-node'))) Bun.spawnSync(['bun', 'install', '--frozen-lockfile', '--silent'], { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] });
  const r = Bun.spawnSync(['bun', 'tools/build-app.ts', '--flat', dir], { cwd: root, stdout: 'ignore', stderr: 'inherit' });
  if (r.exitCode !== 0) throw new Error('tools/build-app.ts failed');
}
