// Feed's tab „Výber“ (Labs; Karchi, 2026-12-30): what the AI left of the feed today, five things at most, and its switch.
// server/cli/pick.ts chooses them, server/feed/pick.ts gives them only inside a reading window. The words of a post reach
// this file through the AI, so they are plain text; the only links are the post's own address and the page that proved it.
import { T, LOCALE } from './i18n.ts';
import { icon } from './icons.ts';
import type { setKit } from './set-kit.ts';
import { PICK_SOURCES, recommended, type Kind, type Level, type Pick, type PickDay, type PickDoc, type PickFake, type PickSource, type Truth } from './truth.ts';
import type { Child, H } from './types.ts';

export const kindWord = (k: Kind) => ({ learn: T('Nauč sa'), look: T('Pozri'), buy: T('Kúp'), idea: T('Myšlienka') })[k];
const levelWord = (l: Level) => ({ verified: T('overené'), unverified: T('neoverené'), fake: T('fake'), opinion: T('názor') })[l];
/** Whether it is true, why, and the page that says so. */
export function truthLine(h: H, t: Truth): Child {
  const safe = !!t.url && /^https?:\/\//.test(t.url);
  return h('p', { class: `truth truth-${t.level}` }, h('b', {}, levelWord(t.level)), t.why ? `: ${t.why}` : '',
    safe ? [' ', h('a', { href: t.url, target: '_blank', rel: 'noopener noreferrer' }, t.site || new URL(t.url!).hostname)] : null);
}

const NET: Record<PickSource, string> = { instagram: 'instagram', instagramHome: 'instagram', x: 'x', youtube: 'youtube', youtubeHome: 'youtube', rss: 'rss' };
const dayKey = (t: number) => new Date(t).toLocaleDateString('sv-SE');

export function createPicks({ h, logo, doc, draw, send, offline }: {
  h: H; logo: (net: string) => Child; doc: () => PickDoc | undefined; draw: () => void; offline: () => boolean;
  /** Posts to the feed service and takes its answer; throws with its reason. */
  send: (path: string, body: unknown) => Promise<void>;
}) {
  let error = '', sel = '';
  const on = () => !!doc()?.on;
  const today = () => doc()?.days.find((d) => d.day === dayKey(Date.now()));
  const settled = (p: Pick) => !!p.done || p.mark === 'no';
  /** Today's all, of the days before only what still waits. */
  const older = () => (doc()?.days || []).filter((d) => d !== today()).flatMap((d) => d.picks.filter((p) => !settled(p)));
  const waiting = () => (today()?.picks || []).filter((p) => !settled(p)).length + older().length;

  async function change(p: Pick, next: { mark?: 'yes' | 'no' | null; done?: boolean }) {
    if (offline()) { error = T('Uloží sa to, až keď budeš online.'); return draw(); }
    const was = { mark: p.mark, done: p.done };
    if ('mark' in next) p.mark = next.mark ?? undefined;
    if ('done' in next) p.done = next.done;
    error = ''; draw();
    try { await send('/pick/mark', { id: p.id, ...next }); }
    catch (err) { Object.assign(p, was); error = T`Neuložilo sa: ${(err as Error).message}`; }
    draw();
  }
  const mark = (p: Pick, m: 'yes' | 'no') => void change(p, { mark: p.mark === m ? null : m });

  const who = (x: Pick | PickFake) => h('span', { class: 'pick-who' }, logo(NET[x.source]), h('span', { class: 'pick-author' }, x.author),
    h('span', { class: 'feed-chip' }, recommended(x.source) ? T('odporúčané') : T('sleduješ')));
  const origin = (x: Pick | PickFake, keys = false) => h('a', { class: 'pick-origin', href: x.url, target: '_blank', rel: 'noopener noreferrer', title: T('Otvoriť originál') },
    icon('link'), h('span', {}, x.title || x.url), keys ? h('kbd', {}, 'O') : null);

  function card(p: Pick) {
    const props = { 'data-pick': p.id, 'data-key': `pick:${p.id}`, tabindex: '0', 'aria-label': `${kindWord(p.kind)}: ${p.title}`, onfocus: () => { sel = p.id; } };
    // Settled is one line, so what is left stands out; it can still be taken back.
    if (settled(p)) return h('article', { class: 'pick pick-settled', ...props }, h('b', {}, `${p.done ? T('Hotové') : T('Toto nie')}:`), h('span', { class: 'pick-gone' }, p.title || p.text),
      h('button', { class: 'ghost', disabled: offline(), onclick: () => void change(p, p.done ? { done: false } : { mark: null }) }, icon('undo'), T('Vrátiť')));
    return h('article', { class: 'pick', ...props },
      h('div', { class: 'pick-head' }, h('b', { class: 'pick-kind' }, kindWord(p.kind)), who(p)),
      h('p', { class: 'feed-text pick-text' }, p.text), truthLine(h, p.truth), origin(p, true),
      h('div', { class: 'pick-actions' },
        h('button', { class: `ghost${p.mark === 'yes' ? ' on' : ''}`, 'aria-pressed': String(p.mark === 'yes'), disabled: offline(), title: T('Takéto veci vyberaj častejšie'), onclick: () => mark(p, 'yes') }, T('Toto áno'), h('kbd', {}, 'A')),
        h('button', { class: 'ghost', disabled: offline(), title: T('Takéto veci nabudúce vynechaj'), onclick: () => mark(p, 'no') }, T('Toto nie'), h('kbd', {}, 'N')),
        h('button', { class: 'ghost pick-done', disabled: offline(), onclick: () => void change(p, { done: true }) }, T('Hotové'), h('kbd', {}, 'H'))));
  }
  const fake = (f: PickFake) => h('article', { class: 'pick pick-fake', 'data-key': `pick:${f.id}` }, h('div', { class: 'pick-head' }, h('b', { class: 'pick-kind' }, T('Nie je to pravda')), who(f)),
    truthLine(h, f.truth), origin(f));

  const names = (): Record<PickSource, string> => ({
    instagram: T('Instagram, koho sleduješ'), instagramHome: T('Instagram, čo odporúča'), x: T('X, koho sleduješ'), youtube: T('YouTube, tvoje kanály'), youtubeHome: T('YouTube, čo odporúča'), rss: T('Novinky z webov'),
  });
  function summary(d: PickDay) {
    const n = Object.values(d.read).reduce((a, b) => a + b, 0);
    return h('div', { class: 'pick-sum' },
      h('p', {}, !n ? T('Dnes na prejdenie nebolo nič nové.') : d.picks.length ? T`Dnes AI prešla ${n} vecí a nechala ${d.picks.length}.` : T`Dnes AI prešla ${n} vecí a žiadna nestojí za tvoj čas.`),
      h('p', { class: 'feed-muted' }, PICK_SOURCES.filter((s) => d.read[s] !== undefined).map((s) => `${names()[s]}: ${d.read[s]}`).join('; ')),
      d.errors.map((e) => h('p', { class: 'pick-problem', role: 'status' }, e)));
  }
  function view() {
    const d = today(), before = older(), problem = doc()?.error;
    return h('div', { class: 'picks' },
      error ? h('p', { class: 'err', role: 'status' }, error) : null,
      d ? summary(d) : h('div', { class: 'pick-sum' }, h('p', {}, problem || T('Dnešný výber ešte nie je hotový. AI prejde feed ráno po šiestej, po zapnutí do pol hodiny.'))),
      d?.picks.length ? h('div', { class: 'pick-grid' }, d.picks.map(card)) : null,
      d?.fakes.length ? h('div', { class: 'pick-grid' }, d.fakes.map(fake)) : null,
      before.length ? [h('h3', { class: 'pick-older' }, T('Z minulých dní, ešte nevybavené')), h('div', { class: 'pick-grid' }, before.map(card))] : null,
      d ? h('p', { class: 'feed-muted pick-cost' }, T`Dnešný beh: ${Math.max(1, Math.round(d.tookMs / 60000))} min, podľa cenníka AI ${d.usd.toLocaleString(LOCALE, { maximumFractionDigits: 2, minimumFractionDigits: 2 })} $.`) : null);
  }

  const find = (id: string) => (doc()?.days || []).flatMap((d) => d.picks).find((p) => p.id === id);
  const cards = () => [...document.querySelectorAll<HTMLElement>('.daily-feed .pick[data-pick]')];
  /** Its keys while the tab shows: arrows move, Enter and O open the original, A, N and H are the buttons. */
  function key(e: KeyboardEvent): boolean {
    const target = e.target as HTMLElement | null, p = find(sel), at = cards().findIndex((c) => c.dataset.pick === sel), k = e.key.toLowerCase();
    if (target?.closest('button, a') && (k === 'enter' || k === ' ')) return false;
    const step = ({ arrowright: 1, arrowdown: 1, j: 1, arrowleft: -1, arrowup: -1, k: -1 } as Record<string, number>)[k];
    if (step) { const next = cards()[Math.max(0, Math.min(cards().length - 1, at < 0 ? 0 : at + step))]; next?.focus({ preventScroll: true }); next?.scrollIntoView({ block: 'nearest' }); return true; }
    if (!p || at < 0) return false;
    if (k === 'o' || k === 'enter') { window.open(p.url, '_blank', 'noopener'); return true; }
    if (offline()) return false;
    if (k === 'a') { mark(p, 'yes'); return true; }
    if (k === 'n') { mark(p, 'no'); return true; }
    if (k === 'h') { void change(p, { done: !p.done }); return true; }
    return false;
  }
  /** The first card that waits takes the keys once the tab opens. */
  const focus = () => { const c = cards(); (c.find((x) => !x.classList.contains('pick-settled')) || c[0])?.focus({ preventScroll: true }); return c.length > 0; };

  /** Settings → Labs; null for whom the server has no choice (an invited person). */
  function labs(sk: ReturnType<typeof setKit>, connected: { instagram: boolean; youtube: boolean }, opened: () => void) {
    const d = doc();
    if (!d) return null;
    const set = (body: unknown) => send('/pick/settings', body).then(() => { error = ''; }, (err) => { error = T`Neuložilo sa: ${(err as Error).message}`; }).then(opened);
    const missing: Partial<Record<PickSource, boolean>> = { instagram: !connected.instagram, instagramHome: !connected.instagram, youtubeHome: !connected.youtube };
    return sk.section(T('Výber z feedu'),
      sk.toggle({ label: T('AI prejde feed za mňa'), on: d.on, disabled: offline(), input: { 'data-root': 'labs:pick' }, change: (v) => void set({ on: v }),
        note: T('Raz denne prečíta, čo pridali tí, ktorých sleduješ, a čo ti siete odporúčajú. Vo Feede nechá najviac 5 vecí a či sú pravda.') }),
      error ? sk.row({ label: h('span', { class: 'err', role: 'status' }, error) }) : null,
      d.on ? PICK_SOURCES.map((s) => sk.toggle({ key: `pick-src:${s}`, label: names()[s], on: !d.off.includes(s), disabled: offline(), input: { 'data-root': `labs:pick:${s}` },
        note: missing[s] ? T('Nie je pripojený: Feed → Zdroje a filtre.') : s === 'instagramHome' ? T('V jednej dennej dávke s Feedom, len na čítanie.') : undefined,
        change: (v) => void set({ off: v ? d.off.filter((x) => x !== s) : [...d.off, s] }) })) : null);
  }
  return { on, waiting, view, key, focus, labs, clear: () => { error = ''; sel = ''; } };
}
