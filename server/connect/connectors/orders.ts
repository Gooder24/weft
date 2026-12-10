// Orders from e-shops' mails. AliExpress: one chat per thing bought, because its order and package mails both name
// the things (cut to different lengths) but never each other's numbers; each mail is one line in Slovak in the chat of
// every thing it names (a package of three things, three chats). Other shops: one chat per order number in the
// subject that says how it goes („Order #86615 has been shipped“, „prijali sme vašu objednávku 162300358“). Only
// Gmail: the work Outlook's orders are customers' and suppliers'. Every mail it does not know (a verification code,
// a promo, a summary of packages) stays in the inbox untouched; a review request gives an item with no text, which
// posts nothing but counts as taken (and goes to Trash when Karchi lets it, host.ts).
// Each mail also says where the shipment is (`track`, track.ts): the chats show that state, not the mails. A courier's
// mail (SPS) names only the parcel's number, which the AliExpress package mail taught the things' chats (`ref`), and
// AliExpress' daily summary of packages is taken without a word, as the packages' own mails say the same.
import type { Connector, Item, Mail } from '../types.ts';
import type { Stage, Track } from '../track.ts';

const ALI = /@notice\.aliexpress\.com>?\s*$/i;

/** The things a mail lists: „XIAO NRF52840 & Wio-SX1262 Kit for M... 2 PCS x1 . . USB 3.0 Female/... AMST x1“. */
export function things(text: string) {
  const start = text.search(/Package details|Track order|Pay now|Confirm received|Write a review|View update/);
  if (start < 0) return [];
  const rest = text.slice(start).replace(/^(?:Package details|Track order|Pay now|Confirm received|Write a review|View update)\s*/, '');
  const end = rest.search(/Order total|Ship to|Prices, deals|Order ID|See order details/);
  const part = end < 0 ? rest.slice(0, 600) : rest.slice(0, end);
  const out: { key: string; name: string }[] = [];
  for (const raw of part.split(/\s\.\s(?:\.\s)*/)) {
    const m = raw.replace(/^[.\s]+/, '').match(/^(.+?)\s?\.\.\.(?:\s|$)/);
    if (!m) continue;
    // The old „delivery update“ mail puts the shop first: „Shop1103611374 Store Guitar Capo, …“.
    const name = m[1]!.replace(/^(?:Order details\s+)?Placed on .*?\d{2}:\d{2}\s+/, '').replace(/^\S+ Store\s+/, '').trim();
    const key = name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16);
    if (key.length >= 6 && !out.some((x) => x.key === key)) out.push({ key, name });
  }
  return out;
}

const PACKAGE: [RegExp, (n: string) => string, Stage][] = [
  [/has an update$/, (n) => `Balík ${n}: nová správa z krajiny odoslania.`, 'shipped'],
  [/left the departure region$/, (n) => `Balík ${n} opustil krajinu odoslania.`, 'left'],
  [/in your country\/region$/, (n) => `Balík ${n} je už v tvojej krajine.`, 'arrived'],
  [/import clearance started$/, (n) => `Balík ${n} je na colnici.`, 'customs'],
  [/cleared customs$/, (n) => `Balík ${n} prešiel colnicou.`, 'cleared'],
  [/with local carrier$/, (n) => `Balík ${n} prevzal kuriér na Slovensku.`, 'local'],
  [/in local transit$/, (n) => `Balík ${n} je v sklade kuriéra na Slovensku.`, 'local'],
  [/out for delivery$/, (n) => `Balík ${n} je dnes na ceste k tebe.`, 'out'],
  [/(?:has been )?delivered$/, (n) => `Balík ${n} je doručený.`, 'delivered'],
];
// Mails are written with and without diacritics („zrusenie“, „kod“): the words below are matched on text without them.
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '');
// Bun's transpiler keeps a source's „ó“ as „\u00F3“: the letters come back before their marks go.
const loose = (re: RegExp) =>
  new RegExp(plain(re.source.replace(/\\u([0-9a-fA-F]{4})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))), re.flags);

// News that something went wrong, or that carries a pick-up code: it stays in the inbox, where Karchi acts on it.
const TROUBLE = loose(/\bnot\b|n't|could not|failed|unsuccessful|unable|dispute|refund|cancel|return|pick-?up|\bPIN\b|\bcode\b|kód|nedoruč|nebol[aio]? doruč|nepodar|collection|locker|z-?box|alza-?box|bal[ií]ko-?box|bal[ií]komat|výdajn|pobočk|customs fee|held|action required/i);
// The same in a mail's text, where a shop's or AliExpress' footer may name refunds and disputes in general.
// A mail that carries what Karchi still needs (a box's code, payment details, a download) stays whole in the inbox.
const TROUBLE_TEXT = loose(new RegExp([
  String.raw`\bPIN\b|pick-?up (?:code|station|point)|collection code|code to open|kód (?:na|pre) (?:otvorenie|vyzdvihnutie)|kódom|heslo`,
  String.raw`locker|parcel box|z-?box|alza-?box|bal[ií]ko-?box|bal[ií]komat|výdajn|pobočk|odbern|post office|collect (?:it|your \w+) (?:from|at)`,
  String.raw`unable to deliver|could not be delivered|(?:failed|unsuccessful) (?:to deliver|delivery)|delivery (?:failed|attempt)|returned to sender`,
  String.raw`held (?:at|by) customs|customs (?:fee|duty|duties|charge)|import (?:duty|tax|vat)|\bclo\b|nezastih|nedoruč|nebol[aio]? doruč|nepodarilo|vyzdvihn`,
  String.raw`ready for (?:pick-?up|collection)|action required|\bIBAN\b|\bSK\d{2}(?: ?\d{4}){5}|číslo účtu|variabiln|\bVS:? ?\d|bank transfer|prevodom|pay by square|splatnos|platba neprebehla|payment (?:failed|declined|was not (?:successful|completed|processed))`,
  String.raw`ready to (?:download|claim)|download (?:your|link|here|now)|claim (?:your|it)|stiahn|license|licen[cč]n|product key|activation code|aktivačn|gift card|darčekov|voucher|poukaz|e-?ticket|vstupenk`, // not AliExpress' „Download to get app-only deals“
  String.raw`\bdomain|domén|expir|platnosť do`, // a domain's order carries the date it runs out
].join('|'), 'i'));

function aliexpress(m: Mail): Item[] {
  const s = m.subject;
  if (/^Your \d+ packages have delivery updates$/.test(s)) return [{ thread: 'aliexpress:packages', title: 'AliExpress', text: '' }];
  const trouble = TROUBLE.test(plain(s.replace(/^Your order \d+ is closed$/, ''))) || TROUBLE_TEXT.test(plain(m.text));
  const total = m.text.match(/Order total (\S+)/)?.[1];
  let say: string | null = '';
  let fallback = '';
  let track: Track | undefined;
  let x: RegExpMatchArray | null;
  if ((x = s.match(/^Order (\d+)\s*:\s*(.+)$/) ?? s.match(/^Order (\d+) (has .+)$/))) {
    const [, n, what] = x;
    fallback = `order:aliexpress:${n}`;
    if (trouble) return troubleItems(m, fallback, `Objednávka ${n}`, what!);
    const at = (stage: Stage, extra: Track = {}) => { track = { stage, abroad: true, ...extra }; };
    say = /order confirmed/.test(what!) ? (at('ordered'), `Objednávka ${n} je potvrdená${total ? `, spolu ${total}` : ''}.`)
      : /awaiting payment/.test(what!) ? (at('ordered', { needs: `Zaplať objednávku ${n} na AliExpresse${total ? ` (${total})` : ''}, inak ju zruší.` }), `Objednávka ${n} čaká na zaplatenie${total ? ` (${total})` : ''}.`)
      : /order shipped|has shipped|has been shipped/.test(what!) ? (at('shipped'), `Objednávka ${n} je odoslaná.`)
      : /delivery confirmed|signed for|delivered/.test(what!) ? (at('delivered'), `Objednávka ${n} je doručená.`)
      : /collected by the carrier/.test(what!) ? (at('shipped'), `Dopravca prevzal balík s objednávkou ${n}.`)
      : /delivery update/.test(what!) ? `Objednávka ${n}: nový stav doručenia.`
      : /awaiting confirmation/.test(what!) ? (at('delivered'), `Objednávka ${n} sa čoskoro označí ako dokončená. Ak neprišla alebo nie je v poriadku, nahlás to na AliExpresse.`)
      : /how did it go/.test(what!) ? '' // a review request: nothing new
      : null;
    if (say === null) return []; // a subject it does not know stays in the inbox
  } else if ((x = s.match(/^Your order (\d+) is closed$/))) {
    fallback = `order:aliexpress:${x[1]}`;
    if (trouble) return troubleItems(m, fallback, `Objednávka ${x[1]}`, 'is closed');
    const late = /not made on time/.test(m.text);
    if (late) track = { stage: 'cancelled' };
    say = late ? `Objednávka ${x[1]} je zrušená: nebola zaplatená včas.` : `Objednávka ${x[1]} je uzavretá.`;
  } else if ((x = s.match(/^Package (\S+?):? (.+)$/))) {
    const [, n, what] = x;
    fallback = `parcel:${n}`;
    if (trouble) return troubleItems(m, fallback, `Balík ${n}`, what!);
    const known = PACKAGE.find(([re]) => re.test(what!));
    if (!known) return [];
    say = known[1](n!);
    track = { stage: known[2], abroad: true, parcel: n };
  } else {
    return []; // a verification code, a promo: not an order's news
  }
  return spread(m, fallback, say, track);
}

/** One item per thing the mail lists, or one in the chat of the order's or parcel's own number. Each thing's chat
 *  learns that number (`ref`), so a courier's mail that names only it finds them. */
function spread(m: Mail, fallback: string, say: string, track?: Track, keep?: boolean): Item[] {
  const list = things(m.text);
  const extra = { ...(track ? { track } : {}), ref: fallback, ...(keep ? { keep } : {}) };
  if (!list.length) return [{ thread: fallback, title: `AliExpress ${fallback.split(':').at(-1)}`, from: 'AliExpress', text: say, ...extra }];
  // AliExpress sends the same news once per order line („collected by the carrier“ three times in a minute): once each.
  return list.map((t) => ({ thread: `aliexpress:${t.key}`, title: `${t.name}…`, from: 'AliExpress', text: say, once: `aliexpress:${t.key}:${say}`, ...extra }));
}

/** A problem or something only Karchi can do (a code, a fee, a failed delivery): the chat says it needs him, and the
 *  mail itself stays in the mailbox, whole. */
function troubleItems(m: Mail, fallback: string, what: string, says: string) {
  return spread(m, fallback, `${what}: AliExpress píše „${says}“. Mail ostáva v schránke.`, { needs: `Pozri mail od AliExpressu: ${what} – „${says}“.` }, true);
}

/** „Order #86615“, „objednávku 162300358“, „objednávka č. 2026-0042“: the number after the word. */
const ID = '((?=[A-Z-]*\\d)[A-Z0-9][A-Z0-9-]{2,}[A-Z0-9])'; // „86615“, „2026-0042“, „R-445-4BJ-RD5-NBB“
const NUMBER = new RegExp(`\\b(?:order|objedn[aá]vk[auy]?|bestellung|zamówienie)\\b\\s*(?:#|č\\.|číslo|no\\.|nr\\.?|number|:)?\\s*${ID}\\b`, 'i');
const IN_TEXT = new RegExp(`(?:order|objedn[aá]vk\\w*)\\s*(?:#|č\\.|číslo:?)\\s*${ID}\\b`, 'i');
// Newsletters and pick-up notices (their codes and places must stay in the inbox) are not orders.
const NOT = loose(/%|zľav|zlav|sleva|\bsale\b|promo|newsletter|\btip|vyzdvihn|pick-?up|\bPIN\b|kód|\bcode\b|court|súd|exek|príkaz|výzv|upomien|faktúr|invoice|market order|limit order|stop order|buy order|sell order|\bETF\b|trade|broker|stock|shares|akci[eí]|cenn[ée] papier|\bnot\b|n't|failed|nedoruč|nebol[aio]? doruč|dispute|storn|zrušen|cancel|refund|return|reklamác|faktur|collection|locker|z-?box|alza-?box|bal[ií]ko-?box|bal[ií]komat|výdajn|pobočk|action required/i);
// What a purchase's mail says about it; „Objednávka 123“ alone only as a shop's whole subject („[Shop] Objednávka 123“).
const STATUS = /confirm|received|shipped|shipping|on its way|dispatched|na ceste|delivered|ready|\bpaid\b|summary|potvrd|prijal|prijat|odoslan|expedov|doručen|uhraden|pripravuj|zaplaten|zhrnutie|^(?:\[[^\]]*\]\s*)?objedn[aá]vka\s+\S+$/i;

function shop(sender: string) {
  const name = sender.match(/^"?([^"<]+?)"?\s*</)?.[1]?.trim();
  const domain = sender.match(/@([^>\s]+)>?\s*$/)?.[1]?.toLowerCase() ?? 'shop';
  const site = domain.split('.').slice(-2).join('.');
  return { name: name && !/@/.test(name) ? name : site, site };
}

export function other(m: Mail): Item[] {
  if (NOT.test(plain(m.subject)) || !STATUS.test(m.subject.trim()) || TROUBLE_TEXT.test(plain(m.text))) return [];
  const n = m.subject.match(NUMBER)?.[1]
    ?? (/\border\b|objedn[aá]vk/i.test(m.subject) ? m.text.slice(0, 400).match(IN_TEXT)?.[1] : undefined);
  if (!n) return [];
  const { name, site } = shop(m.from);
  const s = m.subject;
  const stage: Stage | undefined = /delivered|doručen/i.test(s) ? 'delivered'
    : /shipped|shipping|on its way|dispatched|na ceste|odoslan|expedov/i.test(s) ? 'shipped'
    : /confirm|received|\bpaid\b|summary|potvrd|prijal|prijat|uhraden|pripravuj|zaplaten|zhrnutie|^(?:\[[^\]]*\]\s*)?objedn[aá]vka\s+\S+$/i.test(s) ? 'ordered'
    : undefined;
  const thread = `order:${site}:${n}`;
  return [{ thread, title: `${name} · ${n}`, from: name, text: s.replace(/\s+-\s+\S+\.\w+$/, ''), ...(stage ? { track: { stage } } : {}), ref: thread }];
}

/** SPS (Slovak Parcel Service), the courier AliExpress and other shops hand parcels to in Slovakia: „Spracovanie
 *  zasielky: <number>“ (it has the parcel) and „Dorucovanie zasielky: <number>“ (it goes out today). Its mails carry
 *  Karchi's address, which no item repeats. Another subject (a box with its code) stays in the inbox. */
export function sps(m: Mail): Item[] {
  const x = m.subject.match(/^(Spracovanie|Dorucovanie|Doručovanie) z[aá]sielky:\s*(\S+)$/i);
  if (!x) return [];
  const n = x[2]!;
  const from = m.text.match(/od spoločnosti (.+?)\s+\./)?.[1]?.trim();
  const out = /^Dor/i.test(x[1]!);
  const thread = `parcel:${n}`;
  return [{
    thread, ref: thread, title: `Zásielka ${n}${from ? ` od ${from}` : ''}`, from: 'SPS',
    text: out ? 'Kuriér SPS ju dnes doručuje.' : 'Kuriér SPS ju prevzal, zvyčajne doručuje nasledujúci pracovný deň.',
    track: { stage: out ? 'out' : 'local', carrier: 'SPS', parcel: n },
  }];
}
const SPS = /@sps-sro\.sk>?\s*$/i;

export function parse(m: Mail): Item[] {
  if (!m.id.startsWith('gmail:')) return []; // the work Outlook's orders are never read as a purchase or trashed
  return ALI.test(m.from) ? aliexpress(m) : SPS.test(m.from) ? sps(m) : other(m);
}

// Senders the other connectors read (Vinted, Packeta) and mail services' own notices are left to them.
const SKIP = /vinted|packeta|zasilkovna|@(?:accounts\.)?google\.com|linkedin|github|ycombinator/i;

export const orders: Connector = {
  id: 'orders',
  name: 'Objednávky',
  mail: { from: (sender) => ALI.test(sender) || !SKIP.test(sender), parse },
  trash: true, // Karchi, 2026-12-06: the mails go once their news is in the chats
  tracks: true,
};
