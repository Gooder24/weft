// YC Co-Founder Matching's mails: one chat per person (their messages, the match, their invitation and profile), the
// rest (weekly picks, reminders, the profile's approval) in one chat „Co-Founder Matching“. Its message mails carry
// the person's messages whole, each with its time, and under „Past messages“ the conversation before them, Karchi's own
// replies too („… - You, September 30, 2026“): those come into the chat as his, once the person writes again after
// them. The mails' links log in by themselves (`sus_t`): none of them goes into a chat.
import type { Connector, Item, Mail } from '../types.ts';
import { between } from '../mail.ts';

const DAY = 86_400_000;
const LINK = 'https://www.startupschool.org/cofounder-matching/inbox';
/** Where the mail's own text ends: its footer, or the profile it shows below a message. */
const FOOT = /\s*(?:P\.S\. For your convenience|Y Combinator Logo|Email Preferences|Spam, a sales pitch|View conversation|For your convenience|Report this message|Past messages)|$/;
/** A message's time as the mail prints it after the message: „4:18 PM on December 7, 2026“. */
const TIME = /(\d{1,2}:\d{2}\s?[AP]M on [A-Z][a-z]+ \d{1,2}, \d{4})/;
const LINKS = /\s*\(\s*https?:\/\/[^)\s]*\s*\)/g; // „Nicolas's profile ( https://…?sus_t=… )“

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const clean = (s: string) => s.replace(LINKS, '').replace(/\s+/g, ' ').trim();

/** A person's chat; `name` as the subject spells it (the site's full name). */
const person = (name: string, item: Omit<Item, 'thread' | 'title'>): Item => ({ thread: `person:${name.toLowerCase()}`, title: name, ...item });

/** The person's messages in a message mail: each text is followed by its time. */
function messages(text: string) {
  const body = between(text, /\bsays,\s*/, FOOT);
  const parts = body.split(TIME);
  const out: { text: string; time: string }[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const said = clean(parts[i] ?? '');
    if (said) out.push({ text: said, time: parts[i + 1] ?? '' });
  }
  return out;
}

/** Karchi's own replies among the mail's „Past messages“ (newest first): each text is followed by „ - You, <date>“. */
function replies(text: string) {
  const past = between(text, /Past messages\s*/, /\s*(?:P\.S\. For your convenience|Y Combinator Logo)|$/);
  const parts = past.split(/\s*-\s*(You|[^,.!?]{1,40}), ([A-Z][a-z]+ \d{1,2}, \d{4})\s*/);
  const out: { text: string; date: string }[] = [];
  for (let i = 0; i + 2 < parts.length; i += 3) {
    const said = clean(parts[i] ?? '');
    if (parts[i + 1] === 'You' && said) out.push({ text: said, date: parts[i + 2]! });
  }
  return out.reverse(); // oldest first, as the chat reads
}

/** The profile the site shows under a match or an invitation: after the person's name, until the footer. */
function profile(text: string, name: string, after: RegExp) {
  const rest = between(text, after, FOOT);
  const at = rest.search(new RegExp(escape(name), 'i'));
  return at < 0 ? '' : clean(rest.slice(at + name.length));
}

export function parse(m: Mail): Item[] {
  const s = m.subject.replace(/\s+/g, ' ').trim();
  let x: RegExpMatchArray | null;
  if ((x = s.match(/^(?:New message|\d+ new messages) from (.+?)!?$/i))) {
    const name = x[1]!;
    // A later mail repeats what an earlier one had: the same person, time (or day) and text post once. His replies
    // come before the person's new messages, which answer them.
    return [
      ...replies(m.text).map((r) => person(name, { mine: true, text: r.text, once: `mine:${name}:${r.date}:${r.text.slice(0, 200)}` })),
      ...messages(m.text).map((msg) => person(name, { from: name, text: msg.text, once: `msg:${name}:${msg.time}:${msg.text.slice(0, 200)}` })),
    ];
  }
  if ((x = s.match(/^You matched with (.+?)!?$/i))) {
    const name = x[1]!;
    const about = profile(m.text, name, /is shown below:\s*/);
    return [person(name, { text: `Ste spojení, žiadosť o spojenie je prijatá.${about ? ` Profil: ${clip(about, 700)}` : ''}`, once: `match:${name}` })];
  }
  const invite = s.match(/^(.+?) wants to match with you on co-founder matching!?$/i);
  const waiting = s.match(/^(.+?)'s co-founder matching invite is still waiting for your response$/i);
  if ((x = invite ?? waiting)) {
    const name = x[1]!;
    // The invitation's own words end where the profile below it starts, with the person's name.
    const said = clean(between(m.text, /\bsays,\s*/, new RegExp(`${escape(name)}|${FOOT.source}`, 'i')));
    const about = profile(m.text, name, /\bsays,\s*/);
    return [
      person(name, invite
        ? { text: `Chce sa s tebou spojiť. Prijmeš alebo odmietneš na stránke.${about ? ` Profil: ${clip(about, 700)}` : ''}`, once: `invite:${name}` }
        : { text: 'Pozvánka stále čaká na tvoju odpoveď.', once: `wait:${name}` }),
      ...(said ? [person(name, { from: name, text: said, once: `invite-msg:${name}` })] : []),
    ];
  }
  const general = (text: string, once?: string): Item[] => [{ thread: 'cofounder', title: 'Co-Founder Matching', text, ...(once ? { once } : {}) }];
  if ((x = s.match(/^Don't forget to message (.+?)!?$/i))) return general(`Pripomienka: napíš ${x[1]}, ste spojení.`);
  if (/^Top co-founder profile picks/i.test(s)) return general('Nové odporúčané profily na tento týždeň.', `picks:${Math.floor(m.ts / (7 * DAY))}`);
  if ((x = s.match(/^(.+?) just joined co-founder matching/i))) return general(`Nový človek: ${x[1]}, sedí na všetky tvoje požiadavky.`);
  if (/profile has been approved/i.test(s)) return general('Tvoj profil schválili, ostatní ho vidia.');
  if (/profile has been submitted/i.test(s)) return general('Profil je odoslaný na schválenie.');
  return general(s);
}

export const cofounder: Connector = {
  id: 'cofounder',
  name: 'Co-Founder Matching',
  link: LINK,
  back: 365 * DAY, // few mails, and old matches still matter: the first start reads a year back
  mail: { from: (sender) => /YC Co-Founder Matching/i.test(sender) && /@ycombinator\.com>?\s*$/i.test(sender), parse },
};
