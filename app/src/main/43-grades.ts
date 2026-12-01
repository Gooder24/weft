import { LANG, T } from '../i18n.ts';
import * as Cal from '../calendar.ts';
import { GRADES, S, h, pad, render, subjectColor } from './all.ts';
// ------------------------------------------------------------------ grades

/** A subject of the grade book: EduPage's id, its name and its teacher. */
export type GradeSubject = { id: string; name: string; teacher?: string; short?: string };
/** One grade: its subject's id, the event it was given for, its value (points, or a mark with `max`), and its weight. */
export type GradeItem = {
  id: string; subject: string; title?: string; date: number; value: number | string; max?: number; percent?: number;
  mark: number | string; weight: number; teacher?: string; others?: number;
};
/** The grade book as the EduPage bridge keeps it in account data (GRADES). */
export type GradeBook = { subjects: GradeSubject[]; grades: GradeItem[] };

export const MONTH_NAMES = LANG === 'en' ? ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  : ['január', 'február', 'marec', 'apríl', 'máj', 'jún', 'júl', 'august', 'september', 'október', 'november', 'december']; // i18n-ignore: each language's own names
export const num = (x: unknown) => String(x).replace('.', ',');
export const weightLabel = (w: number) => `${num(w)}×`;
export const gradeText = (g: GradeItem) => (g.max ? `${num(g.value)} / ${num(g.max)} = ${num(g.percent)} % → ${g.mark}` : g.value);
export const longDate = (ts: number) => { const d = new Date(ts); return `${pad(d.getDate())}. ${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`; };

export function setGradeMode(mode: 'table' | 'recent') {
  S.gradeMode = mode;
  localStorage.setItem('ep_grade_mode', mode);
  render();
}

/** Weighted mean like edupage.org; a subject graded only in points shows its total percent. */
export function average(grades: GradeItem[]) {
  if (!grades.length) return '';
  if (grades.every((g) => g.max)) {
    const got = grades.reduce((a, g) => a + Number(g.value), 0);
    const top = grades.reduce((a, g) => a + g.max!, 0);
    return `${num((got / top * 100).toFixed(1))} %`;
  }
  let sum = 0;
  let weight = 0;
  for (const g of grades) {
    const mark = Number(g.max ? g.mark : g.value);
    if (!Number.isFinite(mark) || mark <= 0) continue;
    sum += mark * g.weight;
    weight += g.weight;
  }
  return weight ? num((sum / weight).toFixed(2)) : '';
}

export function gradeDetail(g: GradeItem) {
  return h('div', { class: 'gdetail' },
    h('b', {}, g.title || T('Známka')), T` · ${longDate(g.date)} · váha ${weightLabel(g.weight)}`,
    g.teacher ? ` · ${g.teacher}` : null,
    g.others ? T` · priemer ostatných ${num(g.others)}` : null);
}

/** A grade's subject colour on it, as in the calendar; text in the colour that reads on it. */
export const gradePaint = (subject: string) => { const c = subjectColor(subject); return c ? { background: c, color: Cal.textOn(c) } : null; };

/** Subjects with grades only: one Karchi has no grade in yet has nothing to show. */
export function gradesTable(book: GradeBook) {
  const bySubject = new Map<string, GradeItem[]>(book.subjects.map((s) => [s.id, []]));
  for (const g of [...book.grades].sort((a, b) => a.date - b.date)) {
    if (!bySubject.has(g.subject)) bySubject.set(g.subject, []);
    bySubject.get(g.subject)!.push(g);
  }
  for (const [id, grades] of bySubject) if (!grades.length) bySubject.delete(id);
  const names = new Map<string, GradeSubject>(book.subjects.map((s) => [s.id, s]));
  return h('table', { class: 'gtable' },
    h('thead', {}, h('tr', {}, h('th', {}, T('Predmet')), h('th', {}, T('Známky')), h('th', { class: 'avg' }, T('Priemer')))),
    h('tbody', {}, [...bySubject].map(([id, grades]) => {
      const subject = names.get(id) || { name: id, teacher: '' };
      const picked = grades.find((g) => g.id === S.gradeOpen);
      return [
        h('tr', {},
          h('td', { class: 'subj' }, h('b', {}, subject.name), subject.teacher ? h('small', {}, subject.teacher) : null),
          h('td', { class: 'cells' }, grades.map((g) => h('button', {
            class: `cell${g.id === S.gradeOpen ? ' on' : ''}${g.max ? ' wide' : ''}`, style: gradePaint(id),
            onclick: () => { S.gradeOpen = S.gradeOpen === g.id ? null : g.id; render(); },
          }, gradeText(g), h('span', { class: 'w' }, weightLabel(g.weight))))),
          h('td', { class: 'avg' }, average(grades))),
        picked ? h('tr', { class: 'detailrow' }, h('td', { colspan: 3 }, gradeDetail(picked))) : null,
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

export function gradesView() {
  const book = S.account[GRADES] as GradeBook | undefined;
  const ready = Array.isArray(book?.subjects) && Array.isArray(book?.grades);
  return [
    h('div', { class: 'phead' },
      h('button', { class: S.gradeMode === 'table' ? 'on' : '', onclick: () => setGradeMode('table') }, T('Predmety')),
      h('button', { class: S.gradeMode === 'recent' ? 'on' : '', onclick: () => setGradeMode('recent') }, T('Najnovšie')),
      h('kbd', {}, 'Tab')),
    !ready ? h('div', { class: 'empty' }, T('Známky ešte neprišli z EduPage.'))
      : S.gradeMode === 'table' ? gradesTable(book!) : gradesRecent(book!),
  ];
}
