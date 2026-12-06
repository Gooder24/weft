import type { Content, Ev, Overlay, Room, RoomModel } from '../types.ts';
import { T } from '../i18n.ts';

/** A picture the viewer pages through: a chat's message, or a picture made from an archived file, an EduPage notice or a post's item. */
type Pic = { event_id: string; sender: string; origin_server_ts: number; content: Content };
/** Who sent a picture, as the viewer's head names it. */
type Who = { name?: string; avatar?: string };
/** What the viewer pages through (viewerSource): its pictures, oldest first, what each shows and who sent it; `more` loads older ones. */
type Source = { list: Pic[]; content: (ev: Pic) => Content; who: (ev: Pic) => Who; done: boolean; more?: () => unknown };
/** A Space held over a video: the viewer it belongs to, the video, its timer, and the speed it goes back to once the fast play began. */
type SpaceHold = { o: Overlay; video: HTMLVideoElement; timer: ReturnType<typeof setTimeout>; rate?: number };
import { icon } from '../icons.ts';
import { S, avatar, contentOf, copyFile, copyNote, fileOf, dayLabel, download, eduParts, eduTimeline, fullDate, gal, galFiles, galKey, galleryViewerView, h, isRedacted, loadContext, loadRoomHistory, media, mediaInPlace, memberName, nameOf, openForward, openOverlay, render, roomModel, shareLink, statusPosts, timeLabel } from './all.ts';
// ------------------------------------------------------------------ photo viewer

/** The chat's pictures and videos, oldest first: what the viewer pages through. A shared post's photos each count,
 *  and so do an old message's from the archive. */
export function galleryOf(r: Room) {
  const m = roomModel(r);
  return m.messages.filter((ev) => !ev.pending && !isRedacted(m, ev)).flatMap((ev) => {
    if (ev.archiveFiles) return archiveMedia(ev);
    const c = contentOf(m, ev);
    if (ev.type !== 'm.sticker' && !['m.image', 'm.video'].includes(c.msgtype!)) return [];
    const items = carouselOf(ev, c);
    return items.length ? items : [ev];
  });
}
/** An old message's photos and videos the archive keeps (an export, a bridge's older pages), as the viewer's picture
 *  events `<message id>#a<n>` with the content a homeserver message would have; `file` is the archive's row. Only a
 *  file on asus or the homeserver: a Discord one not downloaded yet waits for a click (its first fetch asks Discord). */
export function archiveMedia(ev: Ev) {
  return (ev.archiveFiles || []).flatMap((f, n) => {
    const mime = String(f?.mime || '');
    // A voice message may be an .mp4 too: only a plain file goes by its type.
    const kind = f?.kind === 'image' || f?.kind === 'video' ? f.kind : f?.kind === 'file' ? (/^(image|video)\//.exec(mime) || [])[1] : null;
    // Pictures a browser cannot draw (HEIC, SVG) stay files.
    if (f?.here !== true || !kind || /hei[cf]|svg/.test(mime)) return [];
    const info = { mimetype: mime, size: f.size as number | undefined, ...(f.w && f.h ? { w: f.w as number, h: f.h as number } : {}), ...(f.dur ? { duration: f.dur as number } : {}) };
    return [{ event_id: `${ev.event_id}#a${n}`, sender: ev.sender, origin_server_ts: ev.origin_server_ts, file: f,
      content: { msgtype: kind === 'video' ? 'm.video' : 'm.image', url: `archive:${f.id}`, body: f.name as string | undefined, info } }];
  });
}
/** A shared Instagram post with several photos or videos (the bridge lists them in com.beeper.meta.carousel), as
 *  the viewer's picture events `<event id>#<n>` in the post's order; their content is the item itself. */
export function carouselOf(ev: Ev, c: Content) {
  const items = (c?.['com.beeper.meta.carousel'] as { items?: Content[] } | undefined)?.items;
  const list = Array.isArray(items) ? items.filter((it) => typeof it?.url === 'string' && ['m.image', 'm.video'].includes(it.msgtype!)) : [];
  return list.length > 1 ? list.map((it, n) => ({ event_id: `${ev.event_id}#${n}`, sender: ev.sender, origin_server_ts: ev.origin_server_ts, content: it })) : [];
}
/** Under a shared post's picture: each of its photos and videos small, a click shows that one large. */
export function carouselStrip(r: Room, ev: Ev, c: Content) {
  const items = ev.pending ? [] : carouselOf(ev, c);
  if (!items.length) return null;
  return h('div', { class: 'mcarousel' }, items.map((it, n) => h('button', {
    class: `mthumb${it.content.url === c.url ? ' on' : ''}`, 'data-key': it.event_id, title: T`${n + 1} z ${items.length}`,
    onclick: (e: MouseEvent) => { e.stopPropagation(); openViewer(r, it.event_id); },
  }, it.content.msgtype === 'm.video' && !it.content.info?.thumbnail_url ? null
    : mediaInPlace(it.content.msgtype === 'm.video' ? it.content.info!.thumbnail_url! : it.content.url!, 96, (url) => h('img', { src: url, alt: '' }), () => h('span', { class: 'mwait' })),
  it.content.msgtype === 'm.video' ? h('span', { class: 'play' }, icon('play')) : null)));
}
export const openViewer = (r: Room, eventId: string) => openOverlay('image', { room: r.id, event: eventId, zoom: 1, x: 0, y: 0 });
/** Pictures a teacher pinned to an EduPage homework, as the viewer's picture events `<notice id>#<n>`. */
export function eduPictures(ev: Ev | null | undefined) {
  if (!ev) return [];
  const { files } = eduParts(ev);
  return files.flatMap((f, i) => (typeof f?.url === 'string' && String(f.mimetype).startsWith('image/') ? [{
    event_id: `${ev.event_id}#${i}`, sender: ev.sender, origin_server_ts: ev.origin_server_ts,
    content: { msgtype: 'm.image', url: f.url, body: f.name, info: { w: f.w, h: f.h, mimetype: f.mimetype } },
  }] : []));
}
/** What the viewer pages through: a chat's pictures and videos, or one EduPage homework's pictures. */
export function viewerSource(o: Overlay): Source {
  // A calendar event's photos (main/42-calendar.ts calPhotoStrip): o.photos, named by the event's title.
  if (o.photos) {
    const list = (o.photos as string[]).map((url) => ({ event_id: url, sender: '', origin_server_ts: Number(o.ts) || Date.now(), content: { msgtype: 'm.image', url, body: String(o.title || '') } }));
    return { list, content: (ev: Pic) => ev.content, who: () => ({ name: String(o.title || '') }), done: true };
  }
  if (o.edu) {
    return { list: eduPictures(eduTimeline().find((ev) => ev.event_id === o.edu)), content: (ev: Pic) => ev.content,
      who: (ev: Pic) => ({ name: nameOf(ev.sender) }), done: true };
  }
  const r = S.rooms.get(o.room!);
  if (!r) return { list: [], content: () => ({}), who: () => ({}), done: true };
  const m = roomModel(r);
  if (o.statusOf) {
    return { list: statusPosts(o.statusOf as string[]).filter((ev) => ['m.image', 'm.video'].includes(ev.content?.msgtype!)).reverse(),
      content: (ev: Pic) => contentOf(m, ev as Ev), done: true, who: () => (o.statusWho as Who | undefined) || {} }; // the status room knows no names
  }
  return { list: galleryOf(r), content: (ev: Pic) => contentOf(m, ev as Ev), done: r.matrixDone, more: () => loadRoomHistory(r),
    who: (ev: Pic) => ({ name: memberName(r, ev.sender), avatar: r.members.get(ev.sender)?.avatar }) };
}
export function stepViewer(d: number) {
  const o = S.overlay!;
  viewerSpaceUp(null, false); // a held Space belongs to the video being left
  if (o.gallery) {
    if (!gal?.items[o.index! + d]) return;
    Object.assign(o, { index: o.index! + d, zoom: 1, x: 0, y: 0 });
    gal!.sel = o.index!;
    return render();
  }
  const { list } = viewerSource(o);
  const next = list[list.findIndex((ev) => ev.event_id === o.event) + d];
  if (!next) return;
  Object.assign(o, { event: next.event_id, zoom: 1, x: 0, y: 0 });
  render();
}
export let viewerVideo: { src: string; el: HTMLElement } | null = null; // { src, el }: kept across renders so a playing video does not restart

/** Full screen picture: arrows or the wheel page through the chat, Ctrl+wheel or a double click zooms. */
export function viewerView(o: Overlay) {
  if (o.gallery) return galleryViewerView(o as Overlay & { index: number; zoom: number });
  const close = () => { S.overlay = null; render(); };
  const src = viewerSource(o);
  const { list } = src;
  const i = list.findIndex((ev) => ev.event_id === o.event);
  const ev = list[i];
  if (!ev) return h('div', { class: 'veil dark', onclick: close }, h('div', { class: 'empty' }, T('Obrázok už v chate nie je.')));
  // Older pictures come in as the first loaded one is reached.
  if (i < 3 && !src.done) setTimeout(src.more!); // the archive has no pictures
  const c = src.content(ev);
  const who = src.who(ev);
  const video = c.msgtype === 'm.video';
  for (const n of [list[i - 1], list[i + 1]]) if (n && src.content(n).msgtype !== 'm.video') media(src.content(n).url!);
  const full = media(c.url!);
  let stage: HTMLElement;
  if (video) {
    if (full && viewerVideo?.src !== full) viewerVideo = { src: full, el: playerVideo(full) };
    stage = full ? viewerVideo!.el : h('div', { class: 'empty' }, T('Načítavam…'));
  } else {
    // The chat's small picture stands in, at full size, until the whole one arrives.
    const shown = full || media(c.url!, 480);
    const w = c.info?.w;
    const hgt = c.info?.h;
    const fit = w && hgt ? Math.min(1, innerWidth * 0.94 / w, (innerHeight - 140) / hgt) : 0;
    stage = shown ? h('img', {
      class: `vimg${o.zoom! > 1 ? ' zoomed' : ''}`, src: shown, alt: c.body || '', draggable: false,
      style: { transform: `translate(${o.x}px, ${o.y}px) scale(${o.zoom})`, ...(fit ? { width: `${Math.round(w! * fit)}px`, height: `${Math.round(hgt! * fit)}px` } : {}) },
      ondblclick: (e: MouseEvent) => zoomAt(o, e.currentTarget as HTMLElement, o.zoom! > 1 ? 1 : 2.5, e.clientX, e.clientY),
      onpointerdown: (e: PointerEvent) => panViewer(e, o),
    }) : h('div', { class: 'empty' }, T('Načítavam…'));
  }
  const ts = ev.origin_server_ts;
  const stop = (e: Event) => e.stopPropagation();
  return h('div', {
    class: 'veil dark viewer',
    onclick: (e: MouseEvent) => { if (o.dragged) o.dragged = false; else if (e.target === e.currentTarget || (e.target as Element).classList.contains('vstage')) close(); },
    onwheel: (e: WheelEvent) => viewerWheel(e, o),
  },
  h('div', { class: 'vhead', onclick: stop },
    avatar(who.avatar!, who.name!, 32, 'mav'),
    h('div', { class: 'vwho' }, h('b', {}, who.name), h('small', {}, `${dayLabel(ts)} ${timeLabel(ts)}`)),
    list.length > 1 ? h('span', { class: 'vcount', title: src.done ? '' : T('Staršie obrázky sa ešte načítavajú') }, T`${i + 1} z ${list.length}${src.done ? '' : '+'}`) : null,
    shareLink(c) ? h('button', { class: 'vbtn', title: T('Preposlať…'), onclick: () => openForward(shareLink(c)) }, icon('forward')) : null,
    copyNote ? h('span', { class: 'vnote', role: 'status' }, copyNote) : null,
    viewerCanCopy(c) ? h('button', { class: 'vbtn word', title: video ? T('Kopírovať video (Ctrl+C)') : T('Kopírovať fotku (Ctrl+C)'), onclick: () => viewerCopy(o) }, icon('copy'), h('span', {}, T('Kopírovať'))) : null,
    h('button', { class: 'vbtn', title: T('Stiahnuť (Ctrl+S)'), onclick: () => viewerDownload(o) }, icon('download')),
    h('button', { class: 'vbtn', title: T('Zavrieť (Esc)'), onclick: close }, icon('close'))),
  h('div', { class: 'vstage' }, stage, o.fast ? h('span', { class: 'vfast' }, '2×') : null),
  i > 0 ? h('button', { class: 'vnav vprev', title: T('Predošlý (Ctrl+←)'), onclick: (e: MouseEvent) => { stop(e); stepViewer(-1); } }, icon('chevron-left')) : null,
  i < list.length - 1 ? h('button', { class: 'vnav vnext', title: T('Ďalší (Ctrl+→)'), onclick: (e: MouseEvent) => { stop(e); stepViewer(1); } }, icon('chevron-right')) : null);
}

/** The viewer's file can go to the clipboard: a photo always, a video only in the desktop app. */
const viewerCanCopy = (c: Content) => c.msgtype !== 'm.video' || !!window.desktop?.copyFile;
/** Ctrl+C or the copy button in the viewer: the photo (or video) in front. */
export function viewerCopy(o: Overlay) {
  if (o.gallery) {
    const it = gal?.items[o.index!];
    const url = it && galFiles.get(galKey(it));
    if (!url || (it.kind === 'video' && !window.desktop?.copyFile)) return;
    return void copyFile(it.kind === 'video' ? 'file' : 'image', async () => (await fetch(url)).blob(), `${fullDate(it.ts).replace(/\. /g, '-')} ${timeLabel(it.ts).replace(':', '.')}.${it.kind === 'video' ? 'mp4' : 'jpg'}`);
  }
  const src = viewerSource(o);
  const ev = src.list.find((x) => x.event_id === o.event);
  if (!ev) return;
  const c = src.content(ev);
  if (!c.url || !viewerCanCopy(c)) return;
  void copyFile(c.msgtype === 'm.video' ? 'file' : 'image', () => fileOf(c.url!), String(c.filename || c.body || 'video.mp4'));
}

export function viewerDownload(o: Overlay) {
  if (o.gallery) {
    const it = gal?.items[o.index!];
    const url = it && galFiles.get(galKey(it));
    if (url) h('a', { href: url, download: `${fullDate(it.ts).replace(/\. /g, '-')} ${timeLabel(it.ts).replace(':', '.')}.${it.kind === 'video' ? 'mp4' : 'jpg'}` }).click();
    return;
  }
  const src = viewerSource(o);
  const ev = src.list.find((x) => x.event_id === o.event);
  if (!ev) return;
  const c = src.content(ev);
  let name = c.filename || c.body || 'obrazok';
  const ext = (c.info?.mimetype || '').split('/')[1]?.replace('jpeg', 'jpg').replace('quicktime', 'mov');
  if (ext && !/\.\w{2,4}$/.test(name)) name += `.${ext}`;
  download(c.url!, name);
}

/** Zooms to `z` keeping the point under (mx, my) where it is; at 1 the picture sits centered again. */
export function zoomAt(o: Overlay, img: HTMLElement, z: number, mx: number, my: number) {
  z = Math.min(8, Math.max(1, z));
  const box = img.getBoundingClientRect(); // scaled around its center, so the center has only moved by (x, y)
  const cx = box.left + box.width / 2 - o.x!;
  const cy = box.top + box.height / 2 - o.y!;
  const k = z / o.zoom!;
  o.x = z === 1 ? 0 : mx - cx - k * (mx - cx - o.x!);
  o.y = z === 1 ? 0 : my - cy - k * (my - cy - o.y!);
  o.zoom = z;
  img.style.transform = `translate(${o.x}px, ${o.y}px) scale(${z})`;
  img.classList.toggle('zoomed', z > 1);
}

export function viewerWheel(e: WheelEvent, o: Overlay) {
  e.preventDefault();
  const img = document.querySelector<HTMLElement>('.vimg');
  const now = performance.now();
  if (img && (e.ctrlKey || o.zoom! > 1)) {
    const was = o.zoom!;
    zoomAt(o, img, o.zoom! * Math.exp(-Math.max(-100, Math.min(100, e.deltaY)) * 0.004), e.clientX, e.clientY);
    if (was > 1 && o.zoom === 1) o.wheelLock = now + 500; // zoomed back out: the same flick does not page on
    return;
  }
  if (now < (o.wheelLock || 0)) return;
  o.wheelSum = (o.wheelSum || 0) + (Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX);
  if (Math.abs(o.wheelSum!) < 50) return;
  const d = Math.sign(o.wheelSum!);
  o.wheelSum = 0;
  o.wheelLock = now + 280; // one picture per wheel notch, and a touchpad flick does not race through all
  stepViewer(d);
}

export function panViewer(e: PointerEvent, o: Overlay) {
  if (o.zoom! <= 1 || e.button !== 0) return;
  const img = e.currentTarget as HTMLElement;
  img.setPointerCapture(e.pointerId);
  let last = { x: e.clientX, y: e.clientY };
  img.onpointermove = (m) => {
    o.x! += m.clientX - last.x;
    o.y! += m.clientY - last.y;
    if (Math.abs(m.clientX - e.clientX) + Math.abs(m.clientY - e.clientY) > 3) o.dragged = true;
    last = { x: m.clientX, y: m.clientY };
    img.style.transform = `translate(${o.x}px, ${o.y}px) scale(${o.zoom})`;
  };
  img.onpointerup = () => { img.onpointermove = null; setTimeout(() => { o.dragged = false; }, 0); };
}

/** The viewer's keys: arrows page, + - 0 zoom, Ctrl+S downloads. True when the key was the viewer's. */
/** Keys in the viewer: Ctrl+← → page through the files; on a video ← → move 5 s and Space plays or pauses, held down
 *  it plays twice as fast until let go (viewerSpaceUp); on a picture ← → page too. */
export function viewerKey(e: KeyboardEvent) {
  const o = S.overlay!;
  const mod = e.ctrlKey || e.metaKey;
  const img = document.querySelector<HTMLElement>('.vimg');
  const video = document.querySelector<HTMLVideoElement>('.veil.viewer video');
  const middle = (): [number, number] => { const b = img!.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; };
  const arrow = e.altKey || e.shiftKey ? 0 : e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
  if (arrow && (mod || !video)) stepViewer(arrow);
  else if (arrow) video!.currentTime = Math.max(0, Math.min(video!.duration || Infinity, video!.currentTime + arrow * 5));
  else if (e.key === ' ' && !mod && !e.altKey) { if (video && !e.repeat && !spaceHold) holdSpace(o, video); } // on a picture: nothing
  else if (mod && e.key.toLowerCase() === 's') viewerDownload(o);
  else if (mod && !e.shiftKey && e.key.toLowerCase() === 'c' && getSelection()?.isCollapsed !== false) viewerCopy(o);
  else if (!mod && img && ['+', '='].includes(e.key)) zoomAt(o, img, o.zoom! * 1.5, ...middle());
  else if (!mod && img && e.key === '-') zoomAt(o, img, o.zoom! / 1.5, ...middle());
  else if (!mod && img && e.key === '0') zoomAt(o, img, 1, ...middle());
  else return false;
  e.preventDefault();
  return true;
}
addEventListener('resize', () => ['image', 'forward', 'relay'].includes(S.overlay?.kind!) && render()); // pickers follow the chat pane

/** The viewer's video. A click on it or its controls gives focus back to the page at once: a focused video would
 *  answer Space and the arrows itself, on top of viewerKey (Space played and paused again, or the keys died). */
export const playerVideo = (src: string) => h('video', { class: 'full', src, controls: true, autoplay: true, onfocus: (e: FocusEvent) => { const v = e.currentTarget as HTMLElement; setTimeout(() => v.blur()); } });

export let spaceHold: SpaceHold | null = null; // { timer, o, video, rate }: Space down over the viewer's video; `rate` once it went fast
export function holdSpace(o: Overlay, video: HTMLVideoElement) {
  spaceHold = { o, video, timer: setTimeout(() => {
    // Paged on or closed meanwhile: that video is not the one in front any more.
    if (!spaceHold || S.overlay !== o || !video.isConnected) return;
    spaceHold.rate = video.playbackRate;
    video.playbackRate = 2;
    video.play().catch(() => {});
    o.fast = true;
    // Drawing the mark rebuilds the viewer, which would take the video out of full screen: there it goes without.
    if (!document.fullscreenElement) render();
  }, 300) };
}
/** Space let go: a short press plays or pauses, after holding the video goes back to its speed and plays on.
 *  `toggle` false only ends the hold (the window lost the key, the viewer paged on). */
export function viewerSpaceUp(e: KeyboardEvent | null, toggle = true) {
  if (!spaceHold) return;
  const { timer, o, video, rate } = spaceHold;
  spaceHold = null;
  clearTimeout(timer);
  e?.preventDefault();
  if (rate) video.playbackRate = rate;
  if (o.fast) { o.fast = false; if (!document.fullscreenElement) render(); }
  if (!rate && toggle && S.overlay === o && video.isConnected) { if (video.paused) video.play().catch(() => {}); else video.pause(); }
}
document.addEventListener('keyup', (e) => { if (e.key === ' ') viewerSpaceUp(e); });
addEventListener('blur', () => viewerSpaceUp(null, false)); // the window lost the key: never stuck fast
// Back from full screen, the viewer draws what changed there (the 2× mark it skipped).
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && S.overlay?.kind === 'image') render(); });

export function jumpTo(r: Room, eventId: string) {
  S.focusEvent = eventId;
  S.focusScrolled = null;
  loadContext(r, eventId);
  render();
}


export const setViewerVideo = (v: typeof viewerVideo) => (viewerVideo = v);
