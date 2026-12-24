import { T } from '../i18n.ts';
import * as Cal from '../calendar.ts';
import { icon } from '../icons.ts';
import { addressesIn, commonTimes, touches, typedPerson, withPerson, type Span } from '../ms-calendar.ts';
import type { CallError, Child } from '../types.ts';
import { isMailKey, renderMail, S, calDate, calExpand, calHm, calYmd, h, msAccountOf, msApp, msEventOf, prov, renderHome, showDay } from './all.ts';
// ------------------------------------------------------------------ people of the company: whom to invite, when they have time

/* While Karchi types whom to invite (or whom a mail goes to), the Microsoft bridge names people: his contacts, those he
 * writes with, the company's directory (GET /people). Under the invited people the event editor says who has time then,
 * as Outlook's own planning does (POST /schedule: the times only, never what fills them), and offers the nearest times
 * all of them have. Nothing here is kept beyond the window. */

type Person = { name: string; address: string; from: string };
const names = new Map<string, string>(); // by address, of people the bridge named
const who: { field: string; q: string; hits: Person[]; index: number; timer: ReturnType<typeof setTimeout> | undefined; off: boolean } = { field: '', q: '', hits: [], index: 0, timer: undefined, off: false };
const known = new Map<string, Person[]>();
/** People are offered in an event's editor and in a new mail. */
const draw = () => (isMailKey(S.selected) ? renderMail() : renderHome());

function look(field: string, value: string) {
  const q = typedPerson(value), app = msApp();
  clearTimeout(who.timer);
  if (who.field !== field || q !== who.q) Object.assign(who, { field, q, hits: q ? known.get(q.toLowerCase()) || [] : [], index: 0 });
  if (!q || who.off || !app || S.offline || known.has(q.toLowerCase())) return;
  who.timer = setTimeout(async () => {
    try {
      const { people = [] } = await prov<{ people?: Person[] }>(app, 'GET', `/people?q=${encodeURIComponent(q)}`);
      known.set(q.toLowerCase(), people);
      for (const p of people) if (p.name) names.set(p.address.toLowerCase(), p.name);
      if (who.field === field && who.q === q) { who.hits = people; who.index = 0; draw(); }
    } catch (e) {
      const { status } = e as CallError;
      if (status === 404 || status === 403) { who.off = true; setTimeout(() => { who.off = false; }, 5 * Cal.MS_MINUTE); } // no such bridge, turned off, or no consent yet
    }
  }, 250);
}

/** What an input of addresses needs to offer people as they are typed: its handlers and the list to put under it. */
export function msPeopleOffer(field: string, value: string, put: (v: string) => void) {
  const shown = () => (who.field === field && who.q && who.q === typedPerson(value) ? who.hits.filter((p) => !addressesIn(value).includes(p.address.toLowerCase())).slice(0, 6) : []);
  const hits = shown();
  const pick = (p: Person) => {
    const el = document.querySelector<HTMLInputElement>(`[data-root="${field}"]`);
    const v = withPerson(el?.value ?? value, p.address);
    Object.assign(who, { q: '', hits: [], index: 0 });
    put(v);
    draw();
    if (el) { el.focus(); el.value = ''; el.value = v; } // the keys after what was picked, also in a mail's field, which takes no selection
  };
  return {
    input: {
      autocomplete: 'off', role: 'combobox', 'aria-expanded': String(hits.length > 0), 'aria-controls': `${field}-people`,
      onblur: () => { setTimeout(() => { if (who.field === field && document.activeElement?.getAttribute('data-root') !== field) { who.q = ''; draw(); } }, 150); },
    },
    typed: (v: string) => look(field, v),
    /** true when the key was the list's. */
    key: (e: KeyboardEvent) => {
      if (!hits.length || e.ctrlKey || e.metaKey || e.altKey) return false;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') who.index = (who.index + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length;
      else if (e.key === 'Enter' || e.key === 'Tab') pick(hits[who.index] || hits[0]!);
      else if (e.key === 'Escape') who.q = '';
      else return false;
      e.preventDefault();
      e.stopPropagation();
      draw();
      return true;
    },
    list: hits.length ? h('ul', { class: 'mswho', id: `${field}-people`, role: 'listbox', 'aria-label': T('Ľudia') }, hits.map((p, n) =>
      h('li', { role: 'option', 'aria-selected': String(n === who.index), class: n === who.index ? 'on' : '', onmousedown: (e: MouseEvent) => { e.preventDefault(); pick(p); } },
        h('b', {}, p.name || p.address), p.name ? h('small', {}, p.address) : null))) : null,
  };
}

// ---- when they have time

type Busy = { start: string; end: string; status: string };
type Planned = { people: { address: string; busy: Busy[]; error?: string }[] };
const plans = new Map<string, { at: number; got: Planned | null; error: string }>();
let planning = ''; // the plan being asked for now
let planTimer: ReturnType<typeof setTimeout> | undefined;
type Draft = { cal: string; uid: string; people?: string; allDay: boolean; date: string; time: string; endDate: string; endTime: string; error?: string };

/** What takes Karchi's own time in every calendar shown but his own free ones and this event. */
const ownBusy = (from: number, to: number, uid: string): Span[] => calExpand(from, to)
  .filter((i) => !i.allDay && i.event.uid !== uid && i.event.busy !== false && !['free', 'workingElsewhere'].includes(msEventOf(i.event)?.showAs || '') && !(msEventOf(i.event) && !msAccountOf(i.cal.id)?.mine))
  .map((i): Span => [i.start, i.end]);

const HOURS = [7, 19] as const;
/** A person's day as a strip: what is taken filled, the event's time marked. */
function strip(day: Date, busy: Span[], start: number, end: number) {
  const at = (hour: number) => +new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour);
  const lo = at(HOURS[0]), hi = at(HOURS[1]);
  const place = ([a, b]: Span) => ({ left: `${Math.max(0, (a - lo) / (hi - lo)) * 100}%`, right: `${Math.max(0, (hi - b) / (hi - lo)) * 100}%` });
  return h('span', { class: 'msday', 'aria-hidden': 'true' }, busy.filter(([a, b]) => a < hi && b > lo).map((x) => h('i', { style: place(x) })), end > lo && start < hi ? h('em', { style: place([start, end]) }) : null);
}

/** Under the invited people of the event editor: who has time then, and the nearest times everybody has. */
export function msFreeTime(ed: Draft): Child {
  const people = addressesIn(ed.people || '').slice(0, 20), app = msApp(), account = msAccountOf(ed.cal);
  if (!people.length || ed.allDay || !app || !account) return null;
  const start = +calDate(ed.date, ed.time), end = +calDate(ed.endDate, ed.endTime);
  if (!(end > start)) return null;
  const day = Cal.startOfDay(start), to = +Cal.addDays(day, 7);
  const key = `${account.product}:${account.login}|${+day}|${people.join()}`;
  const plan = plans.get(key);
  if (planning !== key && (!plan || Date.now() - plan.at > 2 * Cal.MS_MINUTE)) {
    clearTimeout(planTimer);
    planTimer = setTimeout(async () => {
      planning = key;
      const utc = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
      const next: { at: number; got: Planned | null; error: string } = { at: Date.now(), got: null, error: '' };
      try { next.got = await prov<Planned>(app, 'POST', '/schedule', { product: account.product, login: account.login, from: utc(+day), to: utc(to), who: people.join(', ') }); }
      catch (e) { next.error = (e as CallError).status === 404 ? '' : (e as Error).message; next.got = plan?.got || null; }
      plans.set(key, next);
      if (planning === key) planning = '';
      draw();
    }, plan ? 0 : 400);
  }
  if (!plan) return h('p', { class: 'bline msfree-wait' }, T('Zisťujem, kedy majú čas…'));
  if (!plan.got) return plan.error ? h('p', { class: 'bline' }, T`Kedy majú čas, sa nedá zistiť: ${plan.error}`) : null;
  const rows = plan.got.people.map((p) => ({ name: names.get(p.address.toLowerCase()) || p.address, error: p.error, busy: p.busy.map((b): Span => [Date.parse(b.start), Date.parse(b.end)]) }));
  const all = [{ name: T('Ty'), error: undefined, busy: ownBusy(+day, to, ed.uid) }, ...rows];
  const taken = all.filter((p) => touches(p.busy, start, end)), unseen = rows.filter((p) => p.error);
  const move = (at: number) => () => {
    const last = at + (end - start);
    Object.assign(ed, { date: calYmd(at), time: hm(at), endDate: calYmd(last), endTime: hm(last), error: '' });
    draw();
  };
  const today = Cal.dayNumber(Date.now());
  const label = (at: number) => { const n = Cal.dayNumber(at) - today; return `${n === 0 ? T('dnes') : n === 1 ? T('zajtra') : showDay(calYmd(at)).replace(/\d{4}$/, '')} ${calHm(at)}`; };
  const offer = taken.length ? commonTimes(all.flatMap((p) => p.busy), start, end - start, Date.now()) : [];
  return h('div', { class: 'msfree', role: 'group', 'aria-label': T('Kto má kedy čas') },
    all.map((p) => { const no = touches(p.busy, start, end); return h('div', { class: `msfree-row${p.error ? ' unseen' : no ? ' no' : ''}`, 'data-key': `free:${p.name}`, title: p.error || p.busy.filter(([a]) => Cal.dayNumber(a) === Cal.dayNumber(start)).map(([a, b]) => `${calHm(a)}–${calHm(b)}`).join(', ') || null },
      h('span', {}, p.name), strip(day, p.busy, start, end), h('b', {}, p.error ? T('nevidno') : no ? T('nemá čas') : T('má čas'))); }),
    taken.length ? h('div', { class: 'msfree-offer' }, offer.length ? [h('span', {}, T('Všetci môžu:')), offer.map((at) => h('button', { type: 'button', class: 'ghost', onclick: move(at) }, label(at)))] : h('span', {}, T('Najbližší týždeň nemajú spoločný čas.')))
      : h('p', { class: 'bline' }, unseen.length ? T('Kto je mimo firmy, toho čas Microsoft neukáže.') : T('Všetci majú čas.')));
}
const hm = (ms: number) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

/** The invited people's field of the editor, with whom to pick and when they have time. */
export function msPeopleField(ed: Draft, changed: () => void): Child {
  const offer = msPeopleOffer('__calPeople', ed.people || '', (v) => { ed.people = v; changed(); });
  return [
    h('div', { class: 'mspeople' }, icon('users'),
      h('input', { value: ed.people || '', placeholder: T('Pozvať: meno alebo e-mail'), 'aria-label': T('Pozvaní'), 'data-root': '__calPeople', ...offer.input,
        oninput: (e: Event) => { const had = addressesIn(ed.people || '').join(); ed.people = (e.currentTarget as HTMLInputElement).value; changed(); offer.typed(ed.people); if (offer.list || had !== addressesIn(ed.people).join()) draw(); },
        onkeydown: (e: KeyboardEvent) => { offer.key(e); } })),
    offer.list, msFreeTime(ed)];
}
