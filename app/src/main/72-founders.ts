import { T } from '../i18n.ts';
import type { Obj, Overlay } from '../types.ts';
import { save } from './61-labs.ts';
import { S, h, renderPanel, sk } from './all.ts';
// ------------------------------------------------------------------ the community „Founderi“ (Labs): what is kept of each person in it

/* Karchi, 2026-12-26: „moja founder groupa bude spešl pretože bude mať či ho mám pridaného na linked ine a či vie o mojom
 * nápade a či som naňho zanevrel pretože …“. Three things beside the ordinary communities, account data by the id the
 * communities keep the person under; they stay when the person leaves the group. Nobody is asked or told anything. */
const KEPT = 'sk.karchi.founders';
/** The group by its name, as every community is only its name. */
export const FOUNDERS = 'Founderi';
type Founder = { linkedin?: true; idea?: true; off?: true; why?: string };

const of = (ids: string[]): Founder => ids.map((id) => S.account[KEPT]?.[id]).find((x) => x && typeof x === 'object') || {};
function set(ids: string[], change: { [K in keyof Founder]: Founder[K] | undefined }) {
  const next: Obj = { ...S.account[KEPT] }, now = Object.fromEntries(Object.entries({ ...of(ids), ...change }).filter(([, v]) => v));
  for (const id of ids) if (Object.keys(now).length) next[id] = now; else delete next[id];
  save(KEPT, next);
}

/** One line of the list: how he stands with this founder. */
export function founderNote(ids: string[]) {
  const f = of(ids);
  return [f.linkedin ? T('máte sa na LinkedIne') : T('nemáte sa na LinkedIne'), f.idea ? T('vie o nápade') : T('nevie o nápade'),
    f.off ? (f.why ? T`zanevrel si: ${f.why}` : T('zanevrel si')) : ''].filter(Boolean).join(' · ');
}

let later: ReturnType<typeof setTimeout> | undefined;
export function founderCard(o: Overlay, ids: string[]) {
  const f = of(ids), why = typeof o.why === 'string' ? o.why : f.why || '';
  // The reason is written once the typing rests, also when the window was closed meanwhile.
  const keep = (text: string, wait: number) => {
    o.why = text;
    clearTimeout(later);
    const write = () => { if (text.trim() !== (of(ids).why || '')) set(ids, { why: text.trim() || undefined }); };
    if (wait) later = setTimeout(write, wait); else write();
  };
  return h('div', { class: 'setpane founder', 'data-key': 'founder' }, h('div', { class: 'set-card' },
    sk.toggle({ label: T('Máme sa na LinkedIne'), on: !!f.linkedin, input: { 'data-root': 'founder:linkedin' }, change: (on) => set(ids, { linkedin: on || undefined }) }),
    sk.toggle({ label: T('Vie o mojom nápade'), on: !!f.idea, input: { 'data-root': 'founder:idea' }, change: (on) => set(ids, { idea: on || undefined }) }),
    sk.toggle({ label: T('Zanevrel som'), on: !!f.off, input: { 'data-root': 'founder:off' }, change: (on) => { set(ids, { off: on || undefined }); renderPanel(); } }),
    f.off ? h('input', { class: 'fwhy', 'data-root': 'founder:why', value: why, maxlength: 300, placeholder: T('Prečo?'), 'aria-label': T('Prečo som zanevrel'),
      oninput: (e: Event) => keep((e.target as HTMLInputElement).value, 600), onblur: (e: Event) => keep((e.target as HTMLInputElement).value, 0) }) : null));
}
