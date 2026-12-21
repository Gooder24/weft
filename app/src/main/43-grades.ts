import { LANG, T } from '../i18n.ts';
import * as Cal from '../calendar.ts';
import { icon } from '../icons.ts';
import { GRADES, S, h, pad, render, subjectColor } from './all.ts';
// ------------------------------------------------------------------ grades

/** A subject of the grade book: EduPage's id, its name and its teacher. */
export type GradeSubject = { id: string; name: string; teacher?: string; short?: string };
/** One step of a points event's scale, as EduPage sets it: up to `upTo` percent (inclusive) gives `mark`. */
export type ScaleStep = { upTo: number; mark: string };
/** One grade: its subject's id, the event it was given for, its value (points, or a mark with `max`), and its weight.
 *  A points grade carries its event's scale (lowest first), so Weft can say what a percent means. */
export type GradeItem = {
  id: string; subject: string; title?: string; date: number; value: number | string; max?: number; percent?: number;
  mark: number | string; weight: number; teacher?: string; others?: number; scale?: ScaleStep[];
};
/** The grade book as the EduPage bridge keeps it in account data (GRADES). */
export type GradeBook = { subjects: GradeSubject[]; grades: GradeItem[] };
export type GradeMode = 'table' | 'recent' | 'try';
export const GRADE_MODES: GradeMode[] = ['table', 'recent', 'try'];

export const MONTH_NAMES = LANG === 'en' ? ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  : ['január', 'február', 'marec', 'apríl', 'máj', 'jún', 'júl', 'august', 'september', 'október', 'november', 'december']; // i18n-ignore: each language's own names
export const num = (x: unknown) => String(x).replace('.', ',');
export const weightLabel = (w: number) => `${num(w)}×`;
export const gradeText = (g: GradeItem) => (g.max ? `${num(g.value)} / ${num(g.max)} = ${num(g.percent)} % → ${g.mark}` : String(g.value));
export const longDate = (ts: number) => { const d = new Date(ts); return `${pad(d.getDate())}. ${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`; };

export function setGradeMode(mode: GradeMode) {
  S.gradeMode = mode;
  localStorage.setItem('ep_grade_mode', mode);
  render();
}

/** The mark a percent gives by a scale, as EduPage counts it (up to each step's percent, inclusive). Always the exact
 *  percent, as the bridge marks each grade: one rounded for show could give a mark below what „koľko treba“ promised. */
// 1e-9: 11 of 20 points is 55.00000000000001 % in floating point, and EduPage's „do 55 %“ takes it in.
export const scaleMark = (percent: number, scale: ScaleStep[]) => scale.find((s) => percent <= s.upTo + 1e-9)?.mark ?? '';

/** A scale in words, best mark first: „1 nad 90 % · 2 nad 75 % · … · 5 do 40 %“. */
export function scaleText(scale: ScaleStep[]) {
  return scale.map((s, i) => (i ? T`${s.mark} nad ${num(scale[i - 1]!.upTo)} %` : T`${s.mark} do ${num(s.upTo)} %`)).reverse().join(' · ');
}

/** The newest scale among a subject's points grades. */
export const scaleOf = (grades: GradeItem[]) => [...grades].reverse().find((g) => g.max && g.scale?.length)?.scale || null;

/** Weighted mean like edupage.org; a subject graded only in points has its total percent instead. */
export function averageOf(grades: GradeItem[]): { percent: number } | { mean: number } | null {
  if (!grades.length) return null;
  if (grades.every((g) => g.max)) {
    const got = grades.reduce((a, g) => a + Number(g.value), 0);
    const top = grades.reduce((a, g) => a + g.max!, 0);
    return top ? { percent: got / top * 100 } : null;
  }
  let sum = 0;
  let weight = 0;
  for (const g of grades) {
    const mark = Number(g.max ? g.mark : g.value);
    if (!Number.isFinite(mark) || mark <= 0) continue;
    sum += mark * g.weight;
    weight += g.weight;
  }
  return weight ? { mean: sum / weight } : null;
}

/** The average as the table shows it: „2,33“, or „66,3 % → 3“ by the subject's scale. */
export function average(grades: GradeItem[]) {
  const a = averageOf(grades);
  if (!a) return '';
  if ('mean' in a) return num(a.mean.toFixed(2));
  const scale = scaleOf(grades);
  const mark = scale ? scaleMark(a.percent, scale) : '';
  return `${num(a.percent.toFixed(1))} %${mark ? ` → ${mark}` : ''}`;
}

export function gradeDetail(g: GradeItem) {
  return h('div', { class: 'gdetail' },
    h('div', {}, h('b', {}, g.title || T('Známka')), g.max ? ` · ${gradeText(g)}` : null, T` · ${longDate(g.date)} · váha ${weightLabel(g.weight)}`,
      g.teacher ? ` · ${g.teacher}` : null,
      g.others ? T` · priemer ostatných ${num(g.others)}` : null),
    g.scale?.length ? h('div', { class: 'gscale' }, T`Stupnica z EduPage: ${scaleText(g.scale)}`) : null,
    h('button', { class: 'linkbtn', onclick: () => tryOn(g.subject) }, T('Skúsiť ďalšiu známku')));
}

/** A grade's subject colour on it, as in the calendar; text in the colour that reads on it. */
export const gradePaint = (subject: string) => { const c = subjectColor(subject); return c ? { background: c, color: Cal.textOn(c) } : null; };

/** A grade's cell: its mark, a points grade with its percent beside (the whole count is in its title and detail). */
const cellBody = (g: GradeItem) => (g.max
  ? [h('span', { class: 'gm' }, String(g.mark)), h('span', { class: 'gp' }, `${Math.round(Number(g.percent))} %`)]
  : [h('span', { class: 'gm' }, String(g.value))]);

/** Each subject's grades, oldest first; subjects of the book without a grade stay with an empty list. */
function bySubject(book: GradeBook) {
  const out = new Map<string, GradeItem[]>(book.subjects.map((s) => [s.id, []]));
  for (const g of [...book.grades].sort((a, b) => a.date - b.date)) {
    if (!out.has(g.subject)) out.set(g.subject, []);
    out.get(g.subject)!.push(g);
  }
  return out;
}

/** Subjects with grades only: one Karchi has no grade in yet has nothing to show. */
export function gradesTable(book: GradeBook) {
  const subjects = bySubject(book);
  for (const [id, grades] of subjects) if (!grades.length) subjects.delete(id);
  const names = new Map<string, GradeSubject>(book.subjects.map((s) => [s.id, s]));
  return h('table', { class: 'gtable' },
    h('thead', {}, h('tr', {}, h('th', {}, T('Predmet')), h('th', {}, T('Známky')), h('th', { class: 'avg' }, T('Priemer')))),
    h('tbody', {}, [...subjects].map(([id, grades]) => {
      const subject = names.get(id) || { name: id, teacher: '' };
      const picked = grades.find((g) => g.id === S.gradeOpen);
      return [
        h('tr', { 'data-key': `s:${id}` },
          h('td', { class: 'subj' }, h('b', {}, subject.name), subject.teacher ? h('small', {}, subject.teacher) : null),
          h('td', { class: 'cellcol' }, h('div', { class: 'cells' }, grades.map((g) => h('button', {
            class: `cell${g.id === S.gradeOpen ? ' on' : ''}`, style: gradePaint(id), title: gradeText(g), 'data-key': g.id,
            onclick: () => { S.gradeOpen = S.gradeOpen === g.id ? null : g.id; render(); },
          }, cellBody(g), h('span', { class: 'w' }, weightLabel(g.weight)))))),
          h('td', { class: 'avg' }, average(grades))),
        picked ? h('tr', { class: 'detailrow', 'data-key': `d:${id}` }, h('td', { colspan: 3 }, gradeDetail(picked))) : null,
      ];
    })));
}

export function gradesRecent(book: GradeBook) {
  const names = new Map<string, GradeSubject>(book.subjects.map((s) => [s.id, s]));
  let day = '';
  const out: HTMLElement[] = [];
  for (const g of book.grades) {
    const label = longDate(g.date);
    if (label !== day) out.push(h('div', { class: 'gday' }, label));
    day = label;
    const subject = names.get(g.subject) || { name: g.subject, short: '?' };
    out.push(h('div', { class: 'gitem' },
      h('div', { class: 'gdot', style: gradePaint(g.subject) }, (subject.name || '?')[0]!.toUpperCase()),
      h('div', {},
        h('b', {}, subject.name),
        h('div', { class: 'gtitle' }, g.title, h('span', {}, ` · ${weightLabel(g.weight)}`)),
        h('div', { class: 'gval' }, gradeText(g)),
        h('small', {}, [g.teacher, g.others ? T`priemer ostatných študentov z tejto udalosti: ${num(g.others)}` : ''].filter(Boolean).join(' · ')))));
  }
  return out;
}

// --- Skúsiť: made-up grades over the real ones, kept only while Weft is open (nothing goes to EduPage or the account).

/** What the Skúsiť tab holds: the subject, the grades tried in it, and the form's choices. */
export const trial = {
  subject: '', extra: [] as GradeItem[], kind: '' as '' | 'points' | 'mark', weight: 1, points: '', max: '', n: 0,
};

/** Opens Skúsiť on a subject. */
export function tryOn(subject: string) {
  if (trial.subject !== subject) Object.assign(trial, { subject, extra: [], kind: '', points: '', max: '' });
  setGradeMode('try');
}

const addTrial = (g: Omit<GradeItem, 'id' | 'subject' | 'date'>) => {
  trial.extra.push({ ...g, id: `try:${++trial.n}`, subject: trial.subject, date: Date.now() });
  render();
};

/** The least whole points out of `max` on one more test that bring the total above each mark's lower bound. */
export function pointsNeeded(grades: GradeItem[], scale: ScaleStep[], max: number) {
  const got = grades.reduce((a, g) => a + (g.max ? Number(g.value) : 0), 0);
  const top = grades.reduce((a, g) => a + (g.max || 0), 0) + max;
  // The worst mark has no lower bound: any points give it.
  return scale.slice(1).map((s, i) => {
    const need = Math.max(0, Math.floor(scale[i]!.upTo * top / 100 - got + 1e-9) + 1);
    return { mark: s.mark, need: need <= max ? need : null };
  }).reverse();
}

function tryView(book: GradeBook) {
  const subjects = bySubject(book);
  const names = new Map<string, GradeSubject>(book.subjects.map((s) => [s.id, s]));
  const nameOf = (id: string) => names.get(id)?.name || id;
  const ids = [...subjects.keys()].sort((a, b) => Number(!subjects.get(a)!.length) - Number(!subjects.get(b)!.length) || nameOf(a).localeCompare(nameOf(b)));
  if (!subjects.has(trial.subject)) trial.subject = book.grades.find((g) => g.id === S.gradeOpen)?.subject || ids[0] || '';
  const real = subjects.get(trial.subject) || [];
  const all = [...real, ...trial.extra];
  const scale = scaleOf(real);
  // Points where the subject is tested in points (its scale is known), marks elsewhere; both offered when it has a scale.
  const kind = scale ? trial.kind || (real.every((g) => g.max) ? 'points' : 'mark') : 'mark';
  const lastMax = [...real].reverse().find((g) => g.max)?.max;
  const max = Number(trial.max.replace(',', '.')) || lastMax || 0;
  const weights = [...new Set([0.25, 0.5, 1, 2, ...real.filter((g) => !g.max).map((g) => g.weight)])].sort((a, b) => a - b);
  if (!weights.includes(trial.weight)) trial.weight = 1;
  const now = average(real);
  const then = average(all);
  const addPoints = (e: Event) => {
    const box = (e.currentTarget as HTMLElement).closest('.gtry')!;
    const got = Number(box.querySelector<HTMLInputElement>('input[name=points]')!.value.replace(',', '.'));
    const top = Number(box.querySelector<HTMLInputElement>('input[name=max]')!.value.replace(',', '.'));
    if (!(top > 0) || !(got >= 0) || got > top) return;
    const percent = got / top * 100;
    trial.points = '';
    addTrial({ value: got, max: top, percent: Number(percent.toFixed(1)), mark: scale ? scaleMark(percent, scale) : '', weight: 1, title: T('Skúšaná'), scale: scale || undefined });
  };
  return h('div', { class: 'gtry' },
    h('label', { class: 'gtry-row' }, h('span', {}, T('Predmet')),
      h('select', { onchange: (e: Event) => tryOn((e.currentTarget as HTMLSelectElement).value) },
        ids.map((id) => h('option', { value: id, selected: id === trial.subject }, nameOf(id))))),
    h('div', { class: 'gtry-now' },
      h('div', {}, h('small', {}, T('Teraz')), h('b', {}, now || '–')),
      trial.extra.length ? h('div', {}, h('small', {}, T('So skúšanými')), h('b', { class: 'then' }, then || '–')) : null),
    h('div', { class: 'cells' },
      real.map((g) => h('span', { class: 'cell', style: gradePaint(trial.subject), title: gradeText(g), 'data-key': g.id }, cellBody(g), h('span', { class: 'w' }, weightLabel(g.weight)))),
      trial.extra.map((g) => h('button', { class: 'cell tried', title: T`${gradeText(g)} · zobrať preč`, 'data-key': g.id,
        onclick: () => { trial.extra = trial.extra.filter((x) => x.id !== g.id); render(); } },
      cellBody(g), h('span', { class: 'w' }, weightLabel(g.weight)), h('span', { class: 'x' }, icon('close')))),
      !all.length ? h('span', { class: 'none' }, T('V tomto predmete ešte nemáš známku.')) : null),
    scale ? h('div', { class: 'seg', role: 'radiogroup', 'aria-label': T('Druh známky') },
      [['points', T('Body')], ['mark', T('Známka')]].map(([id, label]) => h('button', { role: 'radio', 'aria-checked': String(kind === id), class: kind === id ? 'on' : '',
        onclick: () => { trial.kind = id as 'points' | 'mark'; render(); } }, label))) : null,
    kind === 'points' && scale ? [
      h('div', { class: 'gtry-row' },
        h('input', { name: 'points', inputmode: 'decimal', class: 'gnum', placeholder: T('body'), 'aria-label': T('Body'), value: trial.points,
          oninput: (e: Event) => { trial.points = (e.currentTarget as HTMLInputElement).value; },
          onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') addPoints(e); } }),
        h('span', {}, T('z')),
        h('input', { name: 'max', inputmode: 'decimal', class: 'gnum', 'aria-label': T('Najviac bodov'), value: trial.max || (lastMax ? num(lastMax) : ''),
          oninput: (e: Event) => { trial.max = (e.currentTarget as HTMLInputElement).value; },
          onchange: () => render(), onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') addPoints(e); } }),
        h('button', { class: 'primary', onclick: addPoints }, T('Pridať'))),
      max > 0 ? h('div', { class: 'gneed' }, h('small', {}, T`Na ďalšom teste za ${num(max)} b treba aspoň:`),
        h('div', {}, pointsNeeded(all, scale, max).map((n) => h('span', { class: n.need === null ? 'off' : '' },
          n.need === null ? T`${n.mark}: nedá sa` : T`${n.mark}: ${num(n.need)} b`)))) : null,
      h('div', { class: 'gscale' }, T`Stupnica z EduPage: ${scaleText(scale)}`),
    ] : [
      h('div', { class: 'gtry-row' }, h('span', {}, T('Váha')),
        h('div', { class: 'seg', role: 'radiogroup', 'aria-label': T('Váha') }, weights.map((w) => h('button', { role: 'radio', 'aria-checked': String(trial.weight === w), class: trial.weight === w ? 'on' : '',
          onclick: () => { trial.weight = w; render(); } }, weightLabel(w))))),
      h('div', { class: 'gmarks', role: 'group', 'aria-label': T('Pridať známku') }, [1, 2, 3, 4, 5].map((mark) => {
        const after = average([...all, { id: '', subject: '', date: 0, value: String(mark), mark, weight: trial.weight }]);
        return h('button', { title: T`Pridať ${mark} s váhou ${weightLabel(trial.weight)}`, onclick: () => addTrial({ value: String(mark), mark, weight: trial.weight, title: T('Skúšaná') }) },
          h('b', {}, String(mark)), h('small', {}, `→ ${after}`));
      })),
      h('div', { class: 'gscale' }, T('Vážený priemer ako na EduPage; výslednú známku dáva učiteľ.')),
    ],
    trial.extra.length ? h('button', { class: 'linkbtn', onclick: () => { trial.extra = []; render(); } }, T('Zobrať preč skúšané')) : null);
}

export function gradesView() {
  const book = S.account[GRADES] as GradeBook | undefined;
  const ready = Array.isArray(book?.subjects) && Array.isArray(book?.grades);
  const tabs: [GradeMode, string][] = [['table', T('Predmety')], ['recent', T('Najnovšie')], ['try', T('Skúsiť')]];
  return [
    h('div', { class: 'phead gtabs', role: 'tablist' }, tabs.map(([mode, label]) =>
      h('button', { role: 'tab', 'aria-selected': String(S.gradeMode === mode), class: S.gradeMode === mode ? 'on' : '', onclick: () => setGradeMode(mode) }, label))),
    !ready ? h('div', { class: 'empty' }, T('Známky ešte neprišli z EduPage.'))
      : S.gradeMode === 'table' ? gradesTable(book!) : S.gradeMode === 'recent' ? gradesRecent(book!) : tryView(book!),
  ];
}
