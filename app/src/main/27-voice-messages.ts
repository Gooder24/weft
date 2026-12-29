import type { Content, Ev, Obj, Room } from '../types.ts';
import { T } from '../i18n.ts';
import { icon } from '../icons.ts';
import { S, contentOf, download, h, isChat, isRedacted, jumpTo, keyOfRoom, mediaCache, mediaFile, memberName, morphInto, num, pad, render, roomModel, roomTitle, select, timelineOf, withoutFileLines } from './all.ts';
// ------------------------------------------------------------------ voice messages

/** An old voice message as the archive has it: a file beside the line „[Zvuková správa]“, or that line alone, when the
 *  bridge's page came before voice messages were kept (its file is then asked for once Karchi plays it). Either plays
 *  like one sent today (Karchi, 2026-12-29: „treba zjednotiť“). null: words or other files are with it. */
export function archivedVoice(ev: Ev): Content | null {
  const files = ev.archiveFiles, hit = oldVoices.get(ev);
  if (hit && hit.files === files) return hit.c;
  const c = readVoice(ev, files);
  oldVoices.set(ev, { files, c });
  return c;
}
const oldVoices = new WeakMap<Ev, { files: Obj[] | undefined; c: Content | null }>();
const VOICE_LINE = '[Zvuková správa]'; // i18n-ignore: the archive's own words, in any language of Weft (server/archive/core.ts KINDS)
function readVoice(ev: Ev, files: Obj[] = []): Content | null {
  const text = String(ev.content?.body || '').trim();
  if (!files.length) return text === VOICE_LINE && /^bridge:.+:(?:fb|wa):/.test(ev.event_id) ? { msgtype: 'm.audio', body: '', url: `archive:voice:${ev.event_id}`, info: {} } : null;
  const f = files[0] as { id: number; name?: string; kind?: string; mime?: string; size?: number; dur?: number; here?: boolean };
  if (files.length > 1 || f.kind !== 'audio') return null;
  if (![VOICE_LINE, `${VOICE_LINE} ${f.name}`, ''].includes(withoutFileLines(text, files))) return null;
  // Its size only when asus has the file: without it nothing is measured, so nothing is asked of Discord before a click.
  return { msgtype: 'm.audio', body: f.name || '', filename: f.name || '', url: `archive:${f.id}`, info: { mimetype: f.mime, duration: f.dur, ...(f.here === true ? { size: f.size } : {}) } };
}

export const RATES = [1, 1.5, 2];
export const voiceRate = () => { const x = Number(localStorage.getItem('ep_voice_rate')); return RATES.includes(x) ? x : 1; };
/** The player's one message: the chat and the message it holds, its content, and a seek waiting for the metadata. */
type Voice = { el: HTMLAudioElement; room: string | null; event: string | null; ev: Ev | null; c: Content | null; seekTo: number | null };
type Timeline = { msgs: Ev[]; roomOf: (ev: Ev) => Room };
/** One player for every voice message. It lives outside the page, which is rebuilt on every render, so playback goes
 *  on while messages arrive and in other chats (the bar above the inbox pauses it there). `event` is the message it
 *  holds, playing or paused; `ev` and `c` are that message and its content. */
export const voice: Voice = { el: new Audio(), room: null, event: null, ev: null, c: null, seekTo: null };
voice.el.defaultPlaybackRate = voiceRate(); // a new src starts at this rate
export const mmss = (sec: number) => (Number.isFinite(sec) && sec >= 0 ? `${Math.floor(sec / 60)}:${pad(Math.floor(sec % 60))}` : '');

// Voice messages Karchi has started, on this device: someone else's unheard one carries a dot (as in WhatsApp and
// Telegram) and Ctrl+Shift+Space starts there. Messages from before this was kept count as heard.
export const HEARD_KEY = 'ep_voice_heard';
export const heard = (() => {
  try { const x = JSON.parse(localStorage.getItem(HEARD_KEY)!) as { since?: number; ids?: string[] } | null; if (Number.isFinite(x?.since)) return { since: x!.since!, ids: new Set<string>(x!.ids) }; } catch { /* first run */ }
  const fresh = { since: Date.now(), ids: [] as string[] };
  localStorage.setItem(HEARD_KEY, JSON.stringify(fresh));
  return { since: fresh.since, ids: new Set<string>() };
})();
export const unheard = (ev: Ev) => ev.sender !== S.userId && !ev.archived && ev.origin_server_ts > heard.since && !heard.ids.has(ev.event_id);
export function markHeard(id: string | null) {
  if (!id || heard.ids.has(id)) return;
  heard.ids.add(id);
  localStorage.setItem(HEARD_KEY, JSON.stringify({ since: heard.since, ids: [...heard.ids].slice(-500) }));
}

export const BARS = 28;
const NO_WAVE = Array<number>(BARS).fill(0);
/** `raw` levels squeezed into BARS bars of 0..1, the loudest one full. */
export function toBars(raw: number[]): number[] {
  const top = Math.max(...raw) || 1;
  return Array.from({ length: BARS }, (_, i) => {
    const from = Math.floor(i * raw.length / BARS);
    return Math.max(...raw.slice(from, Math.max(from + 1, Math.floor((i + 1) * raw.length / BARS)))) / top;
  });
}
/** Length in seconds and waveform bars: what the bridge wrote into the message, else measured here. */
export function audioInfo(c: Content) {
  const a = (c['org.matrix.msc1767.audio'] || {}) as { waveform?: number[]; duration?: number };
  const own = Array.isArray(a.waveform) && a.waveform.length > 1 ? toBars(a.waveform) : null;
  const here = own ? null : measureAudio(c);
  return { duration: (c.info?.duration || a.duration || 0) / 1000 || here?.duration || 0, wave: own || here?.wave || null };
}
// Instagram and Messenger send voice messages without a waveform (WhatsApp and Discord do): small ones
// are fetched and measured once, one after another, and the file is then ready to play at once. An old one whose file
// comes from the network only when played is measured then, and what it showed stays on this device.
type Measure = { wave: number[]; duration: number };
const OLD_WAVES = 'ep_voice_waves';
const oldWaves = (() => { try { return new Map(JSON.parse(localStorage.getItem(OLD_WAVES) || '[]') as [string, Measure][]); } catch { return new Map<string, Measure>(); } })();
function keepWave(url: string, x: Measure) {
  if (!url.startsWith('archive:voice:')) return;
  oldWaves.set(url, { wave: x.wave.map((v) => Math.round(v * 100) / 100), duration: Math.round(x.duration * 10) / 10 });
  try { localStorage.setItem(OLD_WAVES, JSON.stringify([...oldWaves].slice(-500))); } catch { /* the device is full: measured again when played */ }
}
export const measured = new Map<string, Measure | null>(oldWaves); // mxc -> { wave, duration }, null while it is being measured
export let measuring = Promise.resolve();
export function measureAudio(c: Content) {
  const played = !c.info?.size && mediaCache.has(`${c.url}|0`); // its file is here once it was played
  if (measured.has(c.url!) || !c.url || !(c.info?.size! < 3e6 || played || (!c.info?.size && c['org.matrix.msc3245.voice']))) return measured.get(c.url!);
  measured.set(c.url!, null);
  measuring = measuring.then(async () => {
    const url = await mediaFile(c.url!);
    if (!url) return;
    const audio = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(await (await fetch(url)).arrayBuffer()).catch(() => null);
    if (!audio) return;
    const data = audio.getChannelData(0);
    const step = Math.max(1, Math.floor(data.length / (BARS * 4)));
    const raw: number[] = [];
    for (let i = 0; i < data.length; i += step) {
      let sum = 0;
      const end = Math.min(data.length, i + step);
      for (let j = i; j < end; j++) sum += data[j]! * data[j]!;
      raw.push(Math.sqrt(sum / (end - i)));
    }
    const got = { wave: toBars(raw), duration: audio.duration };
    measured.set(c.url!, got);
    keepWave(c.url!, got);
    drawVoiceSoon();
  });
  return null;
}

/** Draws every voice message on the screen and the bar above the inbox again, nothing else: playing, pausing, the speed
 *  and a measured waveform show only there. */
export function drawVoice() {
  const side = document.querySelector<HTMLElement>('#app > .shell > .side'), list = side?.querySelector(':scope > .sidelist');
  const rows = [...document.querySelectorAll<HTMLElement>('#app .voice[data-voice]')];
  const r = S.rooms.get(S.selected!);
  if (S.view !== 'main' || !side || !list || (rows.length && !r)) return render();
  const t: Timeline | null = rows.length ? timelineOf(r!) : null;
  const byId = new Map(t?.msgs.map((ev) => [ev.event_id, ev]));
  if (rows.some((el) => !byId.has(el.dataset.voice!))) return render();
  for (const el of rows) {
    const ev = byId.get(el.dataset.voice!)!, pr = t!.roomOf(ev);
    morphInto(el, voiceView(pr, ev, contentOf(roomModel(pr), ev)));
  }
  const was = side.querySelector(':scope > .nowplay'), now = nowPlaying();
  if (was && now) morphInto(was, now); else if (now) list.before(now); else was?.remove();
}
let voiceDrawn = false;
const drawVoiceSoon = () => { if (!voiceDrawn) { voiceDrawn = true; requestAnimationFrame(() => { voiceDrawn = false; drawVoice(); }); } };

/** Where the player is in the voice message `id`: seconds played and its whole length (0 while unknown). */
export function voicePos(id: string, duration: number) {
  const on = voice.event === id;
  const total = on && Number.isFinite(voice.el.duration) ? voice.el.duration : duration;
  return { on, total, at: on && total ? Math.min(total, voice.el.currentTime) : 0 };
}
export const voiceTimeText = (at: number, total: number) => (total ? T`${mmss(at)} z ${mmss(total)}` : '');

/** A voice message as in Messenger: play, its waveform as the track (drag to move), the time left, speed. Keys on
 *  it: Space or K plays and pauses, ← → move 5 s, Home and End, Ctrl+S downloads (voiceKey). */
export function voiceView(r: Room, ev: Ev, c: Content) {
  const { duration, wave } = audioInfo(c);
  const { on, total, at } = voicePos(ev.event_id, duration);
  // One not measured yet has the same bars, all low (Karchi, 2026-12-29: two shapes were „nekonzistentné“).
  const bars = (cls: string) => h('div', { class: cls }, (wave || NO_WAVE).map((v) => h('i', { style: { height: `${Math.round(18 + v * 82)}%` } })));
  const track = h('div', {
    class: 'vtrack', title: T('Posunúť (← →)'), tabindex: 0, role: 'slider', 'aria-label': T`Hlasovka: ${memberName(r, ev.sender)}`,
    'aria-valuemin': 0, 'aria-valuemax': Math.round(total || 0), 'aria-valuenow': Math.round(at), 'aria-valuetext': voiceTimeText(at, total),
    onpointerdown: (e: PointerEvent) => seekVoice(e, r, ev, c),
  }, bars('vbars'), bars('vbars vdone'));
  (track.lastChild as HTMLElement).style.clipPath = `inset(0 ${100 - (total ? at / total : 0) * 100}% 0 0)`;
  const playing = on && !voice.el.paused;
  return h('div', { class: `voice${on ? ' on' : ''}`, 'data-voice': ev.event_id, onkeydown: (e: KeyboardEvent) => voiceKey(e, r, ev, c) },
    h('button', {
      class: 'vplay', title: playing ? T('Pozastaviť (Space)') : T('Prehrať (Space)'),
      'aria-label': playing ? T('Pozastaviť hlasovku') : T`Prehrať hlasovku, ${mmss(total)}`, onclick: () => toggleVoice(r, ev, c),
    }, icon(playing ? 'pause' : 'play')),
    track,
    h('span', { class: 'vtime' }, total ? mmss(on ? total - at : total) : '-:--'), // unknown until it plays
    unheard(ev) ? h('span', { class: 'vnew', title: T('Ešte si ju nepočul') }) : null,
    h('button', { class: 'vrate', title: T('Rýchlosť hlasoviek (zapamätá sa)'), onclick: cycleRate }, `${num(voiceRate())}×`));
}

/** Plays or pauses a voice message; `at` (0..1) starts it from that point of its length. */
export async function toggleVoice(r: Room, ev: Ev, c: Content, at: number | null = null) {
  if (!c.url) return; // still being sent
  const a = voice.el;
  if (voice.event === ev.event_id && a.src) {
    if (at != null && Number.isFinite(a.duration)) a.currentTime = at * a.duration;
    else if (at == null && !a.paused) return a.pause();
    return a.play().catch(() => {});
  }
  a.pause();
  Object.assign(voice, { room: r.id, event: ev.event_id, ev, c, seekTo: at });
  a.removeAttribute('src');
  drawVoice();
  const url = await mediaFile(c.url);
  if (voice.event !== ev.event_id) return; // another one was started meanwhile
  if (!url) { voice.event = null; drawVoice(); return alert(T('Hlasovku sa nepodarilo načítať.')); }
  a.src = url;
  a.play().catch(() => {});
}

/** Plays or pauses the voice message in hand (the bar above the inbox, Ctrl+Shift+Space, the media keys). */
export function toggleHeld() {
  const a = voice.el;
  if (!voice.event || !a.getAttribute('src')) return;
  if (a.paused) a.play().catch(() => {}); else a.pause();
}
/** Puts the voice message away: the bar above the inbox goes too. */
export function stopVoice() {
  voice.el.pause();
  voice.el.removeAttribute('src');
  voice.el.load();
  Object.assign(voice, { room: null, event: null, ev: null, c: null, seekTo: null });
  voiceSession();
  drawVoice();
}
export function seekVoiceBy(sec: number) {
  const a = voice.el;
  if (voice.event && Number.isFinite(a.duration)) a.currentTime = Math.max(0, Math.min(a.duration, a.currentTime + sec));
}

/** Ctrl+Shift+Space: plays or pauses the voice message in hand; with none, starts the open chat's first one Karchi
 *  has not heard, else its newest, and brings it into sight. */
export function voiceShortcut() {
  if (voice.event) return toggleHeld();
  const r = S.rooms.get(S.selected!);
  if (!r || !isChat(r)) return;
  const t: Timeline = timelineOf(r);
  const list = t.msgs.filter((ev: Ev) => isVoice(t, ev));
  const pick = list.find(unheard) || list.at(-1);
  if (!pick) return;
  const pr = t.roomOf(pick);
  toggleVoice(pr, pick, contentOf(roomModel(pr), pick));
  requestAnimationFrame(() => document.querySelector(`.voice[data-voice="${CSS.escape(pick.event_id)}"]`)?.scrollIntoView({ block: 'nearest' }));
}
export function isVoice(t: Timeline, ev: Ev) {
  const m = roomModel(t.roomOf(ev));
  return !ev.pending && !isRedacted(m, ev) && contentOf(m, ev).msgtype === 'm.audio';
}
/** The voice message before (-1) or after (1) the one in hand in its chat: ended ones go on to the next, as in Messenger. */
export function stepVoice(dir: number) {
  const vr = S.rooms.get(voice.room!);
  const t: Timeline | null = vr && voice.event ? timelineOf(vr) : null; // a merged chat goes on through all of its networks
  const i = t ? t.msgs.findIndex((ev) => ev.event_id === voice.event) : -1;
  const next = i < 0 ? null : dir > 0 ? t!.msgs.slice(i + 1).find((ev) => isVoice(t!, ev)) : t!.msgs.slice(0, i).findLast((ev) => isVoice(t!, ev));
  if (!next) return false;
  const r = t!.roomOf(next);
  toggleVoice(r, next, contentOf(roomModel(r), next));
  return true;
}

/** Keys on a voice message and on the bar above the inbox. Native button keys stay (Enter, Space on its buttons); the
 *  page's „typing goes into the message box“ never takes them. */
export function voiceKey(e: KeyboardEvent, r: Room, ev: Ev, c: Content) {
  const key = e.key.toLowerCase();
  const mod = e.ctrlKey || e.metaKey;
  const own = (fn: () => void) => { e.preventDefault(); e.stopPropagation(); fn(); };
  if (mod && !e.shiftKey && !e.altKey && key === 's') return own(() => downloadVoice(r, ev, c));
  if (mod || e.altKey) return;
  const onButton = !!(e.target as Element).closest('button');
  if (key === ' ' && onButton) return e.stopPropagation(); // the button's own click, not a letter for the message box
  if (key === ' ' || key === 'k' || (key === 'enter' && !onButton)) return own(() => toggleVoice(r, ev, c));
  const held = voice.event === ev.event_id && Number.isFinite(voice.el.duration);
  if (key === 'arrowleft' || key === 'arrowright') return own(() => (held ? seekVoiceBy(key === 'arrowleft' ? -5 : 5) : toggleVoice(r, ev, c)));
  if (key === 'home' || key === 'end') return own(() => { if (held) voice.el.currentTime = key === 'home' ? 0 : Math.max(0, voice.el.duration - 0.05); });
}

export function seekVoice(e: PointerEvent, r: Room, ev: Ev, c: Content) {
  if (e.button !== 0) return; // a right click opens the menu, it does not play
  const track = e.currentTarget as HTMLElement;
  const at = (x: number) => { const box = track.getBoundingClientRect(); return Math.min(1, Math.max(0, (x - box.left) / box.width)); };
  toggleVoice(r, ev, c, at(e.clientX));
  track.setPointerCapture(e.pointerId);
  track.onpointermove = (m) => {
    if (voice.event === ev.event_id && Number.isFinite(voice.el.duration)) { voice.el.currentTime = at(m.clientX) * voice.el.duration; paintVoice(); }
  };
  track.onpointerup = () => { track.onpointermove = null; };
}

export function cycleRate() {
  const rate = RATES[(RATES.indexOf(voiceRate()) + 1) % RATES.length]!;
  localStorage.setItem('ep_voice_rate', String(rate));
  voice.el.defaultPlaybackRate = rate;
  voice.el.playbackRate = rate;
  drawVoice(); // every voice message shows the speed, playing or not
}

export const AUDIO_EXT: Record<string, string> = { 'audio/ogg': 'ogg', 'audio/opus': 'opus', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/mpeg': 'mp3', 'audio/webm': 'webm', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/amr': 'amr' };
/** Saves a voice message as „Hlasovka <who> <date time>.<ext>“, the extension from its type, else its name. */
export function downloadVoice(r: Room, ev: Ev, c: Content) {
  if (!c.url) return;
  const ext = AUDIO_EXT[String(c.info?.mimetype || '').split(';')[0]!.trim()] || /\.(\w{2,4})$/.exec(c.filename || c.body || '')?.[1] || 'ogg';
  const d = new Date(ev.origin_server_ts);
  const when = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}`;
  download(c.url, `${T('Hlasovka')} ${memberName(r, ev.sender)} ${when}.${ext}`.replace(/[\\/:*?"<>|]+/g, ' '));
}

/** The voice message in hand, playing or paused, above the inbox wherever Karchi is (as Telegram's bar): who and
 *  where, which opens it in its chat, the time left, speed, download, and × to put it away. */
export function nowPlaying() {
  const r = voice.event && S.rooms.get(voice.room!);
  if (!r || !voice.ev) return null;
  const { ev, c } = voice as { ev: Ev; c: Content };
  const playing = !voice.el.paused;
  const { total, at } = voicePos(ev.event_id, audioInfo(c).duration);
  return h('div', { class: 'nowplay', role: 'group', 'aria-label': T('Hlasovka'), onkeydown: (e: KeyboardEvent) => voiceKey(e, r, ev, c) },
    h('button', { class: 'vplay', title: playing ? T('Pozastaviť (Ctrl+Shift+Space)') : T('Prehrať (Ctrl+Shift+Space)'), 'aria-label': playing ? T('Pozastaviť hlasovku') : T('Prehrať hlasovku'), onclick: toggleHeld }, icon(playing ? 'pause' : 'play')),
    h('button', { class: 'npwho', title: T('Ukázať v chate'), onclick: () => { select(keyOfRoom(r.id)); jumpTo(r, ev.event_id); } },
      h('b', {}, memberName(r, ev.sender)), roomTitle(r) !== memberName(r, ev.sender) ? h('small', {}, roomTitle(r)) : null),
    h('span', { class: 'vtime' }, mmss(total ? total - at : total)),
    h('button', { class: 'vrate', title: T('Rýchlosť hlasoviek (zapamätá sa)'), onclick: cycleRate }, `${num(voiceRate())}×`),
    h('button', { class: 'npbtn', title: T('Stiahnuť (Ctrl+S)'), 'aria-label': T('Stiahnuť hlasovku'), onclick: () => downloadVoice(r, ev, c) }, icon('download')),
    h('button', { class: 'npbtn', title: T('Zavrieť'), 'aria-label': T('Zavrieť hlasovku'), onclick: stopVoice }, icon('close')));
}

/** Moves the progress of the voice message on screen without rebuilding the page. */
export function paintVoice() {
  const a = voice.el;
  if (!voice.event || !Number.isFinite(a.duration)) return;
  const el = document.querySelector(`.voice[data-voice="${CSS.escape(voice.event)}"]`);
  const done = a.duration ? Math.min(1, a.currentTime / a.duration) : 0;
  const left = mmss(a.duration - a.currentTime);
  if (el) {
    el.querySelector<HTMLElement>('.vdone')!.style.clipPath = `inset(0 ${100 - done * 100}% 0 0)`;
    el.querySelector<HTMLElement>('.vtime')!.textContent = left;
    const track = el.querySelector<HTMLElement>('.vtrack')!;
    track.setAttribute('aria-valuenow', String(Math.round(a.currentTime)));
    track.setAttribute('aria-valuetext', voiceTimeText(a.currentTime, a.duration));
  }
  const bar = document.querySelector<HTMLElement>('.nowplay .vtime');
  if (bar) bar.textContent = left;
}

/** The voice message for the system's media controls (the keyboard's play, next and previous keys, the panel's player). */
export function voiceSession() {
  const ms = navigator.mediaSession;
  if (!ms) return;
  const r = voice.event && S.rooms.get(voice.room!);
  if (!r || !voice.ev) { ms.metadata = null; ms.playbackState = 'none'; return; }
  const title = T`Hlasovka: ${memberName(r, voice.ev.sender)}`;
  if (ms.metadata?.title !== title) ms.metadata = new MediaMetadata({ title, artist: roomTitle(r), album: 'Weft', artwork: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }] });
  ms.playbackState = voice.el.paused ? 'paused' : 'playing';
  const a = voice.el;
  if (Number.isFinite(a.duration) && a.duration > 0) try { ms.setPositionState({ duration: a.duration, playbackRate: a.playbackRate, position: Math.min(a.currentTime, a.duration) }); } catch { /* an old browser */ }
}
if (navigator.mediaSession) {
  const handle = (action: MediaSessionAction, fn: MediaSessionActionHandler) => { try { navigator.mediaSession.setActionHandler(action, fn); } catch { /* not in this browser */ } };
  handle('play', () => voice.el.play().catch(() => {}));
  handle('pause', () => voice.el.pause());
  handle('stop', stopVoice);
  handle('seekbackward', (d) => seekVoiceBy(-(d.seekOffset || 5)));
  handle('seekforward', (d) => seekVoiceBy(d.seekOffset || 5));
  handle('seekto', (d) => { if (Number.isFinite(voice.el.duration)) voice.el.currentTime = d.seekTime!; });
  handle('previoustrack', () => { if (voice.el.currentTime > 3 || !stepVoice(-1)) voice.el.currentTime = 0; });
  handle('nexttrack', () => stepVoice(1));
}

voice.el.addEventListener('timeupdate', paintVoice);
for (const type of ['play', 'pause', 'ratechange', 'durationchange']) voice.el.addEventListener(type, () => { voiceSession(); drawVoiceSoon(); });
voice.el.addEventListener('play', () => markHeard(voice.event));
voice.el.addEventListener('seeked', voiceSession);
voice.el.addEventListener('loadedmetadata', () => {
  if (voice.seekTo != null && Number.isFinite(voice.el.duration)) voice.el.currentTime = voice.seekTo * voice.el.duration;
  voice.seekTo = null;
});
voice.el.addEventListener('error', () => { if (voice.el.getAttribute('src')) { voice.event = null; drawVoiceSoon(); alert(T('Túto hlasovku prehliadač neprehrá.')); } });
// The next voice message in its chat follows, as in Messenger; after the last one the bar goes.
voice.el.addEventListener('ended', () => { if (!stepVoice(1)) stopVoice(); });
