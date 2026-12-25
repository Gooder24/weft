import type { CallError, Child, GroupPerson, Overlay, Room } from '../types.ts';
import { T } from '../i18n.ts';
import { icon } from '../icons.ts';
import { LINKS, REMOTE_TIMEOUT, S, appOf, avatar, bareName, call, cmdInput, groupPeople, h, highlighted, invited, isChat, isNetGroup, listScroll, loadContacts, nameScore, norm, openOverlay, q, remoteAsk, render, resultRow, roomFeatures, roomTitle, waApp, waLogin } from './all.ts';
// ------------------------------------------------------------------ add someone to a group
// „Pridať človeka do skupiny…“ (the members list, the chat's menu, Ctrl+J; Karchi, 2026-12-25: „prečo nemôžem na
// whatsappe pridať niekoho ktorého mám pridaného“): someone Karchi already has on that network joins a group that
// exists. Weft invites their ghost into the room and the bridge adds them on the network; its answer to that invitation
// (06-bridged-chats.ts invited), or the person joining, says how it went. The network tells the whole group at once,
// so nothing goes out before Karchi confirms. A new group is main/37, someone without an account there main/58.

/** The groups whose bridge says people can be added (com.beeper.room_features member_actions.invite). */
export const canAddPeople = (r: Room | null | undefined): r is Room => !!r && ['whatsapp', 'messenger', 'instagram'].includes(r.app!) && !!isChat(r) && !r.archiveOnly && isNetGroup(r) && (roomFeatures(r)?.member_actions?.invite || 0) > 0;

type Adding = { state: 'idle' | 'going'; key: string; error: string; done: string; added: string[] };
const addingOf = (o: Overlay) => (o.adding ||= { state: 'idle', key: '', error: '', done: '', added: [] }) as Adding;

export function openAddPeople(r: Room) {
  openOverlay('pridat', { room: r.id, contacts: [] });
  void loadContacts(S.overlay!);
}
/** The person's Matrix user: a chat's row and a contact name it, a number is asked of the bridge. */
const userOf = (x: GroupPerson) => (x.id.startsWith('@') ? x.id : x.mxid || '');
const ANSWER = 45e3; // WhatsApp usually answers within a second or two

/** What the network said of an invitation: null once they are in, else why not in words. */
async function outcome(r: Room, user: string, event: string, net: string): Promise<string | null> {
  for (const end = Date.now() + ANSWER; Date.now() < end;) {
    const said = invited.answers?.get(event);
    if (said?.ok || r.members.get(user)?.membership === 'join') return null;
    if (said?.failed) return refusal(said.reason, net);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return T`${net} zatiaľ neodpovedal. Pozri o chvíľu v zozname členov, či pribudli.`;
}
function refusal(reason: string, net: string) {
  const code = /code (\d+)/.exec(reason)?.[1];
  return code === '403' ? T`${net} ich nepridal: ich súkromie nedovoľuje pridávať ich do skupín. Pošli im odkaz na skupinu z appky.`
    : code === '409' ? T('V tejto skupine už sú.')
    : code === '408' ? T`${net} ich nepridal: zo skupiny nedávno odišli. Pošli im odkaz na skupinu z appky.`
    : /not-authorized|forbidden|admin|status 40[13]/i.test(reason) ? T('Do tejto skupiny smú pridávať len správcovia.')
    : T`${net} ich nepridal: ${reason || T('neznáma chyba')}`;
}
async function addPerson(o: Overlay, x: GroupPerson) {
  const r = S.rooms.get(o.room!), a = addingOf(o), user = userOf(x), net = appOf(r?.app)?.name || '';
  if (!r || a.state === 'going' || a.added.includes(x.key)) return;
  if (r.members.get(user)?.membership === 'join') { Object.assign(a, { error: T('V tejto skupine už sú.'), done: '' }); return render(); }
  const name = bareName(x.name);
  if (!confirm(T`Pridať do skupiny „${roomTitle(r, false)}“: ${name}? ${net} to hneď ukáže celej skupine.`)) return;
  Object.assign(a, { state: 'going', key: x.key, error: '', done: '' });
  render();
  let error: string | null;
  invited.answers = new Map();
  try {
    const sent = await call<{ event_id: string }>('PUT', `/rooms/${q(r.id)}/state/m.room.member/${q(user)}`, { membership: 'invite' });
    error = await outcome(r, user, sent.event_id, net);
    // A refused invitation must not hang there; without the right to take it back it only stays unanswered.
    if (error && invited.answers.get(sent.event_id)?.failed) await call('PUT', `/rooms/${q(r.id)}/state/m.room.member/${q(user)}`, { membership: 'leave' }).catch(() => {});
  } catch (err) {
    error = T`Nepodarilo sa: ${(err as CallError).message || T('neznáma chyba')}`;
  }
  invited.answers = null;
  Object.assign(a, { state: 'idle', key: '', error: error || '', done: error ? '' : T`V skupine pribudli: ${name}`, added: error ? a.added : [...a.added, x.key] });
  if (!error) Object.assign(o, { query: '', index: 0 });
  if (S.overlay === o) render(); else if (error) alert(`${name}: ${error}`); // closed meanwhile
}
/** A full number typed in: WhatsApp says whether it has it, then they are added like a contact. */
async function addNumber(o: Overlay, number: string) {
  const a = addingOf(o), login = waLogin();
  if (a.state === 'going') return;
  if (!login) { a.error = T('WhatsApp nie je pripojený.'); return render(); }
  Object.assign(a, { state: 'going', key: number, error: '', done: '' });
  render();
  const c = await call<{ id?: string; name?: string; avatar_url?: string; mxid?: string }>('GET', `/resolve_identifier/${q(number)}?user_id=${q(S.userId!)}&login_id=${q(login.id)}`, undefined, waApp().base, AbortSignal.timeout(REMOTE_TIMEOUT)).catch(() => null);
  Object.assign(a, { state: 'idle', key: '', error: c?.mxid ? '' : T`WhatsApp číslo +${number} nepozná (alebo práve neodpovedá).` });
  if (S.overlay !== o) return;
  render();
  if (c?.mxid) await addPerson(o, { id: c.mxid, key: `whatsapp:${c.id}`, name: c.name || `+${number}`, avatar: c.avatar_url });
}

export function addPeopleView(o: Overlay): Child {
  const r = S.rooms.get(o.room!);
  if (!r) return null;
  const a = addingOf(o), app = LINKS.find((x) => x.id === r.app)!, query = norm(o.query!).trim();
  const people = groupPeople(o, r.app!).filter((x) => userOf(x))
    .map((x) => ({ x, score: query ? nameScore(x.name, query) : 0 })).filter((p) => p.score >= 0)
    .sort((x, y) => x.score - y.score || y.x.sortTs! - x.x.sortTs!).slice(0, 30).map((p) => p.x);
  const ask = r.app === 'whatsapp' ? remoteAsk('whatsapp', o.query!) : null;
  const number = ask?.kind === 'id' ? ask.value : '';
  const isIn = (x: GroupPerson) => a.added.includes(x.key) || r.members.get(userOf(x))?.membership === 'join';
  o.flat = [...(number ? [() => void addNumber(o, number)] : []), ...people.map((x) => () => void addPerson(o, x))];
  if (o.index! >= o.flat!.length) o.index = 0;
  const shift = number ? 1 : 0, badge = () => h('img', { class: 'badge', src: app.icon, alt: '' });
  return [
    cmdInput(o, r.app === 'whatsapp' ? T('Koho pridať: meno alebo číslo s predvoľbou') : T('Koho pridať: meno')),
    h('div', { class: 'results', ...listScroll(o) },
      number ? resultRow(o, null, 0, [
        h('div', { class: 'avwrap' }, h('div', { class: 'icon grpicon' }, icon('plus')), badge()),
        h('div', { class: 'rmeta' }, h('b', {}, T`Pridať +${number}`), h('small', {}, a.key === number ? T('Overujem na WhatsAppe…') : T('WhatsApp najprv overí, či toto číslo má'))),
      ]) : null,
      people.length ? [h('div', { class: 'rsec' }, T`Pridať do skupiny „${roomTitle(r, false)}“`), people.map((x, i) => resultRow(o, x, i + shift, [
        h('div', { class: 'avwrap' }, avatar(x.avatar!, x.name, 40), badge()),
        h('div', { class: 'rmeta' }, h('b', {}, highlighted(bareName(x.name), o.query!)), h('small', {}, a.key === x.key ? T('Pridávam…') : isIn(x) ? T('V skupine') : T('Enter pridá'))),
      ]))] : number ? null : h('div', { class: 'empty' }, r.app === 'whatsapp' ? T('Nikoho takého na WhatsAppe nepoznám. Napíš celé číslo s predvoľbou.') : T('S nikým takým tu nemáš chat. Najprv im napíš (Ctrl+N), potom ich pridáš.'))),
    h('div', { class: 'rnote grperr', role: 'status' }, a.error),
    a.done ? h('div', { class: 'rnote dim', role: 'status' }, a.done) : null,
  ];
}
/** The chat's menu, Ctrl+J and the members list offer it. */
export const addPeopleItem = (r: Room | null | undefined) => (canAddPeople(r) ? { label: T('Pridať človeka do skupiny…'), run: () => openAddPeople(r) } : null);
