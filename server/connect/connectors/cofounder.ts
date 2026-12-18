// YC Co-Founder Matching's mails: one chat per person (their messages, the match, their invitation), the rest (weekly
// picks, reminders, the profile's approval) in one chat „Co-Founder Matching“. The profile a match or an invitation
// shows goes to the top of the person's chat (`profile`), never into a message. Its message mails carry the person's
// messages whole, each with its time, and under „Past messages“ the conversation before them, Karchi's own replies too
// („… - You, September 30, 2026“): those come into the chat as his, once the person writes again after them. A message
// or match mail takes replies („-- Reply above this line --“, „You can also reply directly to this email“): what
// Karchi writes in the person's chat goes out as its answer (answer.ts) and reaches them on the site. An invitation's
// mail has no Reply-To and YC sends none when he accepts it, so until the person writes the chat only accepts or opens it there. The mails' links
// log in by themselves (`sus_t`): none of them goes into a chat.
import type { Connector, Item, Mail, Profile } from '../types.ts';
import { between } from '../mail.ts';

const DAY = 86_400_000;
const LINK = 'https://www.startupschool.org/cofounder-matching/inbox';
const REQUEST = 'https://www.startupschool.org/cofounder-matching/update-request';
/** Where the mail's own text ends: its footer, or the profile it shows below a message. */
const FOOT = /\s*(?:P\.S\. For your convenience|Y Combinator Logo|Email Preferences|Spam, a sales pitch|View conversation|For your convenience|Report this message|Past messages|Send them a message|You can also reply directly|Accept\s*\(\s*https?:|Don't reply to this email)|$/;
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
  return at < 0 ? undefined : profileOf(clean(rest.slice(at + name.length)));
}

/** The profile's parts in the order the site prints them. The mail's text glues each label to what is before and after
 *  it („…2026EmploymentAminta, Founder…“), so a label counts only glued to the text before it, and each is looked for
 *  after the one before it („Education/Edtech“ among the interests is never a heading). */
const FACTS = ['Has idea', 'Technical', 'Timing'];
const SECTIONS = ['Education', 'Employment', 'Impressive accomplishment', 'Life story', 'Free time', 'Other comments', 'Equity expectations',
  'Ideal co-founder', 'Responsibilities', 'Interests'];
const LONG = 3000; // characters of one part; the whole state stays far below Matrix's 64 KB

/** „Skopje, North MacedoniaHey, I'm Filip…“: the place, then what the person says about themself. */
export function profileOf(text: string): Profile | undefined {
  const marks: { label: string; at: number; from: number; fact: boolean }[] = [];
  let pos = 0;
  for (const [label, fact] of [...FACTS.map((l) => [l, true] as const), ...SECTIONS.map((l) => [l, false] as const)]) {
    const re = new RegExp(`(?<=\\S)${escape(label)}${fact ? ':\\s*' : '(?=\\S)'}`, 'g');
    re.lastIndex = pos;
    const m = re.exec(text);
    if (!m) continue;
    marks.push({ label, at: m.index, from: m.index + m[0].length, fact });
    pos = m.index + m[0].length;
  }
  const head = text.slice(0, marks[0]?.at ?? text.length).trim();
  const out: Profile = {};
  // The place ends where a word runs into the next sentence („MacedoniaHey“, „India15-year-old“); a place has a comma
  // or more words („Arar Saudi Arabia“), so a name like „McAllen“ is not cut.
  let split = -1;
  for (const m of head.slice(0, 100).matchAll(/(?<=[a-z.)])[A-Z0-9]|(?<=[0-9])[A-Z]/g)) {
    const place = head.slice(0, m.index);
    if (place.includes(', ') || place.split(' ').length >= 2) { split = m.index!; break; }
  }
  if (split > 0) {
    out.location = head.slice(0, split).trim();
    if (head.slice(split).trim()) out.about = clip(head.slice(split).trim(), LONG);
  } else if (head && head.length <= 80 && !marks.length) out.location = head; // only the place, nothing more
  else if (head) out.about = clip(head, LONG);
  const facts: [string, string][] = [];
  const sections: [string, string][] = [];
  marks.forEach((m, i) => {
    const said = text.slice(m.from, marks[i + 1]?.at ?? text.length).trim();
    if (said) (m.fact ? facts : sections).push([m.label, clip(said, LONG)]);
  });
  if (facts.length) out.facts = facts;
  if (sections.length) out.sections = sections;
  return Object.keys(out).length ? out : undefined;
}

export function parse(m: Mail): Item[] {
  const s = m.subject.replace(/\s+/g, ' ').trim();
  // Message and match mails take replies (their HTML says so on a line its <style> shares, which flatten drops).
  const answer = /^(?:New message from|\d+ new messages from|You matched with) /i.test(s);
  let x: RegExpMatchArray | null;
  if ((x = s.match(/^(?:New message|\d+ new messages) from (.+?)!?$/i))) {
    const name = x[1]!;
    // A later mail repeats what an earlier one had: the same person, time (or day) and text post once. His replies
    // come before the person's new messages, which answer them.
    return [
      ...replies(m.text).map((r) => person(name, { mine: true, text: r.text, once: `mine:${name}:${r.date}:${r.text.slice(0, 200)}`, answer })),
      ...messages(m.text).map((msg) => person(name, { from: name, text: msg.text, once: `msg:${name}:${msg.time}:${msg.text.slice(0, 200)}`, answer })),
    ];
  }
  if ((x = s.match(/^You matched with (.+?)!?$/i))) {
    const name = x[1]!;
    const about = profile(m.text, name, /is shown below:\s*/);
    return [person(name, { text: 'Ste spojení, žiadosť o spojenie je prijatá.', once: `match:${name}`, answer, ...(about ? { profile: about } : {}) })];
  }
  const invite = s.match(/^(.+?) wants to match with you on co-founder matching!?$/i);
  const waiting = s.match(/^(.+?)'s co-founder matching invite is still waiting for your response$/i);
  if ((x = invite ?? waiting)) {
    const name = x[1]!;
    // The invitation's own words end where the profile below it starts, with the person's name.
    const said = clean(between(m.text, /\bsays,\s*/, new RegExp(`${escape(name)}|${FOOT.source}`, 'i')));
    const about = profile(m.text, name, /\bsays,\s*/);
    // The invitation's page and the address of the mail's Accept button (its id is the conversation's; in some mails
    // the button shares a line with <style>, which flatten drops), without the login token: Karchi's browser is signed
    // in there, and where it is not the site asks him to and goes on to the same address.
    const id = m.text.match(/inbox\?conversation=([\w-]+)/)?.[1];
    const link = id ? { invite: { link: `${LINK}?conversation=${id}`, accept: `${REQUEST}/${id}?type=accept` } } : {};
    return [
      person(name, invite
        ? { text: 'Chce sa s tebou spojiť. Prijmeš alebo odmietneš na stránke.', once: `invite:${name}`, ...link, ...(about ? { profile: about } : {}) }
        : { text: 'Pozvánka stále čaká na tvoju odpoveď.', once: `wait:${name}`, ...link }),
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
  answers: true,
  // 1: the profile left the match and invitation lines for the top of the chat; 2: an invitation's page (INVITE);
  // 3: an invitation's Accept and Ignore buttons and „Don't reply to this email“ are not the profile's;
  // 4: an invitation can be accepted from its chat
  rev: '4',
  mail: { from: (sender) => /YC Co-Founder Matching/i.test(sender) && /@ycombinator\.com>?\s*$/i.test(sender), parse },
};
