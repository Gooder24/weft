import { T } from '../i18n.ts';
import { readSnapshot } from '../kept-copy.ts';
import type { CallError, Login } from '../types.ts';
import { phoneIn, phoneOffer, phoneStay, roomModel, renderSoon, msTasksForget, msForget, S, SETUP_KEY, avatarsReady, bridge, cal, calDefault, call, codesLoop, dropUnsent, feed, forgetCodes, forgetSnapshot, goOffline, hydrate, isNetErr, keepAbsent, keptArchive, loadDrafts, notOffered, outbox, persistDrafts, readJson, refreshLinks, render, resetRoom, resumeFrom, resumeUnsent, show, stopRing, syncLoop, takeAbsent, unsentFor, unsentLeftBy, keepWorkerEnd, afterEvents } from './all.ts';
// ------------------------------------------------------------------ boot

export let bootRun = 0;
export async function boot() {
  if (!S.token) {
    // The old client on this origin was already logged in; take over its session once.
    const token = localStorage.getItem('cinny_access_token');
    const user = localStorage.getItem('cinny_user_id');
    if (token && user) saveSession(token, user);
  }
  // Not signed in: the welcome with the language first, unless this device already chose one and has no new server to set up.
  // A device that chose „Mám už účet“ before opens on the login form; a language picked on the welcome screen keeps it.
  if (!S.token) {
    show(localStorage.getItem('ep_lang') && !localStorage.getItem(SETUP_KEY) && !sessionStorage.getItem('ep_welcome') ? 'login' : 'welcome');
    return void phoneOffer(); // Karchi's phone goes in without a password
  }
  const run = ++bootRun; // "Prihlásiť sa znova" and a later boot() end this one
  await resumeUnsent();
  if (run !== bootRun) return;
  // The kept profile pictures come with the copy, so its first frame has them (both ways it is drawn, below).
  const kept = Promise.all([readSnapshot(), avatarsReady()]).then(([snap]) => snap);
  // The inbox opens from the copy kept on this computer while asus answers; the first sync replaces it.
  const keptUser = S.userId;
  takeAbsent();
  const shown = kept.then(async (snap) => {
    if (run !== bootRun || S.homeSynced || S.fromSnapshot || !keptUser || snap?.user !== keptUser || S.userId !== keptUser) return;
    hydrate(snap);
    // every chat's messages are put together a few chats at a time, so the first draw finds them ready
    let from = performance.now();
    for (const r of [...S.rooms.values()]) {
      if (performance.now() - from > 8) { await new Promise<void>((done) => afterEvents(done)); from = performance.now(); }
      if (run !== bootRun || S.view === 'main' || S.userId !== keptUser) return; // drawn meanwhile (asus answered, or it is away), or signed out
      roomModel(r);
    }
    cal.view = calDefault();
    show('main');
  });
  const old = () => keptArchive(run); // its worker takes a weak laptop's second core: not while the inbox is on its way
  shown.then(old, old);
  for (let tries = 0; ; tries++) {
    try {
      // The first answer gets 4 s; after that Weft waits as long as asus needs.
      const me = (await call<{ user_id: string }>('GET', '/account/whoami', undefined, undefined, AbortSignal.timeout(tries ? 30000 : 4000))).user_id;
      if (run !== bootRun) return;
      // The kept copy was someone else's (never, unless the session changed under it): start over without it.
      if (S.fromSnapshot && S.userId !== me) { saveSession(S.token!, me); await forgetSnapshot(); return location.reload(); }
      if (S.userId !== me) { dropUnsent(); loadDrafts(me); S.editing = null; S.userId = me; S.edupage = undefined; takeAbsent(); }
      break;
    } catch (err) {
      if (run !== bootRun) return;
      if ((err as CallError).status === 401) {
        clearSession();
        return show('login');
      }
      // No network or asus asleep: Weft opens from the copy kept on this computer and catches up later.
      const snap = await kept;
      if (run !== bootRun) return;
      if (isNetErr(err) && snap?.user === S.userId) {
        if (!S.fromSnapshot) hydrate(snap);
        S.bootedOffline = true;
        goOffline(snap.at);
        cal.view = calDefault();
        show('main');
        syncLoop();
        codesLoop(); // waits while offline
        return;
      }
      // No copy yet (the first start, or the copy was never written): keep asking, never the login form.
      S.waiting = T('Čakám na asus… Weft sa otvorí sám, keď odpovie.');
      render();
      await new Promise((r) => setTimeout(r, Math.min(15000, 1000 * 2 ** tries)));
      if (run !== bootRun) return;
    }
  }
  await refreshLogins();
  // With a copy the inbox comes with its chats, never empty before them; sync goes on from it, and replaces a bad one.
  await shown.catch((err) => console.error(err));
  if (run !== bootRun) return;
  S.waiting = null;
  // Shown from the kept copy already, the window stays: a bridge that did not answer is no reason to leave it.
  if (!(S.fromSnapshot && S.view === 'main')) show(S.logins.length || S.edupage === false ? 'main' : 'connect');
  refreshLinks().then(renderSoon); // chat accounts' states, for the disconnected bar
  syncLoop();
  codesLoop();
}

export function saveSession(token: string, user: string) {
  if (S.userId !== user) unsentFor(user);
  S.token = token;
  S.userId = user;
  localStorage.setItem('ep_token', token);
  localStorage.setItem('ep_user', user);
  phoneIn();
}

export function clearSession() {
  persistDrafts();
  unsentLeftBy(S.userId);
  S.drafts.clear();
  S.editing = null;
  S.userId = null;
  feed.clear();
  S.homeReady = S.homeSynced = false;
  S.rooms.clear(); // also what a kept copy showed before asus said the session had ended
  for (const it of S.forwards || []) clearTimeout(it.gone as ReturnType<typeof setTimeout>);
  S.forwards = [];
  keepWorkerEnd(); S.archiveAt = 0;
  S.fromSnapshot = false; resetRoom(); resumeFrom(null, 0); // the next sign-in has nothing of the copy: all of it comes
  cal.doc = null; cal.loaded = false; msForget(); msTasksForget();
  cal.absent = false; S.feedAbsent = S.feedGone = false; S.automationsAbsent = false; S.edupage = undefined; S.linksAbsent.clear();
  forgetCodes();
  stopRing();
  S.token = null;
  localStorage.removeItem('ep_token');
  localStorage.removeItem('ep_user');
  localStorage.removeItem('cinny_access_token');
  localStorage.removeItem('ep_opened');
  localStorage.removeItem('ep_outbox');
  localStorage.removeItem('ep_account_out');
  forgetSnapshot();
}

/** Settings → Účty → „Odhlásiť sa z Weftu“: ends this device's session on the server (its token stops working) and
 *  forgets on this device what was the account's: the kept copy of the inbox, drafts and every per-user setting.
 *  The account's data on the server (stash, calendar, chats) stays for the next sign-in. */
export async function signOutWeft() {
  const unsent = outbox().length;
  if (!confirm(unsent ? (unsent === 1 ? T('Odhlásiť sa z Weftu na tomto zariadení? 1 neodoslaná správa sa zahodí a koncepty v tomto prehliadači sa zmažú.') : unsent < 5 ? T`Odhlásiť sa z Weftu na tomto zariadení? ${unsent} neodoslané správy sa zahodia a koncepty v tomto prehliadači sa zmažú.` : T`Odhlásiť sa z Weftu na tomto zariadení? ${unsent} neodoslaných správ sa zahodí a koncepty v tomto prehliadači sa zmažú.`) : T('Odhlásiť sa z Weftu na tomto zariadení? Koncepty v tomto prehliadači sa zmažú.'))) return;
  const user = S.userId;
  await call('POST', '/logout', {}).catch(() => {}); // an expired or unreachable session ends here anyway
  bootRun++;
  clearSession();
  if (user) for (const key of Object.keys(localStorage)) if (key.endsWith(`:${user}`)) localStorage.removeItem(key);
  dropUnsent();
  phoneStay();
  show('login');
}

/** Chats in the order they were last opened, newest first; Ctrl+K lists them so Enter goes back to the previous one. */
export function opened(): string[] {
  return readJson<string[]>('ep_opened', []);
}

export function noteOpened(id: string | null | undefined) {
  if (id) localStorage.setItem('ep_opened', JSON.stringify([id, ...opened().filter((k) => k !== id)].slice(0, 30)));
}

export async function refreshLogins() {
  const token = S.token; // an answer for a session that has since ended changes nothing
  // A server without the EduPage bridge (a new install) or one kept for its owner: then EduPage is simply not offered.
  const logins = await bridge<{ logins?: Login[] }>('GET', '/whoami').then((r) => { S.edupage = true; return r.logins || []; }, (err: CallError) => { if (notOffered(err.status)) S.edupage = false; return []; });
  keepAbsent();
  if (S.token === token) S.logins = logins;
}


export const setBootRun = (v: typeof bootRun) => (bootRun = v);
