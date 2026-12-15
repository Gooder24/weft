import { T } from '../i18n.ts';
import type { CallError, Entry, Ev, Member, Room } from '../types.ts';
import { icon } from '../icons.ts';
import { profileLocation, LINKS, S, appOf, avatar, call, dayLabel, dmPartner, entryOf, entryPeople, h, isRedacted, loadRoomHistory, lookPicker, mediaInPlace, memberName, pointerAt, q, render, roomAvatar, roomModel, timeLabel } from './all.ts';
// ------------------------------------------------------------------ a person's profile

// What WhatsApp and Discord say about the person of a one-to-one chat (each network of a merged chat): WhatsApp's
// „about“ text and statuses of the last day, Discord's bio, pronouns, banner or colour, what they are doing now,
// shared servers and connected accounts. The bridges answer it themselves (server/bridges/*weft-profile.patch); it
// is asked only when the panel opens. Looking tells the person nothing: no receipt ever goes into the status room
// (markRoomRead), and Discord does not tell who opened a profile.
/** What a bridge's /weft/profile answers (server/bridges/*weft-profile.patch): the fields Weft shows. */
export type ProfileData = {
  ids?: string[]; about?: string | null; banner?: string; display_name?: string; username?: string; pronouns?: string;
  presence?: { status: string; at: number; activities?: DiscordActivity[] }; bio?: string;
  mutual_servers?: { name?: string }[]; theme_colors?: number[]; accent_color?: number | null;
  connected_accounts?: ConnectedAccount[];
};
/** One of a Discord user's activities (playing, listening, a custom status). */
export type DiscordActivity = { type?: string; name?: string; details?: string; state?: string; emoji?: string };
/** A connected account on a Discord profile; `type` is the service (github, steam, …). */
export type ConnectedAccount = { type: string; id: string; name: string; verified?: boolean };
/** One profile's cache entry: its data, or why it failed; `loading` while it is asked. */
export type ProfileEntry = { at: number; data?: ProfileData; error?: string; loading?: boolean };
export const PROFILE_NETS: Record<string, { prefix: string; base: () => string | undefined }> = {
  whatsapp: { prefix: 'whatsapp_', base: () => LINKS.find((a) => a.id === 'whatsapp')!.base },
  discord: { prefix: 'discord_', base: () => LINKS.find((a) => a.id === 'discord')!.legacy },
};
export const profileCache = new Map<string, ProfileEntry>(); // `${app}:${network id}` → { at, data } or { at, error }; loading: true while asked
export const PROFILE_FRESH = 10 * 60e3; // the bridges keep theirs longer and ask the network at most every 30 to 60 min
export const PROFILE_RETRY = 60e3;

/** The bridge's id of a chat (a WhatsApp JID, a Discord channel), from its m.bridge state. */
export function bridgeChannel(r: Room) {
  for (const [key, c] of r.state) if (key.startsWith('m.bridge|')) return c.channel?.id || '';
  return '';
}
/** A real one-to-one chat: not a Discord server's channel or a WhatsApp group that has only one other member left. */
export const isDirect = (r: Room) => (r.app === 'discord' ? !r.serverId && !r.server : !/@(g\.us|broadcast|newsletter)$/.test(bridgeChannel(r)));

/** A person of a profile network in a chat: the chat, its network, the person's user id and the id the bridge knows. */
export type PersonPart = { room: Room; app: string; user: string; id: string };
/** A person seen in a chat, on a network that has a profile: [{ room, app, user, id }], else []. */
export function partOf(r: Room, user: string | undefined): PersonPart[] {
  const net = !r.archiveOnly && PROFILE_NETS[r.app!];
  const local = net && user ? user.slice(1).split(':')[0]! : '';
  return net && local.startsWith(net.prefix) ? [{ room: r, app: r.app!, user: user!, id: local.slice(net.prefix.length) }] : [];
}
/** The people of an entry's one-to-one chats on networks that have a profile. */
export function profileParts(e: Entry | null | undefined): PersonPart[] {
  if (!e || e.kind !== 'room') return [];
  return (e.rooms || [e.room!]).flatMap((r) => (isDirect(r) ? partOf(r, dmPartner(r)?.[0]) : []));
}
/** A chat with one person, on any network: its picture opens their profile. */
export const personChat = (e: Entry | null | undefined) => e?.kind === 'room' && (e.rooms || [e.room!]).every((r) => !r.archiveOnly && isDirect(r) && dmPartner(r));

export function loadProfile(p: PersonPart) {
  const key = `${p.app}:${p.id}`;
  const had = profileCache.get(key);
  if (had?.loading || (had?.data && Date.now() - had.at < PROFILE_FRESH) || (had?.error && Date.now() - had.at < PROFILE_RETRY)) return;
  profileCache.set(key, { ...had, loading: true } as ProfileEntry);
  call<ProfileData>('GET', `/weft/profile/${q(p.id)}?user_id=${q(S.userId!)}`, undefined, PROFILE_NETS[p.app]!.base(), AbortSignal.timeout(30000))
    .then((data) => profileCache.set(key, { at: Date.now(), data }))
    .catch((err) => profileCache.set(key, {
      at: Date.now(),
      ...had?.data ? { data: had.data } : {},
      // A bridge without the patch does not know the address at all.
      error: (err as CallError).status === 404 && ((err as CallError).errcode === 'M_UNRECOGNIZED' || !(err as CallError).errcode) ? T('Most to zatiaľ nevie (treba ho aktualizovať).')
        : (err as CallError).status === 404 ? T('Účet nie je pripojený.')
          : (err as CallError).status === 403 ? T('Discord tento profil neukazuje: nie ste priatelia ani na spoločnom serveri.') : T('Sieť profil teraz nedala.'),
    }))
    .finally(() => { if (S.panel === 'profile') render(); });
}

/** The profile panel for a chat's person (an entry), or for one member of a group (room and user id). */
export function openProfile(e: Entry | null | undefined, member?: { room: Room; user: string }) {
  const parts = member ? partOf(member.room, member.user) : profileParts(e);
  if (!member && !personChat(e)) return;
  S.profileOf = member ? { room: member.room.id, user: member.user } : { key: e!.key };
  S.panel = 'profile';
  S.overlay = null;
  parts.forEach(loadProfile);
  if (parts.some((p) => p.app === 'whatsapp')) loadStatusDay();
  render();
}

/** Pages the status room back (reads only) until it reaches a day ago: a sync brings only its last 40 events. */
export async function loadStatusDay() {
  const r = [...S.rooms.values()].find((x) => x.statusRoom);
  const since = Date.now() - 24 * 3600e3;
  for (let page = 0; r && page < 20 && r.prevBatch && !r.matrixDone && !r.loading; page++) {
    let oldest = Infinity;
    for (const ev of r.events.values()) if (Number.isFinite(ev.origin_server_ts)) oldest = Math.min(oldest, ev.origin_server_ts);
    if (oldest < since) return;
    const before = r.prevBatch;
    await loadRoomHistory(r);
    if (r.prevBatch === before) return; // it failed: the next opening tries again
  }
}

/** A status full screen, paging through this person's statuses of the day; the profile stays open beneath. */
export function openStatus(ev: Ev, senders: string[], who: Member) {
  const r = [...S.rooms.values()].find((x) => x.statusRoom);
  if (!r) return;
  S.overlay = { kind: 'image', room: r.id, event: ev.event_id, statusOf: senders, statusWho: who, zoom: 1, x: 0, y: 0, from: pointerAt };
  render();
}

/** The person's statuses of the last 24 hours, newest first, from the bridge's status room. senders: their ghosts. */
export function statusPosts(senders: string[]) {
  const room = [...S.rooms.values()].find((r) => r.statusRoom);
  if (!room) return [];
  const m = roomModel(room);
  const since = Date.now() - 24 * 3600e3;
  return [...room.events.values()]
    .filter((ev) => senders.includes(ev.sender) && ev.type === 'm.room.message' && ev.origin_server_ts >= since && !isRedacted(m, ev))
    .sort((a, b) => b.origin_server_ts - a.origin_server_ts);
}

export function statusPost(ev: Ev, senders: string[], who: Member) {
  const c = ev.content || {};
  const thumb = c.msgtype === 'm.image' ? c.url : c.msgtype === 'm.video' ? c.info?.thumbnail_url : null;
  const caption = c.msgtype === 'm.text' || c.msgtype === 'm.notice' || thumb ? (thumb && c.body === c.filename ? '' : c.body) : c.body;
  const media = c.msgtype === 'm.image' || c.msgtype === 'm.video';
  return h(media ? 'button' : 'div', { class: 'prof-status', 'data-key': ev.event_id, ...media ? { title: T('Otvoriť'), onclick: () => openStatus(ev, senders, who) } : {} },
    thumb ? mediaInPlace(thumb, 320, (url) => h('img', { class: 'prof-shot', src: url, alt: '' }), () => h('div', { class: 'prof-shot' })) : null,
    c.msgtype === 'm.video' ? h('small', {}, icon('play'), T('Video')) : null,
    caption && !(thumb && /^[\w-]+\.(jpe?g|png|webp|mp4)$/i.test(caption)) ? h('p', {}, caption) : null,
    h('small', {}, `${dayLabel(ev.origin_server_ts)} ${timeLabel(ev.origin_server_ts)}`));
}

/** Loading, a failure, or null when the data is there. */
export function profileWait(got: ProfileEntry | undefined) {
  if (got?.data) return null;
  return h('p', { class: 'muted' }, got?.error || T('Načítavam…'));
}

// Only what WhatsApp gave shows (Karchi, 2026-12-14): its „about“ text and statuses of the last day; a person who
// hides them or has none, a bridge that did not answer, has no section at all.
export function waProfile(p: PersonPart, who: Member) {
  const got = profileCache.get(`whatsapp:${p.id}`);
  // A status may come under the person's LID while the chat has their phone number, or the other way round.
  const server = p.user.slice(p.user.indexOf(':'));
  const senders = [p.user, ...(got?.data?.ids || []).map((id) => `@whatsapp_${id}${server}`)];
  const posts = statusPosts(senders);
  // WhatsApp gives a single space for a person without an about text.
  const about = got?.data?.about?.trim();
  if (!about && !posts.length) return null;
  return h('section', { class: 'prof-sec', 'data-key': `wa:${p.id}` },
    h('h3', {}, h('img', { src: appOf('whatsapp')?.icon, alt: '' }), 'WhatsApp'),
    about ? h('p', { class: 'prof-about' }, about) : null,
    posts.length ? [h('h4', {}, T('Statusy za posledný deň')), h('div', { class: 'prof-statuses' }, posts.map((ev) => statusPost(ev, senders, who))),
      h('p', { class: 'muted' }, T('Pozeranie statusov sa neukáže ako „videné“.'))] : null);
}

export const presenceWord = (status: string): string => ({ online: T('Online'), idle: T('Nečinný'), dnd: T('Nerušiť'), offline: T('Offline'), invisible: T('Offline') } as Record<string, string>)[status] || status;
export function activityLine(a: DiscordActivity): string {
  if (a.type === 'custom') return [a.emoji, a.state].filter(Boolean).join(' ');
  if (a.type === 'listening') return T`Počúva ${a.details ? `${a.details}${a.state ? ` – ${a.state}` : ''}` : a.name}${a.details && a.name ? ` (${a.name})` : ''}`;
  if (a.type === 'playing') return T`Hrá ${a.name}${a.details ? ` · ${a.details}` : ''}`;
  if (a.type === 'watching') return T`Pozerá ${a.details || a.name}`;
  if (a.type === 'streaming') return T`Vysiela ${a.details || a.name}`;
  if (a.type === 'competing') return T`Súťaží: ${a.name}`;
  return a.name || '';
}

// Where a connected account lives, for the types whose address the profile gives.
export const ACCOUNT_LINKS: Record<string, (a: ConnectedAccount) => string> = {
  github: (a) => `https://github.com/${q(a.name)}`, twitch: (a) => `https://twitch.tv/${q(a.name)}`,
  youtube: (a) => `https://www.youtube.com/channel/${q(a.id)}`, steam: (a) => `https://steamcommunity.com/profiles/${q(a.id)}`,
  spotify: (a) => `https://open.spotify.com/user/${q(a.id)}`, reddit: (a) => `https://www.reddit.com/user/${q(a.name)}`,
  twitter: (a) => `https://x.com/${q(a.name)}`, instagram: (a) => `https://www.instagram.com/${q(a.name)}`,
  tiktok: (a) => `https://www.tiktok.com/@${q(a.name)}`, bluesky: (a) => `https://bsky.app/profile/${q(a.name)}`,
  roblox: (a) => `https://www.roblox.com/users/${q(a.id)}/profile`, domain: (a) => `https://${a.name.replace(/[^\w.-]/g, '')}`,
};
export const ACCOUNT_NAMES: Record<string, string> = {
  battlenet: 'Battle.net', riotgames: 'Riot Games', leagueoflegends: 'League of Legends', epicgames: 'Epic Games',
  playstation: 'PlayStation', twitter: 'X', youtube: 'YouTube', github: 'GitHub', tiktok: 'TikTok', paypal: 'PayPal',
  ebay: 'eBay', domain: 'Web', bungie: 'Bungie.net', amazon: 'Amazon Music', crunchyroll: 'Crunchyroll',
};
export const accountName = (type: string) => ACCOUNT_NAMES[type] || type.charAt(0).toUpperCase() + type.slice(1);
export const colorHex = (n: number) => `#${(n >>> 0 & 0xffffff).toString(16).padStart(6, '0')}`;

export function discordProfile(p: PersonPart) {
  const got = profileCache.get(`discord:${p.id}`);
  const d = got?.data!;
  const servers = d?.mutual_servers || [];
  const named = servers.filter((g) => g.name);
  const colour = d?.theme_colors?.[0] ?? d?.accent_color;
  if (!d) return null; // loading, or Discord did not give it: nothing to show
  return h('section', { class: 'prof-sec', 'data-key': `dc:${p.id}` },
    h('h3', {}, h('img', { src: appOf('discord')?.icon, alt: '' }), 'Discord'),
    [
      // The person's own banner or colour, as on their Discord profile.
      d.banner ? h('img', { class: 'prof-banner', src: d.banner, alt: '' }) : colour != null ? h('div', { class: 'prof-banner', style: { background: colorHex(colour) } }) : null,
      h('p', {}, h('b', {}, d.display_name || d.username), ` @${d.username}`, d.pronouns ? ` · ${d.pronouns}` : ''),
      d.presence ? h('p', { class: 'prof-now' }, [presenceWord(d.presence.status),
        ...(d.presence.activities || []).map(activityLine).filter(Boolean),
        // Discord tells about people only on a shared server rarely: an old presence says how old it is.
        Date.now() - d.presence.at > 15 * 60e3 ? T`zistené ${dayLabel(d.presence.at)} ${timeLabel(d.presence.at)}` : ''].filter(Boolean).join(' · ')) : null,
      d.bio ? h('p', { class: 'prof-about' }, d.bio) : null,
      servers.length ? [h('h4', {}, T`Spoločné servery (${servers.length})`),
        h('p', {}, named.slice(0, 12).map((g) => g.name).join(', ') + (servers.length > Math.min(12, named.length) ? ` ${T`a ďalšie (${servers.length - Math.min(12, named.length)})`}` : ''))] : null,
      d.connected_accounts?.length ? [h('h4', {}, T('Pripojené účty')),
        h('ul', { class: 'prof-links' }, d.connected_accounts.map((a) => {
          const link = ACCOUNT_LINKS[a.type]?.(a);
          return h('li', {}, h('span', { class: 'muted' }, `${accountName(a.type)}: `),
            link ? h('a', { href: link, target: '_blank', rel: 'noopener noreferrer' }, a.name) : a.name, a.verified ? ` ${T('(overený)')}` : '');
        }))] : null,
    ]);
}

export function profileView() {
  const who = S.profileOf || {};
  const e = who.key ? entryOf(who.key) : null;
  const r = who.room ? S.rooms.get(who.room) : null;
  if (!e && !r) return h('div', { class: 'profile' }, h('p', { class: 'muted' }, T('Tento chat už v zozname nie je.')));
  // The network the chat is open on comes first.
  const parts = (e ? profileParts(e) : partOf(r!, who.user)).sort((x, y) => ((y.room.id === S.selected) as unknown as number) - ((x.room.id === S.selected) as unknown as number));
  parts.forEach(loadProfile); // a data older than PROFILE_FRESH is asked again while the panel is open
  const title = e ? e.title : memberName(r, who.user!);
  // A merged chat's person has a picture on each network (Karchi, 2026-12-14: „aby som videl všetky jeho
  // profilovky“): each once, with its network's mark; a click shows it large.
  const rooms = e ? e.rooms || [e.room!] : [r!];
  const pics = e ? rooms.map((x) => [x.app || '', roomAvatar(x)]).filter(([, m], i, all) => m && all.findIndex(([, n]) => n === m) === i)
    : [[r!.app || '', r!.members.get(who.user!)?.avatar || '']];
  const pic = pics[0]?.[1] || '';
  const apps = [...new Set(rooms.map((x) => x.app))];
  const lookUser = e ? entryPeople(e)[0]?.[0] : who.user;
  if (bigPic && !pics.some(([, m]) => m === bigPic)) bigPic = null;
  return h('div', { class: 'profile' },
    h('div', { class: 'prof-head' },
      pics.length > 1 ? h('div', { class: 'prof-pics', 'data-key': 'pics' }, pics.map(([app, mxc]) => {
        const net = appOf(app);
        return h('button', { type: 'button', class: `prof-pic${bigPic === mxc ? ' on' : ''}`, 'data-key': mxc, title: T`Fotka na ${net?.name || app}`, 'aria-pressed': String(bigPic === mxc),
          onclick: () => { bigPic = bigPic === mxc ? null : mxc!; render(); } },
        avatar(mxc, title, 64), net ? h('img', { class: 'badge', src: net.icon, alt: net.name }) : null);
      })) : avatar(pic, title, 64),
      h('div', {}, h('h2', {}, title),
        h('p', { class: 'prof-nets' }, apps.map(appOf).filter(Boolean).map((a) => h('span', {}, h('img', { src: a!.icon, alt: '' }), a!.name))))),
    bigPic ? h('button', { type: 'button', class: 'prof-big', 'data-key': `big:${bigPic}`, title: T('Zavrieť'), onclick: () => { bigPic = null; render(); } },
      mediaInPlace(bigPic, 0, (url) => h('img', { src: url, alt: '' }), () => h('div', { class: 'prof-bigwait' }, T('Načítavam…')))) : null,
    lookUser ? lookPicker(lookUser, title) : null,
    profileLocation(e?.key, who.user),
    parts.map((p) => (p.app === 'whatsapp' ? waProfile(p, { name: title, avatar: pic }) : discordProfile(p))));
}
/** The picture of a merged person shown large in their profile (a click on it again closes it). */
let bigPic: string | null = null;
