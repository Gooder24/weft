// How a plan in a message meets: a video call, a call or face to face. Weft fills the event editor's „Spôsob“ with it
// („Pridať do kalendára“ under a message) and a booking link keeps one per kind. Rather none than a wrong one: a message
// that names no way gets null, and the editor stays as Karchi sets it. No DOM here: the calendar service reads it too.
//
//   meetMode('zajtra o 17 videohovor?')                     -> { mode: 'video', provider: null, link: null }
//   meetMode('call at 3 https://teams.microsoft.com/l/…')  -> { mode: 'video', provider: 'teams', link: 'https://…' }
//   meetMode('zavolám ti o 5')                              -> { mode: 'call', … }
//   meetMode('stretneme sa o 5 pri fontáne')                -> { mode: 'inperson', … }

export type MeetMode = 'video' | 'call' | 'inperson';
export type MeetProvider = 'teams' | 'meet' | 'zoom' | 'jitsi' | 'webex' | 'whereby' | 'facetime' | 'discord' | 'skype' | null;
export const MEET_MODES: MeetMode[] = ['video', 'call', 'inperson'];
export const isMeetMode = (v: unknown): v is MeetMode => typeof v === 'string' && (MEET_MODES as string[]).includes(v);

/** Diacritics off and lower case, so „Videohovor“, „videohovor“ and „vídeohovor“ read alike. */
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// A meeting address: the link itself is the way, and the provider says what it is.
const LINKS: [RegExp, Exclude<MeetProvider, null>][] = [
  [/https?:\/\/(?:[\w-]+\.)*teams\.(?:microsoft|live)\.com\/\S+/i, 'teams'],
  [/https?:\/\/meet\.google\.com\/\S+/i, 'meet'],
  [/https?:\/\/(?:[\w-]+\.)*zoom\.us\/(?:j|my|s|w)\/\S+/i, 'zoom'],
  [/https?:\/\/meet\.jit\.si\/\S+/i, 'jitsi'],
  [/https?:\/\/(?:[\w-]+\.)*webex\.com\/\S+/i, 'webex'],
  [/https?:\/\/(?:[\w-]+\.)*whereby\.com\/\S+/i, 'whereby'],
  [/https?:\/\/(?:[\w-]+\.)*facetime\.apple\.com\/\S+/i, 'facetime'],
];
const PROVIDERS: [RegExp, Exclude<MeetProvider, null>][] = [
  [/\b(?:(?:na|cez|v|vo|on|in|via|over)\s+(?:ms\s+)?teams\w*|teams\s+(?:meeting|call|hovor\w*|stretnut\w*|link\w*|odkaz\w*)|teams(?:och|u|om|y|e)|ms\s+teams)\b/, 'teams'], [/\bgoogle\s+meet\b|\bgmeet\b/, 'meet'], [/\b(?:(?:na|cez|v|vo|on|via|over)\s+zoom\w*|zoom\s+(?:meeting|call|link\w*|hovor\w*)|zoome|zoomu|zoomom)\b/, 'zoom'],
  [/\bjitsi\b/, 'jitsi'], [/\bwebex\b/, 'webex'], [/\bwhereby\b/, 'whereby'], [/\bfacetime\w*\b/, 'facetime'], [/\bskype\w*\b/, 'skype'],
];
// Words that say a video call. „online“ alone too: „stretnutie online“, „online konzultácia“.
const VIDEO = /\b(video\s*hovor\w*|videohovor\w*|video\s*call\w*|videocall\w*|video\s*chat\w*|videochat\w*|cez\s+(?:video|kameru|kamery)|na\s+kamer\w*|s\s+kamerou|videom|videokonferenc\w*|video\s*konferenc\w*|online|on-line|virtualn\w*|virtual|remote(?:ly)?|na\s+dialku|web\s*call|webinar\w*|google\s+meet|gmeet|(?:na|cez|v|vo|on|via|over)\s+zoom\w*|zoom\s+(?:meeting|call|link\w*|hovor\w*)|zoome|zoomu|zoomom|(?:na|cez|v|vo|on|in|via|over)\s+(?:ms\s+)?teams\w*|teams\s+(?:meeting|call|hovor\w*|stretnut\w*|link\w*|odkaz\w*)|teams(?:och|u|om|y|e)|ms\s+teams|meet\s+link|facetime\w*|skype\w*|jitsi|webex|whereby|screen\s*share|zdielan\w+\s+obrazovk\w*)\b/;
// Words that say a call by voice: „zavolám“, „hovor“ (not inside „videohovor“, read first), „phone call“, „brnknem“.
const CALL = /\b(zavola\w*|zavolaj\w*|volat|volame|volajme|zavolame|zavolate|prezvon\w*|brnkn\w*|cinkn\w*|hovor|hovore|hovoru|hovorom|telefon\w*|telefonat\w*|telefonick\w*|mobil\w*|call|calls|calling|phone|phoned|ring\s+(?:you|me)|give\s+(?:you|me)\s+a\s+ring|whatsapp\s+call|audio\s*hovor\w*)\b/;
// Words that say face to face: meeting somewhere, coming over, a place to be at.
const INPERSON = /\b(osobne|nazivo|na\s+zivo|face\s*to\s*face|face-to-face|in\s+person|in-person|irl|stretneme|stretnime|stretnem|stretnes|stretnut\w*|stretko|uvidime\s+sa|vidime\s+sa|zideme\s+sa|zastavim\s+sa|zastav\s+sa|pridem|prides|pride|pridu|prideme|pridete|prid|pridte|dojdem|dojdi|dojdes|dojdeme|u\s+(?:mna|nas|teba|vas|nich|jany|babky)|v\s+kaviarni|v\s+kancelari\w*|v\s+skole|na\s+kavu|na\s+obed|na\s+veceru|na\s+pivo|na\s+drink|kino|kine|divadl\w*|restauraci\w*|kaviaren|kaviarni|pri\s+\w+|meet\s+(?:at|in|up)|meet\s+you\s+at|see\s+you\s+at|come\s+over|coffee|lunch|dinner|drinks?|cafe|office|pick\s+you\s+up|vyzdvihn\w*)\b/;
// A call, not a meeting, despite the words: „odpíšem ti, nie zavolám“ is still a call by those words; „nevolaj“ is none.
const NOT_CALL = /\b(nevolaj\w*|nezvolaj\w*|nevolam|nevolame|don'?t\s+call|no\s+call)\b/;

/** The way a plan meets, from its words and links; null when the message names none. */
export function meetMode(text: unknown): { mode: MeetMode; provider: MeetProvider; link: string | null } | null {
  if (typeof text !== 'string' || !text.trim()) return null;
  for (const [re, provider] of LINKS) {
    const m = re.exec(text);
    if (m) return { mode: 'video', provider, link: m[0].replace(/[).,!?>»"']+$/, '') };
  }
  // Other links are no way of meeting, and their words („…/call/…“) say nothing.
  const t = fold(text.replace(/\bhttps?:\/\/\S+|\bwww\.\S+/gi, ' '));
  const provider = PROVIDERS.find(([re]) => re.test(t))?.[1] ?? null;
  if (VIDEO.test(t)) return { mode: 'video', provider, link: null };
  if (CALL.test(t) && !NOT_CALL.test(t)) return { mode: 'call', provider: /\bwhatsapp\b/.test(t) ? null : provider, link: null };
  if (INPERSON.test(t)) return { mode: 'inperson', provider: null, link: null };
  return null;
}

/** The meeting address in a text (an event's location or note), when there is one. */
export function meetLink(text: unknown) {
  if (typeof text !== 'string') return null;
  for (const [re, provider] of LINKS) {
    const m = re.exec(text);
    if (m) return { provider, link: m[0].replace(/[).,!?>»"']+$/, '') };
  }
  return null;
}
