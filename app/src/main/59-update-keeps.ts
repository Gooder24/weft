import { T } from '../i18n.ts';
import type { EduNew, MailDraft, Pick, Room, StashFile, State } from '../types.ts';
import { fromStash, mailStashFiles, settleLost, S, boxFrom, boxStash, cal, eduUploading, hiddenHere, kvDo, loadDrafts, outbox, picked, rec, retries, roomTitle, voice, isMailKey, newHas, mailSending, saveNew } from './all.ts';
import type { Retry } from './all.ts';
// ------------------------------------------------------------------ what an update carries over
// „Aktualizovať Weft“ reloads the window on the new release. What is unsent goes along: drafts, picked files, the
// message being answered or edited, a mail being written. Right before the reload it is written down for this window
// alone (sessionStorage; files in the offline store, as only that holds them), and the new release takes it once at
// boot. Stashed things need nothing: they are the account's.

const KEY = 'ep_carry';
const MAX_AGE = 3600e3; // one an hour old belongs to a reload that never came: what was typed since is newer
type Carried = {
  user: string; at: number; files: string | null;
  drafts: [string, string][]; picks: [string, Pick[]][]; eduTo: [string, string][];
  replyTo: State['replyTo']; editing: State['editing'];
  /** The new messages being written, also a mail's failed sending; `mail`: the one mail an older release kept. */
  mails?: [string, MailDraft][]; eduNews?: Record<string, EduNew>; mail?: MailDraft | null; stashEdit: State['stashEdit'];
  boxFrom: [string, string][]; boxStash: [string, string[]][]; retries: [string, Omit<Retry, 'files'>][];
  /** Where the caret was in the open chat's box. */
  caret: number | null;
};

/** A message only this window knows: on its way, or „neodoslané“. Texts written to the outbox go after a reload. */
function onlyHere(): { r: Room; failed: boolean } | null {
  const queued = new Set(outbox().map((x) => x.txn));
  let failed: Room | null = null;
  for (const r of S.rooms.values()) {
    if (r.sending) return { r, failed: false };
    for (const [txn, ev] of r.pending) {
      if (queued.has(txn)) continue;
      if (!ev.failed) return { r, failed: false };
      failed ||= r;
    }
  }
  return failed && { r: failed, failed: true };
}

/** Why the window cannot reload now, as Karchi reads it; '' when it can and nothing is lost. */
export function updateBlocked(): string {
  if (rec) return T('Najprv pošli alebo zruš nahrávanú hlasovku, potom aktualizuj.');
  if (!voice.el.paused) return T('Hrá hlasovka. Zastav ju, potom aktualizuj.');
  if (cal.edit) return T('Najprv ulož alebo zavri rozpísanú udalosť v kalendári, potom aktualizuj.');
  if (S.overlay || S.panel) return T('Najprv zavri otvorené okno alebo prihlásenie, potom aktualizuj.');
  if (S.surface === 'feed') return T('Najprv zavri Feed, potom aktualizuj.');
  if (S.stashing || S.scheduling || mailSending() || eduUploading()) return T('Ešte sa niečo odosiela. Skús to o chvíľu.');
  const left = onlyHere();
  if (left?.failed) return T`V chate ${roomTitle(left.r)} je neodoslaná správa. Pošli ju znova alebo ju zahoď, potom aktualizuj.`;
  if (left) return T('Ešte sa niečo odosiela. Skús to o chvíľu.');
  return '';
}
/** Whether Karchi is in the middle of something here: an update that comes by itself waits for that (a click does not).
 *  Drafts of other chats and the stash never hold it. */
export const updateWaits = () => !!(S.editing || S.replyTo || S.stashEdit || S.attach.size || (isMailKey(S.selected) && newHas(S.selected)) || (S.selected && S.drafts.get(S.selected)?.trim()));

const sameFiles = (a: Map<string, File[]>, b: Map<string, File[]>) => a.size === b.size
  && [...a].every(([key, list]) => list.length === b.get(key)?.length && list.every((f, i) => f === b.get(key)![i]));

/** Set while the new release is loading: keeps a file picked in that moment too (takeFiles calls it). */
export let carryMore: (() => void) | null = null;

/** Keeps the unsent files and gives back what writes down the rest, for right before the reload (a note without one
 *  would bring old drafts back at a later reload). Throws when this browser has no room, and then nothing may reload. */
export async function carryUnsent() {
  const id = `carry:${Date.now()}`;
  let kept = new Map<string, File[]>();
  const keep = async () => {
    while (!sameFiles(kept, S.attach)) { // files added while the others were being written go too
      const now = new Map([...S.attach].map(([key, list]) => [key, [...list]]));
      await kvDo('readwrite', (st) => st.put([...now].map(([key, list]) => [key, list, list.map((f) => fromStash.get(f) || null)]), id));
      kept = now;
    }
  };
  await keep();
  const note = () => {
    const box = document.querySelector<HTMLTextAreaElement>('.ccompose textarea, .compose textarea'); // the button took the keys, its caret stays
    const it: Carried = {
      user: S.userId!, at: Date.now(), files: kept.size ? id : null,
      drafts: [...S.drafts], picks: [...picked], eduTo: [...S.eduTo],
      replyTo: S.replyTo, editing: S.editing, mails: [...S.mails].filter(([, m]) => !m.sent).map(([key, m]) => [key, { ...m, lost: mailStashFiles(key, m) }]), eduNews: S.eduNews, stashEdit: S.stashEdit,
      boxFrom: [...boxFrom], boxStash: [...boxStash],
      // A message that came back with its files keeps its transaction ids only for those very files.
      retries: [...retries()].filter(([key, { files }]) => files.length && sameFiles(new Map([[key, files]]), new Map([[key, S.attach.get(key) || []]])))
        .map(([key, { files: _, ...rest }]) => [key, rest]),
      caret: box?.value ? box.selectionStart : null,
    };
    sessionStorage.setItem(KEY, JSON.stringify(it));
  };
  return () => {
    note();
    carryMore = () => void keep().catch(() => {});
    // The page still takes keys until the new one answers: the last letters go along too.
    addEventListener('pagehide', () => { try { note(); } catch { /* the note above stays */ } }, { once: true });
  };
}

/** At boot, before anything is drawn: what the window before the update wrote down is back where it was, once. */
export async function resumeUnsent() {
  const raw = sessionStorage.getItem(KEY);
  if (!raw) {
    // Files of an update that never came back for them.
    kvDo('readwrite', (st) => st.delete(IDBKeyRange.bound('carry:', `carry:${Date.now() - 864e5}`))).catch(() => {});
    return;
  }
  sessionStorage.removeItem(KEY);
  let it: Carried;
  try { it = JSON.parse(raw); } catch { return; }
  const id = it.files;
  const forget = () => { if (id) kvDo('readwrite', (st) => st.delete(id)).catch(() => {}); };
  if (it.user !== S.userId || Date.now() - it.at > MAX_AGE) return forget();
  S.drafts = new Map(it.drafts);
  picked.clear();
  for (const [key, list] of it.picks) picked.set(key, list);
  S.eduTo = new Map(it.eduTo);
  S.replyTo = it.replyTo;
  S.editing = it.editing;
  S.stashEdit = it.stashEdit;
  if (it.eduNews) S.eduNews = it.eduNews;
  if (it.mails) S.mails = new Map(it.mails);
  if (it.mail) S.mails.set('mail:new', { ...it.mail, at: it.at, changed: true });
  saveNew();
  if (it.caret != null) { S.caret = it.caret; S.focusComposer = true; }
  const files = id ? await kvDo<[string, File[], (StashFile | null)[]?][] | undefined>('readonly', (st) => st.get(id)).catch(() => undefined) : [];
  // Without its files a stashed thing taken into the box stays in the stash too.
  if (!files) {
    setTimeout(() => alert(T('Prílohy sa po aktualizácii nepodarilo vrátiť do poľa, pridaj ich znova. Text ostal.')));
    return;
  }
  for (const [, list, from] of files) list.forEach((f, i) => { if (from?.[i]) fromStash.set(f, from[i]); });
  S.attach = new Map(files.map(([key, list]) => [key, list]));
  settleLost();
  saveNew();
  for (const [room, from] of it.boxFrom) boxFrom.set(room, from);
  for (const [room, ids] of it.boxStash) { boxStash.set(room, ids); for (const x of ids) hiddenHere.add(x); }
  for (const [key, was] of it.retries) retries().set(key, { ...was, files: S.attach.get(key) || [] });
  forget();
}

/** Who the session that ended here was, and the edit in hand: its text is no draft, so the kept drafts lack it. */
let left: { user: string; editing: State['editing']; text: string; picks?: Pick[] } | null = null;
/** The session ended (call it before the drafts go): what is unsent waits in this window for the same person. */
export function unsentLeftBy(user: string | null) {
  const room = S.editing?.room ?? '';
  if (user) left = { user, editing: S.editing, text: S.drafts.get(room) || '', picks: picked.get(room) };
}
/** Someone signs in here: their own drafts, and what is unsent in this window only when they left it. */
export function unsentFor(user: string) {
  const was = left?.user === user ? left : null;
  if (left && !was) dropUnsent();
  left = null;
  loadDrafts(user);
  S.editing = was?.editing ?? null;
  if (!S.editing) return;
  S.drafts.set(S.editing.room, was!.text);
  if (was!.picks) picked.set(S.editing.room, was!.picks); else picked.delete(S.editing.room);
}
/** Forgets what is unsent in this window besides the drafts, which each account has of its own. */
export function dropUnsent() {
  left = null;
  S.mails.clear();
  S.eduNews = {};
  S.replyTo = S.editing = S.stashEdit = S.caret = null;
  for (const it of [S.attach, S.eduTo, boxFrom, boxStash, hiddenHere]) it.clear();
}
