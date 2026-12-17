// How a group looks to someone who is not in it: their copy of it on another network (server/mirror/ sends it, main/
// 58-mirror.ts shows the first message before it goes out). The one rule under it all: a message that starts with a
// name is from the group, one without a name is Karchi's own, for them alone. So every copy carries its author's name,
// also five in a row from the same person.
//
//   textOf(content)            the words of a message, with its formatting as safe HTML
//   header(name, rich, style)  „*Peter:* ideme?“ as the Matrix content the target's bridge takes
//
// Nothing here reads Weft or a server. Sentences about the group use no past tense and no declined names: the networks
// do not say anybody's gender.

export const MIRROR = 'sk.karchi.mirror'; // account data { items: MirrorItem[] }, written by Weft only; the same key on every event the mirror sends
export const MIRROR_STATE = 'sk.karchi.mirror.state'; // account data { items: { [id]: MirrorState } }, written by the service only

/** One copied group. `room` is the group, `to_room` where its copy goes: a group made for it, or the chat with that
 *  person ('dm', where their network makes no such group). */
export type MirrorItem = {
  id: string; room: string; to_room: string; kind: 'group' | 'dm';
  net: string; to_net: string; name: string;
  people: { id: string; name: string }[];
  /** Whether what they write goes into the group, and whether it starts with their name there. */
  write: boolean; sign: boolean;
  /** Tell the group once that they read it too. */
  announce?: boolean;
  /** The group's whole history goes there too: also its photos and files, or only their names; `stop` while he holds it. */
  history?: { files: boolean; stop?: boolean };
  /** The group sees how far they read it: Karchi's reaction with their sign stands on the newest message they read. */
  seen?: boolean;
  /** They may see who of the group read what: „/videli“ in the copy, and with „/reakcie zap“ a reaction on each copy. */
  readers?: boolean;
  /** Names Karchi gave its members for the copy: user id -> name. */
  names?: Record<string, string>;
  /** When it began, and when it last went on after a pause: nothing older is copied. */
  at: number; since?: number;
  status: 'on' | 'paused' | 'ended';
};
export type MirrorFail = { room: string; event: string; why: string; at: number; out?: boolean };
export type MirrorState = {
  sent: number; waiting: number; out: number;
  /** Their messages that stayed between them and Karchi until a 👍. */
  held: { event: string; at: number }[];
  failed: MirrorFail[];
  /** Nobody else is in the copy any more: nothing goes there. */
  left?: boolean;
  /** The history: how many old messages there are and how many still wait. Without `ready` they are being gathered;
   *  `tomorrow`: today's share of them is gone; `lost`: how many the network or the server refused. */
  history?: { total: number; left: number; ready?: boolean; tomorrow?: boolean; lost?: number };
  /** With `seen`: whose sign is whose. */
  signs?: { name: string; sign: string }[];
  /** With `readers`: whether they turned on the reactions. */
  readers?: { react: boolean };
};

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Json : {});
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** What the target network can show. Captions only where the network surely keeps them under the photo; elsewhere the
 *  name is a line of its own before the file. `max` is in characters. */
export type Style = { bold: boolean; caption: boolean; max: number };
export const styleOf = (net: string): Style => ({
  bold: ['whatsapp', 'discord', 'teams', 'matrix', 'priamo'].includes(net),
  caption: ['whatsapp', 'matrix', 'priamo'].includes(net),
  max: net === 'instagram' ? 950 : net === 'discord' ? 1900 : net === 'messenger' ? 15000 : 30000,
});

// ------------------------------------------------------------------ names

/** A member's name as their network shows it: without the bridge's mark and without what would turn into formatting. */
export const cleanName = (name: string) => name.replace(/\s+\((WA|bot|Discord|Teams|IG|FB)\)$/, '').replace(/[*_~`<>|\\\n\r]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
const isNumber = (name: string) => /^[+\d][\d\s().-]*$/.test(name);
/** Each person by the shortest name that is theirs alone in the group: „Peter“, else „Peter K.“, else the whole name. */
export function shortNames(people: Iterable<[string, string]>) {
  const list = [...people].map(([id, name]) => { const full = cleanName(name) || 'Niekto'; return { id, full, words: isNumber(full) ? [full] : full.split(' ') }; });
  const forms = (p: (typeof list)[number]) => [p.words[0]!, ...(p.words.length > 1 ? [`${p.words[0]} ${[...p.words.at(-1)!][0]}.`] : []), p.full];
  const out = new Map<string, string>();
  for (const p of list) {
    out.set(p.id, forms(p).find((form, i) => !list.some((x) => x.id !== p.id && (forms(x)[Math.min(i, forms(x).length - 1)] || '').toLowerCase() === form.toLowerCase())) ?? p.full);
  }
  return out;
}

// ------------------------------------------------------------------ the words of a message

/** A message's words, plain and as HTML (what the bridges turn into the network's own bold and links). `block`: it
 *  begins with a quote, a list or code, which networks format only from the start of a line. */
export type Rich = { text: string; html: string; block?: boolean };
export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const plain = (text: string): Rich => ({ text, html: escapeHtml(text).replace(/\n/g, '<br>'), block: /^(>|- |\* |\d+\. |```)/.test(text) });
const TAGS = new Set(['b', 'strong', 'i', 'em', 'u', 's', 'del', 'strike', 'code', 'pre', 'blockquote', 'ul', 'ol', 'li', 'br', 'a']);
/** A bridge's HTML with only plain formatting left; a mention stays as its text, so nobody of the other network is pinged. */
function safeHtml(html: string) {
  return html.replace(/<mx-reply>[\s\S]*?<\/mx-reply>/gi, '')
    .replace(/<a\b[^>]*href="https:\/\/matrix\.to\/[^"]*"[^>]*>([\s\S]*?)<\/a>/gi, '$1')
    .replace(/<\/p>\s*<p[^>]*>/gi, '<br><br>')
    .replace(/<(\/?)([a-z0-9-]+)([^>]*)>/gi, (_, end: string, tag: string, attrs: string) => {
      const t = tag.toLowerCase();
      if (!TAGS.has(t)) return '';
      const href = t === 'a' && !end ? /href="(https?:\/\/[^"]*)"/i.exec(attrs)?.[1] : '';
      return t === 'a' && !end ? (href ? `<a href="${href}">` : '<a>') : `<${end}${t}>`;
    }).trim();
}
/** The body without Matrix's quoted copy of the message it answers. */
export const ownWords = (body: string) => body.replace(/^(> [^\n]*\n)+\n/, '').trim();
export function textOf(content: Json): Rich {
  const body = ownWords(str(content.body));
  const html = content.format === 'org.matrix.custom.html' ? safeHtml(str(content.formatted_body)) : '';
  if (!html) return plain(body);
  return { text: body, html, block: /^<(blockquote|ul|ol|pre)\b/.test(html) };
}

// ------------------------------------------------------------------ what a message is

export type Kind = 'text' | 'emote' | 'image' | 'video' | 'file' | 'voice' | 'audio' | 'sticker' | 'poll' | 'location' | 'call' | 'none';
const POLLS = ['org.matrix.msc3381.poll.start', 'm.poll.start', 'm.poll'];
const said = (v: unknown): string => { const o = obj(v); const m = o['m.text']; return str(v) || str(o['org.matrix.msc1767.text']) || (Array.isArray(m) ? str(obj(m[0]).body) : str(m)) || str(o.body); };
export function pollWords(content: Json) {
  const poll = obj(POLLS.map((k) => content[k]).find((v) => Object.keys(obj(v)).length));
  const answers = Array.isArray(poll.answers) ? poll.answers.map(said).filter(Boolean) : [];
  const question = said(poll.question);
  return question ? { question, answers } : null;
}
export function kindOf(type: string, content: Json): Kind {
  if (type === 'm.sticker') return 'sticker';
  if (pollWords(content)) return 'poll';
  if (type !== 'm.room.message') return 'none';
  if (obj(content['com.beeper.action_message']).type === 'call') return 'call';
  switch (content.msgtype) {
    case 'm.text': return 'text';
    case 'm.emote': return 'emote';
    case 'm.image': return 'image';
    case 'm.video': return 'video';
    case 'm.file': return 'file';
    case 'm.audio': return 'org.matrix.msc3245.voice' in content ? 'voice' : 'audio';
    case 'm.location': return 'location';
    default: return 'none'; // a bridge's notice is not from anybody
  }
}
const MEDIA: Kind[] = ['image', 'video', 'file', 'voice', 'audio', 'sticker'];
export const isMedia = (kind: Kind) => MEDIA.includes(kind);
/** The address of a post shared from Instagram or Facebook, without what it tracks people by. */
export function sharedAddress(content: Json) {
  try {
    const u = new URL(str(content.external_url));
    return !/^https?:$/.test(u.protocol) ? '' : /(^|\.)instagram\.com$/.test(u.hostname) ? `${u.origin}${u.pathname}` : u.href;
  } catch { return ''; }
}
const mmss = (ms: number) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
/** A file's own words: its caption, for a shared post its caption and address. */
function captionOf(content: Json): Rich {
  const body = ownWords(str(content.body));
  const link = sharedAddress(content);
  if (link) {
    const words = body.replace(/\[[^\]]*\]\([^)]*\)/g, '').replace(/<?https?:\/\/\S+/g, '').replace(/^> ?/gm, '').trim();
    return plain([words, link].filter(Boolean).join('\n'));
  }
  return str(content.filename) && body && body !== content.filename ? textOf(content) : plain('');
}
/** What a message says in words on another network; for a file what stands at its name. */
export function wordsOf(kind: Kind, content: Json): Rich {
  if (kind === 'text' || kind === 'emote') return textOf(content);
  if (kind === 'poll') {
    const poll = pollWords(content)!;
    return plain([`📊 ${poll.question}`, ...poll.answers.map((a, i) => `${i + 1}. ${a}`)].join('\n'));
  }
  if (kind === 'location') {
    const geo = /^geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(str(content.geo_uri));
    const name = str(content.body).split('\n')[0]!.replace(/https?:\/\/\S+/g, '').replace(/^Location:?\s*/i, '').trim();
    return plain([`📍 ${name || 'poloha'}`, geo ? `https://maps.google.com/?q=${geo[1]},${geo[2]}` : ''].filter(Boolean).join('\n'));
  }
  if (kind === 'voice' || kind === 'audio') {
    const ms = Number(obj(content.info).duration || obj(content['org.matrix.msc1767.audio']).duration || 0);
    return plain([kind === 'voice' ? '🎤 hlasovka' : '🎵 zvuk', ms ? mmss(ms) : ''].filter(Boolean).join(' '));
  }
  if (kind === 'sticker') return plain('nálepka');
  return captionOf(content);
}

// ------------------------------------------------------------------ a copy, as the target's bridge takes it

export type Part = { type: string; content: Json };
/** Discord pings a whole server for these words; a space of no width between keeps them words. */
const calm = (s: string) => s.replace(/@(everyone|here)\b/g, '@\u200b$1');
const sentence = (r: Rich, style: Style): Json => ({
  msgtype: 'm.text', body: calm(r.text), 'm.mentions': {},
  ...(style.bold ? { format: 'org.matrix.custom.html', formatted_body: calm(r.html) } : {}),
});
/** „*Peter:* text“. Without words only the name; a quote or a list begins under the name. */
export function named(name: string, words: Rich, emote = false): Rich {
  const colon = words.text && !emote ? ':' : '';
  const gap = !words.text ? ['', ''] : words.block ? ['\n', '<br>'] : [' ', ' '];
  return { text: `${name}${colon}${gap[0]}${words.text}`, html: `<strong>${escapeHtml(name)}${colon}</strong>${gap[1]}${words.html}` };
}
/** A sentence about the group itself, said by nobody: in italics, or in brackets where the network has none. */
export const aside = (text: string, style: Style): Part => ({ type: 'm.room.message', content: sentence(style.bold ? { text, html: `<em>${escapeHtml(text)}</em>` } : plain(`(${text})`), style) });

/** Long words in pieces at most `max` long, cut at a line or a word. */
export function pieces(text: string, max: number) {
  const out: string[] = [];
  let rest = text;
  while ([...rest].length > max) {
    const head = [...rest].slice(0, max).join('');
    const at = Math.max(head.lastIndexOf('\n'), head.lastIndexOf(' '));
    const cut = at > max / 2 ? at : head.length;
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  return [...out, rest];
}
const quoteLine = (q: { name: string; text: string }) => { const t = q.text.replace(/\s+/g, ' ').trim(); return `${q.name}: ${[...t].length > 80 ? `${[...t].slice(0, 79).join('')}…` : t}`; };

/** The words under what they answer, where the network cannot show that itself. */
export const quoted = (words: Rich, quote: { name: string; text: string }): Rich => {
  const line = quoteLine(quote);
  return { text: `> ${line}\n${words.text}`, html: `<blockquote>${escapeHtml(line)}</blockquote>${words.html}`, block: true };
};
/** A message's words with the group's reactions under them. */
export const reacted = (words: Rich, line: string): Rich => (line ? { ...words, text: `${words.text}\n${line}`, html: `${words.html}<br><em>${escapeHtml(line)}</em>` } : words);

/** The messages one message becomes. `name` null: as it is, without anybody's name. `quote`: what it answers, when
 *  the network cannot show that itself. A file keeps its mxc address: the same homeserver holds both chats. */
export function partsOf(type: string, content: Json, name: string | null, style: Style, quote: { name: string; text: string } | null = null): Part[] {
  const kind = kindOf(type, content);
  if (kind === 'none' || kind === 'call') return [];
  let words = wordsOf(kind, content);
  if (quote) words = quoted(words, quote);
  const say = (w: Rich): Rich => (name === null ? w : named(name, w, kind === 'emote'));
  const here = !!str(content.url) || !!str(obj(content.file).url);
  if (isMedia(kind) && !here && !words.text) words = plain(({ image: 'fotka', video: 'video', file: 'súbor' } as Record<string, string>)[kind] || kind); // the bridge has no file
  if (!isMedia(kind) || !here) {
    const parts = pieces(words.text, style.max - (name?.length || 0) - 12);
    if (parts.length === 1) return [{ type: 'm.room.message', content: sentence(say(words), style) }];
    return parts.map((p, i) => ({ type: 'm.room.message', content: sentence(name === null ? plain(p) : named(i ? `${name} (${i + 1}/${parts.length})` : name, plain(p)), style) }));
  }
  const file: Json = {};
  for (const key of ['msgtype', 'url', 'file', 'info', 'filename', 'org.matrix.msc1767.audio', 'org.matrix.msc3245.voice']) if (key in content) file[key] = content[key];
  const fileName = str(content.filename) || (sharedAddress(content) || /\s/.test(str(content.body)) ? '' : str(content.body)) || ({ image: 'fotka.jpg', video: 'video.mp4', voice: 'hlasovka.ogg', audio: 'zvuk.mp3' } as Record<string, string>)[kind] || 'subor';
  const own = say(words);
  if (kind === 'sticker') return [...(name === null ? [] : [{ type: 'm.room.message', content: sentence(own, style) }]), { type: 'm.sticker', content: { body: str(content.body) || 'nálepka', url: content.url, info: obj(content.info) } }];
  if (style.caption && (kind === 'image' || kind === 'video' || kind === 'file')) {
    return [{ type: 'm.room.message', content: own.text ? { ...sentence(own, style), ...file, filename: fileName, body: own.text } : { ...file, body: fileName, filename: fileName } }];
  }
  return [...(own.text ? [{ type: 'm.room.message', content: sentence(own, style) }] : []), { type: 'm.room.message', content: { ...file, body: fileName, filename: fileName } }];
}

/** Several short messages that waited together, one line each; the same person's next lines go without the name. */
export function merged(lines: { name: string; words: Rich }[], style: Style): Part {
  const rows = lines.map((l, i) => (lines[i - 1]?.name === l.name ? l.words : named(l.name, l.words)));
  return { type: 'm.room.message', content: sentence({ text: rows.map((r) => r.text).join('\n'), html: rows.map((r) => r.html).join('<br>') }, style) };
}
/** Lines one under another, as they are: an old day under its date. */
export const stacked = (rows: Rich[], style: Style): Part => ({ type: 'm.room.message', content: sentence({ text: rows.map((r) => r.text).join('\n'), html: rows.map((r) => r.html).join('<br>') }, style) });
/** Whether an edit is worth a new message once the copy itself can no longer change: never a typo, always a number. */
export function worthSaying(before: string, after: string) {
  const digits = (s: string) => s.replace(/\D+/g, ' ').trim();
  if (before === after) return false;
  if (digits(before) !== digits(after)) return true;
  if (Math.abs(before.length - after.length) > 2) return true;
  let a = 0, b = 0;
  while (a < before.length && before[a] === after[a]) a++;
  while (b < Math.min(before.length, after.length) - a && before.at(-1 - b) === after.at(-1 - b)) b++;
  return Math.max(before.length, after.length) - a - b > 2;
}

// ------------------------------------------------------------------ the mirror's own sentences

const FROM: Record<string, string> = { messenger: 'z Messengera', instagram: 'z Instagramu', whatsapp: 'z WhatsAppu', discord: 'z Discordu', teams: 'z Teams', matrix: 'z Matrixu', priamo: 'z Priama' };
const ON: Record<string, string> = { messenger: 'na Messengeri', instagram: 'na Instagrame', whatsapp: 'na WhatsAppe', discord: 'na Discorde', teams: 'v Teams', matrix: 'na Matrixe', priamo: 'cez Priamo' };
export const fromNet = (net: string) => FROM[net] || '';
export const onNet = (net: string) => ON[net] || '';
const and = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} a ${names.at(-1)}`);

/** The first message of the copy: what it is, how to read it, and where what they write goes. */
export function introText(item: Pick<MirrorItem, 'kind' | 'net' | 'name' | 'write' | 'sign' | 'people' | 'history' | 'readers'>, members: string[]) {
  const many = item.people.length > 1;
  const reads = item.readers ? [readersHow(many)] : [];
  const from = [`skupina ${item.name}`, fromNet(item.net)].filter(Boolean).join(' ');
  const list = `V skupine: ${members.slice(0, 15).join(', ')}${members.length > 15 ? ` + ${members.length - 15}` : ''}`;
  const name = many ? 'Meno na začiatku = píše ten človek v skupine.\nBez mena = píšem len ja vám.' : 'Meno na začiatku = píše ten človek v skupine.\nBez mena = píšem len ja tebe.';
  const past = item.history ? ['Postupne prídu aj staršie správy. Pri každej je čas, kedy bola napísaná.'] : [];
  if (item.kind === 'dm') {
    return [`Ahoj, odteraz ti sem chodí, čo kto napíše v skupine ${item.name} ${fromNet(item.net)}.`, name,
      item.write ? 'Do skupiny ide len odpoveď na jej správu alebo text, ktorý sa začína #. Ostatné je medzi nami.' : 'Do skupiny sa odtiaľto písať nedá. Čo sem napíšeš, vidím len ja.',
      ...past, ...reads, list].join('\n\n');
  }
  const signed = item.sign ? (many ? 'príde im s vaším menom' : 'príde im s tvojím menom') : 'príde im odo mňa';
  const what = many ? 'Ahojte' : 'Ahoj';
  return [
    item.write ? `${what}, toto je ${from}. Odteraz ${many ? 'vám' : 'ti'} sem chodí, čo tam kto napíše, a čo ${many ? 'napíšete vy' : 'napíšeš ty'}, ${signed}.`
      : `${what}, toto je ${from}. Odteraz ${many ? 'vám' : 'ti'} sem chodí, čo tam kto napíše.`,
    name,
    item.write ? (many ? 'Len mne píšte do nášho súkromného chatu. Vaše reakcie skupina nevidí.' : 'Len mne píš do nášho súkromného chatu. Tvoje reakcie skupina nevidí.')
      : many ? 'Do skupiny sa odtiaľto písať nedá. Čo sem napíšete, vidím len ja.' : 'Do skupiny sa odtiaľto písať nedá. Čo sem napíšeš, vidím len ja.',
    ...past, ...reads, list,
  ].join('\n\n');
}
/** What the group itself is told, when Karchi wants it: who reads it too. */
export function announceText(item: Pick<MirrorItem, 'people' | 'to_net' | 'write' | 'sign' | 'readers'>) {
  const names = guestNames(item);
  const many = names.length > 1;
  const start = `${and(names)} tu ${many ? 'nemajú' : 'nemá'} účet, správy z tejto skupiny ${many ? 'čítajú' : 'číta'} ${onNet(item.to_net)}.`;
  const reads = item.readers ? ` ${many ? 'Vidia' : 'Vidí'} tam aj, ${READS}.` : '';
  return (item.write && item.sign ? `${start} Keď ${many ? 'niekto z nich napíše' : 'sem napíše'}, správa sa začína menom („${names[0]}:“).` : start) + reads;
}
const guestNames = (item: Pick<MirrorItem, 'people'>) => item.people.map((p) => shortNames([[p.id, p.name]]).get(p.id)!);
const READS = 'kto z vás ktorú správu má prečítanú (podľa potvrdení o prečítaní)';
/** What the group is told when Karchi lets its copy's people see who of them read what (server/mirror/readers.ts). */
export function readersText(item: Pick<MirrorItem, 'people' | 'to_net'>) {
  const names = guestNames(item);
  return `${and(names)} odteraz ${names.length > 1 ? 'vidia' : 'vidí'} ${onNet(item.to_net)}, ${READS}.`;
}
/** How the copy's people ask who of the group read what. */
export const readersHow = (many: boolean) => many
  ? 'Kto zo skupiny má správu prečítanú: odpovedzte na ňu /videli (bez odpovede je to najnovšia). Reakcie na správach zapnete /nastavenia.'
  : 'Kto zo skupiny má správu prečítanú: odpovedz na ňu /videli (bez odpovede je to najnovšia). Reakcie na správach zapneš /nastavenia.';
/** The reactions on the copies, in words. */
export const READ_KEYS = 'Na správe je znak človeka, keď ju má prečítanú len on, 2️⃣ 3️⃣ … keď toľkí, ✅ keď všetci, pri ktorých to vidno.';
/** The example sign is one nobody of the group wears, so the example works as written. */
const legendLine = (legend: { name: string; sign: string }[]) => {
  const spare = ['🦄', '🐬', '🦋', '🍀', '🌻', '⭐'].find((s) => !legend.some((p) => p.sign === s)) ?? '🎈';
  return legend.length ? `Znaky: ${legend.map((p) => `${p.sign} ${p.name}`).join(', ')}. Iný dáš napríklad /znak ${legend[0]!.name} ${spare}` : '';
};
/** The answer to „/videli“: names with their signs. */
export function seenText(r: { seen: string[]; not: string[]; unknown: string[] }) {
  if (!r.seen.length && !r.not.length) return r.unknown.length ? `Či to majú prečítané, nevidno: ${r.unknown.join(', ')}` : 'V skupine okrem autora nikto nie je.';
  return [`Videli: ${r.seen.length ? r.seen.join(', ') : 'zatiaľ nikto'}`, r.not.length ? `Ešte nie: ${r.not.join(', ')}` : '',
    r.unknown.length ? `Či videli, nevidno: ${r.unknown.join(', ')}` : ''].filter(Boolean).join('\n');
}
/** The answer to „/nastavenia“ (a poll follows it where the network has polls). */
export function settingsText(react: boolean, legend: { name: string; sign: string }[], poll: boolean) {
  return [`Reakcie na správach: ${react ? 'zapnuté' : 'vypnuté'}. ${react ? 'Vypneš ich /reakcie vyp' : 'Zapneš ich /reakcie zap'}${poll ? ' alebo v ankete pod touto správou' : ''}.`,
    READ_KEYS, legendLine(legend), 'Kto má prečítanú jednu správu: /videli ako odpoveď na ňu.'].filter(Boolean).join('\n\n');
}
export const READ_POLL = { question: 'Čo chceš vidieť pri správach zo skupiny?', react: 'Reakciu, koľkí ju majú prečítanú', ask: 'Nič, spýtam sa /videli' };
/** What the group is told about the reactions that show how far somebody without an account there reads (server/mirror/
 *  eye.ts); `shared` stands where several of them read up to the same message. */
export function eyeText(people: { name: string; sign: string }[], shared: string) {
  const [one] = people;
  if (people.length < 2) return `${one?.sign} na správe = ${one?.name} ju má prečítanú, aj všetko nad ňou. Reakciu dávam ja, lebo ${one?.name} tu nemá účet.`;
  return `Kto pokiaľ číta: ${people.map((p) => `${p.sign} ${p.name}`).join(', ')}. Znak je na najnovšej správe, ktorú ten človek má prečítanú.${shared ? ` ${shared} = viacerí naraz, tí, ktorých znak nie je inde.` : ''} Reakcie dávam ja, lebo tu nemajú účet.`;
}
const instead = (free: string[]) => (free.length > 1 ? `${free.slice(0, -1).join(', ')} alebo ${free.at(-1)}` : free.join(''));
export const SAY = {
  signs: (here: { name: string; sign: string }[], group: string) => `Skupina${group ? ` ${group}` : ''} teraz vidí, pokiaľ to ${here.length > 1 ? 'máte' : 'máš'} prečítané: ${here.length > 1 ? here.map((p) => `${p.sign} ${p.name}`).join(', ') : `tvoj znak je ${here[0]?.sign}`}. Iný znak: napíš sem /znak a emoji, napríklad /znak ${here[0]?.sign === '🦊' ? '🦉' : '🦊'}`,
  signSet: (sign: string, better: string[]) => `Tvoj znak v skupine je odteraz ${sign}.${better.length ? ` Skupina ním často reaguje, takže sa môže pliesť. Lepší je ${instead(better)}.` : ''}`,
  signTaken: (sign: string, name: string, free: string[]) => `${sign} už má ${name}. Voľný je napríklad ${instead(free)}.`,
  signBad: (free: string[]) => `Za /znak patrí jedno emoji, napríklad /znak ${free[0] ?? '🦊'}`,
  signNow: (sign: string, free: string[]) => `Tvoj znak v skupine je ${sign}. Iný vyberieš napríklad správou /znak ${free[0] ?? '🦊'}`,
  reactOn: (legend: { name: string; sign: string }[]) => ['Reakcie na správach sú zapnuté.', READ_KEYS, legendLine(legend)].filter(Boolean).join('\n\n'),
  reactOff: 'Reakcie na správach sú vypnuté. Kto má správu prečítanú, povie /videli.',
  readersOn: (many: boolean) => readersHow(many),
  readersOff: 'Kto zo skupiny čo má prečítané, tu už nevidno.',
  readersNot: 'Kto zo skupiny čo má prečítané, tu nevidno.',
  readersAside: 'Toto je len medzi nami, skupina to nemá.',
  readersUnknown: 'Pri tejto správe to neviem.',
  memberSign: (name: string, sign: string) => `${name} má odteraz znak ${sign}.`,
  memberTaken: (sign: string, name: string) => `${sign} už má ${name}.`,
  memberWho: (name: string, names: string[]) => `V skupine nepoznám „${name}“. Sú tam: ${names.join(', ')}.`,
  memberHow: (example: string) => `Za /znak patrí meno a emoji, napríklad /znak ${example}`,
  held: 'Toto ostalo medzi nami. Ak to patrí skupine, daj na svoju správu 👍.',
  failed: '⚠️ Toto do skupiny neprišlo. Pošli to, prosím, ešte raz.',
  poll: 'Anketa do skupiny nejde. Napíš ju textom.',
  paused: 'Skupina sa teraz neprenáša, toto do nej neprišlo.',
  ended: 'Skupina sa sem už neprenáša.',
  writeOn: 'Odteraz môžeš písať aj do skupiny.',
  writeOff: 'Do skupiny sa už odtiaľto písať nedá.',
  call: (state: string) => (/^Incoming/.test(state) ? 'V skupine sa začal hovor.' : 'V skupine bol hovor.'),
  joined: (name: string) => `${name} je v skupine.`,
  left: (name: string) => `${name} už nie je v skupine.`,
  pastEnd: 'To boli všetky staršie správy.',
  skipped: (n: number) => `Staršie správy chýbajú: ${n}.`,
};
