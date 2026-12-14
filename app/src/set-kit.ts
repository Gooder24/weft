// Settings in one shape (Karchi, 2026-12-13: „štruktúra a pravidlá, nech každý to nemá inak“, like Beeper's):
//
// - A tab is sections. A section is its title over one card of rows (`section`).
// - A row is its name with at most one short line under it (what it does, or how it stands now) and its control at
//   the right: a switch for on and off (`toggle`), segments for two or three choices (`choice`), a select for more,
//   a button for an action (`row` with `control`). Its words fit that one line; more goes behind `more`.
// - What is not needed all the time (a list to edit, an import, how something works) is a row with an arrow
//   (`more`): a click, Enter or Space opens it under the row and closes it again. What is open stays open through
//   renders and tabs while the window lives.
// - A list a tab is about (accounts, senders, calendars) is rows of the same card; its buttons sit at their right.
//   A long one (Karchi, 2026-12-14: „keď je toho veľa tak nech sa to bude môcť expandovať a zmenšiť“) shows its
//   first rows and one row „Ukázať všetky (N)“ that opens the rest, „Ukázať menej“ closes them (`list`).
// - One sentence that belongs to a whole section goes under its card (`foot`).
// Every view of Settings builds with these; `bun tools/ui-check.ts` refuses the old shapes in its panes.
import { T } from './i18n.ts';
import { icon } from './icons.ts';
import type { Child, H } from './types.ts';

export type SetRow = {
  label: Child; note?: Child; lead?: Child; key?: string;
  /** More classes of the row (what older checks and styles find it by). */
  cls?: string;
  /** Attributes of the row itself, and of its note (a check reads `data-*` there). */
  attrs?: Record<string, unknown>; noteAttrs?: Record<string, unknown>;
};

const opened = new Set<string>();

export function setKit(h: H, render: () => void) {
  const text = (r: SetRow) => h('span', { class: 'set-text' }, h('span', { class: 'set-label' }, r.label),
    r.note != null && r.note !== '' ? h('small', { class: 'set-note', ...r.noteAttrs }, r.note) : null);
  const lead = (r: SetRow) => (r.lead ? h('span', { class: 'set-lead' }, r.lead) : null);
  const row = (r: SetRow & { control?: Child; wide?: boolean }) =>
    h('div', { class: `set-row${r.wide ? ' wide' : ''}${r.cls ? ` ${r.cls}` : ''}`, 'data-key': r.key, ...r.attrs }, lead(r), text(r),
      r.control != null && r.control !== false ? h('div', { class: 'set-ctl' }, r.control) : null);
  return {
    section: (title: Child, ...rows: Child[]) => h('section', { class: 'set-sec', 'data-key': typeof title === 'string' ? `sec:${title}` : null },
      title ? h('h3', {}, title) : null, h('div', { class: 'set-card' }, ...rows)),
    row,
    toggle: (r: SetRow & { on: boolean; change: (on: boolean) => void; disabled?: boolean; input?: Record<string, unknown> }) =>
      h('label', { class: `set-row set-toggle${r.cls ? ` ${r.cls}` : ''}`, 'data-key': r.key, ...r.attrs }, lead(r), text(r),
        h('input', { type: 'checkbox', role: 'switch', checked: r.on, disabled: r.disabled,
          onchange: (e: Event) => r.change((e.currentTarget as HTMLInputElement).checked), ...r.input })),
    choice: <V extends string>(r: SetRow & { value: V; options: [V, string][]; change: (v: V) => void; wide?: boolean;
      disabled?: (v: V) => boolean; button?: (v: V) => Record<string, unknown>; group?: Record<string, unknown> }) =>
      row({ ...r, control: h('div', { class: 'seg', role: 'radiogroup', 'aria-label': typeof r.label === 'string' ? r.label : null, ...r.group },
        r.options.map(([id, label]) => h('button', {
          type: 'button', role: 'radio', 'aria-checked': String(r.value === id), class: r.value === id ? 'on' : '', disabled: r.disabled?.(id),
          onclick: () => { if (r.value !== id) r.change(id); }, ...r.button?.(id),
        }, label))) }),
    /** A switch for a row that has more controls than it (a calendar's Upraviť and Zmazať beside it). */
    switch: (on: boolean, change: (on: boolean) => void, attrs: Record<string, unknown> = {}) =>
      h('input', { type: 'checkbox', role: 'switch', checked: on, onchange: (e: Event) => change((e.currentTarget as HTMLInputElement).checked), ...attrs }),
    /** A row that opens what is under it; `id` names it for the whole window. */
    more: (r: SetRow & { id: string }, body: () => Child) => {
      const open = opened.has(r.id);
      return [
        h('button', {
          type: 'button', class: `set-row set-more${open ? ' open' : ''}`, 'aria-expanded': String(open), 'data-key': `more:${r.id}`, 'data-root': `more:${r.id}`,
          onclick: () => { if (open) opened.delete(r.id); else opened.add(r.id); render(); }, ...r.attrs,
        }, lead(r), text(r), icon('chevron-right')),
        open ? h('div', { class: 'set-sub', 'data-key': `sub:${r.id}` }, body()) : null,
      ];
    },
    /** A long list: its first `show` items (an item may be a row with what opens under it) and one row that shows
     *  the rest or hides it again; `id` names it for the whole window. Up to show + 2 items all show. */
    list: (id: string, items: Child[], show = 5) => {
      const all = items.filter((x) => x != null && x !== false);
      if (all.length <= show + 2) return all;
      const open = opened.has(`list:${id}`);
      return [open ? all : all.slice(0, show), h('button', {
        type: 'button', class: `set-row set-more set-all${open ? ' open' : ''}`, 'aria-expanded': String(open), 'data-key': `all:${id}`, 'data-root': `all:${id}`,
        onclick: () => { if (open) opened.delete(`list:${id}`); else opened.add(`list:${id}`); render(); },
      }, h('span', { class: 'set-text' }, h('span', { class: 'set-label' }, open ? T('Ukázať menej') : T`Ukázať všetky (${all.length})`)), icon('chevron-right'))];
    },
    foot: (t: Child) => h('p', { class: 'set-foot' }, t),
    isOpen: (id: string) => opened.has(id),
    open: (id: string) => { opened.add(id); },
  };
}
export type SetKit = ReturnType<typeof setKit>;
