// Who waits for Karchi: the rule behind `weft waiting`, without the network (weft.ts gathers the messages). In a
// one-to-one chat it is whoever had the last word; in a group only a message that mentions him or answers his, and that
// he has not written after. How important it is stays with the agent that reads the list: `kind` only says what the
// words look like, so thanks and thumbs up can be left out.
import { asksForReply } from '../../app/src/attention.ts';
import { plain } from '../../app/src/words.ts';

export type Said = {
  id: string; ts: number; room: string; me: boolean; sender: string; text: string;
  names?: boolean; // it mentions Karchi or answers his message
  reacted?: boolean; // Karchi's reaction is on it: seen and answered enough
};
export type Kind = 'problem' | 'question' | 'request' | 'message' | 'file' | 'hello' | 'ack'; // file: also a bare link or a call
export type Wait = { kind: Kind; since: number; ts: number; count: number; sender: string; text: string; id: string; room: string; before?: string };

const words = (s: string) => plain(s.replace(/https?:\/\/\S+/gi, ' ')).trim();
const PROBLEM = /\b(nefunguj\w*|nejde( mi| to)?|nesiel|nesla|pokazen\w*|pokazil\w*|spadl\w*|pada (mi|to)|chyb(a|u|ou)|bug(y|s|gy)?|error|crash\w*|broken|broke|not working|doesn['’ ]?t work|stopped working|can['’ ]?t (log|sign|open|connect))\b/;
// Chats rarely carry a question mark: the words a question starts with, those a statement starts with left out.
const QUESTION = /(^|[.!,;\n] *)((a|ze|no|hej|cau|ahoj|hey|hi|inak|prosim ta|pls) )?(kto|kde|kedy|preco|naco|kolko|kam|odkial|ktor(y|a|e|u) (je|si|to)|co (je|su|to|si|mas|mam|robis|povies|tak|vravis|hovoris|s tym|znamena)|ako (je|to|sa mas|ide|dlho|vela|si na tom)|ci (by|si|mas|je|mozes)|(ne)?(vies|viete|mozes|mozete|mohol by|mohla by|mohli by|chces|chcete|mas|mate|pojdes|pojdete|budes doma|stihas)( |$)|je (tu |to )?niekto|ma niekto|who|where|when|why|how (do|does|is|are|much|many|long|can|did)|what (is|are|do|does|did|about|time)|(can|could|would|will|do|did|are|have) (you|u|i|we)|is (there|it|this|that)|any(one|body) )|\b(mozes|mozete|can you|could you)\b/;
const REQUEST = /\b(posli|poslite|napis|napiste|zavolaj|zavolajte|pozri( sa)?|pozrite|skus|skuste|pomoz|pomozte|potrebujem|potrebovali by|potreboval[ai]? by som|prosim|poprosim|pls|please|need you to|help me|call me)\b/;
const QUIET = String.raw`(k|kk+|ok(ay|ej|e|i|ey)?|oukej|oki|jasn\w*|jj|hej|ano|nie|dobre?|super|top|parad\w*|fajn|cool|nice|great|perfect|dik(y|es)?|dakuje(m|me)\w*|vdaka|velmi|pekne|moc|krasne|thx|ty|thanks?|thank you|so much|a lot|np|v pohode|za malo|nemas za co|rozumiem|chapem|aha+|yes|yep|yeah|no|sure|lol|haha\w*|hehe\w*|xd+|cau|papa|maj sa|bye|dobru noc|good night|gn)`;
const ACK = new RegExp(`^(${QUIET}[\\s,.!)(:]*)+$`);
const HELLO = /^((ahoj\w*|cau\w*|cus|nazdar|zdravim|dobry den|dobre rano|dobry vecer|hello|hi|hey|yo|sup)[\s,.!]*)+$/;
// The network's own line instead of a message: a call, a photo to be seen once.
const NOTED = /^(incoming|missed|outgoing)? ?(voice |video )?call( \(|[.,]|$)|\buse the \w+ app to (view|answer|open)\b|^you received a view once message/i;

export function kindOf(text: string): Kind {
  const s = text.trim();
  if (NOTED.test(s)) return 'file';
  const t = words(s.replace(/^\[[^\]]*\]\s*/, '')).replace(/[\p{So}\p{Sk}\p{Cf}\ufe0f]/gu, '').trim();
  if (!/[\p{L}\p{N}]/u.test(t)) return /\?/.test(t) ? 'question' : /^\[|https?:/i.test(s) ? 'file' : 'ack'; // a photo, a link; only an emoji
  if (HELLO.test(t)) return 'hello';
  if (ACK.test(t)) return 'ack';
  if (PROBLEM.test(t)) return 'problem';
  if (/\?/.test(t) || QUESTION.test(t)) return 'question';
  return asksForReply(s) || REQUEST.test(t) ? 'request' : 'message';
}
/** An account that a program writes from, by its name („Carl-bot“, „Helper (bot)“). */
export const isBot = (name: string) => /(^|[\s(-])bot\)?$/i.test(name.trim());
const RANK: Kind[] = ['problem', 'question', 'request', 'message', 'file', 'hello', 'ack'];
/** Asked for something, by its words. */
export const asks = (k: Kind) => RANK.indexOf(k) < 3;

/** What waits in one chat, or null. `msgs` in any order; a one-to-one chat (`dm`) may hold several rooms of one person. */
export function waiting(msgs: Said[], dm: boolean): Wait | null {
  const all = [...msgs].sort((a, b) => a.ts - b.ts);
  const mine = all.findLastIndex((m) => m.me);
  const seen = all.findLastIndex((m) => m.reacted);
  const open = all.slice(Math.max(mine, seen) + 1).filter((m) => !m.me && (dm || m.names));
  const last = open.at(-1);
  if (!last) return null;
  const kinds = open.map((m) => kindOf(m.text));
  const kind = kinds.reduce((a, b) => (RANK.indexOf(b) < RANK.indexOf(a) ? b : a));
  return {
    kind, since: open[0]!.ts, ts: last.ts, count: open.length, sender: last.sender, id: last.id, room: last.room,
    text: open.map((m) => m.text.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' / '), ...(mine >= 0 ? { before: all[mine]!.text } : {}),
  };
}

/** The names closest to `want`, at most three: letter pairs in common, so a typo or another order of words still hits. */
export function closest(want: string, names: string[][]) {
  const pairs = (s: string) => new Set(s.split(/\s+/).flatMap((w) => [...w].slice(1).map((c, i) => [...w][i]! + c)));
  const a = pairs(want);
  const scored = names.map(([folded = '', title = '']) => {
    const b = pairs(folded);
    let both = 0;
    for (const p of a) if (b.has(p)) both++;
    return { title, score: a.size + b.size ? (2 * both) / (a.size + b.size) : 0 };
  });
  return [...new Set(scored.filter((x) => x.score >= 0.5).sort((x, y) => y.score - x.score).map((x) => x.title))].slice(0, 3);
}
