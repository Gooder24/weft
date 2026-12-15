// The booking page a visitor opens (GET /_calendar/book/<slug>): picks a free time, writes a name and a contact, and
// sees whether it waits for a yes. Served as JavaScript by the calendar service (Bun's transpiler, no bundle: nothing
// is imported). Slovak, or English when the browser does not prefer Slovak or Czech. The request's token stays in this
// browser (localStorage) and in the address (?r=), so the visitor comes back to it.
export {};

type Mode = 'video' | 'call' | 'inperson';
type Slots = { title: string; minutes: number; mode: Mode; place: string; note: string; confirm: boolean; tz: string; from: string;
  prev: string | null; next: string | null; days: { date: string; times: string[] }[] };
type Status = { state: 'pending' | 'confirmed' | 'declined' | 'cancelled'; start: string; end: string; title: string; mode: Mode; joinUrl: string | null };

const SK = /^(sk|cs)\b/i.test(navigator.language || '');
const W = SK ? {
  min: 'min', video: 'Videohovor', call: 'Hovor', inperson: 'Osobne', pick: 'Vyber si čas', none: 'V týchto dňoch nie je voľno.',
  prev: '‹ Skôr', next: 'Neskôr ›', name: 'Meno', contact: 'E-mail alebo telefón', note: 'Poznámka (nepovinné)', send: 'Rezervovať',
  back: 'Iný čas', pending: 'Čaká na potvrdenie', confirmed: 'Potvrdené', declined: 'Termín nevyšiel', cancelled: 'Zrušené',
  cancel: 'Zrušiť rezerváciu', join: 'Pripojiť sa', tzNote: 'Časy sú v Bratislave', again: 'Rezervovať iný čas', saved: 'Túto stránku si ulož, uvidíš na nej odpoveď.',
  taken: 'Tento čas medzitým niekto obsadil. Vyber iný.', bad: 'Skontroluj meno a kontakt.', many: 'Teraz čaká priveľa rezervácií, skús to neskôr.',
  failed: 'Nepodarilo sa. Skús to o chvíľu.', gone: 'Tento odkaz už neplatí.', sending: 'Posiela sa…',
} : {
  min: 'min', video: 'Video call', call: 'Call', inperson: 'In person', pick: 'Pick a time', none: 'No free time on these days.',
  prev: '‹ Earlier', next: 'Later ›', name: 'Name', contact: 'Email or phone', note: 'Note (optional)', send: 'Book',
  back: 'Another time', pending: 'Waiting for confirmation', confirmed: 'Confirmed', declined: 'Not possible', cancelled: 'Cancelled',
  cancel: 'Cancel booking', join: 'Join', tzNote: 'Times are in Bratislava', again: 'Book another time', saved: 'Keep this page: the answer shows here.',
  taken: 'Someone took this time meanwhile. Pick another.', bad: 'Check the name and contact.', many: 'Too many bookings wait right now, try later.',
  failed: 'That did not work. Try again in a moment.', gone: 'This link is no longer valid.', sending: 'Sending…',
};
const LOCALE = SK ? 'sk-SK' : 'en-GB';

const root = document.getElementById('book')!;
const show = (...kids: (Node | string | null | false)[]) => root.replaceChildren(...kids.filter((k): k is Node | string => !!k));
const slug = location.pathname.split('/').filter(Boolean).pop()!;
const api = `${location.pathname.replace(/\/+$/, '')}`;
const kept = `weft-book:${slug}`;
let token = new URLSearchParams(location.search).get('r') || localStorage.getItem(kept) || '';
let picked: { date: string; time: string } | null = null;
let data: Slots | null = null;
let error = '';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, unknown> = {}, ...kids: (Node | string | null | false)[]) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v as EventListener);
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, String(v));
  }
  for (const k of kids) if (k) e.append(k);
  return e;
};
const dayName = (ymd: string) => new Date(`${ymd}T12:00:00`).toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'numeric' });
const longWhen = (iso: string, end: string) => {
  const s = new Date(iso);
  const f = new Intl.DateTimeFormat(LOCALE, { timeZone: 'Europe/Bratislava', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  const e = new Intl.DateTimeFormat(LOCALE, { timeZone: 'Europe/Bratislava', hour: '2-digit', minute: '2-digit' });
  return `${f.format(s)}–${e.format(new Date(end))}`;
};
const otherZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone !== 'Europe/Bratislava';

async function ask<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${api}${path}`, { ...init, headers: { 'Content-Type': 'application/json' } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || res.statusText), { status: res.status });
  return body as T;
}

function head(d: { title: string; minutes?: number; mode: Mode; place?: string; note?: string }) {
  return el('header', {},
    el('h1', {}, d.title),
    el('p', { class: 'meta' }, [d.minutes ? `${d.minutes} ${W.min}` : '', W[d.mode], d.place || ''].filter(Boolean).join(' · ')),
    d.note ? el('p', { class: 'note' }, d.note) : null);
}

async function showStatus() {
  let s: Status;
  try {
    s = await ask<Status>(`/r/${encodeURIComponent(token)}`);
  } catch (e) {
    if ((e as { status?: number }).status === 404) { localStorage.removeItem(kept); token = ''; return showSlots(); }
    show(el('p', { class: 'err' }, W.failed));
    return;
  }
  const live = s.state === 'pending' || s.state === 'confirmed';
  show(
    head({ title: s.title, mode: s.mode }),
    el('section', { class: `status ${s.state}` },
      el('p', { class: 'state' }, W[s.state]),
      el('p', { class: 'when' }, longWhen(s.start, s.end)),
      s.joinUrl && s.state === 'confirmed' ? el('p', {}, el('a', { href: s.joinUrl, rel: 'noopener', target: '_blank', class: 'button primary' }, W.join)) : null,
      s.state === 'pending' ? el('p', { class: 'muted' }, W.saved) : null,
      live ? el('button', { type: 'button', class: 'ghost', onclick: async () => {
        try { await ask(`/r/${encodeURIComponent(token)}/cancel`, { method: 'POST', body: '{}' }); } catch { /* shown below as it is */ }
        void showStatus();
      } }, W.cancel) : el('button', { type: 'button', class: 'ghost', onclick: () => { localStorage.removeItem(kept); token = ''; history.replaceState(null, '', location.pathname); void showSlots(); } }, W.again)));
}

async function showSlots(from: string | null = data?.from ?? null) {
  try {
    data = await ask<Slots>(`/slots${from ? `?from=${from}` : ''}`);
  } catch (e) {
    show(el('p', { class: 'err' }, (e as { status?: number }).status === 404 ? W.gone : W.failed));
    return;
  }
  draw();
}

function draw() {
  const d = data!;
  const any = d.days.some((x) => x.times.length);
  const form = picked ? el('form', { class: 'who', onsubmit: (e: Event) => { e.preventDefault(); void send(e.currentTarget as HTMLFormElement); } },
    el('p', { class: 'when' }, `${dayName(picked.date)} ${picked.time}`),
    el('label', {}, W.name, el('input', { name: 'name', required: true, maxlength: 80, autocomplete: 'name' })),
    el('label', {}, W.contact, el('input', { name: 'contact', required: true, maxlength: 120, autocomplete: 'email' })),
    el('label', {}, W.note, el('textarea', { name: 'note', rows: 3, maxlength: 1000 })),
    el('input', { name: 'website', class: 'trap', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true' }),
    error ? el('p', { class: 'err' }, error) : null,
    el('div', { class: 'row' },
      el('button', { type: 'submit', class: 'primary' }, W.send),
      el('button', { type: 'button', class: 'ghost', onclick: () => { picked = null; error = ''; draw(); } }, W.back))) : null;
  show(
    head(d),
    el('h2', {}, W.pick),
    el('div', { class: 'week' }, ...d.days.map((day) => el('div', { class: 'day' },
      el('h3', {}, dayName(day.date)),
      ...day.times.map((t) => el('button', {
        type: 'button', class: picked?.date === day.date && picked.time === t ? 'slot on' : 'slot', 'aria-pressed': String(picked?.date === day.date && picked.time === t),
        onclick: () => { picked = { date: day.date, time: t }; error = ''; draw(); document.querySelector<HTMLInputElement>('input[name=name]')?.focus(); },
      }, t))))),
    !any ? el('p', { class: 'muted' }, W.none) : null,
    el('div', { class: 'row pager' },
      el('button', { type: 'button', class: 'ghost', disabled: !d.prev, onclick: () => { picked = null; void showSlots(d.prev); } }, W.prev),
      el('button', { type: 'button', class: 'ghost', disabled: !d.next, onclick: () => { picked = null; void showSlots(d.next); } }, W.next)),
    otherZone() ? el('p', { class: 'muted' }, W.tzNote) : null,
    !picked && error ? el('p', { class: 'err' }, error) : null,
    form);
}

async function send(f: HTMLFormElement) {
  const v = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value;
  const [y, m, d] = picked!.date.split('-').map(Number) as [number, number, number];
  const [hh, mm] = picked!.time.split(':').map(Number) as [number, number];
  // The clock is Bratislava's: the offset that day is +1 or +2, read from how Bratislava shows that instant.
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const shown = new Date(new Date(guess).toLocaleString('en-US', { timeZone: 'Europe/Bratislava' }));
  const asUtc = new Date(new Date(guess).toLocaleString('en-US', { timeZone: 'UTC' }));
  const start = new Date(guess - (shown.getTime() - asUtc.getTime())).toISOString();
  (f.querySelector('button[type=submit]') as HTMLButtonElement).textContent = W.sending;
  try {
    const r = await ask<{ token: string }>('', { method: 'POST', body: JSON.stringify({ start, name: v('name'), contact: v('contact'), note: v('note'), website: v('website') }) });
    token = r.token;
    localStorage.setItem(kept, token);
    history.replaceState(null, '', `${location.pathname}?r=${encodeURIComponent(token)}`);
    picked = null;
    error = '';
    void showStatus();
  } catch (e) {
    const st = (e as { status?: number }).status;
    error = st === 409 ? W.taken : st === 400 ? W.bad : st === 429 ? W.many : W.failed;
    if (st === 409) { picked = null; await showSlots(); return; }
    draw();
  }
}

if (token) void showStatus();
else void showSlots(null);
