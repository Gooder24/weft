import { T } from '../i18n.ts';
import { icon } from '../icons.ts';
import type { Content, Ev, MediaInfo, Room, RoomModel } from '../types.ts';
import { locationCard, ARCHIVE_KINDS, S, archiveDownload, archiveMedia, callLabel, callOf, carouselOf, carouselStrip, contentOf, download, fetchReel, findIn, forwardOf, forwardView, gifVideo, h, isRedacted, linkCards, linkified, media, mediaInPlace, mediaLabel, memberName, mentionParts, mentionText, openViewer, pollIn, pollView, reelContent, reelState, shareLink, sharedVideo, sharedWords, sizeNote, videoStill, voiceView } from './all.ts';
// ------------------------------------------------------------------ open chat

export function bubbleBody(r: Room, m: RoomModel, ev: Ev) {
  if (isRedacted(m, ev)) return h('i', { class: 'gone' }, T('Správa bola odstránená'));
  const c = contentOf(m, ev);
  let caption = c.filename && c.body && c.body !== c.filename ? h('div', { class: 'caption' }, linkified(c.body)) : null;
  const size = (info: MediaInfo | undefined, most = 320) => {
    const w = Math.min(info?.w || most, most);
    const hgt = info?.w && info?.h ? Math.round(w * info.h / info.w) : 200;
    return { width: `${w}px`, height: `${Math.min(hgt, 420)}px` };
  };
  const several = ev.pending ? [] : carouselOf(ev, c);
  const view = ev.pending ? null : () => openViewer(r, (several.find((it) => it.content.url === c.url) || several[0])?.event_id || ev.event_id);
  // A post shared from Instagram or Facebook comes as its media with the post's address and caption: the media, then
  // the post's card. A reel or story is its video alone; its address shows only when Karchi forwards it (Preposlať).
  // The address itself is not repeated; only words beside it stay as the caption.
  const shared = typeof c.external_url === 'string' && !sharedVideo(c) ? linkCards(r, ev, c, c.external_url) : null;
  if (shareLink(c) && caption) {
    const words = sharedWords(c.body);
    caption = words ? h('div', { class: 'caption' }, linkified(words)) : null;
  }
  if (c.msgtype === 'm.image' && c['com.beeper.unresolved_media'] && r.app === 'instagram') {
    const state = reelState.get(ev.event_id);
    reelContent.set(ev.event_id, c['com.beeper.unresolved_media']);
    return [h('button', { class: 'mimg video', style: size(c.info), 'data-reel': state ? null : ev.event_id,
      onclick: ev.pending ? null : (e: Event) => { e.stopPropagation(); if (state !== 'busy') fetchReel(ev.event_id); } },
    mediaInPlace(c.url!, 480, (url) => h('img', { src: url, alt: T('Video') }), () => h('span', { class: 'mwait' })),
    h('span', { class: 'play' }, icon('play', 48)),
    h('span', { class: 'reelstate' }, state === 'failed' ? T('Video sa nestiahlo · skúsiť znova') : T('Sťahujem video…'))), caption, shared];
  }
  if (ev.type === 'm.sticker' || c.msgtype === 'm.image') {
    // A thumbnail of a GIF stands still: GIFs show whole.
    const picture = (url: string) => h('img', { src: url, alt: c.body || '' });
    return [h('button', { class: 'mimg', style: size(c.info, ev.type === 'm.sticker' ? 180 : 320), onclick: view,
      'aria-label': mediaLabel(ev.type === 'm.sticker' ? T('Nálepka') : T('Obrázok'), c.body) },
      c.local ? picture(c.local as string) : mediaInPlace(c.url!, c.info?.mimetype === 'image/gif' ? 0 : 480, picture, () => h('span', { class: 'mwait' }))),
    carouselStrip(r, ev, c), caption, shared];
  }
  if (c.msgtype === 'm.video' && (c.info?.['fi.mau.gif'] || c.info?.['fi.mau.loop'])) {
    const url = media(c.url!);
    const thumb = media(c.info?.thumbnail_url!, 480);
    return [h('button', { class: 'mimg gifv', style: size(c.info), onclick: view, 'aria-label': mediaLabel('GIF', c.body === 'GIF' ? '' : c.body) },
      url ? gifVideo(ev.event_id, url) : thumb ? h('img', { src: thumb, alt: '' }) : null), carouselStrip(r, ev, c), caption, shared];
  }
  if (c.msgtype === 'm.video') {
    const thumb = media(c.info?.thumbnail_url!, 480);
    // WhatsApp sends videos without a thumbnail: one up to 25 MB is fetched and shows its own early frame.
    const still = !c.info?.thumbnail_url && (c.info?.size || 0) <= 25e6 ? media(c.url!) : '';
    return [h('button', { class: 'mimg video', style: size(c.info), onclick: view, 'aria-label': mediaLabel(T('Video'), c.body) },
      thumb ? h('img', { src: thumb, alt: '' }) : still ? videoStill(ev.event_id, still) : null,
      h('span', { class: 'play' }, icon('play', 48))), carouselStrip(r, ev, c), caption, shared];
  }
  if (c.msgtype === 'm.location' || c.msgtype === 'm.notice') {
    const place = locationCard(r, ev, c);
    if (place) return place;
  }
  const poll = pollIn(ev, c);
  if (poll) return pollView(r, m, ev, poll);
  const call = callOf(ev);
  if (call) {
    const mine = ev.sender === S.userId; // Karchi called and nobody answered: not his missed call
    return h('div', { class: `mcall${call.state === 'missed' && !mine ? ' missed' : ''}` }, call.video ? icon('video') : icon('phone'), callLabel(call, mine));
  }
  if (c.msgtype === 'm.audio') return [voiceView(r, ev, c), caption];
  if (c.msgtype === 'm.file') {
    return [h('button', { class: 'mfile', onclick: c.url ? () => download(c.url!, c.filename || c.body) : null }, icon('file'), `${c.filename || c.body || T('Súbor')}${sizeNote(c.info?.size)}`), caption];
  }
  const fwd = forwardOf(c);
  if (fwd) return forwardView(r, ev, c, fwd);
  let text = String(c.body || '').replace(/^(> .*\n)+\n/, '');
  // An old message's attachments (the archive keeps them, or fetches them from Discord when asked): their
  // "[Súbor] name" lines become the files themselves.
  const files = ev.archiveFiles || [];
  // "[Súbor] name" from Discord, a bare "[Fotka]" from an export.
  if (files.length) text = text.split('\n').filter((line) => !files.some((f) => [`[${ARCHIVE_KINDS[f.kind as keyof typeof ARCHIVE_KINDS] || T('Súbor')}] ${f.name}`, `[${ARCHIVE_KINDS[f.kind as keyof typeof ARCHIVE_KINDS] || T('Súbor')}]`].includes(line.trim()))).join('\n').trim();
  // Mentions come as pills in formatted_body; the body may name them otherwise (Instagram: @username).
  const said = !files.length && c.format === 'org.matrix.custom.html' && typeof c.formatted_body === 'string' ? mentionParts(c.formatted_body) : null;
  // Its photos and videos show as the homeserver's do; the viewer pages through them with the chat's other ones.
  const pictures = ev.pending ? [] : archiveMedia(ev);
  return [text ? h('div', { class: 'mtext' }, c.msgtype === 'm.emote' ? `* ${memberName(r, ev.sender)} ` : null, said ? mentionText(said, findIn(ev)) : linkified(text, findIn(ev))) : null,
    files.map((f) => {
      const it = pictures.find((x) => x.file === f);
      if (!it) return h('button', { class: 'mfile', onclick: () => archiveDownload(f as Parameters<typeof archiveDownload>[0]) }, icon('file'), `${f.name}${sizeNote(f.size as number | undefined)}`);
      const video = it.content.msgtype === 'm.video';
      return h('button', { class: `mimg${video ? ' video' : ''}`, style: size(it.content.info), title: f.name, onclick: () => openViewer(r, it.event_id),
        'aria-label': mediaLabel(video ? T('Video') : T('Obrázok'), f.name as string | undefined) },
        mediaInPlace(it.content.url, f.mime === 'image/gif' ? 0 : 480, (url) => h('img', { src: url, alt: video ? '' : f.name }), () => h('span', { class: 'mwait' })),
        video ? h('span', { class: 'play' }, icon('play', 48)) : null);
    }),
    linkCards(r, ev, c, text)];
}
