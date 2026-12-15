import type { CallError, Content, Ev, Login, Obj, Thread } from '../types.ts';
import { T } from '../i18n.ts';
import { EDU_FILES, EDU_REPLIES, OPENED, PREFS, REPLY_TO_KEY, S, SEEN, boxNow, bridge, call, deleteDraft, eduUpload, feed, feedFromLocation, groupOf, isUnread, keepRetry, mergeData, mergeKey, noteOpened, prefs, putAccount, q, refreshLogins, render, retryOf, saveSession, selectedFromHash, setDraft, show, txnId, viaRoom, workspaceUrl, chatFind } from './all.ts';
// ------------------------------------------------------------------ actions
/** The sign-in steps of the EduPage bridge: its step id, instructions and the fields Karchi types. */
type EduStep = { step_id?: string; type?: string; login_id?: string; instructions?: string; user_input?: { fields?: { id: string; [k: string]: unknown }[]; [k: string]: unknown }; [k: string]: unknown };
/** A registration refused with its flows (401 with the stages still to do). */
type RegisterError = Error & { status?: number; details: { flows?: { stages?: string[] }[]; completed?: string[]; session?: string } };

export const echoOf = (txn: string) => [...S.events.values()].find((e) => e.unsigned?.transaction_id === txn);

/** An EduPage reply as the bridge takes it, now or from the send-later service: without text EduPage still gets the
 *  files (the message then says what they are), and a thread that asks gets the „Len autor / Všetkým“ choice. */
export function eduReplyContent(rootId: string, text: string, files: File[]) {
  const content: Content = { msgtype: 'm.text', body: text || files.map((f) => f.name).join(', '), 'm.relates_to': { 'm.in_reply_to': { event_id: rootId } } };
  if (S.account[EDU_REPLIES]?.[rootId] === 'all') content[REPLY_TO_KEY] = S.eduTo.get(rootId) === 'all' ? 'all' : 'one';
  return content;
}
export async function sendReply(rootId: string) {
  const text = (S.drafts.get(rootId) || '').trim();
  const files = S.attach.get(rootId) || [];
  if (!text && !files.length) return;
  const content = eduReplyContent(rootId, text, files);
  const box = boxNow(rootId); // the box as this reply left it: only that is emptied by its copy
  S.eduTo.delete(rootId); // everyone is chosen again for each reply, never carried over to the next one
  const sig = JSON.stringify(content);
  const again = retryOf(rootId, sig, files);
  const txn = again?.txns[0] || txnId();
  S.pending.set(txn, { event_id: txn, pending: true, sender: S.userId, origin_server_ts: Date.now(), content: { ...content, [EDU_FILES]: files.map((f) => ({ name: f.name })) } } as unknown as Ev);
  deleteDraft(rootId);
  S.attach.delete(rootId);
  render();
  try {
    if (files.length) content[EDU_FILES] = again?.uploaded || await eduUpload(files);
    await call('PUT', `/rooms/${q(S.roomId as string)}/send/m.room.message/${txn}`, content);
  } catch {
    if (!S.pending.has(txn) || echoOf(txn)) return render(); // its echo came: the server has it, only the answer was lost
    S.pending.delete(txn);
    // The reply comes back into the box with its files and choice, unless a new one was started meanwhile.
    const fresh = !(S.drafts.get(rootId) || '').trim() && !(S.attach.get(rootId) || []).length;
    if (fresh) {
      setDraft(rootId, text);
      if (files.length) S.attach.set(rootId, files);
      if (content[REPLY_TO_KEY] === 'all') S.eduTo.set(rootId, 'all');
      keepRetry(rootId, { sig, box, files, txns: [txn], uploaded: content[EDU_FILES] });
    }
    alert(fresh ? T('Odpoveď sa neodoslala. Skús to znova.') : T`Odpoveď sa neodoslala: ${text || files.map((f) => f.name).join(', ')}`);
    render();
  }
}

/** Online before the first sync, from the kept copy, which may be old: nothing is marked read or seen until sync has
 *  drawn the chat again (offline the marks wait for the connection as before). */
export const preview = () => !!S.fromSnapshot && !S.offline;
document.addEventListener('visibilitychange', () => S.view === 'main' && render());

export let seenTimer: ReturnType<typeof setTimeout> | undefined;
export function saveSeen(next: Obj) {
  S.account[SEEN] = next;
  clearTimeout(seenTimer);
  seenTimer = setTimeout(() => putAccount(SEEN, S.account[SEEN]).catch(() => {}), 400);
}

let openedTimer: ReturnType<typeof setTimeout> | undefined;
/** An EduPage thread Karchi really opened (not one marked read from the list): the bridge then confirms reading its
 *  important message on EduPage, as edupage.org's viewer does when it opens one. */
function markOpened(t: Thread) {
  const opened = (S.account[OPENED] || {}) as Record<string, number>;
  if (opened[t.id] || !t.id.startsWith('$')) return;
  // The bridge reads it every poll (5 min), so a month of openings is plenty; older ones go to keep the event small.
  const since = Date.now() - 30 * 864e5;
  S.account[OPENED] = { ...Object.fromEntries(Object.entries(opened).filter(([, at]) => at > since)), [t.id]: Date.now() };
  clearTimeout(openedTimer);
  openedTimer = setTimeout(() => putAccount(OPENED, S.account[OPENED]).catch(() => {}), 400);
}

export function markSeen(t: Thread | undefined) {
  if (!t || document.visibilityState !== 'visible') return;
  markOpened(t);
  if (isUnread(t)) saveSeen({ ...S.account[SEEN], [t.id]: t.last });
}

export function select(id: string | null) {
  // A merged chat opens on the chat it writes to; when one of its chats is open already, that one stays.
  if (id?.startsWith('merge:')) {
    const g = (mergeData().groups || []).find((x) => mergeKey(x) === id);
    id = g && (groupOf(S.selected) === g ? S.selected : viaRoom(g)?.id) || null;
  }
  if (S.surface === 'feed') feed.leave();
  S.surface = 'calendar';
  if (S.selected === id) { history.replaceState(null, '', workspaceUrl()); render(); focusOpened(); return; }
  noteOpened(S.selected); // a chat opened from the page's link was never noted
  const was = S.selected;
  S.selected = id;
  noteOpened(id);
  S.replyTo = null;
  S.focusEvent = null;
  S.findQuery = '';
  chatFind.room = null; // Ctrl+F belongs to the chat it was opened in
  S.eduNote = null;
  // Closing (Esc) is a step of its own like Ctrl+D's, so Alt+← opens the chat again.
  if (id) history.pushState({ thread: id }, '', workspaceUrl(id, false));
  else if (was) history.pushState({ closed: true }, '', workspaceUrl(null, false));
  else history.replaceState(null, '', workspaceUrl(null, false));
  render();
  focusOpened();
}

// The chat whose box takes the keys once drawn; a page loaded on a chat waits for it too.
let openFocus: string | null = S.selected;
/** After each render: the chat opened before its box was drawn gets the keys now, unless Karchi went elsewhere
 * (another chat, a field of his own) meanwhile. */
export function focusLate() {
  if (!openFocus) return;
  if (openFocus !== S.selected) { openFocus = null; return; }
  const at = document.activeElement;
  if (at && at !== document.body && at.matches('input, textarea, select, [contenteditable]')) { openFocus = null; return; }
  if (document.querySelector('.ccompose textarea, .compose textarea, .detail .eduactions a')) focusOpened();
}

/** A chat or thread just opened: the keys go into its message box, so Karchi starts typing at once (Karchi,
 * 2026-12-06). A school notice's form link takes them instead; an overlay or panel keeps them; a touch screen does
 * not pop its keyboard up; a chat without a box (archive, connector) leaves them where they were. */
export function focusOpened() {
  openFocus = null;
  if (!S.selected || S.overlay || S.panel) return;
  const form = document.querySelector<HTMLElement>('.detail .eduactions a');
  if (form) return form.focus();
  if (!matchMedia('(pointer: fine)').matches) return;
  const box = document.querySelector<HTMLTextAreaElement>('.ccompose textarea, .compose textarea');
  // Not drawn yet (a chat just made, the page loaded on a chat): the render that draws its box gives it the keys.
  if (!box) { openFocus = S.selected; return; }
  if (box === document.activeElement) return;
  box.focus({ preventScroll: true });
  box.setSelectionRange(box.value.length, box.value.length); // a kept draft goes on where it ended
}

/** Close the conversation and give its space back to the calendar. */
export function closeThread() {
  if (S.surface === 'feed') { feed.leave(); S.surface = 'calendar'; }
  noteOpened(S.selected);
  // Closing is a step of its own, so Alt+← (and the browser's back) opens the chat just closed.
  if (S.selected) history.pushState({ closed: true }, '', workspaceUrl(null, false));
  else history.replaceState(null, '', workspaceUrl(null, false));
  S.selected = null;
  render();
}
window.addEventListener('popstate', () => {
  noteOpened(S.selected);
  if (S.surface === 'feed' && !feedFromLocation()) feed.leave();
  S.surface = feedFromLocation() ? 'feed' : 'calendar';
  S.selected = selectedFromHash();
  if (S.surface === 'feed') feed.enter();
  if (S.selected !== S.shownThread) { S.focusEvent = null; chatFind.room = null; } // a search hit belongs to the chat it opened
  noteOpened(S.selected);
  const was = S.shownThread;
  render();
  if (S.selected !== was) focusOpened(); // Alt+← → opened another chat
});

export async function setPref(key: string, value: unknown) {
  const next = { ...prefs(), [key]: value };
  S.account[PREFS] = next;
  render();
  await putAccount(PREFS, next).catch(() => alert(T('Nastavenie sa neuložilo.')));
}

// A new account: Matrix registration with a token (m.login.registration_token), the one install.sh made for a new
// server or an invitation code someone typed in.
export async function matrixRegister(username: string, password: string, code: string) {
  const body = { username, password, initial_device_display_name: 'Weft' };
  let auth: Obj | undefined;
  for (let round = 0; round < 4; round++) {
    try {
      const data = await call('POST', '/register', auth ? { ...body, auth } : body);
      saveSession(data.access_token as string, data.user_id as string);
      return;
    } catch (err) {
      const flow = (err as RegisterError).status === 401 && (err as RegisterError).details.flows?.[0]?.stages;
      if (!flow) throw err;
      const next = flow.find((stage) => !((err as RegisterError).details.completed || []).includes(stage));
      // The server asks for the same stage again: it refused what was sent (a token that does not hold any more).
      if (auth?.type === next) throw Object.assign(new Error(T('Server účet nevytvoril.')), { errcode: 'WEFT_REFUSED', status: 401 });
      if (next === 'm.login.registration_token') auth = { type: next, token: code, session: (err as RegisterError).details.session };
      else if (next === 'm.login.dummy') auth = { type: next, session: (err as RegisterError).details.session };
      else throw err;
    }
  }
  throw new Error(T('Server účet nevytvoril.'));
}

export async function matrixLogin(user: string, password: string) {
  const data = await call('POST', '/login', {
    type: 'm.login.password',
    identifier: { type: 'm.id.user', user },
    password,
    initial_device_display_name: 'EduPage web',
  });
  saveSession(data.access_token as string, data.user_id as string);
}

// The Go bridge words its sign-in in English: Weft says it in its own language, by the step's and field's ids.
export const EDU_FIELDS: Record<string, { name: string; description?: string }> = {
  username: { name: T('Meno alebo e-mail') },
  password: { name: T('Heslo') },
  school: { name: T('Škola'), description: T('Nepovinné. Keď máš účet na viacerých školách, napíš začiatok adresy školy, napríklad mojaskola z mojaskola.edupage.org.') },
  code: { name: T('Kód z mailu') },
};
export function eduStep(step: EduStep) {
  if (!step?.step_id?.startsWith('io.github.gooder24.edupage.')) return step; // the Python bridge's own Slovak
  const kind = step.step_id.split('.').pop();
  const where = /\b(?:on|to) (.+?)\.(?: |$)/.exec(step.instructions || '')?.[1];
  const instructions = kind === 'credentials' ? T('Prihlás sa rovnako ako na edupage.org.')
    : kind === 'confirm' ? (where ? T`EduPage chce potvrdiť prihlásenie. Potvrď ho v aplikácii EduPage (${where}).` : T('EduPage chce potvrdiť prihlásenie. Otvor aplikáciu EduPage v telefóne a potvrď ho.'))
    : kind === 'code' ? (where ? T`EduPage poslal kód na ${where}. Platí 5 minút.` : T('EduPage poslal kód mailom. Platí 5 minút.'))
    : step.instructions;
  const fields = step.user_input?.fields?.map((f) => ({ ...f, ...EDU_FIELDS[f.id] }));
  return { ...step, instructions, ...(fields ? { user_input: { ...step.user_input, fields } } : {}) };
}
export const EDU_ERRORS: Record<string, string> = {
  'IO.GITHUB.GOODER24.EDUPAGE.BAD_CREDENTIALS': T('EduPage neprijal meno alebo heslo.'),
  'IO.GITHUB.GOODER24.EDUPAGE.CAPTCHA': T('EduPage chce overenie (captcha). Prihlás sa raz na edupage.org v prehliadači a skús to znova.'),
  'IO.GITHUB.GOODER24.EDUPAGE.SECOND_FACTOR': T('EduPage neprijal potvrdenie ani kód. Začni prihlásenie znova.'),
  'IO.GITHUB.GOODER24.EDUPAGE.RETRY_LATER': T('EduPage žiada chvíľu počkať, kým pošle ďalší kód.'),
  'IO.GITHUB.GOODER24.EDUPAGE.UNREACHABLE': T('EduPage neodpovedá. Skús to o chvíľu.'),
  M_NOT_FOUND: T('Prihlásenie vypršalo. Začni znova.'),
};
export const eduError = (err: (CallError & { errcode?: string }) | undefined) => EDU_ERRORS[err?.errcode as string] || (/^Fill in the username/.test(err?.message || '') ? T('Vyplň meno a heslo.') : err?.message);
/** The EduPage login's state as Weft says it (the Go bridge's state codes; the Python bridge's message is Slovak). */
export const EDU_STATES: Record<string, string> = {
  'edupage-needs-login': T('EduPage už neprijíma uložené prihlásenie, prihlás sa znova'),
  'edupage-unreachable': T('EduPage neodpovedá'),
  'homeserver-unreachable': T('server neodpovedá, EduPage sa načíta, keď odpovie'),
};
export const eduState = (login: Login | null | undefined) => EDU_STATES[login?.state?.error as string] || (login?.state?.message as string | undefined) || '';

export async function connectStep(fields?: Obj) {
  const c = S.connect;
  if (!c) {
    const step = eduStep(await bridge('POST', '/login/start/password'));
    S.connect = { id: step.login_id as string, step };
    return;
  }
  const { step } = c;
  const next = step.type === 'user_input'
    ? await bridge('POST', `/login/step/${q(c.id)}/${q(step.step_id as string)}/user_input`, fields)
    : await bridge('POST', `/login/step/${q(c.id)}/${q(step.step_id as string)}/display_and_wait`);
  if (next.type === 'complete') {
    S.connect = null;
    await refreshLogins();
    show('main');
    return;
  }
  S.connect = { id: c.id, step: eduStep(next) };
}

export async function waitConfirm() {
  while (S.connect?.step.type === 'display_and_wait' && S.view === 'connect') {
    try {
      await connectStep();
    } catch (err) {
      S.connect = null;
      S.error = eduError(err as CallError) as string;
    }
    render();
  }
}

export async function edupageLogout() {
  const login = S.logins[0];
  if (!login || !confirm(T('Odhlásiť EduPage? Správy ostanú, nové prestanú chodiť.'))) return;
  await bridge('POST', `/logout/${q(login.id)}`).catch(() => undefined);
  await refreshLogins();
  show(S.logins.length ? 'main' : 'connect');
}
