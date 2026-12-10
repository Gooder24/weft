// Vinted's mails: one chat per item bought or offered (a new message, an offer, the receipt, order updates), the
// rest (feedback, favourites, terms) in one chat „Vinted“. Vinted's mails never carry the message itself, so a new
// message says who wrote and the chat's button opens Vinted. Mails Vinted forwards for Packeta go to Packeta.
// Its shipping sentences also say where the parcel is (`track`), with Vinted's own estimate as the time it is due.
import type { Connector, Item, Mail } from '../types.ts';
import { between, unquote } from '../mail.ts';
import type { Track } from '../track.ts';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** The end of the day „Nov 19“ that comes after `ts` (a December mail's „Jan 03“ is next year). */
export function dayEnd(s: string, ts: number) {
  const m = s.match(/([A-Za-z]{3})\w* (\d{1,2})\s*$/);
  const month = m ? MONTHS.indexOf(m[1]!.toLowerCase()) : -1;
  if (month < 0) return undefined;
  const sent = new Date(ts);
  const year = sent.getFullYear() + (month < sent.getMonth() - 6 ? 1 : 0);
  return new Date(year, month, Number(m![2]), 23, 59).getTime();
}

const END = /Go to conversation|View message|Respond to offer|Follow us:|This email was sent|Team Vinted|$/;

/** Vinted's own sentence: after its greeting, before its buttons and footer; in Slovak when it is a usual one, with
 *  what it says about the parcel. */
function sentence(text: string, ts: number): { text: string; track?: Track } {
  const body = between(text, /^(?:Vinted Email\s*)?/, END)
    .replace(/^(?:Hi|Hello|Ahoj|Dobrý deň)\b[^,]*,\s*/i, '')
    .replace(/(, [^,]+)\1(?=,)/g, '$1'); // Vinted repeats a pick-up point's street
  for (const [re, say] of SLOVAK) {
    const m = body.match(re);
    if (m) return say(m, ts);
  }
  return { text: body.length > 400 ? `${body.slice(0, 399)}…` : body };
}

/** Vinted's usual sentences in Slovak; anything else stays as Vinted wrote it. */
const SLOVAK: [RegExp, (m: RegExpMatchArray, ts: number) => { text: string; track?: Track }][] = [
  [/^Your order is on its way! Estimated delivery is (.+?) for /, (m, ts) => {
    const due = dayEnd(m[1]!, ts);
    return { text: `Je na ceste, príde ${m[1]}.`, track: { stage: 'shipped', ...(due ? { due } : {}) } };
  }],
  [/^Your (?:purchase|parcel) is waiting for you at (.+?)\. (?:Go and collect it!|Please pick it up\.)/, (m) =>
    ({ text: `Čaká na vyzdvihnutie: ${m[1]}.`, track: { stage: 'ready', needs: `Vyzdvihni ju: ${m[1]}.`, where: m[1]! } })],
  [/^Your order has been marked as delivered\..*?(?:You have until (.+?) to report an issue|$)/, (m) =>
    ({ text: `Doručené. Potvrď, že je všetko v poriadku${m[1] ? `, alebo nahlás problém do ${m[1]}` : ''}.`, track: { stage: 'delivered' } })],
  [/^Your order has been cancelled/, () => ({ text: 'Objednávka je zrušená, peniaze sa vrátia.', track: { stage: 'cancelled' } })],
  [/^Refund sent to your payment method/, () => ({ text: 'Peniaze sú vrátené na pôvodný spôsob platby.' })],
];

export function parse(m: Mail): Item[] {
  const s = m.subject;
  const thing = (name: string, item: Omit<Item, 'thread' | 'title'>): Item[] => [{ thread: `item:${unquote(name)}`, title: unquote(name), ...item }];
  const about = (re: RegExp) => s.match(re)?.[1];
  let x: string | undefined;
  if ((x = about(/^New message about (.+)$/))) {
    const who = m.text.match(/(\S+) just sent you a message about/)?.[1];
    return thing(x, { from: who, text: 'Nová správa. Prečítaš ju a odpíšeš vo Vinted.' });
  }
  if ((x = about(/^New offer for (.+)$/))) {
    const who = m.text.match(/(\S+) just offered to sell you/)?.[1];
    const price = m.text.match(/New offer: (.+?) instead of (.+?)(?= Respond| Follow|$)/);
    return thing(x, { from: who, text: price ? `Ponuka: ${price[1]} namiesto ${price[2]}.` : 'Nová ponuka.' });
  }
  if ((x = about(/^Your receipt for (.+)$/))) {
    const t = m.text;
    const seller = t.match(/Seller (\S+)/)?.[1];
    const paid = t.match(/Paid (\S+)/)?.[1];
    const parts = [['tovar', /Item (\S+)/], ['poštovné', /Postage (\S+)/], ['poplatok', /Vinted fee (\S+)/]] as const;
    const split = parts.flatMap(([name, re]) => { const v = t.match(re)?.[1]; return v ? [`${name} ${v}`] : []; }).join(', ');
    if (!paid) return thing(x, sentence(t, m.ts));
    return thing(x, { text: `Zaplatené ${paid}${split ? ` (${split})` : ''}${seller ? `, predajca ${seller}` : ''}.`, track: { stage: 'ordered' } });
  }
  if ((x = about(/^Your refund for (.+?) is on its way$/))) return thing(x, { text: 'Peniaze sú na ceste späť.' });
  if ((x = about(/^Order update for (.+)$/))) {
    const said = sentence(m.text, m.ts);
    return thing(x, { ...said, text: said.text || 'Zmena objednávky.' });
  }
  if ((x = about(/^(.+) - Confirmation needed$/))) {
    const said = sentence(m.text, m.ts);
    return thing(x, { ...said, text: said.text || 'Potvrď vo Vinted, že je objednávka v poriadku.' });
  }
  return [{ thread: 'vinted', title: 'Vinted', text: s }];
}

export const vinted: Connector = {
  id: 'vinted',
  name: 'Vinted',
  link: 'https://www.vinted.sk/inbox',
  tracks: true,
  mail: { from: (sender) => /vinted\.[a-z]+>?\s*$/i.test(sender) && !/packeta/i.test(sender), parse },
};
