// bun test server/connect: the rules over made-up mails, then the host against a fake homeserver and a throwaway
// archive. Nothing here reaches a network or a real account.
import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse as packeta, place } from './connectors/packeta.ts';
import { dayEnd, parse as vinted, vinted as vintedConnector } from './connectors/vinted.ts';
import { packeta as packetaConnector } from './connectors/packeta.ts';
import { number } from './connectors/phone.ts';
import { parse as orders, things } from './connectors/orders.ts';
import { fold, lateBy, lateNotice, type TrackState } from './track.ts';
import { cofounder, parse as cofounderParse, profileOf } from './connectors/cofounder.ts';
import { CONNECTORS } from './connectors/index.ts';
import { Host } from './host.ts';
import { items, Phones } from './phone.ts';
import type { PhoneItem } from './types.ts';
import { flatten } from './mail.ts';
import { Matrix } from './matrix.ts';
import { forwardFits, readForward } from '../../app/src/mail-forward.ts';
import { isToken, TOKEN_KEEP } from './token-mail.ts';
import { addrOf, groupOf, offer, offerAnswer, OPTOUT_GRACE, OPTOUT_STUCK, unwanted } from './unsubscribe.ts';

const CSS = `\n @media screen and (max-width: 600px) {\n .email-container {\n width: 100% !important;\n }\n }\n .x { color: red }\n`;
const mail = (subject: string, text: string, from = 'Vinted <no-reply@vinted.sk>', id = 'm1', ts = 1_800_000_000_000) =>
  ({ id, from, ts, ...flatten(`${subject}\n${CSS}\n Vinted Email \n ${text}`) });

describe('mail', () => {
  test('flatten drops <style> rules and folds whitespace', () => {
    expect(flatten(`Hello there\n${CSS}\n  one \n\n two `)).toEqual({ subject: 'Hello there', text: 'one two' });
  });
});

describe('cofounder', () => {
  const YC = 'YC Co-Founder Matching <no-reply@ycombinator.com>';
  const yc = (subject: string, text: string, ts = 1_800_000_000_000) => ({ id: 'y1', from: YC, ts, ...flatten(`${subject}\n${text}`) });
  const FOOTER = 'P.S. For your convenience, we\'ve made the links in this email automatically log you into your account. Y Combinator Logo ( https://www.startupschool.org/cofounder-matching )';
  test('takes only the matching service, not the rest of YC', () => {
    expect(cofounder.mail!.from(YC)).toBe(true);
    expect(cofounder.mail!.from('This Week at YC <info@ycombinator.com>')).toBe(false);
    expect(cofounder.mail!.from('YC Co-Founder Matching <no-reply@ycombinator.com.evil.example>')).toBe(false);
  });
  test('each message of a mail is its own, said by the person, once', () => {
    const items = cofounderParse(yc('3 new messages from Jana Nováková!', `Hi Adam, You have a new message from Jana Nováková! Jana says, ahoj 12:18 PM on October 27, 2026 napíš mi na +421900111222 12:19 PM on October 27, 2026 ${FOOTER}`));
    expect(items.map((i) => [i.thread, i.title, i.from, i.text])).toEqual([
      ['person:jana nováková', 'Jana Nováková', 'Jana Nováková', 'ahoj'],
      ['person:jana nováková', 'Jana Nováková', 'Jana Nováková', 'napíš mi na +421900111222'],
    ]);
    const again = cofounderParse(yc('New message from Jana Nováková!', `Hi Adam, You have a new message from Jana Nováková! Jana says, ahoj 12:18 PM on October 27, 2026 ${FOOTER}`));
    expect(again[0]!.once).toBe(items[0]!.once); // the same message in a later mail posts once
  });
  test('Karchi\'s own replies come from „Past messages“ as his, oldest first, before the new message', () => {
    const items = cofounderParse(yc('New message from Peter Malý!', 'Hi Adam, You have a new message from Peter Malý! Peter says, Super, kedy? 3:53 PM on October 1, 2026 Spam, a sales pitch, or something else off?Report this message ( https://startupschool.org/cofounder-matching/inbox?conversation=abc&sus_t=SECRET )Past messagesPoďme na to.- You, September 30, 2026Mám nápad. - You, September 29, 2026Ahoj - Peter, September 28, 2026lets talk P.S. For your convenience'));
    expect(items.map((i) => [i.mine ?? false, i.from, i.text])).toEqual([
      [true, undefined, 'Mám nápad.'], [true, undefined, 'Poďme na to.'], [false, 'Peter Malý', 'Super, kedy?'],
    ]);
  });
  test('a match carries the profile apart from its line, an invitation its words, and no link that logs in', () => {
    const [match] = cofounderParse(yc('You matched with Peter Malý!', '-- Reply above this line --Hi Adam, Peter accepted your match request on co-founder matching! As a reminder, Peter\'s profile ( https://startupschool.org/cofounder-matching/inbox?conversation=abc&sus_t=SECRET ) is shown below: Peter MalýKošice, SlovakiaStavám appky. Send them a message ( https://startupschool.org/x?sus_t=SECRET )You can also reply directly to this email to send Peter a message. Y Combinator Logo'));
    expect(match).toMatchObject({ text: 'Ste spojení, žiadosť o spojenie je prijatá.', answer: true, profile: { location: 'Košice, Slovakia', about: 'Stavám appky.' } });
    const invite = cofounderParse(yc('Eva Veselá wants to match with you on co-founder matching!', 'Hi Adam, You have received a new co-founder matching invitation ( https://startupschool.org/cofounder-matching/inbox?conversation=x&sus_t=SECRET ) from Eva Veselá. Eva says, Ahoj, poďme spolu! Eva VeseláNitra, SlovakiaDizajnérka. Y Combinator Logo'));
    expect(invite.map((i) => [i.from, i.text, i.profile, i.answer])).toEqual([
      [undefined, 'Chce sa s tebou spojiť. Prijmeš alebo odmietneš na stránke.', { location: 'Nitra, Slovakia', about: 'Dizajnérka.' }, undefined],
      ['Eva Veselá', 'Ahoj, poďme spolu!', undefined, undefined], // an invitation is answered on the site
    ]);
    expect(invite[0]!.invite).toEqual({ link: 'https://www.startupschool.org/cofounder-matching/inbox?conversation=x', accept: 'https://www.startupschool.org/cofounder-matching/update-request/x?type=accept' }); // its page and Accept, without the login
    expect(match!.invite).toBeUndefined();
    expect(JSON.stringify([match, invite])).not.toContain('sus_t');
    // Since December an invitation ends with its buttons and a line that it takes no reply: neither is the profile's.
    const [buttons] = cofounderParse(yc('Eva Veselá wants to match with you on co-founder matching!', 'Hi Adam, Eva says, Ahoj! Eva VeseláNitra, SlovakiaDizajnérka.InterestsGaming, Financial/Fintech ( https://startupschool.org/cofounder-matching/inbox?conversation=x&sus_t=SECRET )Accept ( https://startupschool.org/cofounder-matching/update-request/x?sus_t=SECRET&type=accept )Ignore ( https://startupschool.org/cofounder-matching/update-request/x?sus_t=SECRET&type=decline )Don\'t reply to this email: Eva won\'t see it. To respond, use Accept or Ignore above.'));
    expect(buttons!.profile).toEqual({ location: 'Nitra, Slovakia', about: 'Dizajnérka.', sections: [['Interests', 'Gaming, Financial/Fintech']] });
    expect(buttons!.invite).toEqual(invite[0]!.invite);
  });
  test('a profile splits into the place, what they say, short facts and sections, labels glued as the mail has them', () => {
    expect(profileOf('Brno, CzechiaAhoj, som Jana a staviam veci.Has idea: Committed to an ideaTechnical: YesTiming: I\'m already full-timeEducationVUT Brno, 2026EmploymentFounder, Appka, 2025 - PresentImpressive accomplishmentPostavila som appku.ResponsibilitiesEngineering, ProductInterestsEducation/Edtech, Fintech'))
      .toEqual({
        location: 'Brno, Czechia', about: 'Ahoj, som Jana a staviam veci.',
        facts: [['Has idea', 'Committed to an idea'], ['Technical', 'Yes'], ['Timing', 'I\'m already full-time']],
        sections: [['Education', 'VUT Brno, 2026'], ['Employment', 'Founder, Appka, 2025 - Present'], ['Impressive accomplishment', 'Postavila som appku.'],
          ['Responsibilities', 'Engineering, Product'], ['Interests', 'Education/Edtech, Fintech']],
      });
    expect(profileOf('Arar Saudi ArabiaHi, I\'m Awad.')).toEqual({ location: 'Arar Saudi Arabia', about: 'Hi, I\'m Awad.' }); // a place of more words
    expect(profileOf('Varanasi, Uttar Pradesh, India15-year-old builder.')).toEqual({ location: 'Varanasi, Uttar Pradesh, India', about: '15-year-old builder.' });
    expect(profileOf('Mumbai, Maharashtra, India')).toEqual({ location: 'Mumbai, Maharashtra, India' }); // nothing more
    expect(profileOf('McAllen, TX')).toEqual({ location: 'McAllen, TX' }); // not cut inside a word
    expect(profileOf('')).toBeUndefined();
  });
  test('message and match mails take replies, the general chat\'s do not', () => {
    expect(cofounderParse(yc('New message from Peter Malý!', 'Hi Adam, Peter says, Ahoj 3:53 PM on October 1, 2026 Report this message'))[0]?.answer).toBe(true);
    expect(cofounderParse(yc('Don\'t forget to message Peter!', 'Hi Adam'))[0]?.answer).toBeUndefined();
  });
  test('the rest goes to one chat of the service', () => {
    expect(cofounderParse(yc('Top co-founder profile picks for the week', 'Hi Adam, Check out')).map((i) => [i.thread, i.text]))
      .toEqual([['cofounder', 'Nové odporúčané profily na tento týždeň.']]);
  });
});

describe('vinted', () => {
  test('a new message names who wrote, in the item\'s chat', () => {
    const [item] = vinted(mail('New message about Lampa retro', 'kupec42, predajca77 just sent you a message about Lampa retro. View message This email was sent by Vinted'));
    expect(item).toEqual({ thread: 'item:Lampa retro', title: 'Lampa retro', from: 'predajca77', text: 'Nová správa. Prečítaš ju a odpíšeš vo Vinted.' });
  });
  test('an offer keeps both prices', () => {
    const [item] = vinted(mail('New offer for Hrnček', 'kupec42, zberatel just offered to sell you Hrnček for a lower price. 4,00 € New offer: 4,00 € instead of 5,50 € Respond to offer Follow us:'));
    expect(item?.from).toBe('zberatel');
    expect(item?.text).toBe('Ponuka: 4,00 € namiesto 5,50 €.');
  });
  test('a receipt sums up what was paid, in the same chat as the item', () => {
    const [item] = vinted(mail('Your receipt for "Lampa retro“', 'Hello kupec42, Your payment has been received. Your Vinted purchase receipt: Seller predajca77 Order Lampa retro Paid €9.10 Item €6.00 Postage €2.10 Vinted fee €1.00 Payment method Visa'));
    expect(item).toEqual({ thread: 'item:Lampa retro', title: 'Lampa retro', text: 'Zaplatené €9.10 (tovar €6.00, poštovné €2.10, poplatok €1.00), predajca predajca77.', track: { stage: 'ordered' } });
  });
  test('an order update keeps Vinted\'s sentence without greeting or footer', () => {
    const [item] = vinted(mail('Order update for Lampa retro', 'Hi, Your parcel is waiting for you at Z-BOX Horná Dolná, Hlavná 1. Please pick it up. Go to conversation This email was sent by Vinted'));
    expect(item?.text).toBe('Čaká na vyzdvihnutie: Z-BOX Horná Dolná, Hlavná 1.');
    expect(item?.track).toEqual({ stage: 'ready', needs: 'Vyzdvihni ju: Z-BOX Horná Dolná, Hlavná 1.', where: 'Z-BOX Horná Dolná, Hlavná 1' });
  });
  test('on its way: Vinted\'s estimate is when it is due, a December mail\'s January is next year', () => {
    const [item] = vinted(mail('Order update for Lampa retro', 'Hi, Your order is on its way! Estimated delivery is Nov 17 - Nov 19 for Lampa retro. Go to conversation', V, 'm1', new Date(2029, 10, 11).getTime()));
    expect(item?.text).toBe('Je na ceste, príde Nov 17 - Nov 19.');
    expect(item?.track).toEqual({ stage: 'shipped', due: new Date(2029, 10, 19, 23, 59).getTime() });
    expect(dayEnd('Dec 30 - Jan 03', new Date(2029, 11, 28).getTime())).toBe(new Date(2030, 0, 3, 23, 59).getTime());
  });
  test('a delivered order asks for the confirmation with its deadline, in Slovak', () => {
    const [item] = vinted(mail('Hrnček - Confirmation needed', 'Hi kupec42, Your order has been marked as delivered. If you received it, confirm this. You have until 2 Mar 16:48 to report an issue. To do this, go to your conversation. Go to conversation'));
    expect(item).toEqual({ thread: 'item:Hrnček', title: 'Hrnček', text: 'Doručené. Potvrď, že je všetko v poriadku, alebo nahlás problém do 2 Mar 16:48.', track: { stage: 'delivered' } });
  });
  test('an unknown sentence stays as Vinted wrote it', () => {
    const [item] = vinted(mail('Order update for Hrnček', 'Hi, Something new happened. Go to conversation'));
    expect(item?.text).toBe('Something new happened.');
  });
  test('anything else goes to one chat „Vinted“ by its subject', () => {
    expect(vinted(mail('Leave feedback for the seller', 'Hi'))).toEqual([{ thread: 'vinted', title: 'Vinted', text: 'Leave feedback for the seller' }]);
  });
  test('Packeta\'s mails forwarded by Vinted are not Vinted\'s', () => {
    expect(vintedConnector.mail?.from('Vinted <no-reply@vinted.sk>')).toBe(true);
    expect(vintedConnector.mail?.from('Packeta Slovakia via Vinted <shipping@relay.vinted.com>')).toBe(false);
    expect(packetaConnector.mail?.from('Packeta Slovakia via Vinted <shipping@relay.vinted.com>')).toBe(true);
    expect(vintedConnector.mail?.from('Someone <someone@example.com>')).toBe(false);
  });
});

describe('packeta', () => {
  const P = 'Packeta Slovakia <noreply@packeta.sk>';
  const ready = 'Zásielka Z 111 2222 333 Dobrý deň, vaša zásielka od odosielateľa Obchodík je pre vás pripravená na vyzdvihnutie v Z-BOXe. Kód pre otvorenie schránky 1 2 3 4 5 6 Miesto, kde je vaša zásielka uložená Z-BOX Horná Dolná, Hlavná 1 Hlavná 1 000 00 Horná Dolná Zobraziť na mape Po–Ne 00:00–23:59 Na vyzdvihnutie najneskôr do 2.3.2030 23:59. Zaplatené';
  test('the box keeps its street once', () => {
    expect(place(ready)).toBe('Z-BOX Horná Dolná, Hlavná 1');
  });
  test('ready: box, deadline and code, in the parcel\'s chat', () => {
    expect(packeta(mail('Zásielka je pripravená na vyzdvihnutie', ready, P))).toEqual([{
      thread: 'parcel:Z1112222333', title: 'Zásielka Z 111 2222 333 od Obchodík',
      text: 'Pripravená na vyzdvihnutie: Z-BOX Horná Dolná, Hlavná 1, do 2.3.2030 23:59, kód 123456.',
      track: {
        stage: 'ready', carrier: 'Packeta', parcel: 'Z1112222333', where: 'Z-BOX Horná Dolná, Hlavná 1',
        needs: 'Vyzdvihni ju: Z-BOX Horná Dolná, Hlavná 1, do 2.3.2030 23:59, kód 123456.', until: new Date(2030, 2, 2, 23, 59).getTime(),
      },
    }]);
  });
  test('handed over by the sender', () => {
    const [item] = packeta(mail('Zásielka bola prijatá do prepravy', 'Dobrý deň, internetový obchod Obchodík nám odovzdal Vašu zásielku číslo Z 111 2222 333, ktorá bude doručená', P));
    expect(item?.thread).toBe('parcel:Z1112222333');
    expect(item?.text).toBe('Obchodík ju odovzdal Packete.');
    expect(item?.track).toEqual({ stage: 'shipped', carrier: 'Packeta', parcel: 'Z1112222333' });
  });
  test('an unknown mail without a number goes to „Packeta“', () => {
    expect(packeta(mail('Novinky z Packety', 'Ahoj', P))).toEqual([{ thread: 'packeta', title: 'Packeta', text: 'Novinky z Packety' }]);
  });
});

describe('orders', () => {
  const ALI = 'AliExpress <transaction@notice.aliexpress.com>';
  const m = (subject: string, text: string, from = ALI, id = 'gmail:0123456789abcdef0123:42') => ({ id, from, ts: NOW, subject, text });
  const pkg = 'Hi buyer , Your package has an update. Track delivery . . Package details . Pixel Lamp Retro Desk Light... White x1 . . USB Cable Braided 2m Type C... 1m x2 . . . Ship to Somewhere';
  test('an AliExpress package goes into the chat of each thing in it, in Slovak, each news once', () => {
    const items = orders(m('Package LP00123456789: left the departure region', pkg));
    expect(items.map((i) => [i.thread, i.title, i.text])).toEqual([
      ['aliexpress:pixellampretrode', 'Pixel Lamp Retro Desk Light…', 'Balík LP00123456789 opustil krajinu odoslania.'],
      ['aliexpress:usbcablebraided2', 'USB Cable Braided 2m Type C…', 'Balík LP00123456789 opustil krajinu odoslania.'],
    ]);
    expect(items[0]?.once).toBe('aliexpress:pixellampretrode:Balík LP00123456789 opustil krajinu odoslania.');
  });
  test('an order names its total; the same thing cut shorter is the same chat', () => {
    const [item] = orders(m('Order 3000000000000001: order confirmed', 'Your order 3000000000000001 has been confirmed. Track order . . Pixel Lamp Retro Desk... White x1 . . Order total €12.34 See order details'));
    expect(item).toMatchObject({ thread: 'aliexpress:pixellampretrode', text: 'Objednávka 3000000000000001 je potvrdená, spolu €12.34.' });
  });
  test('an order without its things gets a chat of its own number; a closed unpaid one says why', () => {
    expect(orders(m('Your order 3000000000000002 is closed', 'Payment was not made on time. . . ... Order total €1.00'))).toEqual([
      { thread: 'order:aliexpress:3000000000000002', title: 'AliExpress 3000000000000002', from: 'AliExpress', text: 'Objednávka 3000000000000002 je zrušená: nebola zaplatená včas.', track: { stage: 'cancelled' }, ref: 'order:aliexpress:3000000000000002' },
    ]);
  });
  test('a review request posts nothing but is taken; what it does not know stays in the inbox', () => {
    expect(orders(m('Order 3000000000000001: how did it go?', `Write a review ${pkg}`)).every((i) => i.text === '')).toBe(true);
    // AliExpress' summary of packages says what the packages' own mails say: taken without a word.
    expect(orders(m('Your 3 packages have delivery updates', pkg))).toEqual([{ thread: 'aliexpress:packages', title: 'AliExpress', text: '' }]);
    expect(orders(m('Your AliExpress verification code', 'Your code is 123456'))).toEqual([]);
    expect(orders(m('Up to 70% off this weekend', pkg))).toEqual([]);
    expect(orders(m('Package LP1: something new happened', pkg))).toEqual([]);
    // Trouble and pick-up codes: the things' chats say Karchi is needed, and the mail stays whole in the mailbox.
    const needs = (subject: string, text = pkg) => orders(m(subject, text)).map((i) => [i.thread, i.keep, i.track?.needs]);
    expect(needs('Package LP1 could not be delivered')).toEqual([
      ['aliexpress:pixellampretrode', true, 'Pozri mail od AliExpressu: Balík LP1 – „could not be delivered“.'],
      ['aliexpress:usbcablebraided2', true, 'Pozri mail od AliExpressu: Balík LP1 – „could not be delivered“.'],
    ]);
    expect(needs('Package LP1 is ready for pickup — PIN 8844')[0]?.[1]).toBe(true);
    expect(needs('Order 3000000000000001: not delivered? open a dispute')[0]?.[1]).toBe(true);
    expect(needs('Order 3000000000000001: delivery update', `We were unable to deliver your package. ${pkg}`)[0]?.[1]).toBe(true);
    expect(orders(m('Order 3000000000000001: something new', pkg))).toEqual([]);
    expect(orders(m('Package LP1: out for delivery', pkg, ALI, 'outlook:0123456789abcdef0123:0123456789abcdef0123456789abcdef'))).toEqual([]);
  });
  test('AliExpress\'s other spellings of shipped and delivered', () => {
    expect(orders(m('Order 3000000000000001 : delivery confirmed', pkg))[0]?.text).toBe('Objednávka 3000000000000001 je doručená.');
    expect(orders(m('Order 3000000000000001 has shipped', pkg))[0]?.text).toBe('Objednávka 3000000000000001 je odoslaná.');
    expect(orders(m('Order 3000000000000001 has been signed for', pkg))[0]?.text).toBe('Objednávka 3000000000000001 je doručená.');
  });
  test('the old delivery mail puts the shop before the thing', () => {
    expect(things('View update . Shop1234567 Store Guitar Capo Metal... Black x1 . . Order ID 1')).toEqual([{ key: 'guitarcapometal', name: 'Guitar Capo Metal' }]);
    expect(things('View update . Order details Placed on Aug 21,2025, 08:02 Shop1234567 Store Guitar Capo Metal... Black x1 . . Order ID 1')).toEqual([{ key: 'guitarcapometal', name: 'Guitar Capo Metal' }]);
  });
  test('another shop: one chat per order number in the subject, only in Gmail, never a newsletter or a pick-up', () => {
    const shop = 'Obchodík <info@obchodik.example>';
    expect(orders(m('Order #86615 has been shipped', 'Hi', shop))).toEqual([{ thread: 'order:obchodik.example:86615', title: 'Obchodík · 86615', from: 'Obchodík', text: 'Order #86615 has been shipped', track: { stage: 'shipped' }, ref: 'order:obchodik.example:86615' }]);
    expect(orders(m('Prijali sme vašu objednávku č. 2026-0042', 'Ďakujeme', shop))[0]?.track).toEqual({ stage: 'ordered' });
    expect(orders(m('Prijali sme vašu objednávku č. 2026-0042', 'Ďakujeme', shop))[0]?.thread).toBe('order:obchodik.example:2026-0042');
    expect(orders(m('Order R-445-4BJ-RD5 confirmed', 'x', 'Cloud <noreply@cloud.example>'))[0]?.thread).toBe('order:cloud.example:R-445-4BJ-RD5');
    expect(orders(m('Your order has been received!', 'Thanks. Order #49464 Total', shop))[0]?.thread).toBe('order:obchodik.example:49464');
    expect(orders(m('Order #86615 is shipping', 'Hi', shop))).toHaveLength(1);
    expect(orders(m('Objednávka 123456 od zákazníka', 'x', 'Zákazník <z@firma.example>', 'outlook:0123456789abcdef0123:0123456789abcdef0123456789abcdef'))).toEqual([]);
    expect(orders(m('-20 % na objednávku 12345', 'x', shop))).toEqual([]);
    expect(orders(m('Objednávka 12345 je pripravená na vyzdvihnutie', 'PIN 1234', shop))).toEqual([]);
    expect(orders(m('Hello', 'nothing', shop))).toEqual([]);
    expect(orders(m('Court order 12345 regarding your case', 'x', 'Úrad <podatelna@urad.example>'))).toEqual([]);
    expect(orders(m('Market order 12345 confirmed', 'x', 'Broker <trade@broker.example>'))).toEqual([]);
    expect(orders(m('Exekučný titul objednávka 12345 doručená', 'x', shop))).toEqual([]);
    expect(orders(m('Order #12345 could not be delivered', 'x', shop))).toEqual([]);
    expect(orders(m('Order #62488 is ready', 'Pick it up at the locker with PIN 1234.', shop))).toEqual([]);
    expect(orders(m('Order #62489 delivered? Open a dispute', 'x', shop))).toEqual([]);
    expect(orders(m('Objednávka 12345 nebola doručená', 'x', shop))).toEqual([]);
    expect(orders(m('Buy order 12345 confirmed', 'x', 'Broker <trade@broker.example>'))).toEqual([]);
    expect(orders(m('Your order 12345 is ready for collection', 'x', shop))).toEqual([]);
    expect(orders(m('Objednávka 12345 – otázka k dodaniu', 'x', shop))).toEqual([]);
    expect(orders(m('[Obchodík] Objednávka 2026035175', 'x', shop))[0]?.thread).toBe('order:obchodik.example:2026035175');
  });
  test('a mail that still carries something to act on stays whole in the inbox', () => {
    const shop = 'Obchodík <info@obchodik.example>';
    // A download or a ticket, payment details, a box's code, a courier who missed Karchi.
    expect(orders(m('Order #76501 confirmed', 'Your album is ready to download. Claim Your Album', shop))).toEqual([]);
    expect(orders(m('Order #76502 confirmed', 'Your license key: ABCD-1234', shop))).toEqual([]);
    expect(orders(m('Objednávka 445566 potvrdená', 'Platba prevodom: IBAN SK00 0000, variabilný symbol 445566', shop))).toEqual([]);
    expect(orders(m('Objednávka 445567 prijatá', 'Platba neprebehla, skúste znova.', shop))).toEqual([]);
    expect(orders(m('Objednávka 261234567 doručená do AlzaBoxu', 'x', shop))).toEqual([]);
    expect(orders(m('Objednávka 261234568 doručená', 'Otvorte schránku kódom 482913.', shop))).toEqual([]);
    expect(orders(m('Objednávka 261234569 – doručenie', 'Kuriér vás nezastihol, zásielku uložil na pobočke.', shop))).toEqual([]);
    expect(orders(m('Order 12346 confirmed – action required', 'Verify your address', shop))).toEqual([]);
    expect(orders(m('Potvrdenie zrušenia objednávky 12347', 'x', shop))).toEqual([]);
    expect(orders(m('Reklamácia objednávky 12348 bola prijatá', 'x', shop))).toEqual([]);
    // AliExpress' own: the chats say Karchi is needed, and the mail stays (keep).
    const kept = (subject: string, text: string) => orders(m(subject, text)).every((i) => i.keep && i.track?.needs && !i.track.stage);
    expect(kept('Order 3000000000000001: delivery update', `Unsuccessful delivery attempt. ${pkg}`)).toBe(true);
    expect(kept('Package LP1: has an update', `Your parcel is held at customs, customs fee due. ${pkg}`)).toBe(true);
    expect(kept('Package LP1: has an update', `It was returned to sender. ${pkg}`)).toBe(true);
    expect(kept('Package LP1 delivered', `Delivered to a pickup station, collect your parcel from the post office. ${pkg}`)).toBe(true);
    // Written without diacritics, a raw account number, a gift card, a domain with its expiry.
    expect(orders(m('Potvrdenie zrusenia objednavky 7788', 'x', shop))).toEqual([]);
    expect(orders(m('Reklamacia objednavky 7789 bola prijata', 'x', shop))).toEqual([]);
    expect(orders(m('Objednávka 7790 prijatá', 'Kod na otvorenie: 1234, zasielka na pobocke', shop))).toEqual([]);
    expect(orders(m('Objednávka 7791 prijatá', 'Uhraďte na číslo účtu 1234567890/0900, splatnosť 7 dní.', shop))).toEqual([]);
    expect(orders(m('Order #7792 confirmed', 'Your gift card code is GC-1234.', shop))).toEqual([]);
    expect(orders(m('Your order 7793 is ready', 'Domain example.sk is active until 18-03-2030.', shop))).toEqual([]);
    expect(orders(m('Order #7794 confirmed', 'Arduino vs ESP32: thanks for your order.', shop))).toHaveLength(1);
    // AliExpress' own footer names the app's download, which is no download of a purchase.
    expect(orders(m('Package LP1: out for delivery', `${pkg} Download to get app-only deals`))).toHaveLength(2);
  });
});

describe('track', () => {
  const D = 86_400_000;
  const T0 = new Date(2030, 0, 10, 12).getTime();
  test('a shipment moves only forward; an earlier stage that comes late adds nothing, the same stage keeps its clock', () => {
    let s = fold(null, { stage: 'shipped', abroad: true }, T0);
    expect(s).toMatchObject({ stage: 'shipped', label: 'Odoslaná', percent: 15, since: T0, due: T0 + 10 * D, abroad: true });
    s = fold(s, { stage: 'customs' }, T0 + 8 * D);
    expect(s).toMatchObject({ stage: 'customs', percent: 60, since: T0 + 8 * D, due: T0 + 11 * D, next: 'preclenie' });
    expect(fold(s, { stage: 'shipped' }, T0 + 9 * D)).toMatchObject({ stage: 'customs', since: T0 + 8 * D, at: T0 + 9 * D });
    expect(fold(s, { stage: 'customs' }, T0 + 9 * D).since).toBe(T0 + 8 * D);
  });
  test('a domestic one counts its own way; a need lasts until it moves on', () => {
    const ready = fold(fold(null, { stage: 'local', carrier: 'Packeta' }, T0), { stage: 'ready', needs: 'Vyzdvihni ju.', until: T0 + 3 * D, where: 'Z-BOX' }, T0 + D);
    expect(ready).toMatchObject({ stage: 'ready', percent: 90, needs: 'Vyzdvihni ju.', until: T0 + 3 * D, due: T0 + 3 * D, where: 'Z-BOX', carrier: 'Packeta' });
    expect(ready.abroad).toBeUndefined();
    const paid = fold(fold(null, { stage: 'ordered', needs: 'Zaplať.' }, T0), { stage: 'shipped' }, T0 + D);
    expect(paid.needs).toBeUndefined();
    // Cancelled, then paid on a second try: it follows the news.
    expect(fold(fold(null, { stage: 'cancelled' }, T0), { stage: 'shipped' }, T0 + D).stage).toBe('shipped');
  });
  test('late: whole days past due, never while it waits for Karchi, and no longer once it is history', () => {
    const s = fold(null, { stage: 'cleared', abroad: true }, T0);
    expect(lateBy(s, T0 + 4 * D)).toBe(0);
    expect(lateBy(s, T0 + 5 * D + 1)).toBe(1);
    expect(lateBy(s, T0 + 30 * D)).toBeNull();
    expect(lateNotice(s, T0 + 6 * D)).toBe('Mešká: 6 dní je v stave „Preclená“ (zvyčajne najviac 4 dni). Uviazla, lebo po preclení ju ešte neprevzal kuriér na Slovensku.');
    expect(lateBy(fold(null, { stage: 'ready', until: T0 }, T0), T0 + 9 * D)).toBeNull();
    expect(lateBy(fold(null, { stage: 'delivered' }, T0), T0 + 9 * D)).toBeNull();
  });
  test('AliExpress\' package stages, the local courier included', () => {
    const ALI = 'AliExpress <transaction@notice.aliexpress.com>';
    const pkg = 'Track delivery . . Package details . Pixel Lamp Retro Desk Light... White x1 . . Ship to x';
    const at = (subject: string) => orders({ id: 'gmail:0123456789abcdef0123:1', from: ALI, ts: T0, subject, text: pkg })[0];
    expect(at('Package LP9: with local carrier')).toMatchObject({ text: 'Balík LP9 prevzal kuriér na Slovensku.', track: { stage: 'local', abroad: true, parcel: 'LP9' }, ref: 'parcel:LP9' });
    expect(at('Package LP9: in local transit')?.track?.stage).toBe('local');
    expect(at('Package LP9: import clearance started')?.track?.stage).toBe('customs');
    expect(at('Order 3000000000000009: awaiting payment')?.track).toEqual({ stage: 'ordered', abroad: true, needs: 'Zaplať objednávku 3000000000000009 na AliExpresse, inak ju zruší.' });
  });
  test('SPS: the courier\'s two mails by the parcel\'s number, without Karchi\'s address', () => {
    const SPS = 'serv@sps-sro.sk';
    const text = 'Vážený zákazník, Dnes bola spracovaná vaša zásielka od spoločnosti Obchodík Ltd . Zásielka Číslo zásielky: SK0TEST123 Dodacia adresa: Hlavná 1, 000 00 Horná Dolná';
    expect(orders({ id: 'gmail:0123456789abcdef0123:2', from: SPS, ts: T0, subject: 'Spracovanie zasielky: SK0TEST123', text })).toEqual([{
      thread: 'parcel:SK0TEST123', ref: 'parcel:SK0TEST123', title: 'Zásielka SK0TEST123 od Obchodík Ltd', from: 'SPS',
      text: 'Kuriér SPS ju prevzal, zvyčajne doručuje nasledujúci pracovný deň.', track: { stage: 'local', carrier: 'SPS', parcel: 'SK0TEST123' },
    }]);
    expect(orders({ id: 'gmail:0123456789abcdef0123:3', from: SPS, ts: T0, subject: 'Dorucovanie zasielky: SK0TEST123', text })[0]?.track?.stage).toBe('out');
    expect(orders({ id: 'gmail:0123456789abcdef0123:4', from: SPS, ts: T0, subject: 'Iná správa', text })).toEqual([]);
  });
});

// ---------------------------------------------------------------- the host

type Call = { method: string; path: string; user: string | null; ts?: string | null; body: Record<string, unknown> };
const dirs: string[] = [];
const servers: { stop: () => void }[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A homeserver that answers what the host asks and remembers every call; `seen` null: Karchi has no „seen up to“ yet. */
function fakeHomeserver(seen: Record<string, unknown> | null = { keep: 5 }) {
  const calls: Call[] = [];
  const fail = { receipts: 0, status: 500, sends: 0 }; // the next this many read receipts (sends) fail with this status
  const events = new Map<string, { sender: string; content: Record<string, unknown> }>(); // what was sent, for GET …/event/…
  let n = 0;
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const path = decodeURIComponent(url.pathname.replace('/_matrix/client/v3', ''));
      const body: Record<string, unknown> = req.method === 'GET' ? {} : await req.json().catch(() => ({}));
      calls.push({ method: req.method, path, user: url.searchParams.get('user_id'), ts: url.searchParams.get('ts'), body });
      if (path.includes('/receipt/') && fail.receipts > 0 && fail.receipts--) return Response.json({ errcode: 'M_UNKNOWN' }, { status: fail.status });
      if (path.includes('/send/') && fail.sends > 0 && fail.sends--) return Response.json({ errcode: 'M_UNKNOWN' }, { status: fail.status });
      if (path === '/createRoom') return Response.json({ room_id: `!r${++n}:test` });
      if (path === '/_matrix/media/v3/upload') return Response.json({ content_uri: `mxc://test/up${++n}` });
      if (path === '/login') return Response.json({ access_token: `tok${++n}` });
      if (path.includes('/send/')) {
        const event_id = `$e${++n}`;
        events.set(event_id, { sender: url.searchParams.get('user_id') ?? '@connectbot:test', content: body });
        return Response.json({ event_id });
      }
      const got = req.method === 'GET' && path.match(/^\/rooms\/[^/]+\/event\/(.+)$/);
      if (got) return events.has(got[1]!) ? Response.json(events.get(got[1]!)) : Response.json({ errcode: 'M_NOT_FOUND' }, { status: 404 });
      if (req.method === 'GET' && path.includes('/account_data/')) return seen ? Response.json(seen) : Response.json({ errcode: 'M_NOT_FOUND' }, { status: 404 });
      return Response.json({});
    },
  });
  servers.push(server);
  return { calls, fail, events, url: `http://127.0.0.1:${server.port}` };
}

const NOW = 1_800_000_000_000;
function setup(seen?: Record<string, unknown> | null) {
  const dir = mkdtempSync(join(tmpdir(), 'connect-'));
  dirs.push(dir);
  const archive = new Database(join(dir, 'archive.db'), { strict: true });
  archive.exec(`CREATE TABLE chats (id TEXT PRIMARY KEY, network TEXT, title TEXT, room TEXT, source TEXT NOT NULL);
    CREATE TABLE messages (id TEXT PRIMARY KEY, chat TEXT NOT NULL, ts INTEGER NOT NULL, sender TEXT NOT NULL, me INTEGER NOT NULL, body TEXT NOT NULL);
    CREATE TABLE message_media (message TEXT NOT NULL, position INTEGER NOT NULL, kind TEXT NOT NULL);
    INSERT INTO chats VALUES ('gmail:a:1', 'gmail', 't', NULL, 'gmail'), ('gmail:a:2', 'gmail', 't', NULL, 'gmail'), ('messenger:x', 'messenger', 't', NULL, 'x');`);
  const add = (id: string, sender: string, body: string, ts = NOW - 60_000, chat = 'gmail:a:1') =>
    archive.query('INSERT OR REPLACE INTO messages VALUES (?, ?, ?, ?, 0, ?)').run(id, chat, ts, sender, body);
  const hs = fakeHomeserver(seen);
  const matrix = new Matrix(hs.url, 'as', 'puppet', '@karchi:test', '@connectbot:test');
  const host = new Host({ archive: join(dir, 'archive.db'), state: join(dir, 'connect.db'), matrix, connectors: CONNECTORS, now: () => NOW });
  return { add, hs, host, archive, dir };
}

/** A bridge's /trash: remembers each request with its token; refuses tokens in `refuse`, says `gone` ids are missing. */
function fakeBridge(opts: { refuse?: Set<string>; gone?: Set<string> } = {}) {
  const calls: { token: string; ids: string[] }[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const token = (req.headers.get('Authorization') ?? '').replace('Bearer ', '');
      const { ids } = (await req.json()) as { ids: string[] };
      calls.push({ token, ids });
      if (opts.refuse?.has(token)) return Response.json({ errcode: 'M_FORBIDDEN' }, { status: 403 });
      return Response.json({ trashed: ids.filter((i) => !opts.gone?.has(i)), missing: ids.filter((i) => opts.gone?.has(i)) });
    },
  });
  servers.push(server);
  return { calls, url: `http://127.0.0.1:${server.port}/_matrix/provision/v3` };
}
const G = (n: number) => `gmail:0123456789abcdef0123:${n}`;
const PKG = (n: string) => `Package ${n}: out for delivery\n Track delivery . . Package details . Pixel Lamp Retro Desk Light... White x1 . . Ship to x`;
const V = 'Vinted <no-reply@vinted.sk>';
const sends = (calls: Call[]) => calls.filter((c) => c.path.includes('/send/'));

describe('host', () => {
  test('posts each item once into its thread\'s room, as the right ghost, Karchi joined', async () => {
    const { add, hs, host } = setup();
    add('g1', V, 'New message about Lampa retro\n predajca77 just sent you a message about Lampa retro.');
    add('g2', V, 'Your receipt for "Lampa retro“\n Seller predajca77 Paid €9.10');
    add('g3', 'Someone <a@example.com>', 'Hello\n nothing to see');
    add('x1', V, 'New message about Lampa retro\n not a mail', NOW - 60_000, 'messenger:x');
    expect(await host.round()).toBe(2);
    expect(hs.calls.filter((c) => c.path === '/createRoom')).toHaveLength(1);
    const [msg, paid] = sends(hs.calls);
    expect(msg?.user).toBe(`@cx_vinted_${new Bun.CryptoHasher('sha256').update('predajca77').digest('hex').slice(0, 12)}:test`);
    expect(paid?.user).toBe('@cx_vinted:test');
    expect(hs.calls.some((c) => c.path === '/join/!r1:test' && c.user === '@karchi:test')).toBe(true);
    expect(hs.calls.some((c) => c.path.includes('/receipt/'))).toBe(false); // a minute old: news, left unread
    expect(await host.round()).toBe(0);
    add('g1', V, 'New message about Lampa retro\n predajca77 just sent you a message about Lampa retro.'); // the archive wrote it again: new rowid
    expect(await host.round()).toBe(0);
    expect(host.status().find((s) => s.id === 'vinted')).toMatchObject({ on: true, chats: 1, items: 2 });
  });

  test('a co-founder mail: a year back, his replies as him, and one mail\'s messages in order a millisecond apart', async () => {
    const { add, hs, host } = setup();
    const at = NOW - 200 * 86_400_000; // past the usual 30 days: this connector reads a year back
    add('c1', 'YC Co-Founder Matching <no-reply@ycombinator.com>', 'New message from Peter Malý!\n Hi Adam, You have a new message from Peter Malý! Peter says, Super, kedy? 3:53 PM on October 1, 2026 Report this message Past messagesPoďme na to.- You, September 30, 2026 P.S. For your convenience', at);
    expect(await host.round()).toBe(2);
    const [mine, theirs] = sends(hs.calls);
    expect([mine?.user, mine?.body.body, mine?.ts]).toEqual(['@karchi:test', 'Poďme na to.', String(at - 1)]);
    expect([theirs?.user?.startsWith('@cx_cofounder_'), theirs?.body.body, theirs?.ts]).toEqual([true, 'Super, kedy?', String(at)]);
  });

  describe('co-founder chats', () => {
    const YC = 'YC Co-Founder Matching <no-reply@ycombinator.com>';
    const MATCH = 'You matched with Peter Malý!\n-- Reply above this line --Hi Adam, Peter accepted your match request on co-founder matching! As a reminder, Peter\'s profile ( https://x.example/p ) is shown below: Peter MalýKošice, SlovakiaStavám appky.EducationTUKE, 2026 P.S. For your convenience';
    const MSG = (past: string) => `New message from Peter Malý!\n Hi Adam, You have a new message from Peter Malý! Peter says, Super, kedy? 3:53 PM on October 1, 2026 Report this message Past messages${past} P.S. For your convenience`;
    /** The Gmail bridge: headers (Reply-To by `replyTo`, 404 for ids in `gone`) and /send, each call remembered. */
    function gmail(opts: { replyTo?: string; gone?: Set<string>; send?: number } = {}) {
      const calls: { path: string; body: Record<string, unknown> }[] = [];
      const server = Bun.serve({
        port: 0,
        async fetch(req) {
          const path = new URL(req.url).pathname.replace('/_matrix/provision/v3', '');
          const body = (await req.json()) as Record<string, unknown>;
          calls.push({ path, body });
          if (path === '/unsubscribe/headers') {
            if (opts.gone?.has(String(body.id))) return Response.json({ errcode: 'SK.KARCHI.NOT_FOUND', error: 'Gmail tento mail už nemá.' }, { status: 404 });
            return Response.json({ login: 'ty@example.com', unsubscribe: '', post: '', reply_to: opts.replyTo ?? '"YC" <reply+t0k3n@cofounder.example>' });
          }
          if (path.startsWith('/send/')) return opts.send && opts.send !== 200 ? Response.json({ error: 'Gmail mail neprijal.' }, { status: opts.send }) : Response.json({});
          return Response.json({ trashed: [], missing: [] });
        },
      });
      servers.push(server);
      return { calls, url: `http://127.0.0.1:${server.port}/_matrix/provision/v3` };
    }
    const typed = (room: string, event: string, body: string, ts = NOW) =>
      ({ type: 'm.room.message', event_id: event, room_id: room, sender: '@karchi:test', origin_server_ts: ts, content: { msgtype: 'm.text', body } });

    test('the profile is the room\'s state, not a message, and a match makes the chat take messages', async () => {
      const { add, hs, host } = setup();
      add(G(1), YC, MATCH, NOW - 60_000, 'gmail:a:1');
      expect(await host.round()).toBe(1);
      expect(sends(hs.calls).map((c) => c.body.body)).toEqual(['Ste spojení, žiadosť o spojenie je prijatá.']);
      const state = hs.calls.filter((c) => c.method === 'PUT' && c.path.includes('/state/'));
      expect(state.map((c) => [c.path, c.body])).toEqual([
        ['/rooms/!r1:test/state/sk.karchi.connect.profile/', { location: 'Košice, Slovakia', about: 'Stavám appky.', sections: [['Education', 'TUKE, 2026']] }],
        ['/rooms/!r1:test/state/sk.karchi.connect.reply/', { how: 'mail' }],
      ]);
      add(G(1), YC, MATCH, NOW - 60_000, 'gmail:a:1'); // the same mail read again: nothing written again
      await host.round();
      expect(hs.calls.filter((c) => c.method === 'PUT' && c.path.includes('/state/'))).toHaveLength(2);
    });

    test('Karchi\'s message goes once as the answer to the newest mail, to its Reply-To, in its thread; ✓ when it went', async () => {
      const { add, hs, host } = setup();
      add(G(1), YC, MATCH, NOW - 2 * 60_000, 'gmail:a:1');
      add(G(2), YC, MSG(''), NOW - 60_000, 'gmail:a:2');
      await host.round();
      const bridge = gmail();
      const h = new Host({ ...host.opts, bridges: { gmail: bridge.url, outlook: bridge.url } });
      const ev = typed('!r1:test', '$k1', 'Zajtra o 10?');
      await h.answers.take([ev]);
      await h.answers.flush();
      await h.answers.take([ev]); // the homeserver sent the transaction again
      await h.answers.flush();
      expect(bridge.calls).toEqual([
        { path: '/unsubscribe/headers', body: { id: G(2), trash: true } },
        { path: '/send/ty%40example.com', body: { to: '"YC" <reply+t0k3n@cofounder.example>', subject: 'Re: New message from Peter Malý!', text: 'Zajtra o 10?', reply: 'archive:gmail:a:2' } },
      ]);
      const status = hs.calls.filter((c) => c.path.includes('/send/com.beeper.message_send_status/'));
      expect(status.map((c) => [c.user, c.body.status, (c.body['m.relates_to'] as { event_id?: string }).event_id])).toEqual([['@connectbot:test', 'SUCCESS', '$k1']]);
      // His own lines from other chats, an edit and a picture never go; nor what came an hour late.
      await h.answers.take([typed('!other:test', '$k2', 'nie sem'), { ...typed('!r1:test', '$k3', '* Zajtra o 11?'), content: { msgtype: 'm.text', body: '* x', 'm.relates_to': { rel_type: 'm.replace', event_id: '$k1' } } },
        { ...typed('!r1:test', '$k4', ''), content: { msgtype: 'm.image', body: 'a.png' } }, typed('!r1:test', '$k5', 'neskoro', NOW - 2 * 3_600_000)]);
      await h.answers.flush();
      expect(bridge.calls).toHaveLength(2);
      const notes = sends(hs.calls).filter((c) => String(c.body.body).startsWith('\u26a0\ufe0f'));
      expect(notes.map((c) => [c.body.body, (c.body['m.relates_to'] as { 'm.in_reply_to': { event_id: string } })['m.in_reply_to'].event_id])).toEqual([
        ['\u26a0\ufe0f Your message was not bridged: Úpravu poslať nejde, platí pôvodná správa.', '$k3'],
        ['\u26a0\ufe0f Your message was not bridged: Mailom ide zatiaľ len text.', '$k4'],
        ['\u26a0\ufe0f Your message was not bridged: Správa prišla až po hodine, tak som ju už neposlal.', '$k5'],
      ]);
      // The person answers; the mail lists his message among the past ones: it is his message already in the chat.
      add(G(3), YC, MSG('Zajtra o 10?- You, October 1, 2026'), NOW - 30_000, 'gmail:a:2');
      const before = sends(hs.calls).length;
      expect(await h.round()).toBe(0); // „Super, kedy?“ was there already, his line is the echo
      expect(sends(hs.calls)).toHaveLength(before);
      // One he wrote on the site is posted as his.
      add(G(4), YC, MSG('Napíšem aj tu.- You, October 1, 2026Zajtra o 10?- You, October 1, 2026'), NOW - 20_000, 'gmail:a:2');
      expect(await h.round()).toBe(1);
      expect(sends(hs.calls).at(-1)?.body.body).toBe('Napíšem aj tu.');
    });

    test('a mail gone from Gmail, one without Reply-To or a refused send is said under the message', async () => {
      const { add, hs, host } = setup();
      add(G(1), YC, MATCH, NOW - 60_000, 'gmail:a:1');
      await host.round();
      for (const [opts, why] of [
        [{ gone: new Set([G(1)]) }, 'Mail, na ktorý by správa odpovedala, už v Gmaile nie je ani v Koši. Napíš na ich stránke.'],
        [{ replyTo: '' }, 'Ich mail nemá adresu, na ktorú sa dá odpovedať. Napíš na ich stránke.'],
        [{ send: 502 }, 'Gmail mail neprijal.'],
      ] as const) {
        const bridge = gmail(opts);
        const h = new Host({ ...host.opts, bridges: { gmail: bridge.url, outlook: bridge.url } });
        const event = `$k${why.length}`;
        await h.answers.take([typed('!r1:test', event, 'Ahoj')]);
        await h.answers.flush();
        expect(sends(hs.calls).at(-1)?.body.body).toBe(`\u26a0\ufe0f Your message was not bridged: ${why}`);
      }
      // A chat with no mail that takes replies (an invitation only) refuses at once, without asking the bridge.
      const bridge = gmail();
      const h = new Host({ ...host.opts, bridges: { gmail: bridge.url, outlook: bridge.url } });
      h.db.query('DELETE FROM answerable').run();
      await h.answers.take([typed('!r1:test', '$k9', 'Ahoj')]);
      expect(bridge.calls).toHaveLength(0);
      expect(sends(hs.calls).at(-1)?.body.body).toContain('ešte neprišiel mail, na ktorý sa dá odpovedať');
    });

    test('one left on its way by a restart is never sent again, and said to be unsure', async () => {
      const { add, hs, host } = setup();
      add(G(1), YC, MATCH, NOW - 60_000, 'gmail:a:1');
      await host.round();
      host.db.query("INSERT INTO answers (event, room, text, created, state) VALUES ('$k1', '!r1:test', 'Ahoj', ?, 'going')").run(NOW);
      const bridge = gmail();
      const h = new Host({ ...host.opts, bridges: { gmail: bridge.url, outlook: bridge.url } });
      await h.answers.expire();
      await h.answers.flush();
      expect(bridge.calls).toHaveLength(0);
      expect(sends(hs.calls).at(-1)?.body.body).toContain('may not have been bridged: Nevedno, či mail odišiel');
      // Ones still waiting in the queue: the next minute sends a fresh one, and says an hour-old one did not go.
      h.db.query("INSERT INTO answers (event, room, text, created, state) VALUES ('$k2', '!r1:test', 'Ešte', ?, 'new'), ('$k3', '!r1:test', 'Staré', ?, 'new')").run(NOW - 60_000, NOW - 2 * 3_600_000);
      await h.answers.expire();
      await h.answers.flush();
      expect(bridge.calls.filter((c) => c.path.startsWith('/send/')).map((c) => c.body.text)).toEqual(['Ešte']);
      expect(sends(hs.calls).some((c) => String(c.body.body).includes('po hodine už neposlal'))).toBe(true);
    });

    test('a short line written on the site is not his longer one from Weft, and a new rev never rewords his own', async () => {
      const { add, hs, host } = setup();
      add(G(1), YC, MATCH, NOW - 2 * 60_000, 'gmail:a:1');
      add(G(2), YC, MSG(''), NOW - 60_000, 'gmail:a:2');
      await host.round();
      const bridge = gmail();
      const h = new Host({ ...host.opts, bridges: { gmail: bridge.url, outlook: bridge.url } });
      const mine = 'Super,  môžeme\nzajtra o 10?';
      hs.events.set('$k1', { sender: '@karchi:test', content: { msgtype: 'm.text', body: mine } });
      await h.answers.take([typed('!r1:test', '$k1', mine)]);
      await h.answers.flush();
      // Newest first: his Weft message, then „Super“ he wrote on the site before it.
      add(G(3), YC, MSG('Super, môžeme zajtra o 10?- You, October 1, 2026Super- You, October 1, 2026'), NOW - 30_000, 'gmail:a:2');
      const n = sends(hs.calls).length;
      expect(await h.round()).toBe(1);
      expect(sends(hs.calls).slice(n).map((c) => [c.user, c.body.body])).toEqual([['@karchi:test', 'Super']]);
      const next = new Host({ ...h.opts, connectors: [{ ...cofounder, rev: 'next' }] });
      const m = sends(hs.calls).length;
      await next.round();
      expect(sends(hs.calls).slice(m).filter((c) => c.body['m.relates_to'])).toEqual([]);
    });

    test('the chat of someone who only invited him gets the invitation\'s page once', async () => {
      const { add, hs, host } = setup();
      const at = 'You have received a new co-founder matching invitation ( https://startupschool.org/cofounder-matching/inbox?conversation=x1&sus_t=SECRET ) from Eva Veselá. Eva says, Eva VeseláNitra, Slovakia Accept ( https://startupschool.org/cofounder-matching/update-request/x1?sus_t=SECRET&type=accept )Ignore ( https://startupschool.org/cofounder-matching/update-request/x1?sus_t=SECRET&type=decline )';
      add(G(1), YC, `Eva Veselá wants to match with you on co-founder matching!\n Hi Adam, ${at}`, NOW - 60_000, 'gmail:a:1');
      add(G(2), YC, `Eva Veselá's co-founder matching invite is still waiting for your response\n Hi Adam, ${at}`, NOW - 30_000, 'gmail:a:2');
      await host.round();
      const put = () => hs.calls.filter((c) => c.path.endsWith('/state/sk.karchi.connect.invite/')).map((c) => c.body);
      expect(put()).toEqual([{ link: 'https://www.startupschool.org/cofounder-matching/inbox?conversation=x1', accept: 'https://www.startupschool.org/cofounder-matching/update-request/x1?type=accept' }]);
      expect(hs.calls.some((c) => c.path.endsWith('/state/sk.karchi.connect.reply/'))).toBe(false);
      await new Host({ ...host.opts, connectors: [{ ...cofounder, rev: 'next' }] }).round();
      expect(put()).toHaveLength(1);
    });

    test('a new rev rewords what was posted (only where the words changed) and puts the profiles', async () => {
      const { add, hs, host } = setup();
      add(G(1), YC, MATCH, NOW - 60_000, 'gmail:a:1');
      add(G(2), YC, MSG(''), NOW - 30_000, 'gmail:a:2');
      // As before rev 1: the profile in the match's line.
      const old = { ...cofounder, rev: undefined, mail: { ...cofounder.mail!, parse: (m: Parameters<typeof cofounderParse>[0]) => cofounderParse(m).map((i) => (i.profile ? { thread: i.thread, title: i.title, text: `${i.text} Profil: Košice, SlovakiaStavám appky.`, once: i.once } : i)) } };
      const before = new Host({ ...host.opts, connectors: [old] });
      await before.round();
      const posted = sends(hs.calls).map((c) => c.body.body);
      expect(posted).toEqual(['Ste spojení, žiadosť o spojenie je prijatá. Profil: Košice, SlovakiaStavám appky.', 'Super, kedy?']);
      const n = sends(hs.calls).length;
      await host.round(); // rev 1
      const edits = sends(hs.calls).slice(n);
      expect(edits.map((c) => [c.user?.startsWith('@cx_cofounder'), c.body['m.new_content'], (c.body['m.relates_to'] as { rel_type: string }).rel_type])).toEqual([
        [true, { msgtype: 'm.text', body: 'Ste spojení, žiadosť o spojenie je prijatá.' }, 'm.replace'],
      ]);
      expect(hs.calls.some((c) => c.path.endsWith('/state/sk.karchi.connect.profile/'))).toBe(true);
      await host.round(); // done once: no more edits
      expect(sends(hs.calls)).toHaveLength(n + 1);
    });
  });

  test('history older than a day comes read; older than 30 days not at all', async () => {
    const { add, hs, host } = setup();
    add('old', V, 'Order update for Hrnček\n Hi, Shipped.', NOW - 3 * 86_400_000);
    add('ancient', V, 'Order update for Váza\n Hi, Shipped.', NOW - 40 * 86_400_000);
    expect(await host.round()).toBe(1);
    expect(hs.calls.filter((c) => c.path.includes('/receipt/m.read/'))).toEqual([expect.objectContaining({ user: '@karchi:test' })]);
    // Weft's own „seen up to“ (what its inbox reads) gets the room at the item's time, as Karchi
    const put = hs.calls.filter((c) => c.method === 'PUT' && c.path.endsWith('/account_data/sk.karchi.edupage.seen'));
    expect(put).toEqual([expect.objectContaining({ user: '@karchi:test', body: { keep: 5, '!r1:test': NOW - 3 * 86_400_000 } })]);
    expect(await host.round()).toBe(0);
    expect(hs.calls.filter((c) => c.method === 'PUT' && c.path.includes('/account_data/'))).toHaveLength(1);
  });

  test('without any „seen up to“ yet, history writes none: everything before Weft\'s first run counts as seen', async () => {
    const { add, hs, host } = setup(null);
    add('old', V, 'Order update for Hrnček\n Hi, Shipped.', NOW - 3 * 86_400_000);
    expect(await host.round()).toBe(1);
    expect(hs.calls.some((c) => c.method === 'PUT' && c.path.includes('/account_data/'))).toBe(false);
  });

  test('news is not marked seen, and a later seen value stays', async () => {
    const { add, hs, host } = setup();
    add('new', V, 'Order update for Hrnček\n Hi, Shipped.');
    await host.round();
    expect(hs.calls.some((c) => c.path.includes('/account_data/'))).toBe(false);
  });

  test('a connector that fails does not stop the others', async () => {
    const { add, hs, host } = setup();
    const broken = { ...vintedConnector, mail: { from: () => true, parse: () => { throw new Error('rules choked'); } } };
    const both = new Host({ ...host.opts, connectors: [broken, packetaConnector] });
    add('v', V, 'Order update for Hrnček\n Hi, Shipped.');
    add('p', 'Packeta Slovakia <noreply@packeta.sk>', 'Zásielka bola prevzatá\n Číslo zásielky Z 111 2222 333');
    await expect(both.round()).rejects.toThrow('rules choked');
    expect(sends(hs.calls)).toHaveLength(1);
    expect(await host.round()).toBe(1); // the fixed rules pick up where the broken ones stopped
  });

  test('off stops new items; on again catches up without repeating', async () => {
    const { add, hs, host } = setup();
    add('g1', V, 'Order update for Hrnček\n Hi, Shipped.');
    await host.round();
    host.setOn('vinted', false);
    add('g2', V, 'Order update for Hrnček\n Hi, Delivered.');
    expect(await host.round()).toBe(0);
    expect(host.setOn('nope', true)).toBe(false);
    host.setOn('vinted', true);
    expect(await host.round()).toBe(1);
    expect(sends(hs.calls).map((c) => c.body.body)).toEqual(['Shipped.', 'Delivered.']);
  });

  test('a homeserver failure leaves the mail for the next round', async () => {
    const { add, hs, host } = setup();
    add('g1', V, 'Order update for Hrnček\n Hi, Shipped.');
    const broken = new Matrix('http://127.0.0.1:9', 'as', 'puppet', '@karchi:test', '@connectbot:test');
    const failing = new Host({ ...host.opts, matrix: broken });
    await expect(failing.round()).rejects.toThrow();
    expect(await host.round()).toBe(1);
    expect(sends(hs.calls)).toHaveLength(1);
  });
});

describe('shipments', () => {
  const ALI = 'AliExpress <transaction@notice.aliexpress.com>';
  const SPS = 'serv@sps-sro.sk';
  const two = 'Track delivery . . Package details . Pixel Lamp Retro Desk Light... White x1 . . USB Cable Braided 2m Type C... 1m x2 . . Ship to x';
  const states = (calls: Call[]) => calls.filter((c) => c.method === 'PUT' && c.path.includes('/state/sk.karchi.connect.track'));
  test('progress comes quiet and puts the state in the room; a courier\'s mail finds the things\' chats by the number', async () => {
    const { add, hs, host } = setup();
    add(G(1), ALI, `Package LP7: cleared customs\n ${two}`, NOW - 3_600_000);
    add(G(2), SPS, 'Spracovanie zasielky: LP7\n Dnes bola spracovaná vaša zásielka od spoločnosti Obchodík . Číslo zásielky: LP7', NOW - 60_000);
    expect(await host.round()).toBe(4);
    const sent = sends(hs.calls);
    const [a, b] = [sent[0]!.path.split('/')[2], sent[1]!.path.split('/')[2]];
    expect(sent.map((c) => [c.path.split('/')[2], c.body.msgtype, c.body.body])).toEqual([
      [a, 'm.notice', 'Balík LP7 prešiel colnicou.'],
      [b, 'm.notice', 'Balík LP7 prešiel colnicou.'],
      [a, 'm.notice', 'Kuriér SPS ju prevzal, zvyčajne doručuje nasledujúci pracovný deň.'],
      [b, 'm.notice', 'Kuriér SPS ju prevzal, zvyčajne doručuje nasledujúci pracovný deň.'],
    ]);
    expect(hs.calls.filter((c) => c.path === '/createRoom')).toHaveLength(2); // no chat of the number alone
    const last = states(hs.calls).filter((c) => c.path.startsWith('/rooms/!r1:test/')).at(-1);
    expect(last?.body).toMatchObject({ stage: 'local', label: 'U kuriéra', percent: 80, carrier: 'SPS', parcel: 'LP7', abroad: true, since: NOW - 60_000 });
    expect(host.track('orders', 'aliexpress:pixellampretrode')?.stage).toBe('local');
    expect(await host.round()).toBe(0);
    expect(states(hs.calls)).toHaveLength(4); // written only when it changed
  });
  test('what needs Karchi comes as news, and its mail stays out of Trash', async () => {
    const { add, hs, host } = setup();
    const bridge = fakeBridge();
    const h = new Host({ ...host.opts, bridges: { gmail: bridge.url, outlook: bridge.url } });
    add(G(3), ALI, `Package LP8 could not be delivered\n ${two}`);
    add(G(4), ALI, `Package LP8: out for delivery\n ${two}`, NOW - 120_000);
    await h.round();
    expect(sends(hs.calls).map((c) => c.body.msgtype)).toEqual(['m.notice', 'm.notice', 'm.text', 'm.text']);
    expect(h.track('orders', 'aliexpress:usbcablebraided2')).toMatchObject({ stage: 'out', needs: 'Pozri mail od AliExpressu: Balík LP8 – „could not be delivered“.' });
    await h.emptyTrash();
    expect(bridge.calls.flatMap((c) => c.ids)).toEqual([G(4)]);
  });
  test('a shipment that stops moving says once in its chat where it is stuck and why; history says nothing', async () => {
    const { add, hs, host } = setup();
    add(G(5), ALI, `Package LP6: cleared customs\n ${two}`, NOW - 6 * 86_400_000);
    add(G(6), ALI, `Package LP5: cleared customs\n Track delivery . . Package details . Old Thing Forgotten Long Ago... x1 . . Ship to x`, NOW - 25 * 86_400_000);
    await host.round();
    const late = sends(hs.calls).filter((c) => c.body.msgtype === 'm.text');
    expect(late.map((c) => c.body.body)).toEqual([
      'Mešká: 6 dní je v stave „Preclená“ (zvyčajne najviac 4 dni). Uviazla, lebo po preclení ju ešte neprevzal kuriér na Slovensku.',
      'Mešká: 6 dní je v stave „Preclená“ (zvyčajne najviac 4 dni). Uviazla, lebo po preclení ju ešte neprevzal kuriér na Slovensku.',
    ]);
    expect(host.track('orders', 'aliexpress:pixellampretrode')?.warned).toBe('cleared');
    await host.round();
    expect(sends(hs.calls).filter((c) => c.body.msgtype === 'm.text')).toHaveLength(2);
  });
  test('the rules changed: the tracking connectors read their month again, posting nothing twice', async () => {
    const { add, hs, host } = setup();
    add(G(7), ALI, `Package LP4: in your country/region\n ${two}`, NOW - 120_000);
    await host.round();
    const before = sends(hs.calls).length;
    host.db.query("UPDATE kv SET value = 'old' WHERE key = 'tracks'").run();
    host.db.exec('DELETE FROM tracks');
    add(G(8), SPS, 'Dorucovanie zasielky: LP4\n od spoločnosti X .', NOW - 60_000);
    await host.round();
    expect(sends(hs.calls).slice(before).map((c) => c.body.body)).toEqual(['Kuriér SPS ju dnes doručuje.', 'Kuriér SPS ju dnes doručuje.']);
    expect(host.track('orders', 'aliexpress:pixellampretrode')).toMatchObject({ stage: 'out', abroad: true });
  });
});

describe('trash', () => {
  const ALI = 'AliExpress <transaction@notice.aliexpress.com>';
  test('the same news from three mails posts once; all three go to Trash as Karchi, a mail with a file stays', async () => {
    const { add, hs, host, archive } = setup();
    const bridge = fakeBridge({ gone: new Set([G(2)]) });
    const h = new Host({ ...host.opts, bridges: { gmail: bridge.url, outlook: bridge.url } });
    for (const n of [1, 2, 3, 4]) add(G(n), ALI, PKG('LP1'), NOW - 60_000 + n);
    add(G(5), 'Obchodík <info@obchodik.example>', 'Order #86615 has been shipped\n Hi');
    add(G(6), V, 'Order update for Hrnček\n Hi, Shipped.'); // Vinted: not to Trash unless Karchi turns it on
    add('gmail:0123456789abcdef0123:x', ALI, PKG('LP2')); // no id a bridge takes
    archive.query("INSERT INTO message_media VALUES (?, 0, 'image')").run(G(4)); // a ticket as a picture stays too
    expect(await h.round()).toBe(4);
    expect(sends(hs.calls).map((c) => c.body.body).toSorted()).toEqual(['Balík LP1 je dnes na ceste k tebe.', 'Balík LP2 je dnes na ceste k tebe.', 'Order #86615 has been shipped', 'Shipped.']);
    expect(await h.emptyTrash()).toBe(3);
    expect(bridge.calls).toEqual([{ token: expect.stringMatching(/^tok\d+$/), ids: [G(5), G(1), G(2), G(3)] }]); // oldest first
    const login = hs.calls.find((c) => c.path === '/login');
    expect(login?.body).toMatchObject({ type: 'm.login.application_service', identifier: { user: '@karchi:test' }, device_id: 'WEFT_CONNECT' });
    expect(await h.emptyTrash()).toBe(0); // each once
    expect(bridge.calls).toHaveLength(1);
    expect(h.status().find((s) => s.id === 'orders')).toMatchObject({ trash: true, trashed: 4 }); // moved or already gone
    expect(h.status().find((s) => s.id === 'vinted')).toMatchObject({ trash: false });
    expect(h.status().find((s) => s.id === 'sms')).not.toHaveProperty('trash');
  });

  test('turned on, a connector\'s mails already in its chats go too; off, what waits stays', async () => {
    const { add, host } = setup();
    const bridge = fakeBridge();
    const h = new Host({ ...host.opts, bridges: { gmail: bridge.url, outlook: bridge.url } });
    add(G(6), V, 'Order update for Hrnček\n Hi, Shipped.');
    await h.round();
    expect(h.setTrash('sms', true)).toBe(false);
    h.setTrash('vinted', true);
    h.setTrash('orders', false);
    add(G(7), ALI, PKG('LP3'));
    await h.round();
    expect(await h.emptyTrash()).toBe(1);
    expect(bridge.calls.map((c) => c.ids)).toEqual([[G(6)]]);
  });

  test('a refused token is made again once; a bridge that is away keeps the mails for the next call', async () => {
    const { add, hs, host } = setup();
    const refuse = new Set<string>();
    const bridge = fakeBridge({ refuse });
    const h = new Host({ ...host.opts, bridges: { gmail: bridge.url, outlook: bridge.url } });
    add(G(1), ALI, PKG('LP1'));
    await h.round();
    const away = new Host({ ...host.opts, bridges: { gmail: 'http://127.0.0.1:9/x', outlook: 'http://127.0.0.1:9/x' } });
    expect(await away.emptyTrash()).toBe(0);
    expect(await h.emptyTrash()).toBe(1);
    refuse.add(bridge.calls[0]!.token);
    add(G(2), ALI, PKG('LP2'));
    await h.round();
    expect(await h.emptyTrash()).toBe(1);
    expect(bridge.calls.map((c) => c.ids)).toEqual([[G(1)], [G(2)], [G(2)]]);
    expect(bridge.calls[2]!.token).not.toBe(bridge.calls[1]!.token);
    expect(hs.calls.filter((c) => c.path === '/login')).toHaveLength(2);
  });
});

describe('order', () => {
  test('mail the archive took newest first still goes into the chat oldest first', async () => {
    const { add, hs, host } = setup();
    add('b', V, 'Order update for Hrnček\n Hi, Delivered.', NOW - 60_000);
    add('a', V, 'Order update for Hrnček\n Hi, Shipped.', NOW - 120_000);
    await host.round();
    expect(sends(hs.calls).map((c) => c.body.body)).toEqual(['Shipped.', 'Delivered.']);
  });
  test('a pick-up point\'s street comes once', () => {
    const [item] = vinted(mail('Order update for Hrnček', 'Hi, Your parcel is waiting for you at Z-BOX Horná Dolná, Hlavná 1, Hlavná 1, 000 00 Horná Dolná. Please pick it up. Go to conversation'));
    expect(item?.text).toBe('Čaká na vyzdvihnutie: Z-BOX Horná Dolná, Hlavná 1, 000 00 Horná Dolná.');
  });
});

const sms = (id: string, address: string, text: string, ts = NOW - 60_000, name?: string) => ({ id, kind: 'sms' as const, ts, address, text, name });

describe('phone', () => {

  test('a code pairs one phone once, within ten minutes; the token is its own and forgetting it ends it', () => {
    let now = NOW;
    const { host } = setup();
    const phones = new Phones(host.db, () => now);
    const { code } = phones.code();
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const got = phones.claim(code.toLowerCase().replace('-', ' '), 'Starý telefón');
    expect(got?.token).toMatch(/^wp_/);
    expect(phones.claim(code, 'druhý')).toBeNull();
    expect(phones.auth(`Bearer ${got?.token}`)).toBe(got?.id ?? 'x');
    expect(phones.list()).toEqual([{ id: got?.id ?? 'x', name: 'Starý telefón', created: NOW, seen: NOW, items: 0 }]);
    phones.count(got?.id ?? 'x', 3);
    expect(phones.list()[0]?.items).toBe(3);
    expect(phones.auth('Bearer wp_guess')).toBeNull();
    const late = phones.code();
    now += 11 * 60_000;
    expect(phones.claim(late.code, 'x')).toBeNull();
    phones.remove(got?.id ?? 'x');
    expect(phones.auth(`Bearer ${got?.token}`)).toBeNull();
  });

  test('five wrong codes void the pending one', () => {
    const { host } = setup();
    const phones = new Phones(host.db, () => NOW);
    const { code } = phones.code();
    for (let i = 0; i < 5; i++) expect(phones.claim('AAAA-AAAA', 'x')).toBeNull();
    expect(phones.claim(code, 'x')).toBeNull();
  });

  test('SMS go into one chat per number however it is written, each once; notifications into one per app', async () => {
    const { hs, host } = setup();
    let counted = 0;
    const taken = await host.phone('p1', [
      sms('1', '+421 900 123 456', 'Ahoj', NOW - 120_000, 'Mama'),
      sms('2', '0900123456', 'Kde si?', NOW - 60_000, 'Mama'),
      { id: 'n1', kind: 'notification', ts: NOW - 30_000, app: 'com.example.shop', appName: 'Obchod', title: 'Obchod', text: 'Zľava 20 %' },
    ], () => counted++);
    expect(taken).toEqual({ taken: ['1', '2', 'n1'], posted: 3 });
    expect(counted).toBe(3);
    expect(hs.calls.filter((c) => c.path === '/createRoom').map((c) => c.body.name)).toEqual(['Mama', 'Obchod']);
    expect(sends(hs.calls).map((c) => c.body.body)).toEqual(['Ahoj', 'Kde si?', 'Zľava 20 %']);
    expect(await host.phone('p1', [sms('1', '+421900123456', 'Ahoj', NOW - 120_000, 'Mama')])).toEqual({ taken: ['1'], posted: 0 });
    // Paired again (a new device id) or a second phone with the same SIM: its 30 days come once more, none is posted.
    expect(await host.phone('p2', [sms('77', '00421 900 123 456', 'Ahoj', NOW - 120_000, 'Mama'), sms('78', '0900123456', 'Kde si?', NOW - 60_000)])).toEqual({ taken: ['77', '78'], posted: 0 });
    expect(sends(hs.calls)).toHaveLength(3);
    // The same words again later are a new message.
    expect((await host.phone('p2', [sms('79', '0900123456', 'Ahoj', NOW - 1_000, 'Mama')])).posted).toBe(1);
    expect(number('00421 900 123 456')).toBe('+421900123456');
    expect(number('Packeta')).toBe('packeta');
  });

  test('a social app\'s notifications go one chat per person or group on its network, wearing their picture; typing and the app\'s own notices do not', async () => {
    const { hs, host } = setup();
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString('base64');
    const snap = (id: string, ts: number, more: Partial<PhoneItem>): PhoneItem =>
      ({ id, kind: 'notification', ts, app: 'com.snapchat.android', appName: 'Snapchat', text: 'sent you a Snap', ...more });
    const got = await host.phone('p1', [
      snap('s1', NOW - 50_000, { title: 'Jana Kováčová', category: 'msg', avatar: png }),
      snap('s2', NOW - 40_000, { sender: 'Jana Kováčová', text: 'ideš von?', avatar: png }), // the same person, the same picture
      snap('s3', NOW - 30_000, { sender: 'Peter', conversation: 'Výlet', text: 'o 6:30' }),
      snap('s4', NOW - 20_000, { title: 'Jana Kováčová', category: 'msg', text: 'is typing...' }),
      snap('s5', NOW - 10_000, { title: 'Snapchat', text: 'Máš nové spomienky' }), // no person: the app's chat
      { id: 't1', kind: 'notification', ts: NOW - 5_000, app: 'com.zhiliaoapp.musically', appName: 'TikTok', title: 'Jana Kováčová', category: 'msg', text: 'haha' },
      // The app's own notices name no person even with a title: not a message („msg“), or the app in it.
      { id: 'b1', kind: 'notification', ts: NOW - 4_000, app: 'com.bereal.ft', appName: 'BeReal.', title: '⚠️ Time to BeReal. ⚠️', category: 'reminder', text: '2 min left' },
      { id: 't2', kind: 'notification', ts: NOW - 3_000, app: 'com.zhiliaoapp.musically', appName: 'TikTok', title: 'LIVE now', text: 'someone is live' },
    ]);
    expect(got).toEqual({ taken: ['s1', 's2', 's3', 's4', 's5', 't1', 'b1', 't2'], posted: 7 });
    const rooms = host.db.query<{ connector: string; thread: string }, []>('SELECT connector, thread FROM rooms ORDER BY rowid').all();
    expect(rooms).toEqual([
      { connector: 'snapchat', thread: 'person:jana kováčová' }, { connector: 'snapchat', thread: 'group:výlet' },
      { connector: 'phone', thread: 'com.snapchat.android' }, { connector: 'tiktok', thread: 'person:jana kováčová' },
      { connector: 'phone', thread: 'com.bereal.ft' }, { connector: 'phone', thread: 'com.zhiliaoapp.musically' }]);
    const made = hs.calls.filter((c) => c.path === '/createRoom');
    expect(made.map((c) => c.body.name)).toEqual(['Jana Kováčová', 'Výlet', 'Snapchat', 'Jana Kováčová', 'BeReal.', 'TikTok']);
    expect((made[0]!.body.initial_state as { content: { protocol: Record<string, string> } }[])[0]!.content.protocol).toEqual(
      { id: 'snapchat', displayname: 'Snapchat', external_url: 'https://www.snapchat.com/web' });
    // Her picture is set once, as her ghost, from the upload; Peter sent none.
    const avatars = hs.calls.filter((c) => c.path.endsWith('/avatar_url'));
    expect(avatars).toHaveLength(1);
    expect(avatars[0]!.body).toEqual({ avatar_url: expect.stringMatching(/^mxc:\/\/test\/up\d+$/) });
    expect(avatars[0]!.user).toMatch(/^@cx_snapchat_[0-9a-f]{12}:test$/);
    expect(sends(hs.calls).map((c) => [c.user?.startsWith('@cx_snapchat_') ? 'snap' : c.user, c.body.body])).toEqual([
      ['snap', 'sent you a Snap'], ['snap', 'ideš von?'], ['snap', 'o 6:30'], ['@cx_phone:test', 'Máš nové spomienky'], [expect.stringMatching(/^@cx_tiktok_/), 'haha'],
      [expect.stringMatching(/^@cx_phone_/), '2 min left'], [expect.stringMatching(/^@cx_phone_/), 'someone is live']]);
    // Not a PNG: no picture, the message still goes.
    expect((await host.phone('p1', [snap('s6', NOW - 1_000, { title: 'Ema', category: 'msg', avatar: Buffer.from('GIF89a').toString('base64') })])).posted).toBe(1);
    expect(hs.calls.filter((c) => c.path.endsWith('/avatar_url'))).toHaveLength(1);
    // The same person spelled otherwise writes as the same ghost into the same chat.
    expect((await host.phone('p1', [snap('s7', NOW - 500, { sender: 'JANA  Kováčová', text: 'halo' })])).posted).toBe(1);
    const jana = sends(hs.calls).filter((c) => c.body.body === 'ideš von?' || c.body.body === 'halo');
    expect(new Set(jana.map((c) => c.user)).size).toBe(1);
    expect(new Set(jana.map((c) => c.path.split('/rooms/')[1]?.split('/')[0])).size).toBe(1);
  });

  test('a switched-off SMS connector takes the item without posting it; empty texts are dropped', async () => {
    const { hs, host } = setup();
    host.setOn('sms', false);
    expect((await host.phone('p1', [sms('1', '0900123456', 'Ahoj'), { id: 'n', kind: 'notification', ts: NOW, app: 'a', text: '  ' }])).taken).toEqual(['1', 'n']);
    expect(sends(hs.calls)).toHaveLength(0);
  });

  test('old SMS come read, as old mail does', async () => {
    const { hs, host } = setup();
    await host.phone('p1', [sms('1', '0900123456', 'Včera', NOW - 2 * 86_400_000)]);
    expect(hs.calls.some((c) => c.path.includes('/receipt/m.read/'))).toBe(true);
  });

  test('a read receipt that failed is tried again, with the same message, counted once', async () => {
    const { hs, host } = setup();
    hs.fail.receipts = 1;
    let counted = 0;
    const old = sms('1', '0900123456', 'Včera', NOW - 2 * 86_400_000);
    await expect(host.phone('p1', [old], () => counted++)).rejects.toThrow();
    expect(counted).toBe(0);
    expect((await host.phone('p1', [old], () => counted++)).posted).toBe(1);
    const txns = sends(hs.calls).map((c) => c.path);
    expect(txns).toHaveLength(2);
    expect(txns[1]).toBe(txns[0]!); // the same transaction: the homeserver gives back the same event
    expect(hs.calls.filter((c) => c.path.includes('/receipt/m.read/'))).toHaveLength(2);
    expect(counted).toBe(1);
  });

  test('a read receipt the homeserver refuses (he left the room) holds up nothing after it', async () => {
    const { hs, host } = setup();
    Object.assign(hs.fail, { receipts: 1, status: 404 });
    const result = await host.phone('p1', [sms('1', '0900123456', 'Včera', NOW - 2 * 86_400_000), sms('2', '0900999888', 'Dnes', NOW - 60_000)]);
    expect(result).toEqual({ taken: ['1', '2'], posted: 2 });
  });

  test('a receipt the homeserver asks to wait with (429) is tried again', async () => {
    const { hs, host } = setup();
    Object.assign(hs.fail, { receipts: 1, status: 429 });
    const old = sms('1', '0900123456', 'Včera', NOW - 2 * 86_400_000);
    await expect(host.phone('p1', [old])).rejects.toThrow();
    expect((await host.phone('p1', [old])).posted).toBe(1);
  });

  test('an SMS Karchi sent is his own message in the chat, through his own account', async () => {
    const { hs, host } = setup();
    await host.phone('p1', [sms('1', '0900123456', 'Ahoj', NOW - 120_000, 'Mama'), { ...sms('2', '0900123456', 'Čau', NOW - 60_000, 'Mama'), out: true }]);
    expect(sends(hs.calls).map((c) => c.user)).toEqual([expect.stringMatching(/^@cx_sms_/), '@karchi:test']);
    expect(hs.calls.filter((c) => c.path === '/createRoom')).toHaveLength(1);
  });

  test('only what the phone sends is taken', () => {
    expect(items({ items: [{ id: '1', kind: 'sms', ts: 1, text: 'a', address: '1' }] })).toHaveLength(1);
    expect(items({ items: [{ id: '1', kind: 'call', ts: 1, text: 'a' }] })).toBeNull();
    expect(items({ items: [{ id: '1', kind: 'sms', ts: 'x', text: 'a' }] })).toBeNull();
    expect(items({ items: Array.from({ length: 501 }, (_, i) => ({ id: String(i), kind: 'sms', ts: 1, text: 'a' })) })).toBeNull();
    expect(items(null)).toBeNull();
    expect(items({ items: [{ id: 'x'.repeat(201), kind: 'notification', ts: 1, text: 'a' }] })).toBeNull();
  });
});

describe('outbox', () => {
  /** A host with a paired phone and the chats of one number and one app, each with a message in it. */
  async function chats() {
    const s = setup();
    const phones = new Phones(s.host.db, () => NOW);
    const dev = phones.claim(phones.code().code, 'Test')!.id;
    await s.host.phone(dev, [sms('1', '0900123456', 'Ahoj', NOW - 60_000, 'Mama'),
      { id: 'n:com.app:1:a', kind: 'notification', ts: NOW - 60_000, app: 'com.app', appName: 'App', title: 'Jano', text: 'Kedy?' }]);
    const room = (connector: string) => s.host.db.query<{ room: string }, [string]>('SELECT room FROM rooms WHERE connector = ?').get(connector)!.room;
    const event = s.host.db.query<{ event: string }, []>("SELECT event FROM posted WHERE key LIKE 'phone:n:%'").get()!.event;
    const say = (roomId: string, id: string, content: Record<string, unknown>, sender = '@karchi:test') =>
      s.host.outbox.take([{ type: 'm.room.message', event_id: id, room_id: roomId, sender, content }]);
    return { ...s, dev, smsRoom: room('sms'), appRoom: room('phone'), event, say };
  }
  // The reasons of the bridge-style notices Weft turns into „Neodoslané: …“.
  const notices = (calls: Call[]) => sends(calls).filter((c) => (c.body as { msgtype?: string }).msgtype === 'm.notice')
    .map((c) => (c.body as { body: string }).body.replace(/^\u26a0\ufe0f Your message (was not|may not have been) bridged: /, (_, how: string) => (how === 'was not' ? '' : '? ')));

  test('Karchi\'s SMS goes to the paired phone once, and its echo from the phone posts nothing', async () => {
    const { hs, host, dev, smsRoom, say } = await chats();
    await say(smsRoom, '$k1', { msgtype: 'm.text', body: 'Prídem o 5' });
    await say(smsRoom, '$k1', { msgtype: 'm.text', body: 'Prídem o 5' }); // the transaction again
    expect(await host.outbox.next(dev, [])).toEqual([{ id: '$k1', kind: 'sms', to: '+421900123456', text: 'Prídem o 5' }]);
    expect(await host.outbox.next('p2', [])).toEqual([]); // taken by p1
    expect(await host.outbox.next(dev, [{ id: '$k1', ok: true }])).toEqual([]);
    expect(hs.calls.some((c) => c.path.includes('/send/com.beeper.message_send_status/') && (c.body as { status?: string; 'm.relates_to'?: { event_id?: string } }).status === 'SUCCESS'
      && (c.body as { 'm.relates_to': { event_id: string } })['m.relates_to'].event_id === '$k1')).toBe(true); // Weft's ✓
    const before = sends(hs.calls).length;
    await host.phone(dev, [{ ...sms('9', '+421 900 123 456', 'Prídem o 5', NOW + 1000), out: true }]);
    expect(sends(hs.calls)).toHaveLength(before);
  });

  test('a message to an app\'s chat goes only as an answer to one of its messages', async () => {
    const { hs, host, dev, appRoom, event, say } = await chats();
    await say(appRoom, '$k1', { msgtype: 'm.text', body: 'Zajtra' });
    expect(notices(hs.calls)).toEqual(['Odpovedz na konkrétnu správu (Odpovedať), aby odišla správnemu človeku.']);
    await say(appRoom, '$k2', { msgtype: 'm.text', body: '> <@cx:test> Kedy?\n\nZajtra', 'm.relates_to': { 'm.in_reply_to': { event_id: event } } });
    expect(await host.outbox.next(dev, [])).toEqual([{ id: '$k2', kind: 'reply', to: 'n:com.app:1:a', text: 'Zajtra' }]);
  });

  test('in a person\'s Snapchat chat a message answers their newest notification without picking one', async () => {
    const s = await chats();
    await s.host.phone(s.dev, [
      { id: 'n:com.snapchat.android:1:a', kind: 'notification', ts: NOW - 50_000, app: 'com.snapchat.android', appName: 'Snapchat', sender: 'Jana', text: 'ahoj' },
      { id: 'n:com.snapchat.android:2:b', kind: 'notification', ts: NOW - 40_000, app: 'com.snapchat.android', appName: 'Snapchat', sender: 'Jana', text: 'ideš?' }]);
    const room = s.host.db.query<{ room: string }, []>("SELECT room FROM rooms WHERE connector = 'snapchat'").get()!.room;
    await s.say(room, '$k1', { msgtype: 'm.text', body: 'Idem' });
    expect(await s.host.outbox.next(s.dev, [])).toEqual([{ id: '$k1', kind: 'reply', to: 'n:com.snapchat.android:2:b', text: 'Idem' }]);
  });

  test('what the phone could not send is said under the message; files, edits and others\' messages never go', async () => {
    const { hs, host, dev, smsRoom, say } = await chats();
    await say(smsRoom, '$k1', { msgtype: 'm.text', body: 'Ahoj' });
    await host.outbox.next(dev, []);
    await host.outbox.next(dev, [{ id: '$k1', ok: false, error: 'Bez signálu' }]);
    await say(smsRoom, '$k2', { msgtype: 'm.image', body: 'a.png' });
    await say(smsRoom, '$k3', { msgtype: 'm.text', body: '* Ahoj', 'm.relates_to': { rel_type: 'm.replace', event_id: '$k1' } });
    await say(smsRoom, '$k4', { msgtype: 'm.text', body: 'cudzí' }, '@someone:test');
    await say(smsRoom, '$k5', { msgtype: 'm.text', body: 'z telefónu', 'sk.karchi.connect': { connector: 'sms' } });
    expect(notices(hs.calls)).toEqual(['Bez signálu', 'Cez telefón ide zatiaľ len text.', 'Úpravu do telefónu poslať nejde, platí pôvodná správa.']);
    expect(await host.outbox.next(dev, [])).toEqual([]);
  });

  test('a phone gets again what it took and did not report; nothing older than an hour goes', async () => {
    let now = NOW;
    const s = await chats();
    const dev = s.dev;
    const host = new Host({ ...s.host.opts, now: () => now });
    await s.say(s.smsRoom, '$k1', { msgtype: 'm.text', body: 'Ahoj' });
    expect(await host.outbox.next(dev, [])).toHaveLength(1);
    expect(await host.outbox.next(dev, [])).toHaveLength(1);
    await host.outbox.take([{ type: 'm.room.message', event_id: '$k2', room_id: s.smsRoom, sender: '@karchi:test', content: { msgtype: 'm.text', body: 'Neskoro' } }]);
    now += 2 * 3_600_000;
    await host.outbox.expire();
    expect(await host.outbox.next(dev, [])).toEqual([]);
    expect(notices(s.hs.calls).toSorted()).toEqual(['? Telefón nepovedal, či správa odišla. Pozri sa do neho.', 'Telefón sa hodinu neozval, správu som už neposlal.']);
  });

  test('a long poll never hands out at once what this phone took already (no busy loop)', async () => {
    const { host, dev, smsRoom, say } = await chats();
    await say(smsRoom, '$k1', { msgtype: 'm.text', body: 'Ahoj' });
    expect(await host.outbox.next(dev, [], 0.05)).toHaveLength(1);
    expect(await host.outbox.next(dev, [], 0.05)).toEqual([]);
    expect(await host.outbox.next(dev, [])).toHaveLength(1); // a plain request: it may report it
  });

  test('an answer goes only from the phone its notification came from, and only within its own chat', async () => {
    const s = await chats();
    const phones = new Phones(s.host.db, () => NOW);
    const other = phones.claim(phones.code().code, 'Druhý')!.id;
    await s.say(s.appRoom, '$k1', { msgtype: 'm.text', body: 'Áno', 'm.relates_to': { 'm.in_reply_to': { event_id: s.event } } });
    expect(await s.host.outbox.next(other, [])).toEqual([]);
    expect(await s.host.outbox.next(s.dev, [])).toHaveLength(1);
    await s.say(s.smsRoom, '$k2', { msgtype: 'm.text', body: 'Nie', 'm.relates_to': { 'm.in_reply_to': { event_id: s.event } } }); // an SMS chat: no answer needed
    expect((await s.host.outbox.next(s.dev, [])).map((x) => x.id)).toContain('$k2');
    const sms = s.host.db.query<{ event: string }, []>("SELECT event FROM posted WHERE key LIKE 'phone:sms:%'").get()!.event;
    await s.say(s.appRoom, '$k3', { msgtype: 'm.text', body: 'Hej', 'm.relates_to': { 'm.in_reply_to': { event_id: sms } } });
    expect(notices(s.hs.calls)).toEqual(['Odpovedz na konkrétnu správu (Odpovedať), aby odišla správnemu človeku.']);
  });

  test('a message delivered over an hour late never goes; his own „> “ lines stay', async () => {
    const { hs, host, dev, smsRoom } = await chats();
    await host.outbox.take([{ type: 'm.room.message', event_id: '$k1', room_id: smsRoom, sender: '@karchi:test', origin_server_ts: NOW - 2 * 3_600_000, content: { msgtype: 'm.text', body: 'Staré' } }]);
    await host.outbox.take([{ type: 'm.room.message', event_id: '$k2', room_id: smsRoom, sender: '@karchi:test', content: { msgtype: 'm.text', body: '> citát\nmoja veta' } }]);
    expect(await host.outbox.next(dev, [])).toEqual([{ id: '$k2', kind: 'sms', to: '+421900123456', text: '> citát\nmoja veta' }]);
    expect(notices(hs.calls)).toEqual(['Správa prišla k telefónu až po hodine, tak som ju už neposlal.']);
  });

  test('what Weft did not hear (the homeserver failed) is said again', async () => {
    const { hs, host, dev, smsRoom, say } = await chats();
    await say(smsRoom, '$k1', { msgtype: 'm.text', body: 'Ahoj' });
    await host.outbox.next(dev, []);
    hs.fail.sends = 1;
    await host.outbox.next(dev, [{ id: '$k1', ok: false, error: 'Bez signálu' }]);
    expect(notices(hs.calls)).toEqual(['Bez signálu']); // the call is recorded, but it failed
    await host.outbox.expire();
    expect(notices(hs.calls)).toEqual(['Bez signálu', 'Bez signálu']);
    await host.outbox.expire();
    expect(notices(hs.calls)).toHaveLength(2);
  });

  test('a waiting phone hears a new message at once', async () => {
    const { host, dev, smsRoom, say } = await chats();
    const waiting = host.outbox.next(dev, [], 30);
    await say(smsRoom, '$k1', { msgtype: 'm.text', body: 'Hneď' });
    expect(await waiting).toHaveLength(1);
  });

  test('what a phone took but never got is not handed out again after the hour', async () => {
    let now = NOW;
    const s = await chats();
    const host = new Host({ ...s.host.opts, now: () => now });
    await s.say(s.smsRoom, '$k1', { msgtype: 'm.text', body: 'Ahoj' });
    now += 59 * 60_000;
    expect(await host.outbox.next(s.dev, [], 0.01)).toHaveLength(1); // its answer is lost on the way
    now += 2 * 60_000;
    expect(await host.outbox.next(s.dev, [])).toEqual([]);
  });

  test('a phone with sending off only reports, and another phone gets what is free', async () => {
    const s = await chats();
    const phones = new Phones(s.host.db, () => NOW);
    const other = phones.claim(phones.code().code, 'Druhý')!.id;
    s.host.db.exec("UPDATE posted SET device = NULL"); // no phone known for the number
    await s.say(s.smsRoom, '$k1', { msgtype: 'm.text', body: 'Ahoj' });
    expect(await s.host.outbox.next(s.dev, [], 0, false)).toEqual([]);
    expect(await s.host.outbox.next(other, [])).toHaveLength(1);
  });

  test('a message posted before phones were told apart is answered only while one phone is paired', async () => {
    const s = await chats();
    s.host.db.exec("UPDATE posted SET device = NULL");
    const phones = new Phones(s.host.db, () => NOW);
    phones.claim(phones.code().code, 'Druhý');
    await s.say(s.appRoom, '$k1', { msgtype: 'm.text', body: 'Áno', 'm.relates_to': { 'm.in_reply_to': { event_id: s.event } } });
    expect(notices(s.hs.calls)).toEqual(['Nevedno, z ktorého telefónu táto správa prišla. Odpovedz na novšiu.']);
  });

  test('an SMS from another phone is never taken for the echo; a plain SMS keeps a first line like „> <3“', async () => {
    const s = await chats();
    const phones = new Phones(s.host.db, () => NOW);
    const other = phones.claim(phones.code().code, 'Druhý')!.id;
    await s.say(s.smsRoom, '$k1', { msgtype: 'm.text', body: '> <3\nVidíme sa' });
    expect(await s.host.outbox.next(s.dev, [])).toEqual([{ id: '$k1', kind: 'sms', to: '+421900123456', text: '> <3\nVidíme sa' }]);
    const before = sends(s.hs.calls).length;
    await s.host.phone(other, [{ ...sms('7', '0900123456', '> <3\nVidíme sa', NOW + 1000), out: true }]);
    expect(sends(s.hs.calls).length).toBe(before + 1); // the other phone's own SMS is posted
    await s.host.phone(s.dev, [{ ...sms('8', '0900123456', '> <3\nVidíme sa', NOW + 2000), out: true }]);
    expect(sends(s.hs.calls).length).toBe(before + 1); // this phone's is the echo
  });

  test('without a paired phone nothing waits', async () => {
    const { hs, host, smsRoom, say } = await chats();
    host.db.exec('DELETE FROM phones');
    await say(smsRoom, '$k1', { msgtype: 'm.text', body: 'Ahoj' });
    expect(notices(hs.calls)).toEqual(['Nemáš spárovaný telefón (Nastavenia → Účty → Telefón).']);
  });
});

describe('unsubscribe', () => {
  test('the way a sender offers, from its headers', () => {
    expect(offer('<https://news.example/u?a=1>, <mailto:u@news.example?subject=stop>', 'List-Unsubscribe=One-Click')).toEqual({ how: 'click', url: 'https://news.example/u?a=1' });
    // No one-click: a mailto comes before a page, its subject and body kept, empty ones filled.
    expect(offer('<https://news.example/u?a=1>, <mailto:u@news.example?subject=stop>', '')).toEqual({ how: 'mail', to: 'u@news.example', subject: 'stop', text: 'unsubscribe' });
    expect(offer('<mailto:u@news.example>', '')).toEqual({ how: 'mail', to: 'u@news.example', subject: 'unsubscribe', text: 'unsubscribe' });
    expect(offer('<https://news.example/\r\n u?a=1>', '')).toEqual({ how: 'web', url: 'https://news.example/u?a=1' }); // folded header
    // One-click needs https; plain http is only a page.
    expect(offer('<http://news.example/u>', 'List-Unsubscribe=One-Click')).toEqual({ how: 'web', url: 'http://news.example/u' });
    expect(offer('', '')).toEqual({ how: 'none' });
    expect(offer('<mailto:not an address>', '')).toEqual({ how: 'none' });
    // A URI that does not parse is skipped, never an error.
    expect(offer('<https://[bad>', 'List-Unsubscribe=One-Click')).toEqual({ how: 'none' });
    expect(offer('<https://[bad>, <mailto:u@news.example>', 'List-Unsubscribe=One-Click')).toEqual({ how: 'mail', to: 'u@news.example', subject: 'unsubscribe', text: 'unsubscribe' });
    expect(offer('<mailto:%E0%A4%A@news.example>, <https://news.example/p>', '')).toEqual({ how: 'web', url: 'https://news.example/p' });
    // Weft opens a page only with its address, so the answer carries it; a one-click address stays on the host.
    expect(offerAnswer({ how: 'web', url: 'https://mesto.example/odber' }, 'gmail')).toEqual({ how: 'web', site: 'mesto.example', net: 'gmail', url: 'https://mesto.example/odber' });
    expect(offerAnswer({ how: 'click', url: 'https://news.example/u' }, 'outlook')).toEqual({ how: 'click', site: 'news.example', net: 'outlook' });
    expect(offerAnswer({ how: 'mail', to: 'u@news.example', subject: 's', text: 't' }, 'gmail')).toEqual({ how: 'mail', site: 'news.example', net: 'gmail' });
    expect(addrOf('Týždenník <News@Kod.example>')).toBe('news@kod.example');
    // Nechcem and the older Zrušiť odber are one word: both go to Trash from when they were said (unsubscribed).
    expect([...unwanted({ 'a@x.example': { kind: 'unsub', since: 5, unsubAt: 3, how: 'click' }, 'b@x.example': { kind: 'want', since: 1, unsubAt: 1 }, 'c@x.example': { kind: 'unsub', since: 7 },
      'd@x.example': { kind: 'hide', since: 9, unsubAt: 2, how: 'mail' }, bad: { kind: 'hide', since: 1 } })])
      .toEqual([['a@x.example', { at: 3, since: 5, how: 'click' }], ['c@x.example', { at: 7, since: 7, how: '' }], ['d@x.example', { at: 9, since: 9, how: '' }]]);
  });

  test('a discussion list is told from a sender\'s own list, and its name kept', () => {
    // Google Groups, as the WCA's delegates list sends it (made-up ids).
    const gg = '<mailto:googlegroups-manage+123+unsubscribe@googlegroups.com>, <https://groups.google.com/a/club.example/group/delegates/subscribe>';
    expect(offer(gg, '')).toEqual({ how: 'mail', to: 'googlegroups-manage+123+unsubscribe@googlegroups.com', subject: 'unsubscribe', text: 'unsubscribe', group: 'delegates' });
    expect(groupOf(['mailto:zvaz+unsubscribe@googlegroups.com'])).toBe('skupina');
    expect(groupOf(['mailto:rodicia+unsubscribe@skola.example'])).toBe('skupina'); // Google Groups on an own domain
    expect(groupOf(['https://groups.google.com/g/klub-rodicov/'])).toBe('klub-rodicov');
    expect(groupOf(['mailto:debian-user-request@lists.example?subject=unsubscribe'])).toBe('debian-user');
    expect(groupOf(['https://lists.example/mailman/listinfo/zbor'])).toBe('zbor');
    expect(groupOf(['mailto:sympa@lists.example?subject=signoff%20zbor'])).toBe('skupina');
    // A newsletter's own addresses are no group.
    expect(groupOf(['mailto:unsubscribe@news.example', 'https://news.example/u?t=1'])).toBe('');
    expect(groupOf(['https://substack.com/redirect/unsubscribe?x=1', 'mailto:reader-123@substack.com'])).toBe('');
    expect(offer('<https://news.example/u>', 'List-Unsubscribe=One-Click')).toEqual({ how: 'click', url: 'https://news.example/u' });
    expect(offerAnswer(offer(gg, ''), 'gmail')).toEqual({ how: 'mail', site: 'googlegroups.com', net: 'gmail', group: 'delegates' });
  });

  /** A bridge with /unsubscribe/headers (`heads` by archive id), /send/<login> and /trash; every call remembered. */
  function unsubBridge(heads: Record<string, { unsubscribe: string; post: string }>) {
    const calls: { path: string; body: Record<string, unknown> }[] = [];
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        const path = new URL(req.url).pathname.replace('/_matrix/provision/v3', '');
        const body = (await req.json()) as Record<string, unknown>;
        calls.push({ path, body });
        if (path === '/unsubscribe/headers') {
          const h = heads[String(body.id)];
          return h ? Response.json({ login: 'ty@example.com', ...h }) : Response.json({ errcode: 'SK.KARCHI.NOT_FOUND', error: 'Gmail tento mail už nemá.' }, { status: 404 });
        }
        if (path.startsWith('/send/')) return Response.json({});
        const ids = (body.ids ?? []) as string[];
        return Response.json({ trashed: ids, missing: [] });
      },
    });
    servers.push(server);
    return { calls, url: `http://127.0.0.1:${server.port}/_matrix/provision/v3` };
  }
  const NEWS = 'Týždenník Kód <news@kod.example>';

  test('one click POSTs the header\'s address with RFC 8058\'s body; a refused one leaves the page for the browser', async () => {
    const { add, host } = setup();
    add(G(1), NEWS, 'Kód #410\n x', NOW - 9 * 86_400_000);
    add(G(2), NEWS, 'Kód #411\n x', NOW - 86_400_000);
    const bridge = unsubBridge({ [G(2)]: { unsubscribe: '<mailto:u@kod.example>, <https://kod.example/u?t=1>', post: 'List-Unsubscribe=One-Click' } });
    const posts: { url: string; body: string; headers?: Record<string, string> }[] = [];
    let status = 200;
    const h = new Host({ ...host.opts, bridges: { gmail: bridge.url, outlook: bridge.url }, post: async (url, body, o) => { posts.push({ url, body, headers: o?.headers }); return { status, headers: {}, body: Buffer.from('') }; } });
    expect(await h.unsubOffer('news@kod.example')).toEqual({ offer: { how: 'click', url: 'https://kod.example/u?t=1' }, net: 'gmail', login: 'ty@example.com' });
    expect(bridge.calls).toEqual([{ path: '/unsubscribe/headers', body: { id: G(2) } }]); // the newest mail
    expect(posts).toHaveLength(0); // asking sends nothing
    expect(await h.unsubscribe('news@kod.example')).toEqual({ how: 'click', sent: true, site: 'kod.example' });
    expect(posts).toEqual([{ url: 'https://kod.example/u?t=1', body: 'List-Unsubscribe=One-Click', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Weft' } }]);
    // A redirect (against RFC 8058, as Substack does to its „unsubscribed“ page) is taken too; an error is not.
    status = 302;
    h.db.query('DELETE FROM optout').run(); // as if never sent: a sent one is never sent again
    expect(await h.unsubscribe('news@kod.example')).toMatchObject({ how: 'click', sent: true });
    status = 500;
    h.db.query('DELETE FROM optout').run();
    expect(await h.unsubscribe('news@kod.example')).toMatchObject({ how: 'web', sent: false, url: 'https://kod.example/u?t=1' });
    expect(bridge.calls.some((c) => c.path.startsWith('/send/') || c.path === '/trash')).toBe(false);
  });

  test('a newest mail the mailbox no longer has (404) or one without the header gives way to an older one', async () => {
    const { add, host, archive } = setup();
    for (let i = 1; i <= 7; i++) add(G(i), NEWS, `Kód #${i}\n x`, NOW - (10 - i) * 86_400_000);
    // G(7) deleted in Gmail, G(6) without the header, G(5) has it; G(4) is gone in the archive's eyes too.
    const bridge = unsubBridge({ [G(6)]: { unsubscribe: '', post: '' }, [G(5)]: { unsubscribe: '<https://kod.example/u>', post: '' } });
    const h = new Host({ ...host.opts, bridges: { gmail: bridge.url, outlook: bridge.url } });
    expect(await h.unsubOffer('news@kod.example')).toEqual({ offer: { how: 'web', url: 'https://kod.example/u' }, net: 'gmail', login: 'ty@example.com' });
    expect(bridge.calls.map((c) => c.body.id)).toEqual([G(7), G(6), G(5)]);
    // Every one of the newest five gone from the mailbox: said so, never „they offer none“.
    const empty = unsubBridge({});
    const e = new Host({ ...host.opts, bridges: { gmail: empty.url, outlook: empty.url } });
    expect(await e.unsubOffer('news@kod.example')).toEqual({ error: 'Ich maily už v schránke nie sú, takže sa nedá zistiť, ako sa odhlásiť.' });
    expect(empty.calls).toHaveLength(5);
    // What the bridges found gone is not asked about at all.
    archive.exec(`CREATE TABLE mail_gone (id TEXT PRIMARY KEY, at INTEGER NOT NULL); INSERT INTO mail_gone VALUES ('${G(7)}', 1), ('${G(6)}', 1)`);
    bridge.calls.length = 0;
    expect(await h.unsubOffer('news@kod.example')).toMatchObject({ offer: { how: 'web' } });
    expect(bridge.calls.map((c) => c.body.id)).toEqual([G(5)]);
    // Every mail of theirs gone: said so without asking the bridge.
    archive.exec(`INSERT OR IGNORE INTO mail_gone SELECT id, 1 FROM messages WHERE id LIKE 'gmail:%'`);
    bridge.calls.length = 0;
    expect(await h.unsubOffer('news@kod.example')).toEqual({ error: 'Ich maily už v schránke nie sú, takže sa nedá zistiť, ako sa odhlásiť.' });
    expect(bridge.calls).toHaveLength(0);
  });

  test('the real POST never reaches this machine', async () => {
    const { add, host } = setup();
    add(G(1), NEWS, 'Kód #411\n x');
    const bridge = unsubBridge({ [G(1)]: { unsubscribe: '<https://127.0.0.1:9/u>', post: 'List-Unsubscribe=One-Click' } });
    const h = new Host({ ...host.opts, bridges: { gmail: bridge.url, outlook: bridge.url } });
    expect(await h.unsubscribe('news@kod.example')).toMatchObject({ how: 'web', sent: false });
  });

  test('a mailto goes as a mail from the same account through the bridge; a page only comes back; none sends nothing', async () => {
    const { add, host } = setup();
    add(G(1), NEWS, 'Kód #411\n x');
    add(G(2), 'Kino <program@kino.example>', 'Program\n x');
    add(G(3), 'Ján <jan@example.com>', 'Ahoj\n x');
    const bridge = unsubBridge({
      [G(1)]: { unsubscribe: '<mailto:u@kod.example?subject=Odhl%C3%A1si%C5%A5>', post: '' },
      [G(2)]: { unsubscribe: '<https://kino.example/odber>', post: '' },
      [G(3)]: { unsubscribe: '', post: '' },
    });
    const posts: string[] = [];
    const h = new Host({ ...host.opts, bridges: { gmail: bridge.url, outlook: bridge.url }, post: async (url) => { posts.push(url); return { status: 200, headers: {}, body: Buffer.from('') }; } });
    expect(await h.unsubscribe('news@kod.example')).toEqual({ how: 'mail', sent: true, site: 'kod.example' });
    expect(bridge.calls.at(-1)).toEqual({ path: '/send/ty%40example.com', body: { to: 'u@kod.example', subject: 'Odhlásiť', text: 'unsubscribe' } });
    expect(await h.unsubscribe('program@kino.example')).toEqual({ how: 'web', sent: false, url: 'https://kino.example/odber', site: 'kino.example' });
    expect(await h.unsubscribe('jan@example.com')).toEqual({ how: 'none', sent: false, site: '' });
    expect(await h.unsubscribe('nikto@example.com')).toMatchObject({ how: 'none', sent: false, error: expect.any(String) });
    expect(posts).toHaveLength(0);
    expect(bridge.calls.filter((c) => c.path.startsWith('/send/'))).toHaveLength(1);
  });

  test('what an unsubscribed sender sends after it goes to Trash whole; before it, others\' and Chcem\'s stay', async () => {
    const at = NOW - 3 * 86_400_000;
    const rules: Record<string, unknown> = { 'news@kod.example': { kind: 'unsub', since: at, unsubAt: at, how: 'click' }, 'program@kino.example': { kind: 'want', since: NOW, unsubAt: at } };
    const { add, host, archive } = setup(rules);
    add(G(1), NEWS, 'Kód #410\n x', at - 1000); // before
    add(G(2), NEWS, 'Kód #411\n x', at + 1000);
    add(G(3), NEWS, 'Kód #412\n x', at + 2000);
    add(G(4), 'Kino <program@kino.example>', 'Program\n x', at + 1000); // wanted again: stays
    add(G(5), 'Iný <news@kod.example.other>', 'x\n x', at + 1000); // another address that contains it
    archive.query("INSERT INTO message_media VALUES (?, 0, 'image')").run(G(3)); // a newsletter's picture goes along
    const bridge = unsubBridge({});
    const h = new Host({ ...host.opts, bridges: { gmail: bridge.url, outlook: bridge.url } });
    expect(await h.unsubRound()).toBe(2);
    expect(await h.unsubRound()).toBe(0); // each once
    expect(await h.emptyTrash()).toBe(2);
    expect(bridge.calls.filter((c) => c.path === '/trash').map((c) => c.body.ids)).toEqual([[G(2), G(3)]]);
    expect(h.unsubStatus()).toEqual({ 'news@kod.example': 2 });
    // Chcem over it: what has not gone yet stays.
    add(G(6), NEWS, 'Kód #413\n x', NOW);
    await h.unsubRound();
    rules['news@kod.example'] = { kind: 'want', since: NOW, unsubAt: at };
    await h.unsubRound();
    expect(await h.emptyTrash()).toBe(0);
  });

  test('Nechcem unsubscribes by itself after a grace; Chcem in it sends nothing; a group or a page is only noted', async () => {
    const said = NOW - OPTOUT_GRACE - 1000;
    const rules: Record<string, unknown> = {
      'news@kod.example': { kind: 'hide', since: said },
      'jana@club.example': { kind: 'hide', since: said }, // writes through a discussion list
      'program@kino.example': { kind: 'hide', since: said },
      'tip@kino.example': { kind: 'hide', since: NOW - 1000 }, // just now: waits
      'oops@kod.example': { kind: 'want', since: NOW }, // N then C: nothing
      'old@kod.example': { kind: 'unsub', since: said, unsubAt: said, how: 'click' }, // the older window did it
      'ziadny@example.com': { kind: 'hide', since: said },
    };
    const { add, host } = setup(rules);
    add(G(1), NEWS, 'Kód #411\n x');
    add(G(2), 'Jana <jana@club.example>', 'Stretnutie\n x');
    add(G(3), 'Kino <program@kino.example>', 'Program\n x');
    add(G(4), 'Kino <tip@kino.example>', 'Tip\n x');
    add(G(5), 'Oops <oops@kod.example>', 'x\n x');
    add(G(6), 'Starý <old@kod.example>', 'x\n x');
    add(G(7), 'Nikto <ziadny@example.com>', 'x\n x');
    const one = { unsubscribe: '<https://kod.example/u>', post: 'List-Unsubscribe=One-Click' };
    const bridge = unsubBridge({
      [G(1)]: one, [G(5)]: one, [G(6)]: one, [G(4)]: one,
      [G(2)]: { unsubscribe: '<mailto:googlegroups-manage+1+unsubscribe@googlegroups.com>, <https://groups.google.com/a/club.example/group/delegates/subscribe>', post: '' },
      [G(3)]: { unsubscribe: '<https://kino.example/odber>', post: '' },
      [G(7)]: { unsubscribe: '', post: '' },
    });
    const posts: string[] = [];
    const h = new Host({ ...host.opts, bridges: { gmail: bridge.url, outlook: bridge.url }, post: async (url) => { posts.push(url); return { status: 200, headers: {}, body: Buffer.from('') }; } });
    expect(await h.optoutRound()).toBe(4);
    expect(posts).toEqual(['https://kod.example/u']); // only news@: not the group, the page, the one just said, Chcem nor the old one
    expect(bridge.calls.filter((c) => c.path.startsWith('/send/'))).toHaveLength(0); // the group's mailto stays unsent
    const st = h.optoutStatus();
    expect(Object.fromEntries(Object.entries(st).map(([a, o]) => [a, [o.state, o.how, o.group]]))).toEqual({
      'news@kod.example': ['sent', 'click', ''], 'jana@club.example': ['group', 'mail', 'delegates'], 'program@kino.example': ['web', 'web', ''],
      'old@kod.example': ['sent', 'click', ''], 'ziadny@example.com': ['none', 'none', ''],
    });
    expect(st['program@kino.example']!.url).toBe('https://kino.example/odber');
    // Each once: the next round sends nothing again.
    expect(await h.optoutRound()).toBe(0);
    expect(posts).toHaveLength(1);
    // Karchi leaves the group himself: the mailto goes from his account and it is noted as sent.
    expect(await h.unsubscribe('jana@club.example')).toMatchObject({ how: 'mail', sent: true, group: 'delegates' });
    expect(h.optoutStatus()['jana@club.example']!.state).toBe('sent');
    // A Nechcem's mail after the word goes to Trash like an unsubscribed one's.
    add(G(8), NEWS, 'Kód #412\n x', NOW);
    expect(await h.unsubRound()).toBeGreaterThanOrEqual(1);
  });

  test('a failed unsubscribe is tried again later, at most three times; a first round takes five senders', async () => {
    const said = NOW - OPTOUT_GRACE - 1000;
    const rules: Record<string, unknown> = {};
    const { add, host } = setup(rules);
    const heads: Record<string, { unsubscribe: string; post: string }> = {};
    for (let i = 1; i <= 7; i++) {
      rules[`n${i}@kod.example`] = { kind: 'hide', since: said };
      add(G(i), `N${i} <n${i}@kod.example>`, 'x\n x');
      heads[G(i)] = { unsubscribe: '<mailto:u@kod.example>', post: '' };
    }
    let now = NOW;
    const bridge = unsubBridge(heads);
    const h = new Host({ ...host.opts, now: () => now, bridges: { gmail: bridge.url, outlook: 'http://127.0.0.1:9/_matrix/provision/v3' } });
    expect(await h.optoutRound()).toBe(5);
    expect(await h.optoutRound()).toBe(2);
    expect(Object.values(h.optoutStatus()).every((o) => o.state === 'sent')).toBe(true);
    // The account's bridge away: failed, again only 10 minutes later, given up after three.
    rules['x@kod.example'] = { kind: 'hide', since: said };
    const away = new Host({ ...host.opts, now: () => now, bridges: { gmail: 'http://127.0.0.1:9/_matrix/provision/v3', outlook: 'http://127.0.0.1:9/_matrix/provision/v3' } });
    add(G(9), 'X <x@kod.example>', 'x\n x');
    expect(await away.optoutRound()).toBe(1);
    expect(away.optoutStatus()['x@kod.example']).toMatchObject({ state: 'failed', tries: 1 });
    expect(await away.optoutRound()).toBe(0);
    now += 11 * 60_000;
    expect(await away.optoutRound()).toBe(1);
    now += 21 * 60_000;
    expect(await away.optoutRound()).toBe(1);
    now += 60 * 60_000;
    expect(await away.optoutRound()).toBe(0);
    expect(away.optoutStatus()['x@kod.example']).toMatchObject({ state: 'failed', tries: 3 });
  });

  test('a slow round judges the grace when it read the rules; nothing goes twice, also across a restart', async () => {
    const rules: Record<string, unknown> = {};
    const { add, host } = setup(rules);
    add(G(1), NEWS, 'x\n x');
    add(G(2), 'Kino <program@kino.example>', 'x\n x');
    const one = { unsubscribe: '<https://kod.example/u>', post: 'List-Unsubscribe=One-Click' };
    const bridge = unsubBridge({ [G(1)]: one, [G(2)]: one });
    let now = NOW;
    const posts: string[] = [];
    let slow = 0;
    const h = new Host({ ...host.opts, now: () => now, bridges: { gmail: bridge.url, outlook: bridge.url }, post: async (url) => {
      posts.push(url);
      now += slow; // the page takes long: the clock passes the other word's grace meanwhile
      return { status: 200, headers: {}, body: Buffer.from('') };
    } });
    // news@ said long ago, program@ 1 s short of the grace when the round reads the rules; news@'s page takes 5 s.
    rules['news@kod.example'] = { kind: 'hide', since: NOW - OPTOUT_GRACE - 60_000 };
    rules['program@kino.example'] = { kind: 'hide', since: NOW - OPTOUT_GRACE + 1000 };
    slow = 5000;
    expect(await h.optoutRound()).toBe(1);
    expect(posts).toHaveLength(1); // program@ waits for a round that read rules after its grace
    // Karchi pressed Chcem within the grace: the next round reads it and sends nothing.
    rules['program@kino.example'] = { kind: 'want', since: now };
    expect(await h.optoutRound()).toBe(0);
    expect(posts).toHaveLength(1);
    // Pressed twice at once (two windows): one request.
    rules['program@kino.example'] = { kind: 'hide', since: now };
    slow = 0;
    const both = await Promise.all([h.unsubscribe('program@kino.example'), h.unsubscribe('program@kino.example')]);
    expect(both.filter((d) => d.sent)).toHaveLength(1);
    expect(posts).toHaveLength(2);
    // Already sent: asked again, nothing leaves.
    expect(await h.unsubscribe('program@kino.example')).toMatchObject({ sent: true });
    expect(posts).toHaveLength(2);
    // Stopped while a request was on its way (its row says going): never sent again, given up once stuck.
    h.db.query("UPDATE optout SET state = 'going', at = ? WHERE addr = 'news@kod.example'").run(now);
    const again = new Host({ ...h.opts });
    expect(await again.unsubscribe('news@kod.example')).toMatchObject({ sent: false });
    now += OPTOUT_STUCK + 1000;
    expect(await again.optoutRound()).toBe(0);
    expect(again.optoutStatus()['news@kod.example']).toMatchObject({ state: 'failed', tries: 3 });
    expect(posts).toHaveLength(2);
  });

  test('Trash waits until unsubscribing was tried; a sender whose mail was gone is tried again when a new one comes', async () => {
    const said = NOW - OPTOUT_GRACE - 60_000;
    const rules: Record<string, unknown> = { 'news@kod.example': { kind: 'hide', since: said } };
    const { add, host, archive } = setup(rules);
    add(G(1), NEWS, 'Kód #411\n x', said + 1000); // after the word: for Trash, and the only mail to read headers from
    const heads: Record<string, { unsubscribe: string; post: string }> = {};
    const bridge = unsubBridge(heads);
    let now = NOW;
    const posts: string[] = [];
    const h = new Host({ ...host.opts, now: () => now, bridges: { gmail: bridge.url, outlook: bridge.url }, post: async (url) => { posts.push(url); return { status: 200, headers: {}, body: Buffer.from('') }; } });
    // Not tried yet: its mail is not queued for Trash.
    expect(await h.unsubRound()).toBe(0);
    // Tried while the mailbox no longer had it (the bridge answers 404): nothing to read; then Trash may take it.
    expect(await h.optoutRound()).toBe(1);
    expect(h.optoutStatus()['news@kod.example']).toMatchObject({ state: 'none', error: 'Ich maily už v schránke nie sú, takže sa nedá zistiť, ako sa odhlásiť.' });
    expect(await h.unsubRound()).toBe(1);
    expect(await h.optoutRound()).toBe(0); // nothing new: not asked again
    // A new mail comes: tried again from it, before Trash takes it.
    now += 3_600_000;
    add(G(2), NEWS, 'Kód #412\n x', now);
    heads[G(2)] = { unsubscribe: '<https://kod.example/u>', post: 'List-Unsubscribe=One-Click' };
    expect(await h.unsubRound()).toBe(0);
    expect(await h.optoutRound()).toBe(1);
    expect(posts).toEqual(['https://kod.example/u']);
    expect(h.optoutStatus()['news@kod.example']!.state).toBe('sent');
    expect(await h.unsubRound()).toBe(1);
    void archive;
  });
});

describe('mail that cleans itself', () => {
  const NEWS = 'Týždenník Kód <news@kod.example>';
  const said = NOW - OPTOUT_GRACE - 1000;
  /** A bridge that takes /trash and /forward (answering `status`) and remembers what it was asked. */
  function bridge() {
    const calls: { path: string; body: Record<string, unknown> }[] = [];
    const answer = { forward: 200, unsubscribe: '', post: '' };
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        const path = new URL(req.url).pathname.replace('/_matrix/provision/v3', '');
        const body = (await req.json()) as Record<string, unknown>;
        calls.push({ path, body });
        if (path === '/unsubscribe/headers') return Response.json({ login: 'ty@example.com', unsubscribe: answer.unsubscribe, post: answer.post });
        if (path === '/forward') return Response.json(answer.forward === 200 ? {} : { errcode: answer.forward === 504 ? 'SK.KARCHI.MAYBE_SENT' : 'SK.KARCHI.UNREACHABLE', error: 'Gmail teraz neodpovedá.' }, { status: answer.forward });
        return Response.json({ trashed: body.ids ?? [], missing: [] });
      },
    });
    servers.push(server);
    const url = `http://127.0.0.1:${server.port}/_matrix/provision/v3`;
    return { calls, answer, trashed: () => calls.filter((c) => c.path === '/trash').flatMap((c) => c.body.ids as string[]), forwarded: () => calls.filter((c) => c.path === '/forward').map((c) => c.body), url };
  }

  test('only a mail that carried a sign-in token is one', () => {
    for (const m of ['482913 is your verification code\nEnter 482913 to continue.', '[GitHub] Please verify your device\nVerification code: 482913', 'Váš jednorazový kód\nVáš jednorazový kód je: 482913',
      'Overovací kód Príklad\nTvoj overovací kód je 482913.', 'Your secure link to Claude is here\nSign in']) expect([m, isToken(m)]).toEqual([m, true]);
    for (const m of ['Zásielka je pripravená na vyzdvihnutie\nKód pre otvorenie schránky: 482913', 'eSIM aktivačný kód\nKód: 482913', 'Nastavenie PIN na platobnej karte\nTvoj PIN je 4829', 'Verify your ID\nCode 482913',
      'Invitation: Office hours\nPasscode: 482913', 'FW: [GitHub] Please verify your device\nVerification code: 482913', 'Faktúra 482913\nKód 482913', 'Please verify your e-mail\nClick the button.', 'Ahoj\nkód od brány je 4829']) expect([m, isToken(m)]).toEqual([m, false]);
    expect(isToken('482913 is your verification code\nEnter 482913 to continue.', true)).toBe(false); // with a file
  });

  test('a code\'s mail goes to Trash an hour after it came, an old one at once; switched off, none', async () => {
    const { add, host } = setup();
    const b = bridge();
    const h = new Host({ ...host.opts, bridges: { gmail: b.url, outlook: b.url } });
    const code = '482913 is your verification code\nEnter 482913 to continue.';
    add(G(1), 'Príklad <no-reply@ucet.example>', code, NOW - 9 * 86_400_000);
    add(G(2), 'Príklad <no-reply@ucet.example>', code, NOW - 60_000);
    add(G(3), 'Packeta <info@packeta.example>', 'Zásielka je pripravená na vyzdvihnutie\nKód pre otvorenie schránky: 482913', NOW - 9 * 86_400_000);
    expect(await h.tokenRound({ tokens: false })).toBe(0);
    expect(await h.tokenRound({})).toBe(2);
    expect(await h.tokenRound({})).toBe(0);
    await h.emptyTrash();
    expect(b.trashed()).toEqual([G(1)]);
    const later = new Host({ ...h.opts, now: () => NOW + TOKEN_KEEP });
    await later.emptyTrash();
    expect(b.trashed()).toEqual([G(1), G(2)]);
    expect(later.tokenStatus()).toBe(2);
  });

  test('Nechcem takes the sender\'s old mail to Trash too, but no file, no invoice and nobody of a discussion list', async () => {
    const rules: Record<string, unknown> = { 'news@kod.example': { kind: 'hide', since: said } };
    const { add, host, archive } = setup(rules);
    const old = NOW - 90 * 86_400_000;
    add(G(1), NEWS, 'Kód #1\n x', old);
    add(G(2), NEWS, 'Kód #2 s prílohou\n x', old + 1);
    add(G(3), NEWS, 'Faktúra za predplatné\n x', old + 2);
    add(G(4), 'Iný <news@kod.example.other>', 'x\n x', old);
    add(G(5), NEWS, 'Kód #5\n x', NOW);
    archive.query("INSERT INTO message_media VALUES (?, 0, 'file')").run(G(2));
    const b = bridge();
    const h = new Host({ ...host.opts, bridges: { gmail: b.url, outlook: b.url } });
    expect(await h.unsubRound()).toBe(0); // never before unsubscribing was tried
    await h.optoutRound();
    expect(await h.unsubRound()).toBe(2);
    expect(await h.unsubRound()).toBe(0);
    await h.emptyTrash();
    expect(b.trashed()).toEqual([G(1), G(5)]);
    // Someone of a discussion list: only what comes after the word.
    rules['jana@club.example'] = { kind: 'hide', since: said };
    b.answer.unsubscribe = '<mailto:delegates+unsubscribe@googlegroups.com>';
    add(G(6), 'Jana <jana@club.example>', 'Stretnutie\n x', old);
    add(G(7), 'Jana <jana@club.example>', 'Stretnutie\n x', NOW);
    await h.optoutRound();
    expect(h.optoutStatus()['jana@club.example']!.state).toBe('group');
    expect(await h.unsubRound()).toBe(1);
  });

  test('a forwarding rule reads its form as the host does', () => {
    expect(readForward(' Skola@Example.com ', ' faktúra ', 'mama@example.com; otec@example.com', 5)).toEqual({ from: 'skola@example.com', words: 'faktúra', to: ['mama@example.com', 'otec@example.com'], since: 5 });
    expect([readForward('skola', '', 'a@b.sk', 1), readForward('@b.sk', '', 'mama', 1), readForward('@b.sk', '', '', 1), readForward('@b.sk', '', 'a@b.sk', 1)]).toEqual(['from', 'to', 'to', 'same']);
    const r = { from: '@skola.example', words: 'faktúra', to: ['a@b.sk'], since: 1 };
    expect([forwardFits(r, 'x@skola.example', 'FAKTURA za obedy'), forwardFits(r, 'x@skola.example', 'Obedy'), forwardFits(r, 'x@ina.example', 'Faktúra')]).toEqual([true, false, false]);
  });

  test('forwards each new mail of a rule once; no code, no old mail, nothing of his own accounts', async () => {
    const { add, host, archive } = setup();
    const b = bridge();
    let now = NOW;
    const h = new Host({ ...host.opts, now: () => now, bridges: { gmail: b.url, outlook: b.url } });
    archive.exec("UPDATE chats SET title = 'ja@skola.example · t' WHERE id = 'gmail:a:2'");
    const rules = { r1: { from: '@skola.example', words: '', to: ['mama@example.com'], since: NOW - 1000 }, off: { from: '@skola.example', words: '', to: ['x@example.com'], since: 1, off: true } };
    add(G(1), 'Škola <info@skola.example>', 'Staré\n x', NOW - 5000);
    add(G(2), 'Škola <info@skola.example>', 'Obedy\n x', NOW - 500);
    add(G(3), 'Škola <info@skola.example>', '482913 is your verification code\nEnter 482913 to continue.', NOW - 400);
    add(G(4), 'Ja <ja@skola.example>', 'Od seba\n x', NOW - 300);
    expect(await h.forwardRound(rules)).toBe(1);
    expect(await h.forwardRound(rules)).toBe(0);
    expect(b.forwarded()).toEqual([{ id: G(2), to: 'mama@example.com' }]);
    expect(h.forwardStatus()).toEqual({ r1: { sent: 1, last: NOW, error: '' } });
    // The bridge could not: tried again ten minutes later, not sooner.
    b.answer.forward = 502;
    add(G(5), 'Škola <info@skola.example>', 'Výlet\n x', NOW - 200);
    expect(await h.forwardRound(rules)).toBe(0);
    expect(h.forwardStatus().r1!.error).toBe('Gmail teraz neodpovedá.');
    b.answer.forward = 200;
    expect(await h.forwardRound(rules)).toBe(0);
    now += 10 * 60_000;
    expect(await h.forwardRound(rules)).toBe(1);
    expect(h.forwardStatus().r1).toEqual({ sent: 2, last: now, error: '' });
    // One on its way when the host stopped may have gone: never again.
    h.db.query("UPDATE forwarded SET state = 'going' WHERE mail = ?").run(G(5));
    expect(await h.forwardRound(rules)).toBe(0);
    expect(b.forwarded()).toHaveLength(3);
    // Handed over and never answered: it may have gone, so it is not sent again either.
    b.answer.forward = 504;
    add(G(6), 'Škola <info@skola.example>', 'Plavecký kurz\n x', NOW - 100);
    expect(await h.forwardRound(rules)).toBe(0);
    b.answer.forward = 200;
    now += 60 * 60_000;
    expect(await h.forwardRound(rules)).toBe(0);
    expect(b.forwarded()).toHaveLength(4);
  });
});
