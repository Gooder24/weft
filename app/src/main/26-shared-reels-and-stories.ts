import type { Ev, Obj, Room, RoomModel } from '../types.ts';
import type { pollOf } from './all.ts';
import { T } from '../i18n.ts';
import { DISCORD_POLL, LINKS, MAIL_APPS, S, archiveMedia, call, contentOf, fileGet, h, linkReader, linkSight, linkVer, mediaCache, mediaHold, memberName, num, openViewer, q, render, renderSoon, sendLocal, setLinkSight } from './all.ts';
// ------------------------------------------------------------------ shared reels and stories

/* Instagram brings a reel or story shared in a chat as its picture until a client asks for the video, as Beeper
 * does: the bridge fetches it with Karchi's login (POST /resolve_media) and edits the message into the video.
 * Weft asks once the picture comes into sight, one message at a time; a failure waits for a click to try again. */
/** A poll as pollOf gives it, and Discord's state of one (the bridge's counts, Karchi's own votes, the close). */
type Poll = NonNullable<ReturnType<typeof pollOf>>;
type DiscordPoll = { counts?: Record<string, number>; mine?: string[]; closed?: boolean; expiry?: number };
export const reelState = new Map<string, 'busy' | 'failed'>(); // event id -> 'busy' | 'failed'
export let reelQueue = Promise.resolve();
export let reelSight: IntersectionObserver | null = null;

export const reelContent = new Map<string, unknown>(); // event id -> its com.beeper.unresolved_media, which the bridge wants back

export function fetchReel(id: string) {
  reelState.set(id, 'busy');
  linkVer.set(id, (linkVer.get(id) || 0) + 1);
  renderSoon();
  reelQueue = reelQueue.then(async () => {
    const app = LINKS.find((a) => a.id === 'instagram');
    const content = reelContent.get(id);
    const login = S.links.instagram?.[0]?.id;
    try {
      await call('POST', `/resolve_media/${q(id)}?user_id=${q(S.userId!)}${login ? `&login_id=${q(login)}` : ''}`,
        { 'com.beeper.unresolved_media': content }, app!.base, AbortSignal.timeout(60000));
      // The edit comes with the next sync; a bridge that never sends it lets a click try again after a while.
      setTimeout(() => { if (reelState.get(id) === 'busy') { reelState.set(id, 'failed'); linkVer.set(id, (linkVer.get(id) || 0) + 1); renderSoon(); } }, 30000);
    } catch {
      reelState.set(id, 'failed');
      linkVer.set(id, (linkVer.get(id) || 0) + 1);
      renderSoon();
    }
  });
}

/** After a render: pictures of shared reels not asked for yet are asked for once they come into sight. */
export function watchReels(root: Element) {
  const pics = root.querySelectorAll('.mimg[data-reel]');
  if (!pics.length) return;
  reelSight ||= new IntersectionObserver((seen) => {
    for (const e of seen) {
      if (!e.isIntersecting) continue;
      reelSight!.unobserve(e.target);
      if (!reelState.has((e.target as HTMLElement).dataset.reel!)) fetchReel((e.target as HTMLElement).dataset.reel!);
    }
  }, { rootMargin: '200px 0px' });
  for (const el of pics) reelSight.observe(el);
}

/** After a render: cards whose link was not asked for yet are asked for once they come into sight. */
export function watchLinks(root: Element) {
  const cards = root.querySelectorAll('.lcard[data-link]');
  if (!cards.length) return;
  (linkSight || setLinkSight(new IntersectionObserver((seen) => {
    for (const e of seen) {
      if (!e.isIntersecting) continue;
      linkSight!.unobserve(e.target);
      linkReader.want((e.target as HTMLElement).dataset.link!);
    }
  }, { rootMargin: '200px 0px' })));
  for (const el of cards) linkSight!.observe(el);
}

/** Karchi's vote: a tap picks the answer (or adds it, up to the limit), a tap on a picked one takes it back. */
export function votePoll(r: Room, m: RoomModel, ev: Ev, poll: Poll, id: string, picked: string[]) {
  // A card drawn before the poll expired: the click only redraws it as closed.
  const expiry = pollExpiry(m, ev);
  if (expiry && expiry < Date.now()) { r.version++; return render(); }
  const valid = new Set(poll.answers.map((a) => a.id));
  const mine = picked.filter((x) => valid.has(x));
  const next = mine.includes(id) ? mine.filter((x) => x !== id) : poll.max === 1 ? [id] : [...mine, id].slice(-poll.max);
  const stable = ev.type === 'm.poll.start';
  sendLocal(r, stable ? 'm.poll.response' : 'org.matrix.msc3381.poll.response', {
    'm.relates_to': { rel_type: 'm.reference', event_id: ev.event_id },
    ...(stable ? { 'm.selections': next } : { 'org.matrix.msc3381.poll.response': { answers: next } }),
  }, T('Hlas sa neodoslal.'));
}

/** When a Discord poll closes: newer counts may come without it (the bridge restarted), the poll itself has it. */
export const pollExpiry = (m: RoomModel, ev: Ev) => (contentOf(m, ev)[DISCORD_POLL] as DiscordPoll | undefined)?.expiry || (ev.content?.[DISCORD_POLL] as DiscordPoll | undefined)?.expiry || 0;

/** Who voted for each answer, from the votes in the room: { count(id), mine, voters, names(id) }. */
export function pollTally(m: RoomModel, ev: Ev, poll: Poll) {
  const who = new Map<string, string[]>(poll.answers.map((a): [string, string[]] => [a.id!, []]));
  let voters = 0;
  for (const [sender, answers] of m.votes.get(ev.event_id) || []) {
    const valid = [...new Set(answers)].filter((id) => who.has(id)).slice(0, poll.max);
    for (const id of valid) who.get(id)!.push(sender);
    if (valid.length) voters++;
  }
  // Karchi's answers in the order he picked them: a vote over the limit drops the oldest.
  const mine = (m.votes.get(ev.event_id)?.get(S.userId!) || []).filter((id) => who.has(id));
  return { count: (id: string) => who.get(id)!.length, names: (id: string) => who.get(id)!, picked: (id: string) => who.get(id)!.includes(S.userId!), mine, voters };
}

/** Discord's counts; Karchi's vote counts in at once, until Discord's counts come with it. Counts the bridge sent
 *  while the vote was on its way (up to 30 s after it, or held for the reading window) do not undo it; later ones
 *  that differ (he changed it in Discord) win. A vote Discord refused leaves the bridge's notice in the chat. */
export function discordTally(m: RoomModel, ev: Ev, poll: Poll, state: DiscordPoll) {
  const valid = new Set(poll.answers.map((a) => a.id));
  const counts = new Map<string, number>(poll.answers.map((a): [string, number] => [a.id!, Math.max(0, Number(state.counts?.[a.id!]) || 0)]));
  const said = (Array.isArray(state.mine) ? state.mine : []).filter((id) => valid.has(id));
  const stateAt = m.edits.get(ev.event_id)?.origin_server_ts ?? ev.origin_server_ts;
  const voted = m.votedAt.get(ev.event_id);
  let mine = said;
  const his = [...new Set(m.votes.get(ev.event_id)?.get(S.userId!) || [])].filter((id) => valid.has(id)).slice(0, poll.max);
  const same = his.length === said.length && his.every((id) => said.includes(id));
  if (voted !== undefined && !same && (voted > stateAt || stateAt - voted < 30000)) {
    mine = his;
    for (const id of said) counts.set(id, Math.max(0, counts.get(id)! - 1));
    for (const id of mine) counts.set(id, counts.get(id)! + 1);
  }
  const votes = [...counts.values()].reduce((a, b) => a + b, 0);
  return { count: (id: string) => counts.get(id)!, names: (): string[] => [], picked: (id: string) => mine.includes(id), mine, votes };
}

/** A poll as its network shows it: each answer with a bar of its share of the votes; a tap votes. */
export function pollView(r: Room, m: RoomModel, ev: Ev, poll: Poll) {
  const state = contentOf(m, ev)[DISCORD_POLL] as DiscordPoll | undefined;
  const t = state ? discordTally(m, ev, poll, state) : pollTally(m, ev, poll);
  const total = state ? (t as ReturnType<typeof discordTally>).votes : (t as ReturnType<typeof pollTally>).voters;
  const ended = m.ended.has(ev.event_id) || !!state?.closed || (!!state && pollExpiry(m, ev) > 0 && pollExpiry(m, ev) < Date.now());
  const people = total === 0 ? T('Zatiaľ nikto nehlasoval')
    : state ? `${total} ${total === 1 ? T('hlas') : total < 5 ? T('hlasy') : T('hlasov')}`
    : `${total} ${total < 5 ? T('hlasujúci') : T('hlasujúcich')}`;
  const open = !ev.pending && !ev.archived && !ended;
  return h('div', { class: 'poll' },
    h('div', { class: 'pq' }, poll.question),
    poll.answers.map((a) => {
      const n = t.count(a.id!);
      return h('button', {
        class: `popt${t.picked(a.id!) ? ' me' : ''}`, disabled: !open,
        title: t.names(a.id!).map((id) => memberName(r, id)).join(', '), onclick: () => votePoll(r, m, ev, poll, a.id!, t.mine),
      },
        h('i', { style: { width: `${total ? (n / total) * 100 : 0}%` } }),
        h('span', {}, a.text), h('b', {}, n ? String(n) : ''));
    }),
    h('div', { class: 'pfoot' }, people, ended ? T(' · ukončená') : '', ev.archived && state && !state.closed ? T(' · stav z archívu') : ''));
}

export const ARCHIVE_KINDS = { image: 'Fotka', video: 'Video', audio: T('Zvuková správa'), file: T('Súbor') };
export const sizeNote = (n: number | undefined) => (n ? ` · ${n > 1e6 ? `${num((n / 1e6).toFixed(1))} MB` : `${Math.ceil(n / 1e3)} kB`}` : '');

/** An old message's attachment from the archive; a Discord one may take a moment the first time. */
export async function archiveDownload(f: { id: string; name?: string }) {
  const res = await fileGet(`/_archive/media/${f.id}`).catch(() => null);
  if (!res?.ok) return alert(T('Súbor sa nepodarilo stiahnuť.'));
  const a = h('a', { href: URL.createObjectURL(await res.blob()), download: f.name || 'subor' }) as HTMLAnchorElement;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
}

/** An old message's text without the lines that name its files, which show as files: "[Súbor] name" from Discord, a
 *  bare "[Fotka]" from an export, "[Príloha: name]" from a mail. */
export const withoutFileLines = (text: string, files: Obj[]) => {
  if (!files.length) return text;
  const lines = new Set(files.flatMap((f) => {
    const kind = ARCHIVE_KINDS[f.kind as keyof typeof ARCHIVE_KINDS] || T('Súbor');
    return [`[${kind}] ${f.name}`, `[${kind}]`];
  }));
  const mailed = (line: string) => /^\[\p{L}+: /u.test(line) && files.some((f) => line.endsWith(`: ${f.name}]`));
  return text.split('\n').filter((line) => !lines.has(line.trim()) && !mailed(line.trim())).join('\n').trim();
};
const opening = new Set<unknown>();
/** A click on an old message's file (`n` in its archiveFiles): a picture or video opens, another file downloads. A mail's
 *  picture asus has not taken from the mailbox yet (Outlook gives files one by one) is taken now and then opens; from
 *  then on it shows in place. */
export async function openArchiveFile(r: Room, ev: Ev, n: number) {
  const f = ev.archiveFiles?.[n] as { id: string; name?: string; here?: boolean } | undefined;
  if (!f) return;
  const viewable = { ...ev, archiveFiles: ev.archiveFiles!.map((x, i) => (i === n ? { ...x, here: true } : x)) };
  const picture = archiveMedia(viewable).find((x) => x.event_id === `${ev.event_id}#a${n}`);
  if (!picture || (f.here !== true && !MAIL_APPS.includes(r.app as string))) return archiveDownload(f);
  if (f.here !== true) {
    if (opening.has(f.id)) return;
    opening.add(f.id);
    const res = await fileGet(`/_archive/media/${f.id}`).catch(() => null);
    await res?.arrayBuffer().catch(() => null);
    opening.delete(f.id);
    if (!res?.ok) return void alert(res?.status === 404 ? T('Súbor už v schránke nie je, mail alebo príloha tam bola zmazaná.') : T('Súbor sa nepodarilo otvoriť, skús to o chvíľu.'));
    const now = r.events.get(ev.event_id);
    if (now) now.archiveFiles = viewable.archiveFiles;
    r.version++;
    render();
    if (S.overlay) return; // something else was opened meanwhile
  }
  openViewer(r, picture.event_id);
}

export async function download(mxc: string, name?: string) {
  const res = await fileGet(mediaPath(mxc)).catch(() => null);
  if (!res?.ok) return alert(T('Súbor sa nepodarilo stiahnuť.'));
  const a = h('a', { href: URL.createObjectURL(await res.blob()), download: name || 'subor' }) as HTMLAnchorElement;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
}

export const ARCHIVE_URL = /^archive:\d+$/;
/** Where a file (a thumbnail of `size` px, 0: the whole file) is asked for: the homeserver, or the archive. */
export function mediaPath(url: string, size = 0) {
  if (ARCHIVE_URL.test(url)) return `/_archive/media/${url.slice(8)}${!size ? '' : size <= 96 ? '?w=320' : '?w=480&fit=scale'}`;
  const [server, id] = url.slice(6).split('/') as [string, string];
  return size
    ? `/_matrix/client/v1/media/thumbnail/${q(server)}/${q(id)}?width=${size}&height=${size}&method=${size <= 96 ? 'crop' : 'scale'}`
    : `/_matrix/client/v1/media/download/${q(server)}/${q(id)}`;
}

/** Blob url of a whole Matrix file, fetched now rather than in the background queue. */
export function mediaFile(mxc: string) {
  const key = `${mxc}|0`;
  if (mediaCache.get(key)) return Promise.resolve(mediaCache.get(key));
  return fileGet(mediaPath(mxc))
    .then((res) => (res.ok ? res.blob() : null))
    .then((blob) => (blob ? mediaHold(key, blob) : ''))
    .catch(() => '');
}
