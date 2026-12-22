// Karchi's own Discord bot (server/connect/discord.ts keeps it connected): what Discord lets a bot read, as chats. A
// person who writes to the bot is a chat of their own and the bot answers there; a message Karchi sent here with its
// menu (Apps → „Send to my agent“) joins the chat of whoever wrote it, also from a chat the bot is not in; a mention of
// him or the bot in a server goes into that channel's chat. Here only what Discord sent turns into items.
import type { Connector, Item } from '../types.ts';

export const discordbot: Connector = { id: 'discordbot', name: 'Discord bot', live: true, link: 'https://discord.com/channels/@me' };

export type User = { id: string; username: string; global_name?: string | null; avatar?: string | null; bot?: boolean };
/** A card a bot or a webhook wrote (GitHub's news); the preview Discord makes of a link has another `type`. */
type Embed = { type?: string; url?: string; title?: string; description?: string; author?: { name?: string }; fields?: { name: string; value: string }[] };
type Attachment = { filename: string; url: string; size: number; content_type?: string; width?: number | null; height?: number | null };
export type Message = {
  id: string; channel_id: string; guild_id?: string; type?: number; author: User; content: string; timestamp: string;
  attachments?: Attachment[]; embeds?: Embed[]; mentions?: User[]; member?: { nick?: string | null };
  message_snapshots?: { message: { content?: string; attachments?: Attachment[]; embeds?: Embed[] } }[]; // a message forwarded inside Discord
};
/** Where a message is: a person's chat, or a server's channel or group with its title. */
export type Place = { dm: true } | { dm: false; title: string };

const DAY = 86_400_000;
export const nameOf = (u: User, nick?: string | null) => nick || u.global_name || u.username;
export const linkOf = (m: Message, guild = m.guild_id) => `https://discord.com/channels/${guild ?? '@me'}/${m.channel_id}/${m.id}`;

const card = (e: Embed) => (e.type ?? 'rich') !== 'rich' ? '' : [e.author?.name, e.title, e.description, ...(e.fields ?? []).map((f) => `${f.name}: ${f.value}`), e.url].filter(Boolean).join('\n');

/** Discord's marks as a person reads them: <@id> a name, <:smile:1> :smile:, <t:…> a date. */
function words(m: Message, zone = 'Europe/Bratislava') {
  const name = new Map((m.mentions ?? []).map((u) => [u.id, nameOf(u)]));
  const all = [m, ...(m.message_snapshots ?? []).map((s) => s.message)];
  return all.flatMap((x) => [x.content, ...(x.embeds ?? []).map(card)]).filter(Boolean).join('\n')
    .replace(/<@!?(\d+)>/g, (_, id: string) => `@${name.get(id) ?? 'niekto'}`)
    .replace(/<a?(:\w+:)\d+>/g, '$1')
    .replace(/<t:(\d+)(?::\w)?>/g, (_, s: string) => new Date(Number(s) * 1000).toLocaleString('sk', { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' }))
    .trim();
}

/** A message as items: its words, then each file; none for what has neither (a call, a pin). `sent`: Karchi sent it
 *  here himself at that time, so one older than a day comes as news with its date instead of as old history. */
export function itemsOf(m: Message, at: Place, sent?: number): { item: Item; ts: number }[] {
  const written = Date.parse(m.timestamp);
  const old = sent !== undefined && sent - written > DAY;
  const ts = old ? sent : written;
  const base = {
    thread: at.dm ? `person:${m.author.id}` : `channel:${m.channel_id}`, title: at.dm ? nameOf(m.author) : at.title,
    from: nameOf(m.author, m.member?.nick), who: m.author.id, dm: at.dm, names: !at.dm,
  };
  const text = words(m);
  const date = old ? `[${new Date(written).toLocaleDateString('sk', { timeZone: 'Europe/Bratislava' })}] ` : '';
  const files = [...(m.attachments ?? []), ...(m.message_snapshots ?? []).flatMap((s) => s.message.attachments ?? [])];
  const out: Item[] = text ? [{ ...base, text: date + text }] : [];
  for (const f of files) {
    out.push({ ...base, text: f.filename, file: { url: f.url, name: f.filename, size: f.size, type: (f.content_type ?? 'application/octet-stream').split(';')[0]!,
      ...(f.width && f.height ? { w: f.width, h: f.height } : {}) } });
  }
  return out.map((item, i) => ({ item, ts: ts + i })); // in this order, whatever sorts them by time
}
