import { T } from '../i18n.ts';
import * as Cal from '../calendar.ts';
import { icon } from '../icons.ts';
import { dueDay, msZone } from '../ms-calendar.ts';
import type { CallError, Child } from '../types.ts';
import { S, cal, calKept, calDate, calYmd, calCloseBox, dayInput, h, kvDo, msApp, prov, refreshHome, renderHome, showDay, togglePanel } from './all.ts';
// ------------------------------------------------------------------ Microsoft To Do beside the calendar

/* Tasks of Microsoft To Do (Outlook's and Teams' Tasks show the same ones, with mail flagged in Outlook as a list of its
 * own), read live through the Microsoft bridge and changed there at once, like the calendar (64). „Úlohy“ in the
 * calendar's head opens them in its box: what is due first; a click on the square finishes one, which stays struck
 * through until the box closes, so a slip is taken back by another click. A task with a day stands in that day's
 * whole-day strip too. The device keeps the last list for offline reading. */

type Task = { id: string; title: string; notes: string; due: string; important: boolean; done: boolean; repeats: boolean; steps: number; stepsDone: number };
type List = { id: string; name: string; isDefault: boolean; flagged: boolean; error?: string; tasks: Task[] };
type Account = { product: string; login: string; name: string; errcode?: string; error?: string; lists: List[] };
type Kept = { user: string; at: number; accounts: Account[] };
type Row = { a: Account; l: List; t: Task; day: string };

const EVERY = 5 * Cal.MS_MINUTE;
export const msTasks: { kept: Kept | null; busy: boolean; off: boolean; failedAt: number; error: string; writes: number; done: Map<string, Row>; open: string; draft: { title: string; due: string; list: string }; saving: boolean } =
  { kept: null, busy: false, off: false, failedAt: 0, error: '', writes: 0, done: new Map(), open: '', draft: { title: '', due: '', list: '' }, saving: false };

const listKey = (a: Account, l: List) => `${a.product}:${a.login}:${l.id}`;
const lists = () => (msTasks.kept?.accounts || []).flatMap((a) => a.lists.map((l) => ({ a, l })));
const rows = (): Row[] => lists().flatMap(({ a, l }) => l.tasks.map((t) => ({ a, l, t, day: dueDay(t.due) })));
/** To Do is there to show: a Microsoft account whose tasks Weft may read, or one that still waits for the consent. */
export const msTasksOn = () => !!msApp() && !msTasks.off && !!msTasks.kept?.accounts.length;

const keep = () => { if (msTasks.kept) kvDo('readwrite', (st) => st.put(msTasks.kept, 'ms-tasks')).catch(() => {}); };
export async function msTasksLoadKept() {
  const kept = await kvDo<Kept | undefined>('readonly', (st) => st.get('ms-tasks')).catch(() => undefined);
  if (kept?.user === S.userId && !msTasks.kept) { msTasks.kept = { ...kept, at: 0 }; refreshHome(); }
}
export async function msTasksEnsure(force = false) {
  const app = msApp();
  if (!app || !S.token || S.offline || msTasks.busy || msTasks.off) return;
  if (!force && (Date.now() - msTasks.failedAt < 60_000 || (msTasks.kept && Date.now() - msTasks.kept.at < EVERY))) return;
  const token = S.token, writes = msTasks.writes;
  msTasks.busy = true;
  try {
    const { accounts } = await prov<{ accounts?: Account[] }>(app, 'GET', '/tasks');
    if (token !== S.token) return;
    if (!accounts) msTasks.off = true;
    else if (writes === msTasks.writes) { // an answer from before a change made here is read again below
      const before = msTasks.kept;
      const now = accounts.map((a) => {
        const old = before?.accounts.find((x) => x.product === a.product && x.login === a.login);
        if (a.error && old?.lists.length && !/CONSENT|DENIED|CREDENTIALS/.test(a.errcode || '')) return { ...old, error: a.error };
        return { ...a, lists: (a.lists || []).map((l) => (l.error && old?.lists.find((x) => x.id === l.id)) || l) };
      });
      const changed = JSON.stringify(before?.accounts) !== JSON.stringify(now);
      msTasks.kept = { user: S.userId as string, at: Date.now(), accounts: now };
      msTasks.error = '';
      if (changed) { keep(); refreshHome(); }
    }
  } catch (err) {
    const { status } = err as CallError;
    if (token !== S.token) return;
    msTasks.failedAt = Date.now();
    if (status === 404) msTasks.off = true; // a bridge from before the tasks
    else if (status === 403) { msTasks.kept = null; kvDo('readwrite', (st) => st.delete('ms-tasks')).catch(() => {}); refreshHome(); } // turned off in Settings
    else msTasks.error = (err as Error).message;
  } finally { msTasks.busy = false; }
  if (writes !== msTasks.writes) void msTasksEnsure(true);
}
setInterval(() => { if (cal.loaded && !document.hidden) void msTasksEnsure(); }, EVERY);
export function msTasksForget() { Object.assign(msTasks, { kept: null, off: false, failedAt: 0, error: '', open: '', draft: { title: '', due: '', list: '' } }); msTasks.done.clear(); }

// ---- changing

/** Shows the list with `change` made to one of its tasks, at once; the next reading confirms it. */
function put({ a, l }: Pick<Row, 'a' | 'l'>, id: string, task: Task | null) {
  const k = msTasks.kept;
  if (!k) return;
  const swap = (x: List): List => { const at = x.tasks.findIndex((t) => t.id === id); const tasks = x.tasks.filter((t) => t.id !== id); if (task) tasks.splice(at < 0 ? tasks.length : at, 0, task); return { ...x, tasks }; };
  msTasks.kept = { ...k, accounts: k.accounts.map((x) => (x.product === a.product && x.login === a.login ? { ...x, lists: x.lists.map((y) => (y.id === l.id ? swap(y) : y)) } : x)) };
}
async function op({ a, l }: Pick<Row, 'a' | 'l'>, what: string, more: Record<string, unknown>) {
  const app = msApp();
  if (!app || S.offline) throw new Error(T('Úlohy sa menia len online.'));
  msTasks.writes++;
  try { return await prov<{ task?: Task }>(app, 'POST', '/tasks', { op: what, product: a.product, login: a.login, list: l.id, ...more }); } finally { msTasks.writes++; }
}
const failed = (e: unknown) => { alert(T`Úloha sa nezmenila: ${(e as Error).message}`); void msTasksEnsure(true); };

async function finish(r: Row, done: boolean) {
  if (done) { msTasks.done.set(r.t.id, r); put(r, r.t.id, null); } else { msTasks.done.delete(r.t.id); put(r, r.t.id, { ...r.t, done: false }); }
  renderHome();
  try {
    await op(r, 'update', { id: r.t.id, task: { done } });
    keep();
    if (r.t.repeats) void msTasksEnsure(true); // Microsoft makes the next one
  } catch (e) { msTasks.done.delete(r.t.id); if (done) put(r, r.t.id, r.t); renderHome(); failed(e); }
}
async function change(r: Row, fields: { title?: string; notes?: string; due?: string; important?: boolean }) {
  put(r, r.t.id, { ...r.t, ...fields });
  renderHome();
  try {
    const { task } = await op(r, 'update', { id: r.t.id, task: { ...fields, ...('due' in fields ? { due: fields.due || null, zone: msZone() } : {}) } });
    if (task) put(r, r.t.id, task);
    keep();
    renderHome();
  } catch (e) { put(r, r.t.id, r.t); renderHome(); failed(e); }
}
async function remove(r: Row) {
  if (!confirm(T`Zmazať úlohu „${r.t.title}“?`)) return;
  put(r, r.t.id, null);
  msTasks.open = '';
  renderHome();
  try { await op(r, 'delete', { id: r.t.id }); keep(); } catch (e) { put(r, r.t.id, r.t); renderHome(); failed(e); }
}
/** Where a new task goes: the list picked, else the account's own „Úlohy“. Flagged mail is no list to add to. */
const targets = () => lists().filter(({ l }) => !l.flagged && !l.error);
async function add() {
  const d = msTasks.draft, title = d.title.trim(), all = targets();
  const to = all.find(({ a, l }) => listKey(a, l) === d.list) || all.find(({ l }) => l.isDefault) || all[0];
  if (!title || !to || msTasks.saving) return;
  msTasks.saving = true;
  renderHome();
  try {
    const { task } = await op(to, 'create', { task: { title, ...(d.due ? { due: d.due, zone: msZone() } : {}) } });
    if (task) put(to, task.id, task);
    msTasks.draft = { title: '', due: '', list: d.list };
    keep();
  } catch (e) { alert(T`Úloha sa nepridala: ${(e as Error).message}`); } finally { msTasks.saving = false; renderHome(); }
  document.querySelector<HTMLElement>('[data-root="__msTask"]')?.focus();
}

// ---- drawing

export function msTasksOpen() {
  if (calKept()) return;
  if (S.panel) togglePanel(S.panel);
  cal.edit = null; cal.detail = null; cal.search = null; cal.tasks = true;
  void msTasksEnsure();
  renderHome();
  document.querySelector<HTMLElement>('[data-root="__msTask"]')?.focus();
}
/** The box closed: what was finished in it is gone from the list for good. */
export function msTasksShut() { cal.tasks = false; msTasks.done.clear(); msTasks.open = ''; }

const dayWords = (day: string) => {
  const n = Cal.dayNumber(calDate(day)) - Cal.dayNumber(Date.now());
  return n === 0 ? T('dnes') : n === 1 ? T('zajtra') : n === -1 ? T('včera') : showDay(day);
};
/** A day to pick or none: the usual ones by name, another one typed. */
function duePick(root: string, day: string, set: (day: string) => void) {
  const from = Cal.startOfDay(Date.now()), monday = Cal.addDays(from, 7 - (from.getDay() + 6) % 7);
  const usual: [string, string][] = [['', T('Bez termínu')], [calYmd(from), T('Dnes')], [calYmd(Cal.addDays(from, 1)), T('Zajtra')], [calYmd(monday), T('V pondelok')]].filter(([v], n, all) => all.findIndex(([x]) => x === v) === n) as [string, string][];
  const other = !!day && !usual.some(([v]) => v === day);
  return [h('select', { 'aria-label': T('Termín'), onchange: (e: Event) => { const v = (e.currentTarget as HTMLSelectElement).value; set(v === 'other' ? calYmd(Cal.addDays(from, 2)) : v); } },
    usual.map(([v, l]) => h('option', { value: v, selected: v === day }, l)), h('option', { value: 'other', selected: other }, other ? T('Deň:') : T('Iný deň…'))),
  other ? dayInput({ root, get: () => day, put: set, 'aria-label': T('Termín') }) : null];
}
function taskRow(r: Row, done: boolean, named: boolean): Child {
  const { t, day } = r, open = msTasks.open === t.id && !done;
  const late = !!day && Cal.dayNumber(calDate(day)) < Cal.dayNumber(Date.now());
  const small = [named ? r.l.flagged ? T('Označené maily') : r.l.isDefault ? '' : r.l.name : '', t.steps ? T`${t.stepsDone} z ${t.steps} krokov` : '', t.repeats ? T('opakuje sa') : ''].filter(Boolean).join(' · ');
  return [
    h('div', { class: `mstask${done ? ' done' : ''}`, 'data-key': `task:${t.id}` },
      h('input', { type: 'checkbox', checked: done, 'aria-label': done ? T`Vrátiť: ${t.title}` : T`Hotovo: ${t.title}`, onchange: () => void finish(r, !done) }), // ui-ignore: a task's own square, not Settings
      h('button', { type: 'button', class: 'mstask-what', disabled: done, 'aria-expanded': String(open), onclick: () => { msTasks.open = open ? '' : t.id; renderHome(); } },
        h('span', {}, t.important ? icon('star') : null, t.title || T('Bez názvu')), small ? h('small', {}, small) : null),
      done ? h('button', { type: 'button', class: 'linkbtn', onclick: () => void finish(r, false) }, T('Vrátiť')) : day ? h('small', { class: `mstask-due${late ? ' late' : ''}` }, dayWords(day)) : null),
    open ? h('div', { class: 'mstask-edit', 'data-key': `edit:${t.id}` },
      h('input', { value: t.title, 'aria-label': T('Názov'), 'data-root': '__msTaskTitle', onchange: (e: Event) => { const v = (e.currentTarget as HTMLInputElement).value.trim(); if (v && v !== t.title) void change(r, { title: v }); } }),
      h('textarea', { value: t.notes, rows: 2, placeholder: T('Poznámka'), 'data-root': '__msTaskNotes', onchange: (e: Event) => { const v = (e.currentTarget as HTMLTextAreaElement).value; if (v !== t.notes) void change(r, { notes: v }); } }),
      h('div', { class: 'mstask-row' }, duePick('__msTaskDue', day, (d) => void change(r, { due: d })),
        h('button', { type: 'button', class: 'ghost', 'aria-pressed': String(t.important), onclick: () => void change(r, { important: !t.important }) }, icon('star'), t.important ? T('Dôležitá') : T('Nie je dôležitá')),
        h('button', { type: 'button', class: 'ghost danger', onclick: () => void remove(r) }, T('Zmazať')))) : null];
}
export function msTasksBox(): HTMLElement {
  const d = msTasks.draft, all = targets(), waits = (msTasks.kept?.accounts || []).filter((a) => a.error);
  const named = lists().length > 1;
  const byDue = (x: Row, y: Row) => (x.day || '9').localeCompare(y.day || '9') || +y.t.important - +x.t.important;
  const open = rows().sort(byDue), done = [...msTasks.done.values()];
  return h('div', { class: 'caledit mstasks', role: 'dialog', 'aria-label': T('Úlohy') },
    h('div', { class: 'mstasks-head' }, h('h3', {}, T('Úlohy')), h('button', { type: 'button', class: 'ghost caldetail-close', 'aria-label': T('Zavrieť'), title: T('Zavrieť (Esc)'), onclick: calCloseBox }, '×')),
    waits.map((a) => { const url = /https:\/\/\S+\/adminconsent\?\S+/.exec(a.error!)?.[0];
      return h('p', { class: 'bline', 'data-key': `wait:${a.product}:${a.login}` }, a.name, ': ', url ? T('čaká na súhlas správcu firmy, odkaz preňho je v Nastaveniach → Kalendár.') : a.error!); }),
    all.length ? h('form', { class: 'mstask-add', onsubmit: (e: Event) => { e.preventDefault(); void add(); } },
      h('input', { value: d.title, placeholder: T('Nová úloha… (Enter pridá)'), 'aria-label': T('Nová úloha'), 'data-root': '__msTask', maxlength: 255, oninput: (e: Event) => { const was = !!d.title.trim(); d.title = (e.currentTarget as HTMLInputElement).value; if (was !== !!d.title.trim()) renderHome(); } }),
      d.title.trim() ? h('div', { class: 'mstask-row' }, duePick('__msTaskNew', d.due, (v) => { d.due = v; renderHome(); }),
        all.length > 1 ? h('select', { 'aria-label': T('Zoznam'), onchange: (e: Event) => { d.list = (e.currentTarget as HTMLSelectElement).value; } },
          all.map(({ a, l }) => h('option', { value: listKey(a, l), selected: d.list ? d.list === listKey(a, l) : l.isDefault }, l.name))) : null,
        h('button', { class: 'primary', disabled: msTasks.saving }, msTasks.saving ? T('Pridávam…') : T('Pridať'))) : null) : null,
    h('div', { class: 'mstasks-list', 'data-scroll': 'mstasks' }, open.map((r) => taskRow(r, false, named)), done.map((r) => taskRow(r, true, named)),
      all.length && !open.length && !done.length ? h('p', { class: 'bline' }, T('Všetko je hotové.')) : null),
    msTasks.error ? h('p', { class: 'bline' }, msTasks.error) : null);
}
/** The tasks due on day `n` (Cal.dayNumber) for the calendar's whole-day strip; today also says how many are late. */
export function msTaskChips(n: number): Child {
  const dated = rows().filter((r) => r.day).map((r) => ({ r, d: Cal.dayNumber(calDate(r.day)) }));
  const late = n === Cal.dayNumber(Date.now()) ? dated.filter(({ d }) => d < n).length : 0;
  const chip = (key: string, words: string, title: string, id = '') => h('button', { type: 'button', class: `calchip mstask-chip${id ? '' : ' late'}`, 'data-key': key, title, onclick: (e: Event) => { e.stopPropagation(); msTasksOpen(); msTasks.open = id; renderHome(); } }, h('i', {}), words);
  return [late ? chip('task:late', T`Po termíne: ${late}`, T('Úlohy po termíne')) : null, dated.filter(({ d }) => d === n).map(({ r }) => chip(`task:${r.t.id}`, r.t.title, T`Úloha: ${r.t.title}`, r.t.id))];
}
