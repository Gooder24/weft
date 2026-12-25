// What Karchi sends to themselves (their own chat, the board), read into one shape: a link with its topic to find, a
// note in their own words, or a file. „Moje veci“ in Labs (main/70-my-things.ts) lists them by topic.
import { classify, fromBridge, linksIn } from './links.ts';

/** `url`: the link ('' without one); `text`: what is known of the page behind it; `own`: the words written beside it. */
export type Thing = { kind: 'link' | 'note' | 'file'; url: string; text: string; own: string };
type Content = Record<string, unknown>;

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const FILES = new Set(['m.image', 'm.video', 'm.audio', 'm.file']);

/** One page under one address: without what only says who shared it and how. */
export function cleanLink(url: string) {
  const u = new URL(url);
  if (['instagram', 'tiktok'].includes(classify(url)[0])) return `${u.origin}${u.pathname}`;
  for (const k of [...u.searchParams.keys()]) if (/^(utm_\w+|fbclid|gclid|igsh|si|mibextid)$/.test(k)) u.searchParams.delete(k);
  return u.href;
}

/** The words of a body without its links, Markdown's „[url](url)“ and quotes included. */
const wordsBeside = (body: string) => body.replace(/\[[^\]]*\]\([^)]*\)/g, ' ').replace(/<?https?:\/\/\S+/g, ' ').replace(/^> ?/gm, '').replace(/\s+/g, ' ').trim();

/** `body`: the message without the quote of what it answers. null: nothing to list (an empty or a system message). */
export function thingOf(content: Content, body: string): Thing | null {
  const shared = /^https?:\/\//.test(str(content.external_url)) && URL.canParse(str(content.external_url)) ? str(content.external_url) : '';
  const links = linksIn(body);
  const url = shared || links[0] || '';
  if (url) {
    const said = [...fromBridge(content, links).values()][0];
    const words = wordsBeside(body);
    // A post shared from Instagram brings its own words in bold, its author's name first: they are not Karchi's.
    const post = shared ? /^\*\*(\S+)\s*([\s\S]*?)\*\*/.exec(words) : null;
    const known = said ? [said.title, said.description].filter(Boolean).join(' ') : post ? `${post[1]}: ${post[2]}` : '';
    return { kind: 'link', url: cleanLink(url), text: known.trim(), own: shared ? '' : words };
  }
  if (FILES.has(str(content.msgtype))) {
    const name = str(content.filename) || body;
    return { kind: 'file', url: '', text: name, own: str(content.filename) && body !== content.filename ? body.trim() : '' };
  }
  return ['m.text', 'm.notice', 'm.emote'].includes(str(content.msgtype)) && body.trim() ? { kind: 'note', url: '', text: '', own: body.trim() } : null;
}
