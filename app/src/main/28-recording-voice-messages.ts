import { T } from '../i18n.ts';
import type { Room } from '../types.ts';
import { icon } from '../icons.ts';
import { S, call, checkReply, failLocal, fileContent, h, isChat, localUrl, mediaCache, mmss, noteHeldReply, q, render, replyNote, replyRel, sendAgain, settleChat, txnId, voice } from './all.ts';
// ------------------------------------------------------------------ recording voice messages

/** The voice message being recorded, at most one: { room, started, levels, stop }. */
type Recording = { room: string; started: number; levels: number[]; stop: () => Promise<Blob> };
export let rec: Recording | null = null;
export const REC_BARS = 40;

/** Ctrl+Shift+A or the microphone: starts a voice message in the open chat, or sends the one being recorded. */
export async function toggleRecording() {
  if (S.rooms.get(S.selected!)?.archiveOnly) return;
  if (rec) return stopRecording(true);
  const r = S.rooms.get(S.selected!);
  if (!r || !isChat(r)) {
    if (S.selected) { S.eduNote = S.selected; render(); }
    return;
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch {
    return alert(T('Mikrofón nie je dostupný.'));
  }
  if (rec || S.selected !== r.id) return stream.getTracks().forEach((t) => t.stop()); // pressed twice, or another chat meanwhile
  voice.el.pause(); // a voice message does not talk into the new one
  // Chromium records only WebM; it is rewrapped as Ogg when sent, the one voice format every bridge takes.
  const mimeType = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const ctx = new AudioContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  const me = { room: r.id, started: Date.now(), levels: [] as number[] } as Recording;
  // The loudness every tenth of a second: the live bars now, the message's waveform later.
  const tick = setInterval(() => {
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const x of buf) sum += x * x;
    me.levels.push(Math.sqrt(sum / buf.length));
    paintRecording();
  }, 100);
  me.stop = () => new Promise<Blob>((resolve) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType }));
    recorder.stop();
  }).finally(() => { clearInterval(tick); stream.getTracks().forEach((t) => t.stop()); ctx.close(); });
  recorder.start(1000);
  rec = me;
  render();
}

/** Ends the recording: sends it, or with `send` false throws it away. */
export async function stopRecording(send: boolean) {
  const me = rec;
  if (!me) return;
  rec = null;
  const ms = Date.now() - me.started;
  S.focusComposer = true;
  render();
  const recorded = await me.stop();
  const r = S.rooms.get(me.room);
  if (send && r && ms >= 500) sendVoice(r, recorded, ms, me.levels); // a shorter one was a slip of the key
}

/** Bar heights 0..1 of the last moments of the recording, the newest on the right. */
export function recHeights() {
  const last = rec ? rec.levels.slice(-REC_BARS) : [];
  return Array.from({ length: REC_BARS }, (_, i) => {
    const v = last[i - (REC_BARS - last.length)];
    return v == null ? 0.08 : Math.max(0.08, Math.min(1, Math.sqrt(v) * 2.2));
  });
}
export function recordingBar() {
  return h('div', { class: 'crow rec' },
    h('button', { class: 'attach', title: T('Zahodiť (Esc)'), onclick: () => stopRecording(false) }, icon('trash')),
    h('span', { class: 'rdot' }),
    h('div', { class: 'rbars' }, recHeights().map((v) => h('i', { style: { height: `${Math.round(v * 100)}%` } }))),
    h('span', { class: 'vtime' }, mmss((Date.now() - rec!.started) / 1000)),
    h('button', { class: 'send', title: T('Odoslať (Enter alebo Ctrl+Shift+A)'), onclick: () => stopRecording(true) }, icon('arrow-up')));
}
/** Moves the bars and the time without rebuilding the page. */
export function paintRecording() {
  const bar = rec && document.querySelector('.crow.rec');
  if (!bar) return;
  const heights = recHeights();
  bar.querySelectorAll<HTMLElement>('.rbars i').forEach((el, i) => { el.style.height = `${Math.round(heights[i]! * 100)}%`; });
  bar.querySelector<HTMLElement>('.vtime')!.textContent = mmss((Date.now() - rec!.started) / 1000);
}

/** Sends a recorded voice message as Matrix voice (MSC3245), with its length and waveform. */
export async function sendVoice(r: Room, recorded: Blob, ms: number, levels: number[]) {
  const reply = replyRel(r);
  if (reply === false) return alert(replyNote(r));
  noteHeldReply(r);
  const replyWas = reply ? S.replyTo : null;
  if (reply) S.replyTo = null;
  const n = Math.min(64, levels.length) || 1;
  const raw = Array.from({ length: n }, (_, i) => Math.max(0, ...levels.slice(Math.floor(i * levels.length / n), Math.floor((i + 1) * levels.length / n))));
  const top = Math.max(...raw) || 1;
  const audio = { duration: ms, waveform: raw.map((v) => Math.round(v / top * 256)) };
  const txn = txnId();
  const shown = { msgtype: 'm.audio', body: 'hlasovka.ogg', info: { duration: ms }, 'org.matrix.msc1767.audio': audio, 'org.matrix.msc3245.voice': {} };
  r.pending.set(txn, { event_id: txn, type: 'm.room.message', pending: true, sender: S.userId!, origin_server_ts: Date.now(), content: shown });
  render();
  const build = async () => {
    const ogg = recorded.type.startsWith('audio/ogg') ? recorded : webmToOgg(new Uint8Array(await recorded.arrayBuffer()));
    const file = new File([ogg], 'hlasovka.ogg', { type: 'audio/ogg' });
    const content = await fileContent(file);
    content.info.duration = ms;
    Object.assign(content, { 'org.matrix.msc1767.audio': audio, 'org.matrix.msc3245.voice': {} });
    if (reply) content['m.relates_to'] = reply;
    mediaCache.set(`${content.url}|0`, localUrl(file)); // it plays at once, without downloading it back
    return content;
  };
  try {
    const content = await build();
    await checkReply(r, content);
    const res = await call<{ event_id?: string }>('PUT', `/rooms/${q(r.id)}/send/m.room.message/${txn}`, content);
    settleChat(r, txn, res, content);
  } catch (err) {
    // Held: the text being written still answers the same message, so Enter on it asks again.
    if ((err as { held?: boolean } | null)?.held && replyWas && !S.replyTo) { S.replyTo = replyWas; render(); }
    failLocal(r, txn, err, () => sendAgain(r, 'm.room.message', shown, build, txn));
  }
}

/** Rewraps the Opus audio of a WebM recording as an Ogg Opus file (RFC 7845), without re-encoding. */
export function webmToOgg(b: Uint8Array): Blob {
  const vint = (p: number, id?: boolean): [number, number] => {
    let len = 1;
    while (len <= 8 && !(b[p]! & (0x80 >> (len - 1)))) len++;
    let v = id ? b[p]! : b[p]! & (0xff >> len);
    for (let i = 1; i < len; i++) v = v * 256 + b[p + i]!;
    return [v, len];
  };
  // Segment, Tracks, TrackEntry, Audio, Cluster, BlockGroup: read through, whatever size they claim
  // (a live recording leaves the Segment's and Clusters' sizes unknown).
  const MASTER = new Set([0x18538067, 0x1654ae6b, 0xae, 0xe1, 0x1f43b675, 0xa0]);
  let head: Uint8Array | null = null;
  let channels = 1;
  const packets: Uint8Array[] = [];
  for (let p = 0; p < b.length;) {
    const [id, il] = vint(p, true);
    const [size, sl] = vint(p + il);
    if (il > 4 || sl > 8) break;
    p += il + sl;
    if (MASTER.has(id)) continue;
    const end = Math.min(b.length, p + size);
    if (id === 0x63a2) head = b.slice(p, end); // CodecPrivate: the OpusHead
    else if (id === 0x9f) channels = b[p]!;
    else if (id === 0xa3 || id === 0xa1) { // SimpleBlock or Block: track, timecode, flags, one Opus packet
      const at = p + vint(p)[1] + 3;
      if (!(b[at - 1]! & 0x06) && end > at) packets.push(b.subarray(at, end));
    }
    p = end;
  }
  if (!packets.length) throw new Error('no audio');
  const enc = new TextEncoder();
  if (!head) {
    head = new Uint8Array(19);
    head.set(enc.encode('OpusHead'));
    head[8] = 1;
    head[9] = channels;
    new DataView(head.buffer).setUint32(12, 48000, true);
  }
  const vendor = enc.encode('Weft');
  const tags = new Uint8Array(16 + vendor.length);
  tags.set(enc.encode('OpusTags'));
  new DataView(tags.buffer).setUint32(8, vendor.length, true);
  tags.set(vendor, 12);

  const serial = (Math.random() * 2 ** 32) >>> 0;
  const pages: BlobPart[] = [];
  const page = (group: Uint8Array[], granule: number, flags: number) => {
    const lace: number[] = [];
    for (const pk of group) {
      let n = pk.length;
      for (; n >= 255; n -= 255) lace.push(255);
      lace.push(n);
    }
    const out = new Uint8Array(27 + lace.length + group.reduce((s, pk) => s + pk.length, 0));
    const dv = new DataView(out.buffer);
    out.set([0x4f, 0x67, 0x67, 0x53, 0, flags]); // "OggS", version, header type
    dv.setBigUint64(6, BigInt(granule), true);
    dv.setUint32(14, serial, true);
    dv.setUint32(18, pages.length, true);
    out[26] = lace.length;
    out.set(lace, 27);
    let at = 27 + lace.length;
    for (const pk of group) { out.set(pk, at); at += pk.length; }
    dv.setUint32(22, oggCrc(out), true);
    pages.push(out);
  };
  page([head], 0, 0x02);
  page([tags], 0, 0);
  // Samples at 48 kHz in one packet, from its TOC byte (RFC 6716, 3.1).
  const samples = (pk: Uint8Array): number => {
    const c = pk[0]! >> 3;
    const frame = c < 12 ? [480, 960, 1920, 2880][c & 3] : c < 16 ? [480, 960][c & 1] : [120, 240, 480, 960][c & 3];
    const count = pk[0]! & 3;
    return frame! * (count === 0 ? 1 : count === 3 ? (pk[1]! & 0x3f) : 2);
  };
  let granule = 0;
  for (let i = 0; i < packets.length;) {
    const group: Uint8Array[] = [];
    let laces = 0;
    // About a second of audio per page, never over the 255 lacing values a page holds.
    while (i < packets.length && group.length < 50 && laces + Math.floor(packets[i]!.length / 255) + 1 <= 255) {
      laces += Math.floor(packets[i]!.length / 255) + 1;
      granule += samples(packets[i]!);
      group.push(packets[i++]!);
    }
    page(group, granule, i === packets.length ? 0x04 : 0);
  }
  return new Blob(pages, { type: 'audio/ogg' });
}
export const OGG_CRC = Array.from({ length: 256 }, (_, i) => {
  let c = i << 24;
  for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
  return c >>> 0;
});
export function oggCrc(bytes: Uint8Array): number {
  let crc = 0;
  for (const x of bytes) crc = ((crc << 8) ^ OGG_CRC[((crc >>> 24) ^ x) & 0xff]!) >>> 0;
  return crc;
}


export const setRec = (v: typeof rec) => (rec = v);
