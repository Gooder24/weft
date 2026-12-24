import { createLinkReader, linksIn, fromBridge, readsItself, card as linkCard, HELD } from '../links.ts';
import type { LinkRead } from '../links.ts';
import { T } from '../i18n.ts';
import type { Content, Ev, Room } from '../types.ts';
import { S, call, h, media, q, render, refreshNews } from './all.ts';
// ------------------------------------------------------------------ shared links

/* Under a message, each link it carries (at most three) as a card: what the bridge said about it at once, then what
 * the reader on asus found (server/links/index.ts). A card is asked for when it comes into sight, never for history
 * nobody looks at. The text and its link stay as they were above the card. */
export const linkReader = createLinkReader({
  request: (url) => call<LinkRead>('GET', `/resolve?url=${q(url)}`, undefined, '/_links', AbortSignal.timeout(30000)),
  changed: (url) => cardsChanged(linkEvents.get(url)),
});
export const linkEvents = new Map<string, Set<string>>(); // url -> event ids whose bubble shows it
export const linkVer = new Map<string, number>(); // event id -> how often its cards changed (part of the bubble's memo)
export const linkOpen = new Set<string>(); // `${event}|${url}` whose description is shown whole
export const linkPics = new Map<string, string>(); // preview image url -> blob url, '' while loading or when it failed
const picEvents = new Map<string, Set<string>>(); // preview image url -> event ids whose bubble shows it
export let linkSight: IntersectionObserver | null = null;

function cardsChanged(events: Iterable<string> = []) {
  for (const id of events) linkVer.set(id, (linkVer.get(id) || 0) + 1);
  refreshNews();
}

export function linkPic(url: string, id: string) {
  (picEvents.get(url) || picEvents.set(url, new Set()).get(url)!).add(id);
  if (!linkPics.has(url)) {
    linkPics.set(url, '');
    fetch(`/_links/image?url=${q(url)}`, { headers: { Authorization: `Bearer ${S.token}` }, signal: AbortSignal.timeout(20000) })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => { if (blob) { linkPics.set(url, URL.createObjectURL(blob)); cardsChanged(picEvents.get(url)); } })
      .catch(() => {});
  }
  return linkPics.get(url);
}

export function linkCards(r: Room, ev: Ev, c: Content, text: string) {
  if (ev.pending) return null;
  // matrix.to shows only its own page ("You're invited to talk on Matrix"): a chat or person it names is no card.
  const links = linksIn(text).filter((url) => !/^https:\/\/matrix\.to\//.test(url));
  if (!links.length) return null;
  const bridge = fromBridge(c, links);
  return links.map((url) => {
    (linkEvents.get(url) || linkEvents.set(url, new Set()).get(url)!).add(ev.event_id);
    const read = linkReader.get(url);
    const held = read === undefined && !readsItself(url, r.app!);
    const k = linkCard(url, bridge.get(url), held ? HELD : read && read.status ? read : null);
    const pic = k.image.startsWith('mxc://') ? media(k.image, 96) : k.image ? linkPic(k.image, ev.event_id) : '';
    const key = `${ev.event_id}|${url}`;
    const open = linkOpen.has(key);
    const toggle = k.description.length > 140 || k.transcript.length > 140 ? (e: Event) => { e.stopPropagation(); if (open) linkOpen.delete(key); else linkOpen.add(key); linkVer.set(ev.event_id, (linkVer.get(ev.event_id) || 0) + 1); render(); } : null;
    const state = k.status === 'loading' ? T('Načítavam, čo je za odkazom…')
      : ['ok', 'partial', 'bridge'].includes(k.status) ? k.transcript // where the card came from only confused; `weft read` still prints it
      : k.reason || T('Obsah odkazu sa nedá načítať.');
    const ask = held ? h('button', { class: 'linkbtn', onclick: (e: Event) => { e.stopPropagation(); linkReader.want(url); linkVer.set(ev.event_id, (linkVer.get(ev.event_id) || 0) + 1); render(); } }, T('Načítať')) : null;
    return h('div', { class: `lcard${toggle ? ' more' : ''}`, 'data-key': url, 'data-link': read === undefined && !held ? url : null, title: url, onclick: toggle },
      k.image ? h('div', { class: 'lpic' }, pic ? h('img', { src: pic, alt: '' }) : null) : null,
      h('div', { class: 'lmeta' },
        h('small', { class: 'lhead' }, `${k.name} · ${k.kindName}${k.author ? ` · ${k.author}` : ''}`),
        k.title ? h('b', {}, k.title) : null,
        k.description ? h('p', { class: open ? 'open' : '' }, k.description) : null,
        state || ask ? h('small', { class: open ? 'lstate open' : 'lstate' }, state, ask && ' ', ask) : null));
  });
}


export const setLinkSight = (v: typeof linkSight) => (linkSight = v);
