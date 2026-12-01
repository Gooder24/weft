import { T } from '../i18n.ts';
import type { CallError, Content, GifFormat, GifResult, Overlay, Room } from '../types.ts';
import { S, call, checkReply, cmdInput, failLocal, fileContent, h, listScroll, noteHeldReply, openOverlay, pointerMoved, q, render, replyNote, replyRel, sendAgain, settleChat, txnId } from './all.ts';
// ------------------------------------------------------------------ GIFs

/** Sends a GIF picked from KLIPY at once, as Messenger does. WhatsApp plays GIFs only as looping mp4 videos
 *  (the bridge has no ffmpeg to convert one), every other network takes the GIF file itself. */
export async function sendGif(r: Room, g: GifResult) {
  const reply = replyRel(r);
  if (reply === false) return alert(replyNote(r));
  noteHeldReply(r);
  S.overlay = null;
  const wa = r.app === 'whatsapp';
  const mf: Record<string, GifFormat | undefined> = g.media_formats || {};
  const pick = wa ? mf.mp4 : mf.mediumgif || mf.gif;
  const url = pick?.url;
  if (!url) return alert(T('Tento GIF sa nedá poslať.'));
  const [w, hh] = pick!.dims || [];
  const wh = { w: w || undefined, h: hh || undefined };
  const replyWas = reply ? S.replyTo : null;
  S.replyTo = null;
  const txn = txnId();
  const shown = { msgtype: 'm.image', body: 'GIF', info: wh, local: mf.tinygif?.url || mf.mediumgif?.url };
  r.pending.set(txn, { event_id: txn, type: 'm.room.message', pending: true, sender: S.userId!, origin_server_ts: Date.now(), content: shown });
  S.focusComposer = true;
  render();
  const build = async () => {
    const download = await fetch(url);
    if (!download.ok) throw new Error(`klipy ${download.status}`);
    const file = new File([await download.blob()], wa ? 'gif.mp4' : 'gif.gif', { type: wa ? 'video/mp4' : 'image/gif' });
    const content = (await fileContent(file)) as Content;
    Object.assign(content.info!, wh);
    if (wa) {
      content.msgtype = 'm.video';
      Object.assign(content.info!, { 'fi.mau.gif': true, 'fi.mau.loop': true, 'fi.mau.autoplay': true, 'fi.mau.hide_controls': true, 'fi.mau.no_audio': true });
    }
    if (reply) content['m.relates_to'] = reply;
    return content;
  };
  try {
    const content = await build();
    await checkReply(r, content);
    const res = await call<{ event_id?: string }>('PUT', `/rooms/${q(r.id)}/send/m.room.message/${txn}`, content);
    settleChat(r, txn, res, content);
    // KLIPY ranks its results by what people send; its terms ask every app to tell it.
    gifKey().then((key) => (key && fetch(`${KLIPY}/registershare?key=${q(key)}&id=${q(g.id)}&locale=sk_SK&country=SK${g.query ? `&q=${q(g.query)}` : ''}`)) as Promise<Response> | null).catch(() => {});
  } catch (err) {
    // Held: the text being written still answers the same message, so Enter on it asks again.
    if ((err as CallError & { held?: boolean })?.held && replyWas && !S.replyTo) { S.replyTo = replyWas; render(); }
    failLocal(r, txn, err as CallError, () => sendAgain(r, 'm.room.message', shown, build, txn));
  }
}

// GIFs come from KLIPY with one key for the whole server: asus `~/matrix-spike/app/gifs.json` = {"klipy": "<key>"},
// kept out of git. Nobody sets anything up in Weft. KLIPY's terms want the browser to ask it and load its media
// directly (no proxy, no cache), so the key reaches the client; a KLIPY key is not a secret.
export const KLIPY = 'https://api.klipy.com/v2';
export let gifKeyAsk: Promise<string | null> | null = null;
/** The server's KLIPY key, or null when it has none (asked again at the next picker). */
export function gifKey(): Promise<string | null> {
  gifKeyAsk ||= fetch('/gifs.json', { cache: 'no-store' }).then((res) => res.json()).then((c: { klipy?: string } | null) => c?.klipy || null, () => null)
    .then((key) => { if (!key) gifKeyAsk = null; return key; });
  return gifKeyAsk;
}

export let gifTimer: ReturnType<typeof setTimeout> | number = 0;
/** KLIPY's featured GIFs, or what `o.query` finds; in Slovak first. */
export function searchGifs(o: Overlay) {
  clearTimeout(gifTimer);
  gifTimer = setTimeout(async () => {
    const query = o.query!.trim();
    try {
      const key = await gifKey();
      if (S.overlay !== o) return;
      if (!key) { o.nokey = true; return render(); }
      o.nokey = false;
      const what = query ? `search?q=${q(query)}&` : 'featured?';
      const res = await fetch(`${KLIPY}/${what}key=${q(key)}&limit=30&locale=sk_SK&country=SK&contentfilter=low&media_filter=tinygif,tinygifpreview,mediumgif,gif,mp4`);
      if (res.status === 401 || res.status === 403 || res.status === 404) throw new Error('key');
      const data: { results?: GifResult[] } = await res.json();
      if (S.overlay !== o || o.query!.trim() !== query) return;
      Object.assign(o, { gifs: (data.results || []).map((g) => ({ ...g, query })), error: '', index: 0 });
    } catch (err) {
      if (S.overlay !== o) return;
      o.error = (err as CallError).message === 'key' ? T('KLIPY kľúč tohto servera neprijal.') : T('KLIPY neodpovedá. Skús to o chvíľu.');
    }
    render();
  }, o.gifs ? 300 : 0); // the first list comes at once, typing waits for a pause
}

export function openGifs(r: Room, query: string = '') {
  if (r?.archiveOnly) return;
  openOverlay('gif', { room: r.id, query, gifs: null });
  searchGifs(S.overlay!);
}

export function gifView(o: Overlay) {
  const r = S.rooms.get(o.room!)!;
  if (o.nokey) return [h('div', { class: 'rsec' }, 'GIFy'), h('div', { class: 'empty' }, T('GIFy na tomto serveri ešte nie sú zapnuté.'))];
  const gifs: GifResult[] = o.gifs || [];
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  o.flat = gifs.map((g) => () => sendGif(r, g));
  return [
    cmdInput(o, T('Hľadať GIF… (Enter pošle vybraný)')),
    o.error ? h('div', { class: 'empty' }, o.error)
      : !o.gifs ? h('div', { class: 'empty' }, T('Načítavam…'))
        : !gifs.length ? h('div', { class: 'empty' }, T('Nič sa nenašlo.'))
          : h('div', { class: 'gifs', ...listScroll(o) }, gifs.map((g, i) => h('button', {
            class: `gifcell${i === o.index ? ' on' : ''}`, title: g.content_description || g.title || 'GIF',
            onmousemove: (ev: MouseEvent) => { if (pointerMoved(o, ev) && o.index !== i) { o.index = i; render(); } },
            onclick: () => o.flat![i]!(),
          }, h('img', { src: (still && g.media_formats?.tinygifpreview?.url) || g.media_formats?.tinygif?.url, alt: g.content_description || g.title || '', loading: 'lazy' })))),
    h('div', { class: 'gifsource' }, 'Powered by KLIPY'),
  ];
}

export const gifEls = new Map<string, HTMLVideoElement>(); // event id -> <video> of a GIF, kept across renders so it does not restart
// A GIF plays only while it is on screen, and not at all when the system asks for less motion.
export const gifSeen = new IntersectionObserver((seen: IntersectionObserverEntry[]) => {
  for (const e of seen) {
    if (e.isIntersecting && !matchMedia('(prefers-reduced-motion: reduce)').matches) (e.target as HTMLVideoElement).play().catch(() => {});
    else (e.target as HTMLVideoElement).pause();
  }
});
export function gifVideo(id: string, url: string) {
  let el = gifEls.get(id);
  if (!el || el.dataset.src !== url) {
    el = h('video', { src: url, loop: true, playsInline: true, disablePictureInPicture: true, 'data-src': url }) as HTMLVideoElement;
    el.muted = true;
    gifEls.set(id, el);
    gifSeen.observe(el);
  }
  return el;
}
export const stillEls = new Map<string, HTMLVideoElement>(); // event id -> <video> paused on an early frame, for a video sent without a thumbnail
export function videoStill(id: string, url: string) {
  let el = stillEls.get(id);
  if (!el || el.dataset.src !== url) {
    el = h('video', { src: `${url}#t=0.1`, preload: 'metadata', muted: true, playsInline: true, disablePictureInPicture: true, 'data-src': url }) as HTMLVideoElement;
    stillEls.set(id, el);
  }
  return el;
}
/** GIFs and video stills of chats no longer open are let go. */
export function pruneGifs(r: Room) {
  for (const [id, el] of gifEls) if (!r.events.has(id)) { gifSeen.unobserve(el); gifEls.delete(id); }
  for (const id of stillEls.keys()) if (!r.events.has(id)) stillEls.delete(id);
}
