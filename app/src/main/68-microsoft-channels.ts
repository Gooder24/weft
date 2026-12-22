import { T } from '../i18n.ts';
import type { CallError, Child, Room } from '../types.ts';
import { LINKS, S, closeThread, h, prov, render, sk } from './all.ts';
// ------------------------------------------------------------------ channels of Teams

/* A team's channel is a chat of Weft once Karchi turns it on in Settings → Účty → Teams (the Microsoft bridge's
 * /channels). It is posts with replies: a message is a new post, an answer goes under the post it answers. What was
 * written there Weft may not change or delete (31 canEdit), and Teams gets no „videné“. Microsoft wants channels read
 * seldom, so the bridge looks every five minutes and at once when one is opened. */

type Channel = { id: string; name: string; on: boolean; room?: string };
type Team = { id: string; name: string; error?: string; channels: Channel[] };
type Account = { login: string; name: string; errcode?: string; error?: string; teams: Team[] };
export const msChan: { accounts: Account[] | 'loading' | null | undefined; error: string; busy: string; looked: string } = { accounts: undefined, error: '', busy: '', looked: '' };
const teams = () => LINKS.find((a) => a.id === 'teams')!;

/** A room of a channel, by the name its bridge gave it. */
export const isPostRoom = (r: Room | null | undefined) => !!r?.postRoom;

async function load() {
  msChan.accounts = 'loading';
  try { msChan.accounts = (await prov<{ accounts?: Account[] }>(teams(), 'GET', '/channels')).accounts || null; msChan.error = ''; }
  catch (e) { msChan.accounts = null; msChan.error = [403, 404].includes((e as CallError).status!) ? '' : (e as Error).message; }
  if (S.panel === 'settings') render();
}
/** The open channel is read now, once each time it is opened. */
export function msChannelLook(r: Room) {
  if (msChan.looked === r.id) return;
  msChan.looked = r.id;
  if (isPostRoom(r) && !S.offline) void prov(teams(), 'POST', '/channels', { op: 'look', room: r.id }).catch(() => {});
}
async function turn(a: Account, t: Team, c: Channel, on: boolean) {
  msChan.busy = c.id;
  render();
  try {
    const { room } = await prov<{ room?: string }>(teams(), 'POST', '/channels', { op: on ? 'on' : 'off', login: a.login, team: t.id, channel: c.id });
    if (!on && c.room && S.selected === c.room) closeThread();
    c.on = on;
    c.room = room || c.room;
  } catch (e) { alert(T`Kanál ${c.name} sa nezmenil: ${(e as Error).message}`); }
  msChan.busy = '';
  render();
}
/** Settings → Účty → Teams: which channels are chats in Weft. */
export function msChannelRows(): Child {
  if (!S.links.teams?.length) return null;
  if (msChan.accounts === undefined) void load();
  const { accounts } = msChan;
  if (accounts === 'loading') return sk.row({ label: T('Kanály'), note: T('Zisťujem…') });
  if (!accounts) return msChan.error ? sk.row({ label: T('Kanály'), note: msChan.error }) : null;
  const all = accounts.flatMap((a) => a.teams.flatMap((t) => t.channels.map((c) => ({ a, t, c }))));
  const waits = accounts.filter((a) => a.error);
  return sk.more({ id: 'ms-channels', label: T('Kanály'), note: all.length ? T`Zapnuté: ${all.filter((x) => x.c.on).length} z ${all.length}` : waits.length ? T('Čakajú na súhlas správcu firmy.') : T('Nie si v žiadnom tíme.') }, () => [
    waits.map((a) => h('p', { 'data-key': `chwait:${a.login}` }, `${a.name}: `, /adminconsent/.test(a.error!) ? T('čaká na súhlas správcu firmy. Odkaz preňho je nižšie, v Čo smie Weft.') : a.error!)),
    sk.list('ms-channels', all.map(({ a, t, c }) => sk.toggle({ key: c.id, label: `#${c.name}`, note: msChan.busy === c.id ? T('pripájam…') : t.name, on: c.on, disabled: msChan.busy === c.id,
      change: (on) => void turn(a, t, c, on), input: { 'data-root': `mschan:${c.id}` } }))),
    all.length ? h('p', {}, T('Zapnutý kanál je vo Wefte ako chat. Nové príspevky prídu do 5 minút, alebo hneď, keď ho otvoríš. Čo si tam napísal, upravíš a zmažeš len v Teams.')) : null,
    h('p', {}, h('button', { class: 'ghost', type: 'button', onclick: () => void load() }, T('Načítať znova')))]);
}
/** What the message box of a channel says: a plain message starts a new post there. */
export const msChannelHint = (r: Room) => (isPostRoom(r) ? T`Nový príspevok (odpoveď: Odpovedať pri správe)` : null);
