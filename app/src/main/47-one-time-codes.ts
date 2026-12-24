import { endDraw, startDraw } from '../keep.ts';
import type { CallError, Child, LinkField, LinkStep, Login, Overlay, Room, ViewNode } from '../types.ts';
import type { ChatSpot } from './all.ts';
import { T, LANG, setLang } from '../i18n.ts';
import { icon } from '../icons.ts';
import { createUpdates } from '../updates.ts';
import { chatFrom, chatLines, chatShown, chatTo, warmAvatars, laidOut, chatBelow, drawAnew, warmChat, listAlone, missedUnder, updateBlocked, updateWaits, carryUnsent, LANGS, LINKS, S, SETUP_KEY, leftEmptied, autosize, boot, bootRun, bridge, bubbleMemo, bubbleMemoRoom, cal, calDefault, calSuggestions, call, chatAwayCheck, chatKeepsEnd, chatNearTop, chatSpots, clearSession, focusLate, closeMembers, connectStep, deleteDraft, eduError, feed, gal, galDraw, h, helloIfWaiting, loadCalendar, mainView, matrixLogin, matrixRegister, membersPop, opaque, patchChildren, pickScroll, probeAutomations, q, railMark, rec, refresh, renderEpoch, selKey, setBootRun, setBubbleMemoRoom, setDraft, setGal, setRec, setRenderEpoch, setSearchRest, setSideRowH, setSpotWant, setViewerVideo, sideRowH, sideWatch, spotCanCome, spotWant, timelineOf, typingOut, typingStop, waitConfirm, warmSearch, watchLinks, watchReels, unsubShown, newsDrawn, chatAlone, panelAlone, homeAlone, mailyAlone, mailAlone, warmMap } from './all.ts';
// ------------------------------------------------------------------ one-time codes (Gmail)
// The Gmail bridge watches each account's INBOX (IMAP IDLE) and keeps the codes of the last ten minutes in
// memory; Weft asks with a long poll, so a code shows a second or two after Gmail has it. Settings → Účty picks
// per Gmail account: a window, a window and a system notification, or nothing (the bridge keeps the choice and
// watches only accounts that want it). Copying or closing a code closes it on every device.
// A mail that signs in by a link („Your secure link to Claude is here“) comes the same way with `link` and no code:
// Enter or the button opens it in the browser and closes the window everywhere. Outlook's mail comes through the
// archive (the Gmail bridge reads it there), each address with its own mode under the login `outlook:<address>`.

/** One code the Gmail bridge keeps for ten minutes (GET /codes, github.com/Gooder24/matrix-gmail). */
export type OneTimeCode = {
  id: string; login: string; account: string; address: string; from: string; subject: string; mail: string;
  code: string; link?: string; at: number; mode: string; dismissed: boolean;
};
/** The bridge's answer to a long poll: `seq` is what Weft asks from next, `now` is the bridge's clock in ms. */
type CodesReply = { seq: number; ttl: number; now: number; codes: OneTimeCode[] };
/** The window's state (`codes` below); `timer` brings the window back when a code expires. */
export type CodeState = {
  seq: number; ttl: number; skew: number; list: OneTimeCode[]; seen: Set<string>; gone: Set<string>;
  copied: string | null; failed: string | null; notes: Map<string, Notification>; run: number;
  timer: number | ReturnType<typeof setTimeout>;
  /** Web Push works on this device (pushSetup). */
  pushed?: boolean;
  /** The modes Karchi picked for Outlook addresses (GET /codes/modes); the rest are 'popup'. */
  other?: Record<string, string>;
};
/** A handler's event with the element it is on: the same shape main/42-calendar.ts uses (not exported there). */
type On<E extends Event = Event, El extends HTMLElement = HTMLElement> = E & { currentTarget: El; target: El };
/** The fields of the account forms (registerView, loginView). */
type Fields = Record<'user' | 'code' | 'password' | 'password2', HTMLInputElement>;

export const CODE_MODES: [string, string][] = [['popup', T('Kód: okno')], ['notify', T('Kód: okno a notifikácia')], ['off', T('Kód: nič')]];
export const codes: CodeState = { seq: 0, ttl: 600, skew: 0, list: [], seen: new Set(), gone: new Set(), copied: null, failed: null, notes: new Map(), run: 0, timer: 0 };
export const gmailApp = () => LINKS.find((a) => a.id === 'gmail')!;

/** The code the window shows: the newest one not yet copied, closed or expired (by the bridge's clock). */
export function activeCode(): OneTimeCode | null {
  const now = Date.now() - codes.skew;
  return codes.list.filter((c) => !c.dismissed && !codes.gone.has(c.id) && now - c.at < codes.ttl * 1000).sort((a, b) => b.at - a.at)[0] || null;
}

export async function codesLoop() {
  const run = ++codes.run;
  let wait = 2000;
  pushSetup();
  while (run === codes.run && S.token) {
    const token = S.token;
    if (S.offline) { await new Promise((r) => setTimeout(r, 15000)); continue; }
    try {
      const r = await call<CodesReply>('GET', `/codes?since=${codes.seq}&wait=25&user_id=${q(S.userId!)}`, undefined, gmailApp().base, AbortSignal.timeout(40000));
      if (run !== codes.run || S.token !== token) return;
      wait = 2000;
      codes.seq = r.seq;
      codes.ttl = r.ttl || codes.ttl;
      if (Number.isFinite(r.now)) codes.skew = Date.now() - r.now;
      gotCodes(r.codes || []);
    } catch (err) {
      if (run !== codes.run) return;
      if ((err as CallError).status === 401) return; // signed out; boot() starts a new loop
      // An older bridge without /codes, or asus away: ask again later, waiting longer each time.
      await new Promise((res) => setTimeout(res, (err as CallError).status === 404 ? 5 * 60e3 : wait));
      wait = Math.min(wait * 2, 60e3);
    }
  }
}

export function gotCodes(list: OneTimeCode[]) {
  const before = activeCode();
  codes.list = list;
  for (const c of list) {
    // Closed here while the bridge did not answer: tell it now, so the other devices close it too.
    if (codes.gone.has(c.id) && !c.dismissed) sendDismiss(c);
    if (c.dismissed) codes.gone.add(c.id); // closed elsewhere: still closed here if the bridge restarts and forgets
    if (codes.seen.has(c.id)) continue;
    codes.seen.add(c.id);
    // A system notification only for a code that just came, for an account that wants one, while Weft is not in front.
    // A device that gets Web Push hears of it from the service worker: two notifications for one code otherwise.
    if (c.mode === 'notify' && !codes.pushed && !c.dismissed && Date.now() - codes.skew - c.at < 120e3 && (document.hidden || !document.hasFocus())) notifyCode(c);
  }
  for (const [id, n] of codes.notes) if (!list.some((c) => c.id === id && !c.dismissed)) { n.close(); codes.notes.delete(id); }
  if (!list.some((c) => c.mode === 'notify' && !c.dismissed && !codes.gone.has(c.id))) closePushNotes();
  const now = activeCode();
  clearTimeout(codes.timer);
  if (now) codes.timer = setTimeout(() => render(), Math.max(1000, now.at + codes.ttl * 1000 - (Date.now() - codes.skew) + 500));
  if (now?.id === before?.id) return; // nothing to show differently: an open settings list keeps its place
  codes.failed = null;
  // The window never takes the keyboard: Enter copies only while nothing else has it (codeKey), so a code
  // never eats a message being typed or a key meant for the calendar.
  render();
}

export const sendDismiss = (c: OneTimeCode) => call('POST', `/codes/${q(c.id)}/dismiss?user_id=${q(S.userId!)}`, {}, gmailApp().base).catch(() => {});

/** Signing out: the codes were the old session's; the next session asks afresh. */
export function forgetCodes() {
  codes.run++;
  for (const n of codes.notes.values()) n.close();
  clearTimeout(codes.timer);
  Object.assign(codes, { seq: 0, skew: 0, list: [], seen: new Set(), gone: new Set(), copied: null, failed: null, notes: new Map(), other: undefined });
}

/** Enter copies the code while no field, list or button has the keyboard (keydown handler; Esc closes it there
 *  once nothing else open takes Esc). */
export function codeKey(e: KeyboardEvent, key: string) {
  const c = activeCode();
  if (!c || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
  const free = !document.activeElement || document.activeElement === document.body;
  if (key === 'enter' && free) { e.preventDefault(); if (c.link) openLink(c); else copyCode(c); return true; }
  return false;
}

export function notifyCode(c: OneTimeCode) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    // Without the code itself: the desktop keeps a history of notifications; the code is in Weft's window.
    // Nor may the sender or account carry it: every word with a digit in it goes ("G-583472", "583 473", "A7K2PQ").
    const hide = (s: string) => s.replace(/[^\s@]*\p{Nd}[^\s@]*(?:\s+\p{Nd}[^\s@]*)*/gu, '…');
    // The tag of the service worker's push notification: on a device that has both, one replaces the other.
    const n = new Notification(c.link ? T('Prišiel prihlasovací odkaz') : T('Prišiel overovací kód'), { body: `${hide(c.from)} · ${hide(c.account)}`, tag: 'weft-code' });
    // A sign-in link opens straight from the notification; a code waits in Weft's window.
    n.onclick = () => { if (c.link) openLink(c); else { window.desktop?.focus?.(); window.focus(); } n.close(); };
    codes.notes.set(c.id, n);
  } catch { /* a browser that only notifies from a service worker: the window still shows */ }
}

/** What goes to the clipboard: the digits of "482 913" or "G-482913", a code of letters and digits as it is. */
export const codeText = (code: string) => (/^[A-Z]{0,3}-?\d{3}[ -]?\d{1,5}$/i.test(code) ? code.replace(/\D/g, '') : code);

export async function copyCode(c: OneTimeCode) {
  const text = codeText(c.code);
  let done = false;
  try {
    await navigator.clipboard.writeText(text);
    done = true;
  } catch {
    const area = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(area);
    area.select();
    try { done = document.execCommand('copy'); } catch { done = false; }
    area.remove();
  }
  // Closed only once the code is really in the clipboard; otherwise it stays to be selected by hand.
  if (!done) { codes.failed = c.id; return render(); }
  codes.copied = c.id;
  render();
  setTimeout(() => dismissCode(c), 900);
}

/** A sign-in link: into the browser (the desktop app hands it to the system's), then closed on every device. */
export function openLink(c: OneTimeCode) {
  if (!c.link || !/^https:\/\//.test(c.link)) return;
  window.open(c.link, '_blank', 'noopener');
  codes.copied = c.id;
  render();
  setTimeout(() => dismissCode(c), 900);
}

/** The site a sign-in link goes to, shown big where a code would be. */
const linkHost = (link: string) => { try { return new URL(link).host; } catch { return link; } };

export function dismissCode(c: OneTimeCode | null) {
  if (!c || codes.gone.has(c.id)) return;
  codes.gone.add(c.id);
  codes.notes.get(c.id)?.close();
  codes.notes.delete(c.id);
  if (!activeCode()) closePushNotes();
  sendDismiss(c);
  render();
}

/** Web Push on this device (a phone, a browser): a code of an account set to „okno a notifikácia“ is heard of
 *  also while Weft is closed. The push carries nothing, so the code never passes through Google's or Apple's
 *  push service; the service worker (sw.js) says only that a code came, and opening Weft shows it. The desktop
 *  app has no push service: it notifies only while it is open (closing its window quits it, desktop/main.js). */
export async function pushSetup() {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker?.ready;
    if (!reg?.pushManager) return;
    // The service worker has no T(): it shows what Weft last left it, in Weft's language.
    caches.open('weft-prefs').then((c) => c.put('/push-texts', new Response(JSON.stringify({ title: T('Prišiel overovací kód'), body: T('Otvor Weft, kód je v jeho okne.') })))).catch(() => {});
    const { key } = await call<{ key: string }>('GET', `/push/key?user_id=${q(S.userId!)}`, undefined, gmailApp().base);
    const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (ch) => ch.charCodeAt(0));
    let sub = await reg.pushManager.getSubscription();
    const had = sub?.options?.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
    if (sub && !(had?.length === raw.length && had.every((b, i) => b === raw[i]))) { await sub.unsubscribe(); sub = null; }
    sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
    await call('POST', `/push/subscribe?user_id=${q(S.userId!)}`, { endpoint: sub.endpoint, key }, gmailApp().base);
    codes.pushed = true;
  } catch { /* no push service here (the desktop app, an old browser): Weft notifies while it runs */ }
}

/** A code closed or expired: its push notification goes too, on this device. */
export function closePushNotes() {
  navigator.serviceWorker?.getRegistration().then((r) => r?.getNotifications({ tag: 'weft-code' })).then((list) => list?.forEach((n) => n.close())).catch(() => {});
}

export function codeView() {
  const c = activeCode();
  if (!c) return null;
  const copied = codes.copied === c.id;
  return h('div', {
    class: 'codepop', role: 'alertdialog', 'aria-label': c.link ? T('Prihlasovací odkaz') : T('Overovací kód'), 'data-key': `code:${c.id}`,
  },
  h('div', { class: 'codepop-head' },
    h('span', {}, h('b', {}, c.from), c.subject ? h('small', {}, c.subject) : null, h('small', {}, c.account)),
    h('button', { class: 'ghost', title: T('Zavrieť (Esc)'), onclick: () => dismissCode(c) }, icon('close'), T('Zavrieť'))),
  c.link ? h('div', { class: 'codepop-code codepop-link', 'aria-live': 'polite' }, linkHost(c.link)) : h('div', { class: 'codepop-code', 'aria-live': 'polite' }, c.code),
  codes.failed === c.id ? h('div', { class: 'err', role: 'alert' }, T('Kód sa nedal skopírovať; označ ho a skopíruj sám.')) : null,
  c.link ? h('button', { class: 'primary', 'data-open': '', onclick: () => openLink(c) }, icon('link'), copied ? T('Otvorené v prehliadači') : T('Otvoriť v prehliadači (Enter)'))
    : h('button', { class: 'primary', 'data-copy': '', onclick: () => copyCode(c) }, copied ? T('Skopírované') : T('Kopírovať (Enter)')));
}

/** The login a code of this account has at the Gmail bridge: a Gmail login's own id, an Outlook address's
 *  `outlook:<address>` (the bridge reads Outlook's mail from the archive). */
const codeLogin = (l: Login, app: string) => (app === 'outlook' ? `outlook:${(l.name ?? "").toLowerCase()}` : l.id);
const codeModeOf = (l: Login, app: string) => (app === 'outlook' ? codes.other?.[codeLogin(l, app)] : l['sk.karchi.codes']) || 'popup';

/** The Gmail bridge shows every account's codes, Outlook's too. */
export function codeModeSelect(l: Login, app = 'gmail') {
  if (app === 'outlook' && !codes.other) loadOtherModes();
  const mode = codeModeOf(l, app);
  return h('select', { class: 'codemode', 'aria-label': T`Overovacie kódy z ${l.name}`, title: T('Keď príde overovací kód alebo prihlasovací odkaz'), onchange: (e: On<Event, HTMLSelectElement>) => setCodeMode(l, app, e.currentTarget) },
    CODE_MODES.map(([value, label]) => h('option', { value, selected: value === mode }, label)));
}

/** Outlook addresses' modes, once per session (and after each change). */
async function loadOtherModes() {
  codes.other = {};
  try {
    codes.other = (await call<{ modes: Record<string, string> }>('GET', `/codes/modes?user_id=${q(S.userId!)}`, undefined, gmailApp().base)).modes || {};
    render();
  } catch { /* an older bridge: every Outlook address shows „okno“ */ }
}

export async function setCodeMode(l: Login, app: string, select: HTMLSelectElement) {
  const mode = select.value;
  // A browser asks once whether Weft may notify; the choice is a click, so it may ask now (the desktop app may always).
  if (mode === 'notify' && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission().catch(() => {});
  try {
    await call('POST', `/codes/mode/${q(codeLogin(l, app))}?user_id=${q(S.userId!)}`, { mode }, gmailApp().base);
    if (app === 'outlook') codes.other = { ...codes.other, [codeLogin(l, app)]: mode };
    else l['sk.karchi.codes'] = mode;
    if (mode === 'notify') pushSetup();
  } catch {
    select.value = codeModeOf(l, app); // the list shows what the bridge kept
    alert(T('Nastavenie sa neuložilo.'));
  }
  render();
}


// The first screen of a device that is not signed in: what Weft is, its language, and an account.
export function welcomeView() {
  const setup = !!localStorage.getItem(SETUP_KEY);
  return h('div', { class: 'form welcome' },
    h('img', { class: 'welcome-logo', src: '/icon.svg', alt: '' }),
    h('h2', {}, 'Weft'),
    h('p', {}, T('Všetky tvoje správy v jednej schránke: Messenger, Instagram, WhatsApp, Discord, EduPage, Gmail, Outlook a Teams.')),
    h('div', { class: 'seg', role: 'radiogroup', 'aria-label': T('Jazyk') }, LANGS.map(([id, label]) =>
      h('button', { type: 'button', role: 'radio', lang: id, 'aria-checked': String(LANG === id), class: LANG === id ? 'on' : '',
        onclick: () => { sessionStorage.setItem('ep_welcome', '1'); setLang(id); if (id !== LANG) location.reload(); else render(); } }, label))),
    // Without the installer's code a new account needs an invitation code (registerView asks for it).
    setup ? h('button', { class: 'primary', type: 'button', onclick: () => show('register') }, T('Vytvoriť účet')) : null,
    h('button', { class: setup ? 'ghost' : 'primary', type: 'button', onclick: () => { sessionStorage.removeItem('ep_welcome'); setLang(LANG); show('login'); } }, T('Mám už účet')),
    setup ? null : h('button', { class: 'ghost', type: 'button', onclick: () => { sessionStorage.setItem('ep_welcome', '1'); setLang(LANG); show('register'); } }, T('Mám pozvánku')));
}

export function registerView() {
  const setup = localStorage.getItem(SETUP_KEY);
  return h('form', {
    class: 'form',
    onsubmit: async (e: On<Event, HTMLFormElement>) => {
      e.preventDefault();
      if (S.busy) return;
      const form = e.currentTarget;
      const f = form.elements as unknown as Fields;
      if (f.password.value !== f.password2.value) { S.error = T('Heslá sa nezhodujú.'); render(); return; }
      S.busy = true; S.error = ''; render();
      try {
        await matrixRegister(f.user.value.trim().toLowerCase(), f.password.value, setup || f.code.value.trim());
        localStorage.removeItem(SETUP_KEY);
        setLang(LANG);
        S.busy = false;
        boot();
      } catch (err) {
        S.busy = false;
        S.error = (err as CallError).errcode === 'M_USER_IN_USE' ? T('Toto meno už niekto má.')
          : (err as CallError).errcode === 'M_INVALID_USERNAME' ? T('Meno môže mať len malé písmená bez diakritiky, číslice a . _ -')
          : ((err as CallError).status === 401 || (err as CallError).errcode === 'M_FORBIDDEN') && setup ? T('Kód na vytvorenie účtu neplatí. Spusti inštalátor znova, otvorí Weft s novým.')
          : (err as CallError).status === 401 || (err as CallError).errcode === 'M_FORBIDDEN' ? T('Kód pozvánky neplatí. Popýtaj nový od toho, kto ťa pozval.')
          : (err as CallError).message;
        render();
      }
    },
  },
  h('h2', {}, T('Tvoj účet')),
  h('p', {}, setup ? T('Účet je na tvojom serveri. Prvý účet ho aj spravuje.') : T('Kód pozvánky ti poslal ten, kto ťa pozval do Weftu.')),
  setup ? null : h('label', {}, T('Kód pozvánky'), h('input', { name: 'code', required: true, autocomplete: 'off', autocapitalize: 'none', spellcheck: false })),
  h('label', {}, T('Meno'), h('input', { name: 'user', autocomplete: 'username', required: true, autocapitalize: 'none', spellcheck: false })),
  h('label', {}, T('Heslo'), h('input', { name: 'password', type: 'password', autocomplete: 'new-password', required: true, minLength: 8 })),
  h('label', {}, T('Heslo znova'), h('input', { name: 'password2', type: 'password', autocomplete: 'new-password', required: true })),
  h('div', { class: 'err', role: 'alert', 'aria-atomic': 'true' }, S.error),
  h('button', { class: 'primary', type: 'submit', disabled: S.busy }, S.busy ? T('Vytváram účet…') : T('Vytvoriť účet')),
  h('button', { class: 'ghost', type: 'button', onclick: () => show('welcome') }, T('Späť')));
}

export function loginView() {
  const user = h('input', { name: 'user', autocomplete: 'username' });
  const pass = h('input', { name: 'password', type: 'password', autocomplete: 'current-password' });
  return h('form', {
    class: 'form',
    onsubmit: async (e: On<Event, HTMLFormElement>) => {
      e.preventDefault();
      if (S.busy) return;
      const form = e.currentTarget;
      const username = (form.elements as unknown as Fields).user.value.trim();
      const password = (form.elements as unknown as Fields).password.value;
      S.busy = true; S.error = ''; render();
      try {
        await matrixLogin(username, password);
        S.busy = false;
        boot();
      } catch (err) {
        S.busy = false;
        S.error = (err as CallError).status === 403 ? T('Meno alebo heslo nesedí.') : (err as CallError).message;
        render();
        if (form.isConnected) (form.elements as unknown as Fields).password.focus();
      }
    },
  },
  h('h2', {}, T('Prihlásenie')),
  h('label', {}, T('Meno'), user),
  h('label', {}, T('Heslo'), pass),
  // Keep the live region mounted before its text changes, including on repeated refusals.
  h('div', { class: 'err', role: 'alert', 'aria-atomic': 'true' }, S.error),
  h('button', { class: 'primary', type: 'submit', disabled: S.busy }, S.busy ? T('Prihlasujem…') : T('Prihlásiť')),
  // Back to the welcome screen: the language and „Mám pozvánku“ stay reachable from here.
  h('button', { class: 'ghost', type: 'button', onclick: () => { S.error = ''; sessionStorage.setItem('ep_welcome', '1'); show('welcome'); } }, T('Späť')));
}

export function connectView() {
  const step = S.connect?.step as LinkStep | undefined;
  if (step?.type === 'display_and_wait') {
    return h('div', { class: 'form' },
      h('h2', {}, T('Pripoj EduPage')),
      h('p', {}, step.instructions),
      S.error ? h('div', { class: 'err' }, S.error) : null,
      h('button', { class: 'ghost', onclick: () => { bridge('POST', `/login/cancel/${q(S.connect!.id)}`).catch(() => {}); S.connect = null; render(); } }, T('Zrušiť')));
  }
  const fields = step?.user_input?.fields || [];
  const inputs: [LinkField, HTMLInputElement][] = fields.map((f) => [f, h('input', {
    name: f.id,
    type: f.type === 'password' ? 'password' : 'text',
    autocomplete: f.type === 'password' ? 'current-password' : f.type === 'username' ? 'username' : 'off',
    required: !f.optional,
  }) as HTMLInputElement]);
  return h('form', {
    class: 'form',
    onsubmit: async (e: Event) => {
      e.preventDefault();
      S.busy = true; S.error = ''; render();
      try {
        await connectStep(Object.fromEntries(inputs.map(([f, el]) => [f.id, el.value])));
      } catch (err) {
        S.error = eduError(err as CallError) as string;
        // The Go bridge ends its login process on a refused step (bridgev2): the next try starts a new one.
        if ((err as CallError).errcode === 'SK.KARCHI.EXPIRED' || (err as CallError).errcode === 'M_NOT_FOUND' || (S.connect?.step as LinkStep | undefined)?.step_id?.startsWith('io.github.gooder24.edupage.')) S.connect = null;
      }
      S.busy = false;
      if (S.view === 'connect' && !S.connect) connectStep().then(render, () => render());
      render();
      waitConfirm();
    },
  },
  h('h2', {}, T('Pripoj EduPage')),
  h('p', {}, step?.instructions || T('Prihlás sa rovnako ako na edupage.org.')),
  inputs.map(([f, el]) => h('label', {}, f.name, el, f.description ? h('small', {}, f.description) : null)),
  S.error ? h('div', { class: 'err' }, S.error) : null,
  h('button', { class: 'primary', type: 'submit', disabled: S.busy || !step }, S.busy ? T('Prihlasujem…') : T('Pokračovať')));
}

export function show(view: string) {
  S.view = view as typeof S.view;
  S.error = view === 'login' ? S.error : '';
  if (view === 'connect' && !S.connect) connectStep().then(render, (err) => { S.error = eduError(err as CallError) as string; render(); });
  render();
  if (view === 'main') warmAvatars();
}

/** The open chat's message box takes the keys it was asked to (S.focusComposer), at S.caret. */
export function focusBox() {
  const box = document.querySelector<HTMLTextAreaElement>('#app .ccompose textarea, #app .compose textarea');
  if (!box) return;
  box.focus({ preventScroll: true });
  if (S.caret != null) box.setSelectionRange(S.caret, S.caret);
  S.focusComposer = false;
  S.caret = null;
}

/** The message at the top of the open chat's window, and how far below the top it is. */
function spotOf(chat: HTMLElement): ChatSpot | null {
  const top = chat.getBoundingClientRect().top;
  // They stand one under another: the first one in sight is found by halves.
  const rows = chat.querySelectorAll<HTMLElement>('[data-event]');
  let a = 0, b = rows.length;
  while (a < b) { const mid = (a + b) >> 1; if (rows[mid]!.getBoundingClientRect().bottom > top) b = mid; else a = mid + 1; }
  const first = rows[a];
  return first ? { id: first.dataset.event!, offset: first.getBoundingClientRect().top - top, drawFrom: rows[Math.max(0, a - 3)]!.dataset.event } : null; // not all that was scrolled through above it
}

/** Draws the open chat's older messages (from `drawFrom`) over those on the screen and nothing else, so it takes the
 *  same however many are drawn already. False when the whole chat is to be drawn: at its beginning, with something over
 *  it, or while it is still going to a place. What changed in the messages on the screen waits for the draw it asked for. */
export function drawOlder(r: Room): boolean {
  const chat = document.querySelector<HTMLElement>('#app > .shell > .workarea > .workspace-message [data-scroll=chat]'), start = chat?.firstElementChild;
  if (!chat || !start?.matches('.cstart:empty') || S.view !== 'main' || !chatShown() || S.shownThread !== S.selected || S.shownKey !== selKey()
    || spotWant || S.scrollNew || S.newFrom?.short || S.pickScroll || (S.focusEvent && S.focusScrolled !== S.focusEvent)
    || (!chat.hasAttribute('data-cut') && chat.scrollHeight - chat.scrollTop - chat.clientHeight <= 40)) return false;
  const t = timelineOf(r), from = chatFrom(t.holder, t.msgs), first = chat.querySelector<HTMLElement>('[data-event]');
  let at = from; // where the first one on the screen stands
  while (at < t.msgs.length && t.msgs[at]!.event_id !== first?.dataset.event) at++;
  if (!from || at === from || at + 1 >= chatTo(t.holder, t.msgs) || first!.parentNode !== chat) return false;
  // An older message may name the same time better („Zajtra o 17:00 tréning“): the offer under a newer one goes away.
  const offers = [...chat.querySelectorAll('.calsug')].map((x) => x.closest<HTMLElement>('[data-event]')!.dataset.event!);
  if (offers.length) { const now = calSuggestions(t, t.msgs, from); if (offers.some((id) => !now.has(id))) return false; }
  const spot = spotOf(chat), under: Node[] = [];
  for (let n = first!.nextSibling; n; n = n.nextSibling) under.push(n);
  setRenderEpoch(renderEpoch + 1);
  startDraw();
  let lines: Node[];
  // The first one on the screen anew too: there was a day's line over it, and maybe it goes on in somebody's run.
  try { lines = chatLines(r, t, from, at + 1, true).filter(Boolean) as Node[]; } finally { endDraw(); }
  patching = true;
  try { patchChildren(chat, [start, ...lines, ...under]); } finally { patching = false; }
  const kept = spot && chat.querySelector(`[data-event="${CSS.escape(spot.id)}"]`);
  if (kept) chat.scrollTop += kept.getBoundingClientRect().top - chat.getBoundingClientRect().top - spot.offset;
  railMark(chat);
  watchLinks(chat);
  watchReels(chat);
  return true;
}

/** True while render() swaps the DOM (hmInput reads it). */
export let patching = false;
export function render() {
  setRenderEpoch(renderEpoch + 1);
  if (!panelAlone) newsDrawn(chatAlone || homeAlone || mailyAlone || mailAlone);
  if (S.overlay?.kind !== 'search') setSearchRest(null); // rows not drawn yet belong to a closed search
  if (S.view === 'main') { warmChat(); warmSearch(); warmMap(); }
  // The gallery covers the whole window: what changes under it is drawn once it closes.
  if (S.overlay?.kind === 'gallery' && gal?.el.isConnected) { missedUnder(); return galDraw(); }
  // Another window took its place; Ctrl+J over it keeps it for Esc to come back to.
  const galUnder = (o: Overlay | null | undefined) => o?.kind === 'gallery' || o?.gallery;
  if (gal && !galUnder(S.overlay) && !galUnder(S.overlay?.back)) { gal.epoch++; setGal(null); }
  if (!gal && galUnder(S.overlay)) S.overlay = null;
  if (membersPop && (membersPop.room !== S.selected || S.overlay || S.panel || S.view !== 'main')) closeMembers();
  // Leaving the chat throws its unsent voice message away, as Messenger does.
  if (rec && rec.room !== S.selected) { rec.stop(); setRec(null); }
  leftEmptied(); // Ctrl+Z in the left chat's emptied box
  if (bubbleMemoRoom && bubbleMemoRoom !== S.selected) { bubbleMemo.clear(); setBubbleMemoRoom(null); } // the chat was left
  if (S.pick && S.pick.chat !== (S.selected ? selKey() : null)) S.pick = null; // the picked message stays in its chat
  if (S.mailUnsub && S.mailUnsub.phase !== 'going' && !unsubShown()) S.mailUnsub = null; // Zrušiť odber goes when it leaves the screen
  // An edit left unsaved in another chat is dropped; what was written before it comes back.
  if (S.editing && S.editing.room !== S.selected) {
    const { room, draft } = S.editing;
    S.editing = null;
    if (draft) setDraft(room, draft); else deleteDraft(room);
  }
  const root = document.getElementById('app')!;
  // The DOM is rebuilt: keep what is being typed and where each pane was scrolled.
  const active = document.activeElement as HTMLInputElement | null;
  const calendarFocus = active?.matches('.home-calendar');
  // A control in the calendar the redraw took away (an editor or detail closed, an event deleted): the keys go back to the calendar.
  const inCalendar = !calendarFocus && active?.closest('.home-calendar');
  const schoolFocus = active?.closest('.detail')
    ? (active.dataset.eduAction ? { action: active.dataset.eduAction } : active.matches('.back') ? { back: true } : null) : null;
  const typing = active?.dataset?.root ? { root: active.dataset.root, at: active.selectionStart, end: active.selectionEnd } : null;
  // Settings is drawn whole: its section tab or a control with data-focus keeps the keys through any render (a sync too).
  const setFocus = active?.closest('.setpane') && active.dataset.focus ? `.setpane [data-focus="${CSS.escape(active.dataset.focus)}"]`
    : active?.closest('.setnav') && active.dataset.tab ? `.setnav [data-tab="${CSS.escape(active.dataset.tab)}"]` : null;
  const same = S.shownThread === S.selected;
  const scroll: Record<string, number> = {};
  const left: Record<string, number> = {};
  for (const el of root.querySelectorAll<HTMLElement>('[data-scroll]')) { scroll[el.dataset.scroll!] = el.scrollTop; left[el.dataset.scroll!] = el.scrollLeft; }
  if (!same) delete scroll.detail;
  // The open chat sticks to its end, or keeps the message at its top where it was.
  let anchor: ChatSpot | null = null;
  const chat = root.querySelector<HTMLElement>('[data-scroll=chat]');
  // Opened on the "Nové správy" line, it holds there even a few pixels from the end, until Karchi reaches the end.
  const gap = chat ? chat.scrollHeight - chat.scrollTop - chat.clientHeight : 0;
  const cut = !!chat?.hasAttribute('data-cut'); // its end is not drawn yet (chatBelow): this is not it
  if (gap <= 1 && !cut) S.onLine = false;
  const spot = chat && (gap > 40 || cut || (S.onLine && gap > 1)) ? spotOf(chat) : null;
  if (same) anchor = spot;
  // Leaving a chat (or merging it) remembers where it was; another chat opens where it was left.
  const key = S.selected ? selKey() : null;
  if (chat && S.shownKey && (!same || S.shownKey !== key)) { if (spot) chatSpots.set(S.shownKey, spot); else chatSpots.delete(S.shownKey); }
  // A search hit not shown yet wins; one Karchi already saw does not hold the chat there any more.
  const hit = !!S.focusEvent && S.focusScrolled !== S.focusEvent;
  if (!same) drawAnew();
  if (!same && key) setSpotWant(!hit && chatSpots.has(key) ? { ...chatSpots.get(key)!, key, tries: 0 } : null);
  else if (same && S.shownKey !== key && spot) setSpotWant({ ...spot, key: key!, tries: 0 });
  S.shownThread = S.selected;
  S.shownKey = key as string;
  if (S.overlay?.kind !== 'image') setViewerVideo(null);
  let content: Child;
  if (S.view !== 'main') document.title = 'Weft'; // mainView names it, and a chat or the calendar drawn alone keeps the name
  if ((S.view as string) === 'welcome') content = welcomeView();
  else if ((S.view as string) === 'register') content = registerView();
  else if (S.view === 'login') content = loginView();
  else if (S.view === 'connect') content = connectView();
  else if (S.view === 'main') { startDraw(); try { content = mainView(); } finally { endDraw(); } }
  else if (S.waiting) content = h('div', { class: 'form' }, h('p', {}, S.waiting),
    h('button', { class: 'ghost', onclick: () => { setBootRun(bootRun + 1); S.waiting = null; clearSession(); show('login'); } }, T('Prihlásiť sa znova')));
  else content = h('div', { class: 'empty' }, T('Načítavam…'));
  const kids = [content].flat().filter(Boolean) as Node[];
  if (S.view !== 'main' && S.view !== 'login' && (S.view as string) !== 'register') kids.forEach(opaque);
  // A field taken away blurs and may fire its change inside this: hmInput keeps that half-typed text as it is.
  patching = true;
  try { patchChildren(root, kids); } finally { patching = false; }
  if (!sideRowH) setSideRowH(root.querySelector<HTMLElement>('.sidelist > .item')?.offsetHeight || 0);
  sideWatch(root);
  watchLinks(root);
  watchReels(root);
  if (gal && S.overlay?.kind === 'gallery') galDraw(); // re-attached: back where it was scrolled
  for (const el of root.querySelectorAll<HTMLElement>('[data-scroll]')) {
    if (scroll[el.dataset.scroll!] && el.dataset.scroll !== 'chat') el.scrollTop = scroll[el.dataset.scroll!]!;
    if (left[el.dataset.scroll!]) el.scrollLeft = left[el.dataset.scroll!]!;
  }
  // The narrow window's sideways strip brings a newly opened chat into view.
  const strip = root.querySelector<HTMLElement>('.sidelist');
  if (!same && strip && getComputedStyle(strip).flexDirection === 'row') {
    const sel = strip.querySelector<HTMLElement>('.item.sel');
    const box = strip.getBoundingClientRect();
    const at = sel?.getBoundingClientRect();
    if (at && at.left < box.left) strip.scrollLeft -= box.left - at.left + 8;
    else if (at && at.right > box.right) strip.scrollLeft += at.right - box.right + 8;
  }
  const chatNew = listAlone ? null : root.querySelector<HTMLElement>('[data-scroll=chat]');
  if (chatNew) {
    for (const el of root.querySelectorAll<HTMLTextAreaElement & ViewNode>('.ccompose textarea, .approve textarea')) if (el._sized !== el.value) autosize(el);
    const kept = anchor && chatNew.querySelector(`[data-event="${CSS.escape(anchor.id)}"]`);
    const mark = S.scrollNew && chatNew.querySelector('.cnew');
    // Just opened with unread messages: the first of them shows under the floating header; otherwise the end.
    const shown = S.rooms.get(S.selected!);
    if (spotWant && (spotWant.key !== S.shownKey || (S.focusEvent && S.focusScrolled !== S.focusEvent))) setSpotWant(null);
    const back = spotWant && chatNew.querySelector(`[data-event="${CSS.escape(spotWant.id)}"]`);
    if (spotWant && !back && (spotWant.tries >= 20 || !shown || !spotCanCome(shown))) setSpotWant(null); // it is gone
    if (back) {
      laidOut(chatNew, 1, back);
      chatNew.scrollTop += back.getBoundingClientRect().top - chatNew.getBoundingClientRect().top - spotWant!.offset;
      // Too little is drawn below it to bring it to its place: again with more.
      if (!chatNew.hasAttribute('data-cut') || back.getBoundingClientRect().top - chatNew.getBoundingClientRect().top - spotWant!.offset < 2) setSpotWant(null);
      S.scrollNew = false;
    } else if (spotWant) {
      // Not drawn yet: older messages come in until it is (a merged chat may still be loading its other chats).
      spotWant.tries++;
      chatNew.scrollTop = 0;
      (globalThis.requestIdleCallback || setTimeout)(() => { if (S.selected === shown!.id && spotWant) chatNearTop(shown!); }, { timeout: 300 });
    } else if (S.scrollNew) {
      setSpotWant(null);
      laidOut(chatNew, undefined, mark || undefined);
      const want = mark ? chatNew.scrollTop + mark.getBoundingClientRect().top - chatNew.getBoundingClientRect().top - parseFloat(getComputedStyle(chatNew).paddingTop) + 8 : chatNew.scrollHeight;
      chatNew.scrollTop = want;
      S.scrollNew = !!mark && chatNew.hasAttribute('data-cut') && chatNew.scrollTop < want - 2;
      S.onLine = !!mark;
    } else if (kept) chatNew.scrollTop += kept.getBoundingClientRect().top - chatNew.getBoundingClientRect().top - anchor!.offset;
    else if (anchor) chatNew.scrollTop = scroll.chat || 0;
    else { laidOut(chatNew); chatNew.scrollTop = chatNew.scrollHeight; }
    S.chatAway = null;
    chatAwayCheck(chatNew);
    chatKeepsEnd(chatNew);
    const focus = S.focusEvent && S.focusScrolled !== S.focusEvent && chatNew.querySelector(`[data-event="${CSS.escape(S.focusEvent)}"]`);
    if (focus) { laidOut(chatNew, undefined, focus); focus.scrollIntoView({ block: 'center' }); S.focusScrolled = S.focusEvent; }
    if (S.pickScroll) pickScroll(chatNew);
    railMark(chatNew);
    if (chatNew.hasAttribute('data-cut')) chatBelow();
    // Drawn messages too few to scroll up to the older ones: draw more of them.
    const open = S.rooms.get(S.selected!);
    const t = open && timelineOf(open);
    if (t && t.holder.drawFrom && chatNew.scrollTop < 300 && t.msgs[0]?.event_id !== t.holder.drawFrom) {
      (globalThis.requestIdleCallback || setTimeout)(() => { if (S.selected === open!.id) chatNearTop(open!); }, { timeout: 300 });
    }
  }
  // An EduPage message opened from search: its underlined words come into view once.
  const found = S.focusEvent && S.focusScrolled !== S.focusEvent && root.querySelector<HTMLElement>('.detail mark.found');
  if (found) { found.scrollIntoView({ block: 'center' }); S.focusScrolled = S.focusEvent; }
  // An open overlay takes the keyboard (its second field, `__overlay-…`, keeps it); otherwise the field that had it keeps it.
  const overlayRoot = S.overlay && (typing?.root?.startsWith('__overlay-') && root.querySelector(`[data-root="${CSS.escape(typing.root)}"]`) ? typing.root : '__overlay');
  const againSel = `[data-root="${CSS.escape(overlayRoot || typing?.root || '')}"]`;
  // The calendar's editor is in home and in its panel at once: the panel's, drawn later, is the one in sight.
  const again = !overlayRoot && typing?.root?.startsWith('__cal') ? [...root.querySelectorAll<HTMLInputElement>(againSel)].pop() : root.querySelector<HTMLInputElement>(againSel);
  if (again) {
    again.focus({ preventScroll: true });
    // The message box was asked for (a picked name, an edit): its caret now, not at some later render.
    const asked = S.focusComposer && again.matches(".ccompose textarea, .compose textarea");
    if (asked && S.caret != null) again.setSelectionRange(S.caret, S.caret);
    else if (typing?.root === again.dataset.root) try { again.setSelectionRange(typing!.at, typing!.end); } catch { /* not a text field */ }
    if (asked) { S.focusComposer = false; S.caret = null; }
  } else if (same && schoolFocus && !S.overlay && !S.panel) {
    const target = schoolFocus.back ? root.querySelector<HTMLElement>('.detail .back')
      : root.querySelector<HTMLElement>(`[data-edu-action="${CSS.escape(schoolFocus.action!)}"]`);
    target?.focus({ preventScroll: true });
  } else if (setFocus && !S.overlay) {
    root.querySelector<HTMLElement>(setFocus)?.focus({ preventScroll: true });
  } else if (S.focusComposer) focusBox();
  focusLate();
  if (calendarFocus && !S.panel && !S.overlay && !cal.edit && !cal.detail && !cal.search && !cal.tasks) root.querySelector<HTMLElement>('.home-calendar')?.focus({ preventScroll: true });
  else if (inCalendar && !S.panel && !S.overlay && (!document.activeElement || document.activeElement === document.body)) root.querySelector<HTMLElement>('.home-calendar')?.focus({ preventScroll: true });
  // The box Karchi typed in is gone, no longer has the keys (another chat, the network switch) or is under a panel or
  // overlay (Ctrl+, keeps its focus behind the veil): he stopped typing there.
  if (typingOut && ((document.activeElement as HTMLElement | null)?.dataset?.root !== typingOut.room || S.panel || S.overlay || S.offline)) typingStop();
  if (S.view === 'main') { if (!S.homeReady) { S.homeReady = true; cal.view = calDefault(); queueMicrotask(() => { loadCalendar(); probeAutomations(); helloIfWaiting(); if (S.surface === 'feed') feed.enter(); else feed.load(); }); } }
}

// A reload on the new release takes unsent work along (main/59-update-keeps.ts); an open native login window holds it.
export const updates = createUpdates({
  url: import.meta.url,
  blocked: updateBlocked,
  carry: carryUnsent,
  changed: (available) => { if (S.updateAvailable !== available) { S.updateAvailable = available; if (S.view === 'main') refresh(); } },
  // The new release's worker fetches it, mostly as a small difference from this one (sw.ts byDifference).
  prepare: async (id) => {
    const worker = await navigator.serviceWorker?.getRegistration();
    if (!worker) return;
    await worker.update();
    for (let i = 0; i < 100 && !(await caches.match('/', { cacheName: `weft-shell-${id}` })); i++) await new Promise((done) => setTimeout(done, 100));
  },
  reload: (id) => location.replace(`/releases/${id}/index.html${location.search}${location.hash}`),
});
updates.check();
window.addEventListener('online', () => updates.check());
window.addEventListener('focus', () => updates.check());
setInterval(async () => { await updates.check(); if (!document.hasFocus() && !S.offline && !updateWaits()) updates.apply().catch(() => {}); }, 60000);

boot();
