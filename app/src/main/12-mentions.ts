import { T } from '../i18n.ts';
import { keptFor } from '../keep.ts';
import { LINKS, S, appOf, archiveGet, bareName, call, dc, h, handleOf, isChat, joinedPeople, linkified, memberName, mentionName, nameScore, networkName, nickOf, norm, persistDrafts, roomLink, roomOfLink, picked, q, render, setDraft, unnamedGhost, drawBox } from './all.ts';
import type { Content, Pick, Room } from '../types.ts';
// ------------------------------------------------------------------ mentions

/** One part of a message's text: plain text, a person it mentions or a chat it links (readMentions). */
export type MentionPart = string | { user: string; text: string } | { room: string; text: string };
/** A person of the "@" list; `server` marks one of the Discord server who never wrote in this channel. */
export type MentionHit = { id: string; score: number; server?: boolean };
/** A mention in a text: the span it covers and the person. */
export type Mention = { at: number; end: number; id: string };
/** serverPeople's search of one word in one Discord server: who was found, and whether to ask again. */
type PeopleHit = { ids: string[]; archive: string[]; members: string[]; done: boolean; busy: boolean; again: number };
/** dc.wait (main/33-discord-without-the-bridge.ts): the typed "@" state the search waits on, and its timer. */
type DcWait = { mention: unknown; timer: ReturnType<typeof setTimeout> | 0 } | null;

/** Networks whose bridge turns a Matrix mention (a matrix.to link in formatted_body, listed in m.mentions) into
 *  the network's own: mautrix-meta @name, mautrix-whatsapp @number, mautrix-discord <@id>, the Teams bridge <at>.
 *  EduPage and mail have no mentions. */
export const MENTION_APPS = new Set(['messenger', 'instagram', 'whatsapp', 'discord', 'teams']);
export const canMention = (r: Room) => !!r && isChat(r) && !r.archiveOnly && MENTION_APPS.has(r.app!);
/** "@jan" right before the cursor, the start of a mention; '' right after a bare @, null when none is typed. */
export function atWord(text: string, at: number): string | null {
  const m = /(?:^|[\s(])@([^\s@]{0,30})$/.exec(text.slice(0, at));
  return m ? m[1]! : null;
}
const BY_NAME = new Intl.Collator('sk');
const mentionKept = keptFor<MentionHit[]>();
/** The chat's people for the "@…" being typed: by their nickname or the network's name. */
export function mentionHits(r: Room): MentionHit[] {
  const a = S.mention;
  if (!a || a.room !== r.id || a.off || !canMention(r)) return [];
  const query = norm(a.word.normalize('NFKC'));
  // Asked by every redraw while the list is open; the names are gone through once for what was typed.
  const people = joinedPeople(r);
  const here = mentionKept([a, a.word, people], () => people.map(([id]) => {
    const scores = [memberName(r, id), networkName(r, id), mentionName(r, id), handleOf(r, id)].filter(Boolean).map((n) => (query ? nameScore(n, query) : 0)).filter((s) => s >= 0);
    return { id, score: scores.length ? Math.min(...scores) : -1 };
  }).filter((x) => x.score >= 0)
    .map((x) => ({ ...x, label: mentionLabel(r, x.id) }))
    .sort((x, y) => x.score - y.score || BY_NAME.compare(x.label, y.label)).slice(0, 6).map(({ id, score }) => ({ id, score })));
  // Below them, people of the Discord server who never wrote in this channel (from the collected history).
  const inRoom = new Set(here.map((x) => x.id));
  const more = serverPeople(r, a.word).filter((id) => !inRoom.has(id) && r.members.get(id)?.membership !== 'join');
  return [...here, ...more.slice(0, Math.max(0, 8 - here.length)).map((id) => ({ id, score: 99, server: true }))];
}
/** "@" in a channel of a Discord server, from the second letter on: who wrote there in the collected history
 *  (archive, nothing asks Discord), then the server's members whose name starts so, when the bridge's search is
 *  on (GET /v1/guilds/<id>/members, bridge.weft.member_search; one gateway request per prefix, asked once the word
 *  rests). As the bridge's ghosts; a late answer for another word or chat is only kept. */
export function serverPeople(r: Room, word: string): string[] {
  if (r.app !== 'discord' || !r.serverId || norm(word).length < 2) return [];
  const key = `${r.serverId}|${norm(word)}`;
  let hit: PeopleHit = dc.people.get(key)!;
  const current = () => S.mention?.room === r.id && !S.mention.off && dc.people.get(`${r.serverId}|${norm(S.mention.word)}`) === hit;
  if (!hit) {
    hit = { ids: [], archive: [], members: [], done: false, busy: false, again: 0 };
    dc.people.set(key, hit);
    archiveGet<{ people?: { user: string; name: string }[] }>(`/_archive/discord/people?guild=${q(r.serverId!)}&q=${q(norm(word))}`).then((body) => {
      hit.archive = ghosts((body.people || []).map((p: { user: string; name: string }) => ({ id: p.user, name: p.name })));
      found(hit, current);
    }).catch(() => setTimeout(() => dc.people.delete(key), 60e3)); // nobody for a minute, then ask again
  }
  // The rest belongs to one typed state (each input makes a new S.mention): a newer one starts it again, and
  // renders without typing never ask (a silent Discord or a refusal is asked again only on later typing).
  const m = S.mention;
  const now = Date.now();
  if ((dc.wait as DcWait)?.mention !== m) {
    clearTimeout((dc.wait as DcWait)?.timer);
    (dc as { wait: DcWait }).wait = { mention: m, timer: 0 }; // this typed state is seen, asked or not
    if (!hit.done && !hit.busy && now >= hit.again && now >= dc.searchOff) (dc as { wait: DcWait }).wait!.timer = setTimeout(() => {
      // typed on, another chat, closed list, or a search refused meanwhile
      if (S.mention !== m || m!.off || !current() || hit.busy || Date.now() < dc.searchOff) return;
      hit.busy = true;
      call<{ enabled: boolean; members?: { id: string; name?: string }[]; timeout?: boolean }>('GET', `/guilds/${q(r.serverId!)}/members?query=${q(word.normalize('NFKC'))}&limit=10`, undefined, LINKS.find((a) => a.id === 'discord')!.legacy).then((body) => {
        hit.busy = false;
        if (!body.enabled) { dc.searchOff = Date.now() + 10 * 60e3; return; }
        hit.members = ghosts(body.members || []);
        if (body.timeout) hit.again = Date.now() + 60e3; else hit.done = true;
        found(hit, current);
      }).catch((err) => {
        hit.busy = false;
        if (err.errcode === 'M_NOT_FOUND') { hit.done = true; return; } // not one of his servers
        dc.searchOff = Date.now() + (err.status === 503 ? 60e3 : 10 * 60e3); // connecting; an older bridge or none
      });
    }, 400);
  }
  return hit.ids;
}
/** Discord people ({id, name}) as the bridge's ghosts, their names kept for the "@" list. */
export function ghosts(people: { id: string; name?: string }[]): string[] {
  const domain = S.userId!.split(':').slice(1).join(':');
  return people.filter((p) => /^\d+$/.test(p.id)).map((p) => {
    const id = `@discord_${p.id}:${domain}`;
    if (p.name) dc.names.set(id, p.name);
    return id;
  });
}
export function found(hit: PeopleHit, current: () => boolean) {
  hit.ids = [...new Set([...hit.archive, ...hit.members])];
  if (current()) render();
}
/** A person in the "@" list: as memberName, a network's name in plain letters. */
export const mentionLabel = (r: Room, id: string) => ((id !== S.userId && nickOf(id)) || unnamedGhost(r, id) ? memberName(r, id) : mentionName(r, id));
/** Beside the name, on the same line: who outside the channel this is, the network's own name under a nickname,
 *  and the @username the network shows (Instagram's); for a person without a name, their network. */
export function mentionHint(r: Room, id: string, server?: boolean) {
  if (server) return h('small', {}, T('zo servera, tu ešte nepísal'));
  const unnamed = unnamedGhost(r, id);
  const bits = unnamed ? [nickOf(id) && handleOf(r, id) ? `@${handleOf(r, id)}` : '', appOf(r.app)?.name]
    : [nickOf(id) ? mentionName(r, id) : '', handleOf(r, id) ? `@${handleOf(r, id)}` : ''];
  return bits.some(Boolean) ? h('small', {}, bits.filter(Boolean).join(' · ')) : null;
}
/** The picked person goes into the box as "@" and the name their network shows to the others. */
export function useMention(r: Room, id: string) {
  const a = S.mention!;
  const draft = S.drafts.get(r.id) || '';
  const from = a.at - a.word.length - 1;
  const name = `@${mentionName(r, id)}`;
  const rest = draft.slice(a.at);
  const gap = /^\s/.test(rest) ? '' : ' ';
  const text = draft.slice(0, from) + name + gap + rest;
  setDraft(r.id, text);
  picked.set(r.id, [...(picked.get(r.id) || []), { at: from, key: name.toLowerCase(), id }]);
  persistDrafts();
  S.mention = null;
  S.focusComposer = true;
  S.caret = from + name.length + gap.length;
  const box = document.querySelector<HTMLTextAreaElement>(`[data-root="${CSS.escape(r.id)}"]`);
  if (box) { box.value = text; box.setSelectionRange(S.caret, S.caret); }
  drawBox(r);
}

/** A message being edited keeps who its "@Name"s are: its pills, found where their names stand in its text. */
export function keepPicks(key: string, c: Content, text: string) {
  const parts = c.format === 'org.matrix.custom.html' && typeof c.formatted_body === 'string' ? mentionParts(c.formatted_body) : null;
  const picks: Pick[] = [];
  let from = 0;
  for (const x of parts || []) {
    if (typeof x === 'string' || !('user' in x)) continue;
    const at = text.toLowerCase().indexOf(x.text.toLowerCase(), from);
    if (at < 0 || !x.text.startsWith('@')) continue;
    picks.push({ at, key: x.text.toLowerCase(), id: x.user });
    from = at + x.text.length;
  }
  if (picks.length) picked.set(key, picks); else picked.delete(key);
}
export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
/** The people `text` names as "@" and their full name (the network's, or Karchi's nickname for them): each
 *  { at, end, id }. A name picked from the list is that person where it stands, also when the name changed since (a
 *  name the archive brought later); one two people share, and „Bez mena“, count only where they were picked. */
export function mentionsIn(r: Room, text: string, lead = 0, key: string | null = r.id): Mention[] {
  if (!canMention(r) || !text.includes('@')) return [];
  const who = new Map<string, string | null>(); // "@name" in lower case → the id, or null when it is not one person
  for (const [id] of joinedPeople(r)) {
    for (const n of new Set([networkName(r, id), mentionName(r, id), nickOf(id)])) {
      const key = `@${n}`.toLowerCase();
      if (n && n.length > 1) who.set(key, (who.has(key) && who.get(key) !== id) || n === T('Bez mena') ? null : id);
    }
  }
  // Picked from the list: that person where the name stands (`lead`: where the trimmed `text` starts in the draft),
  // also when the text goes on into a longer name of someone else („@Ana“ picked, then „ Maria“ typed).
  const picks = picked.get(key as string) || [];
  // Someone of the Discord server outside this channel: only where he was picked, never by a typed name.
  const outside = picks.filter((x) => r.app === 'discord' && dc.names.has(x.id) && r.members.get(x.id)?.membership !== 'join');
  const joined = (id: string) => r.members.get(id)?.membership === 'join';
  const held = picks.filter((x) => joined(x.id) || outside.includes(x))
    .map((x) => ({ at: x.at - lead, end: x.at - lead + x.key.length, id: x.id, key: x.key }))
    .filter((x) => x.at >= 0 && text.slice(x.at, x.end).toLowerCase() === x.key && !/[\p{L}\p{N}_.@]/u.test(text[x.at - 1] || '')
      && !/[\p{L}\p{N}_]/u.test(text[x.end] || ''))
    .map(({ at, end, id }) => ({ at, end, id })).sort((x, y) => x.at - y.at);
  const names = [...who].filter(([, id]) => id).map(([key]) => key).sort((x, y) => y.length - x.length);
  if (!names.length) return held;
  const re = new RegExp(`(?<![\\p{L}\\p{N}_.@])(?:${names.map(escapeRe).join('|')})(?![\\p{L}\\p{N}_])`, 'giu');
  const typed = [...text.matchAll(re)].filter((m) => !held.some((x) => m.index < x.end && x.at < m.index + m[0].length))
    .map((m) => ({ at: m.index, end: m.index + m[0].length, id: who.get(m[0].toLowerCase())! })).filter((x) => joined(x.id));
  return [...held, ...typed].sort((x, y) => x.at - y.at);
}
/** A text message, with its mentions as the bridges read them: the body as typed, formatted_body with a
 *  matrix.to link for each mentioned person, and m.mentions (mautrix-whatsapp and -discord drop a link whose
 *  person is not listed there). Without a mention it is plain text, as before. */
/** `key`: the draft whose picked names count (null: a text from elsewhere, only names one person has). */
export function textMessage(r: Room, text: string, lead = 0, key: string | null = r.id): Content {
  const found = mentionsIn(r, text, lead, key);
  if (!found.length) return { msgtype: 'm.text', body: text };
  let html = '';
  let at = 0;
  for (const f of found) {
    html += escapeHtml(text.slice(at, f.at)) + `<a href="https://matrix.to/#/${escapeHtml(f.id)}">${escapeHtml(text.slice(f.at, f.end))}</a>`;
    at = f.end;
  }
  html += escapeHtml(text.slice(at));
  return { msgtype: 'm.text', body: text, format: 'org.matrix.custom.html', formatted_body: html.replace(/\n/g, '<br>'),
    'm.mentions': { user_ids: [...new Set(found.map((f) => f.id))] } };
}

/** A message's text with the people it mentions as pills, read from formatted_body as the bridges write it (a
 *  matrix.to link per person); null when it mentions nobody, then the body shows as it is. Only the text and the
 *  links are taken from the HTML, never its markup. */
export const mentionMemo = new Map<string, MentionPart[] | null>();
export function mentionParts(html: string): MentionPart[] | null {
  if (mentionMemo.has(html)) return mentionMemo.get(html)!;
  if (mentionMemo.size > 2000) mentionMemo.clear();
  const parts = readMentions(html);
  mentionMemo.set(html, parts);
  return parts;
}
export function readMentions(html: string): MentionPart[] | null {
  if (!/matrix\.to\/#\/(@|%40)/.test(html)) return null;
  const out: MentionPart[] = [];
  const push = (s: string) => { if (typeof out.at(-1) === 'string') (out[out.length - 1] as string) += s; else out.push(s); };
  const block = /^(P|DIV|LI|BLOCKQUOTE|H[1-6]|PRE|TR|UL|OL)$/;
  const walk = (node: Node) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) { push((n as Text).data); continue; }
      if (n.nodeType !== 1 || /^(MX-REPLY|SCRIPT|STYLE|TEMPLATE|HEAD|TITLE)$/.test((n as Element).tagName)) continue;
      if ((n as Element).tagName === 'BR') { push('\n'); continue; }
      if ((n as Element).tagName === 'IMG') { push((n as Element).getAttribute('alt') || (n as Element).getAttribute('title') || ''); continue; } // a custom emoji as its :name:
      const user = (n as Element).tagName === 'A' && /^https:\/\/matrix\.to\/#\/((?:@|%40)[^/?#]+)/.exec((n as Element).getAttribute('href') || '')?.[1];
      if (user) { out.push({ user: decodeURIComponent(user), text: n.textContent! }); continue; }
      const room = (n as Element).tagName === 'A' && roomOfLink((n as Element).getAttribute('href') || '');
      if (room) { out.push({ room, text: n.textContent! }); continue; }
      const isBlock = block.test((n as Element).tagName);
      if (isBlock && out.length && !/\n$/.test(typeof out.at(-1) === 'string' ? out.at(-1) as string : '')) push('\n');
      walk(n);
      if (isBlock) push('\n');
    }
  };
  walk(new DOMParser().parseFromString(html, 'text/html').body);
  if (typeof out.at(-1) === 'string') out[out.length - 1] = (out.at(-1) as string).replace(/\n+$/, '');
  return out.some((x) => typeof x !== 'string') ? out : null;
}
/** The pills of a message's mentions; Karchi's own stands out. */
export function mentionText(parts: MentionPart[], find: string) {
  return parts.map((x) => (typeof x === 'string' ? linkified(x, find) : 'room' in x ? roomLink(x.room, x.text, find)
    : h('span', { class: `mention${x.user === S.userId ? ' me' : ''}` }, `@${bareName(x.text.replace(/^@/, ''))}`)));
}
