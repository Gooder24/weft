import { T } from '../i18n.ts';
import type { CallError, MergeGroup, Overlay, Room } from '../types.ts';
import { RELAY, S, appOf, call, cmdInput, copyLink, endEdit, forwardCopyView, forwardMailRows, groupOf, groupRooms, h, highlighted, isChat, isNetErr, mergeData, norm, openOverlay, pickResults, putAccount, q, render, resultRow, roomPic, roomModel, roomTitle, saveMerges, select, serverOff, serversOff, setDraft, shownPart } from './all.ts';
// ------------------------------------------------------------------ relay: an awaited answer, as a picture for a friend

/** A relay item in account data (`sk.karchi.relay`): a message awaiting an answer in its chat(s), and where its picture or draft goes. */
export type RelayItem = { id: string; room: string; rooms?: string[]; to_room: string; status: string; send?: boolean; seen?: boolean; error?: string; done_at?: number };
export const relayItems = (): RelayItem[] => (S.account[RELAY] as { items?: RelayItem[] } | undefined)?.items || [];
/** Changes the list as it is on asus now: the relay marks items there while Weft is open. */
export async function saveRelay(change: (list: RelayItem[]) => RelayItem[]) {
  const now = await call<{ items?: RelayItem[] }>('GET', `/user/${q(S.userId!)}/account_data/${RELAY}`).catch((err: CallError) => (err.status === 404 || isNetErr(err) ? {} : Promise.reject(err)) as { items?: RelayItem[] });
  const there = now.items || [];
  // What this window saved but asus does not have yet (offline, a write still on its way) stays.
  const list = [...there, ...relayItems().filter((x) => !there.some((y) => y.id === x.id))];
  await putAccount(RELAY, { items: change(list) });
  render();
}
/** Chats to pick for something to go to, the latest first, filtered by the words typed. */
export function chatPicks(query: string, skip: string[] = []) {
  const words: string[] = norm(query).split(/\s+/).filter(Boolean);
  const off = serversOff();
  return [...S.rooms.values()].filter((x) => isChat(x) && !x.archiveOnly && !skip.includes(x.id) && roomTitle(x) && !serverOff(x, off))
    .sort((a, b) => (roomModel(b).messages.at(-1)?.origin_server_ts || 0) - (roomModel(a).messages.at(-1)?.origin_server_ts || 0))
    .filter((x) => words.every((w) => norm(`${roomTitle(x)} ${appOf(x.app)?.name || ''}`).includes(w)));
}
export const chatPickRow = (o: Overlay, x: Room, i: number, extra: string = '') => resultRow(o, null, i, [roomPic(x, roomTitle(x), 28),
  h('div', { class: 'rmeta' }, h('b', {}, highlighted(roomTitle(x), o.query)), h('small', {}, appOf(x.app)?.name || 'Matrix')),
  appOf(x.app) ? h('img', { class: 'rnet', src: appOf(x.app)!.icon, alt: '' }) : null], extra);

/** Preposlať: a shared post's address goes into the picked chat's message box, after what is there, and Karchi
 *  sends it himself. Only here and in the message's menu does its address show. */
export const openForward = (link: string) => openOverlay('forward', { link });
export function forwardPickView(o: Overlay) {
  if (!o.link) return forwardCopyView(o);
  const list: Room[] = shownPart(o, chatPicks(o.query!), 40);
  const mail = forwardMailRows(o, { text: o.link });
  o.flat = mail ? mail.go : list.map((x) => () => forwardTo(o.link!, x.id));
  if (o.index! >= o.flat!.length) o.index = 0;
  return [
    cmdInput(o, T('Preposlať do… (meno alebo e-mail)')),
    h('div', { class: 'fwdlink' }, h('span', {}, o.link), h('button', { class: 'ghost', onclick: () => copyLink(o.link!) }, T('Kopírovať'))),
    mail ? [mail.head, pickResults(o, mail.rows)] : pickResults(o, list.length ? list.map((x, i) => chatPickRow(o, x, i)) : h('div', { class: 'empty' }, T('Taký chat sa nenašiel.'))),
  ];
}
export function forwardTo(link: string, id: string) {
  S.overlay = null;
  endEdit(); // the link starts a new message, never joins one being edited
  // A merged chat opens where its draft is: the link goes there, else to the picked network, which it then opens on.
  const g = groupOf(id);
  const drafted = g && groupRooms(g).find((x: Room) => x.id !== id && (S.drafts.get(x.id) || '').trim());
  if (drafted) id = drafted.id;
  else if (g) saveMerges({ ...mergeData(), groups: ((mergeData() as { groups?: MergeGroup[] }).groups || []).map((x: MergeGroup) => (x.id === g.id ? { ...x, via: id, viaAt: Date.now() } : x)) });
  const now = S.drafts.get(id) || '';
  if (!now.includes(link)) setDraft(id, now.trim() ? `${now.trimEnd()} ${link}` : link);
  select(id);
}
