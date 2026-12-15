// What the phone sends (server/connect/phone.ts): SMS, one chat per number, and the notifications of the apps Karchi
// picked in Weft Telefón. A social app's (SOCIAL: Snapchat, TikTok, Bump…) go one chat per person or group on that
// network, so they merge with the same person's other chats; any other app's, and a social app's own notices (no
// person in them), one chat per app. Nothing here ever talks to a platform: it only reads what the phone showed.
import type { Connector, Item, PhoneItem } from '../types.ts';

export const sms: Connector = { id: 'sms', name: 'SMS' };
export const notifications: Connector = { id: 'phone', name: 'Telefón' };

// Networks without a bridge one can run without risking the account (docs/navrhy/2026-12-zabavne-siete/): their
// Android app's notifications are the whole connection. The connector id is the m.bridge protocol Weft reads.
const snapchat: Connector = { id: 'snapchat', name: 'Snapchat', link: 'https://www.snapchat.com/web' };
const tiktok: Connector = { id: 'tiktok', name: 'TikTok', link: 'https://www.tiktok.com/messages' };
const threads: Connector = { id: 'threads', name: 'Threads', link: 'https://www.threads.com/' };
const bump: Connector = { id: 'bump', name: 'Bump' };
const bereal: Connector = { id: 'bereal', name: 'BeReal' };
const locket: Connector = { id: 'locket', name: 'Locket' };
/** Android package → its network. */
export const SOCIAL: Record<string, Connector> = {
  'com.snapchat.android': snapchat,
  'com.zhiliaoapp.musically': tiktok, // TikTok outside Asia
  'com.ss.android.ugc.trill': tiktok, // TikTok in Asia
  'com.instagram.barcelona': threads,
  'co.amo.android.location': bump,
  'com.bereal.ft': bereal,
  'com.locket.Locket': locket,
};
export const SOCIAL_NETS = [...new Set(Object.values(SOCIAL))];
/** The connectors whose chats are the phone's: what Karchi writes in them goes out through it (outbox.ts). */
export const PHONE_NETS = new Set(['sms', 'phone', ...SOCIAL_NETS.map((c) => c.id)]);

/** A number as one thread whatever way the phone wrote it: „+421 900 123 456“, „0900123456“ and „00421900123456“ alike. */
export function number(address: string) {
  const s = address.replace(/[\s()./-]/g, '');
  if (!/^\+?\d+$/.test(s)) return s.toLowerCase(); // a sender name („Packeta“, „O2“)
  if (s.startsWith('+')) return s;
  if (s.startsWith('00')) return `+${s.slice(2)}`;
  if (s.startsWith('0') && s.length === 10) return `+421${s.slice(1)}`; // a Slovak number written at home
  return s;
}

/** What makes an item the same wherever it comes from: an SMS by number, time, direction and text, so pairing the
 *  phone again (a new device id, its 30 days sent once more) or a second phone with the same SIM posts nothing twice;
 *  a notification by the phone's own id, which carries the app, the notification and its time. */
export function key(p: PhoneItem) {
  if (p.kind === 'notification') return `n:${p.id}`;
  const text = new Bun.CryptoHasher('sha256').update(p.text.trim()).digest('hex').slice(0, 16);
  return `sms:${number(p.address ?? '')}:${p.ts}:${p.out ? 1 : 0}:${text}`;
}

// „Jana is typing…“ comes and goes in a second: it is no message, and Weft would keep it as one.
const TYPING = /^(?:is |je )?(?:typing|píše|pisze|tippt)\s*(?:\.\.\.|…)?$/i;
export const same = (s: string) => s.trim().toLocaleLowerCase('sk').replace(/\s+/g, ' ');

/** A social app's notification as a person's message, or null when no person wrote it (the app's own notice). */
function social(net: Connector, p: PhoneItem, text: string, app: string): Item | null | 'skip' {
  const title = p.title?.trim();
  // A chat notification names its writer (MessagingStyle); a message's („msg“) names them in its title. Any other
  // („Time to BeReal“, „LIVE now“) is the app's own, and so is a title naming the app.
  const named = title && p.category === 'msg' && ![app, net.name].some((n) => same(title).includes(same(n)));
  const person = p.sender?.trim() || (named ? title : '');
  if (!person) return null;
  if (TYPING.test(text) || TYPING.test(text.replace(person, '').trim())) return 'skip';
  const group = p.conversation?.trim();
  const avatar = p.avatar ? { avatar: p.avatar } : {};
  if (group && same(group) !== same(person)) return { thread: `group:${same(group)}`, title: group, from: person, text, ...avatar };
  return { thread: `person:${same(person)}`, title: person, from: person, text, ...avatar };
}

export function parse(p: PhoneItem): [Connector, Item] | null {
  const text = p.text.trim();
  if (!text) return null;
  if (p.kind === 'sms') {
    if (!p.address) return null;
    const who = p.name?.trim() || p.address.trim();
    return [sms, { thread: number(p.address), title: who, from: who, text, mine: !!p.out }];
  }
  if (!p.app) return null;
  const app = p.appName?.trim() || p.app;
  const net = SOCIAL[p.app];
  const own = net ? social(net, p, text, app) : null;
  if (own === 'skip') return null;
  if (own && net) return [net, own];
  const title = p.title?.trim();
  const who = p.sender?.trim() ? [p.sender.trim(), p.conversation?.trim()].filter(Boolean).join(' · ') : title;
  return [notifications, { thread: p.app, title: app, from: who && who !== app ? who : undefined, text }];
}
