import { T } from '../i18n.ts';
import type { CallError, Obj, Room, RoomModel } from '../types.ts';
import { renderPanelSoon, S, copyPlain, h, notOffered, phoneTarget, render, sk } from './all.ts';
// ------------------------------------------------------------------ Karchi's own Discord bot

/* The bot (server/connect/discord.ts) is a connector whose chats take messages: they go out as the bot, to the chat of
 * the message they answer (the newest one, when none is picked). A message he sent here from Discord's menu came from a
 * chat the bot may not write to; its link (`sent`) is where he answers. */
type Bot = { connected: boolean; live: boolean; error: string; name: string; invite: string; command: string };
/** The token typed and not saved yet; never kept anywhere else. */
let typed = '';
let busy = false;

/** Where the chat's next message would have to be written instead, when the bot may not write there. */
export function botElsewhere(r: Room | null | undefined, m?: RoomModel) {
  if (r?.app !== 'discordbot') return '';
  const picked = S.replyTo?.room === r.id && m ? m.byId.get(S.replyTo.event) : null;
  const link = ((picked ?? phoneTarget(r))?.content?.['sk.karchi.connect'] as { sent?: unknown } | undefined)?.sent;
  return typeof link === 'string' && link.startsWith('https://discord.com/channels/') ? link : '';
}

/** Over the message box of the bot's chat: who will be writing, or where to write. */
export function botNote(r: Room, m: RoomModel) {
  const link = botElsewhere(r, m);
  if (!link) return h('div', { class: 'cnote', 'data-key': 'phonenote' }, T('Odíde od tvojho bota na Discorde, nie z tvojho účtu.'));
  return h('div', { class: 'cnote cinvite', 'data-key': 'phonenote' }, h('span', {}, T('Túto správu si poslal z iného chatu a bot doň písať nesmie. Napíš odpoveď sem a pošli ju v Discorde.')),
    h('div', { class: 'cinvitego' }, h('button', {
      class: 'primary', type: 'button', 'data-root': 'bot-elsewhere',
      onclick: async () => { const text = (S.drafts.get(r.id) || '').trim(); if (text) await copyPlain(text); window.open(link, '_blank', 'noopener'); },
    }, (S.drafts.get(r.id) || '').trim() ? T('Kopírovať a otvoriť Discord') : T('Otvoriť v Discorde'))));
}

/** Settings → Účty → „Discord bot“. S.discordBot: undefined loading, null no answer, false not offered here. */
export async function loadBot(change?: { token: string } | { remove: true }) {
  busy = !!change;
  if (change) render();
  try {
    const res = await fetch('/_connect/discord-bot', {
      method: !change ? 'GET' : 'token' in change ? 'PUT' : 'DELETE', cache: 'no-store',
      headers: { Authorization: `Bearer ${S.token}`, 'Content-Type': 'application/json' },
      body: change && 'token' in change ? JSON.stringify(change) : undefined,
    });
    const body = (await res.json().catch(() => ({}))) as Obj & { error?: string };
    if (!res.ok) throw Object.assign(new Error(body.error || ''), { status: res.status });
    S.discordBot = body;
    typed = '';
  } catch (err) {
    typed = change ? '' : typed; // behind the dots nobody sees the refused one, and the next would be pasted after it
    if (change) alert((err as Error).message || T('Nepodarilo sa. Skús to znova.'));
    else S.discordBot = notOffered((err as CallError).status) ? false : S.discordBot ?? null;
  }
  busy = false;
  renderPanelSoon();
  // Signing in at Discord takes a moment: look again until it is there.
  if (change && (S.discordBot as Bot | null)?.connected && !(S.discordBot as Bot).live) setTimeout(() => { if (S.panel === 'settings') void loadBot(); }, 2000);
}

export function botSettings() {
  const bot = S.discordBot as Bot | null | false | undefined;
  if (bot === false) return null;
  const made = (S.connectors || []).find((x) => x.id === 'discordbot') as { chats: number; items: number } | undefined;
  const lead = h('img', { class: 'appicon', src: '/discord.png', alt: '' });
  return sk.section(T('Discord bot (beta)'),
    !bot ? sk.row({ key: 'bot', lead, label: 'Discord bot', note: bot === undefined ? T('zisťujem…') : T('služba neodpovedá') })
      : bot.connected ? [
        sk.row({ key: 'bot', cls: 'acct', lead, label: bot.name || 'Discord bot', note: bot.error || (!bot.live ? T('pripájam…') : made ? T`Pripojený. Chatov: ${made.chats}, správ: ${made.items}.` : T('Pripojený.')),
          control: h('button', { class: 'ghost danger', type: 'button', disabled: busy, onclick: () => { if (confirm(T('Odpojiť bota? Nové správy prestanú chodiť, chaty ostanú.'))) void loadBot({ remove: true }); } }, T('Odpojiť')) }),
        bot.invite ? sk.row({ key: 'bot:add', label: T('Pridať do Discordu'), note: T('K svojmu účtu pre menu správy, na server pre spomenutia.'),
          control: h('button', { class: 'primary', type: 'button', onclick: () => window.open(bot.invite, '_blank', 'noopener') }, T('Pridať')) }) : null,
      ] : sk.row({ key: 'bot', lead, label: T('Token bota'), control: [
        h('input', { type: 'password', autocomplete: 'off', 'aria-label': T('Token bota'), 'data-root': 'bot-token', value: typed, oninput: (e: Event) => { typed = (e.currentTarget as HTMLInputElement).value; },
          onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' && typed.trim()) { e.preventDefault(); void loadBot({ token: typed }); } } }),
        h('button', { class: 'primary', type: 'button', disabled: busy, onclick: () => { if (typed.trim()) void loadBot({ token: typed }); } }, busy ? T('pripájam…') : T('Pripojiť'))] }),
    sk.more({ id: 'bot-how', label: T('Ako to funguje a ako ho spraviť') }, () => [
      h('p', {}, T('Povolená cesta k Discordu: bot nepoužíva tvoj účet, takže ti ho nezablokujú. Do Weftu príde, čo ľudia napíšu botovi, kde ťa na serveri spomenú, a každá správa, pri ktorej v Discorde dáš Aplikácie → Send to my agent, aj zo súkromného chatu. Ostatné súkromné chaty bot nevidí.')),
      h('p', {}, T('1. Na stránke Discordu pre vývojárov daj New Application a pomenuj ju.'), ' ', h('a', { href: 'https://discord.com/developers/applications', target: '_blank', rel: 'noopener noreferrer' }, T('Otvoriť stránku'))),
      h('p', {}, T('2. V časti Bot daj Reset Token a token vlož sem. Ak chceš vidieť aj text správ, kde spomenú teba a nie bota, zapni tam Message Content Intent.')),
      h('p', {}, T('3. Tlačidlom Pridať si ho pridaj k svojmu účtu, prípadne na server.'))]));
}
