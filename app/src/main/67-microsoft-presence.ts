import { T } from '../i18n.ts';
import type { CallError, Child, Room } from '../types.ts';
import { LINKS, S, dmPartner, h, prov, render, renderSoon, sk } from './all.ts';
// ------------------------------------------------------------------ who is available in Teams

/* The head of a one-to-one Teams chat says whether the person is available, in a word beside the name, read a minute
 * at a time while the chat is open and in sight (the Microsoft bridge's GET /presence). Settings → Účty → Teams sets
 * Karchi's own status. Without Teams open anywhere Microsoft keeps what an app sets four hours at most. */

type Is = { availability: string; activity: string; away?: string };
type Me = Is & { login: string; name: string; chosen: string };
export const msPres: { people: Record<string, Is & { at: number }>; me: Me[] | null; meAt: number; off: boolean; asked: string; askedAt: number; saving: string } =
  { people: {}, me: null, meAt: 0, off: false, asked: '', askedAt: 0, saving: '' };
const FRESH = 60_000;
const teams = () => (S.links.teams?.length ? LINKS.find((a) => a.id === 'teams') : undefined);

const ACTIVITY: Record<string, string> = { InACall: T('v hovore'), InAConferenceCall: T('v hovore'), InAMeeting: T('na stretnutí'), Presenting: T('prezentuje'), OutOfOffice: T('mimo práce'), UrgentInterruptionsOnly: T('nerušiť') };
const AVAILABILITY: Record<string, [string, string]> = {
  Available: [T('k dispozícii'), 'yes'], AvailableIdle: [T('k dispozícii'), 'yes'], Busy: [T('nemá čas'), 'no'], BusyIdle: [T('nemá čas'), 'no'], DoNotDisturb: [T('nerušiť'), 'no'],
  BeRightBack: [T('hneď sa vráti'), 'away'], Away: [T('preč'), 'away'], Offline: ['offline', 'off'],
};

async function ask(id: string) {
  const app = teams();
  if (!app || msPres.off || S.offline) return;
  Object.assign(msPres, { asked: id, askedAt: Date.now() });
  try {
    const { people = {}, me = [] } = await prov<{ people?: Record<string, Is>; me?: Me[] }>(app, 'GET', `/presence?ids=${encodeURIComponent(id)}`);
    if (id) { if (people[id]) msPres.people[id] = { ...people[id]!, at: Date.now() }; else delete msPres.people[id]; }
    msPres.me = me;
  } catch (e) {
    const { status } = e as CallError;
    if (status === 403 || status === 404) { msPres.off = true; msPres.people = {}; msPres.me = null; setTimeout(() => { msPres.off = false; }, 10 * 60_000); } // no consent yet, turned off, or an older bridge
  }
  msPres.meAt = Date.now();
  renderSoon();
}
const personOf = (r: Room) => (r.app === 'teams' ? /^@teams_([0-9a-f-]{36}):/.exec(dmPartner(r)?.[0] || '')?.[1] || '' : '');

/** The word beside the name in a one-to-one Teams chat's head. */
export function msPresence(r: Room): Child {
  const id = personOf(r);
  if (!id || !teams()) return null;
  if (!document.hidden && (msPres.asked !== id || Date.now() - msPres.askedAt > FRESH)) void ask(id);
  const is = msPres.people[id];
  if (!is || Date.now() - is.at > 5 * FRESH) return null;
  const [word, look] = AVAILABILITY[is.availability] || ['', ''];
  if (!word) return null;
  return h('small', { class: `mspres ${look}`, title: is.away || null }, h('i', {}), ACTIVITY[is.activity] || word);
}
setInterval(() => { const r = S.rooms.get(S.selected!); if (!document.hidden && r && personOf(r)) msPresence(r); }, FRESH);

const CHOICES: [string, string][] = [['', T('Podľa Teams')], ['Available', T('K dispozícii')], ['Busy', T('Nemám čas')], ['DoNotDisturb', T('Nerušiť')], ['BeRightBack', T('Hneď sa vrátim')], ['Away', T('Preč')], ['Offline', T('Offline')]];
async function choose(me: Me, status: string) {
  const app = teams();
  if (!app) return;
  msPres.saving = me.login;
  render();
  try { await prov(app, 'POST', '/presence', { login: me.login, status }); me.chosen = status; } catch (e) { alert(T`Stav sa nezmenil: ${(e as Error).message}`); }
  msPres.saving = '';
  render();
}
/** Settings → Účty → Teams: Karchi's own status, for each account. */
export function msPresenceRows(): Child {
  if (!teams() || msPres.off) return null;
  if (Date.now() - msPres.meAt > FRESH && Date.now() - msPres.askedAt > 5000) void ask('');
  return (msPres.me || []).map((me) => sk.row({ key: `mspres:${me.login}`, label: msPres.me!.length > 1 ? T`Môj stav: ${me.name}` : T('Môj stav v Teams'),
    note: T('Vidia ho ostatní v Teams. Keď Teams nemáš nikde otvorený, vydrží 4 hodiny.'),
    control: h('select', { 'aria-label': T('Môj stav v Teams'), disabled: msPres.saving === me.login, onchange: (e: Event) => void choose(me, (e.currentTarget as HTMLSelectElement).value) },
      CHOICES.map(([v, l]) => h('option', { value: v, selected: v === (me.chosen || '') }, l))) }));
}
