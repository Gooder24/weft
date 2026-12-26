import { T } from '../i18n.ts';
import type { StashItem } from '../stash.ts';
import type { Entry, MailDraft, Overlay } from '../types.ts';
import { icon } from '../icons.ts';
import { backPreview, bringFiles, EDU_NEW, MAIL, S, boxStash, ctxItem, ctxMenu, deleteDraft, doneBoxStash, eduNew, eduOf, eduToLabel, entryOf, fileContent, hiddenApps, hiddenHere, imageSize, mailApp, newStashId, openStashAsk, render, saveNew, select, selectAfter, setChatState, setDraft, stashDo, stashFor, stashMemo, stashNow, stashedFiles, takeMailDraft, wakeWith, h, avatar, EDU_GROUPS } from './all.ts';
// ------------------------------------------------------------------ new messages begun and left
// A new EduPage message or mail has no chat yet, but its draft is kept like any chat's (Karchi, 2026-12-17: „nefunguje to
// tým istým štýlom ako ostatné drafty“): each has a key of its own (`edu:new~…`, `mail:new~…`; S.selected while it is
// open), so a second one never takes the first one's place, its row with „Koncept:“ stands in the inbox until it is sent
// or thrown away, a reload keeps it, and Ctrl+S puts it into „Odložené“ until a time, as with a chat.

type Key = string | null | undefined;
/** A stashed new message: room „edu:new“ with `edu` (whom and how), or „mail:new“ with `mail`. */
export type NewStash = Parameters<typeof takeMailDraft>[0] & StashItem & { remind?: number; by?: string; edu?: unknown };

export const isEduNew = <K extends Key>(key: K): key is K & `edu:new${string}` => !!key && (key === EDU_NEW || key.startsWith(`${EDU_NEW}~`));
export const isMailKey = <K extends Key>(key: K): key is K & `mail:new${string}` => !!key && (key === MAIL || key.startsWith(`${MAIL}~`));
export const isNew = <K extends Key>(key: K): key is K & `${'edu' | 'mail'}:new${string}` => isEduNew(key) || isMailKey(key);
/** A key for one more new message (`base`: EDU_NEW or MAIL). */
export const newKey = (base: string) => `${base}~${newStashId()}`;

/** Whether Karchi wrote something into it: a form only opened, or filled by Weft itself, is no draft. */
export function newHas(key: Key): boolean {
  if (isEduNew(key)) return !!S.drafts.get(key)?.trim() || !!S.attach.get(key)?.length;
  const m = key ? S.mails.get(key) : null;
  return !!m && !m.sent && !!m.changed && (!!m.stash || !!S.attach.get(key!)?.length || [m.to, m.cc, m.subject, m.text].some((x) => x?.trim()));
}
/** Whether it can be put off: a draft, or a mail opened from „Odložené“ with nothing changed in it yet. */
export const newCanWait = (key: Key) => {
  const m = key ? S.mails.get(key) : null;
  return m ? !m.sending && !m.sent && (!!m.stash || newHas(key)) : newHas(key);
};
/** Whom it goes to, as its row and the „Odložiť“ list name it. */
export const newTitle = (key: string): string => {
  if (key.startsWith('stash:')) { const st = stashedBy(key); return st ? stashedTitle(st) : ''; }
  return isEduNew(key) ? eduToLabel(eduNew(key).to) || T('Nová správa') : S.mails.get(key)?.to?.trim() || T('Nový mail');
};
const dueStash = () => [...stashFor([MAIL]), ...stashFor([EDU_NEW])].filter((it) => it.remind && it.remind <= Date.now()) as NewStash[];
/** The stashed new messages „Odložené“ shows: not the ones whose time came, nor one being changed in the mail form. */
export const stashedNew = () => [...stashFor([MAIL]), ...stashFor([EDU_NEW])].filter((it) => !(it.remind && it.remind <= Date.now()) && !mailHolds(it.id)) as NewStash[];
/** Whether a stashed mail is open in a form and changed there: it shows as that form's draft, not in „Odložené“ too.
 *  Nor while it is being put off again: its old row would open a form about to close. */
export const mailHolds = (id: string) => S.mails.size > 0 && [...S.mails].some(([key, m]) => m.stash === id && (m.changed || S.stashing === key) && !m.sent);
export const stashedTitle = (it: NewStash) => (it.room === EDU_NEW ? eduToLabel(eduOf(it.edu).to) || T('Nová správa') : it.mail?.to || T('Koncept mailu'));

/** The text of a new message's draft, as its row shows it. */
export function newText(key: string) {
  if (isEduNew(key)) return S.drafts.get(key) || '';
  const m = S.mails.get(key);
  if (m) return [m.subject, m.text].map((x) => x?.trim()).filter(Boolean).join(' · ');
  const it = stashedBy(key);
  return it ? [it.mail?.subject, it.body].map((x) => x?.trim()).filter(Boolean).join(' · ') : '';
}
const stashedBy = (key: string) => (key.startsWith('stash:') ? (stashNow().items || []).find((it) => `stash:${it.id}` === key) as NewStash | undefined : undefined);

/** Where a new message's sending stands, as its row says it. */
export const newMark = (key: string) => { const m = S.mails.get(key); return m?.sending ? 'sending' : m?.failed ? 'failed' : ''; };
export function newPreview(key: string) {
  const mark = newMark(key);
  const files = S.attach.get(key) || [];
  const text = newText(key).trim().replace(/\s+/g, ' ') || [...(S.mails.get(key)?.lost || []), ...files].map((f) => f.name).join(', ');
  if (key.startsWith('stash:')) return backPreview(text); // back from „Odložené“
  return [mark === 'failed' ? h('em', { class: 'failmark' }, T('Neodoslané: ')) : mark ? `${T('Odosielam…')} ` : h('em', { class: 'draftmark' }, T('Koncept: ')), text];
}
/** Its picture: the person it goes to, several as a group, a mail without a name as a mail. */
export function newAvatar(key: string, title: string) {
  const st = isEduNew(key) ? null : stashedBy(key);
  const edu = isEduNew(key) ? S.eduNews[key] : st?.room === EDU_NEW ? eduOf(st.edu) : null;
  if (edu ? edu.to.length === 1 && !EDU_GROUPS.has(edu.to[0]!.kind) : title.includes('@')) return avatar('', title, 40);
  return h('div', { class: `icon ${edu ? 'grpicon' : 'mailicon'}` }, icon(edu ? 'users' : 'mail'));
}

/** The inbox's rows of new messages: the begun ones, and the stashed ones whose time came. */
export function newEntries(): Entry[] {
  const hidden = hiddenApps();
  const out: Entry[] = [];
  const row = (key: string, app: string, title: string, at: number, unread = false) => {
    if (!hidden.has(app)) out.push({ key, kind: 'new', app, title, last: at, sortTs: at, count: 0, unread });
  };
  const due = dueStash();
  for (const key of new Set([...S.drafts.keys(), ...S.attach.keys()])) if (isEduNew(key) && newHas(key)) row(key, 'edupage', newTitle(key), eduNew(key).at || 0);
  for (const [key, m] of S.mails) if (newHas(key) || (m.stash && !m.sent && due.some((it) => it.id === m.stash))) row(key, mailApp(m).id, newTitle(key), m.at || 0);
  for (const it of due) {
    if ([...S.mails.values()].some((m) => m.stash === it.id && !m.sent)) continue;
    row(`stash:${it.id}`, it.room === EDU_NEW ? 'edupage' : mailApp({ from: it.mail?.from || '' }).id, stashedTitle(it), it.remind!, true);
  }
  return out;
}

/** Forgets a new message: sent, stashed or thrown away. */
export function dropNew(key: string) {
  if (isEduNew(key)) { deleteDraft(key); delete S.eduNews[key]; } else S.mails.delete(key);
  S.attach.delete(key);
  saveNew();
}
/** Forms opened and left without a word go, so only drafts stay. */
export function pruneNew() {
  for (const key of Object.keys(S.eduNews)) if (key !== S.selected && !newHas(key)) delete S.eduNews[key];
  for (const [key, m] of S.mails) if (key !== S.selected && key !== S.stashing && !m.sending && !newHas(key)) S.mails.delete(key);
}

/** One more new EduPage message; its key. */
export function addEdu(v: unknown) {
  pruneNew();
  const key = newKey(EDU_NEW);
  S.eduNews[key] = { ...eduOf(v), at: Date.now() };
  saveNew();
  return key;
}

/** „Odložiť“ on a new message, like a chat's box (stashBox): its files are uploaded first (to asus only), then it waits
 *  in „Odložené“, in every window, until `remind`, when its row is in the inbox again. */
export async function stashNew(key: string, remind: number) {
  const due = stashedBy(key);
  if (due) { // one whose time came, put off again from its row's menu
    stashDo({ op: 'add', item: { ...due, id: newStashId(), at: Date.now(), remind } }, { op: 'del', id: due.id });
    return render();
  }
  if (!newCanWait(key) || S.stashing) return;
  const form = S.mails.get(key);
  if (form?.lost?.length) {
    S.stashing = key;
    render();
    const got = await bringFiles(key);
    S.stashing = null;
    if (!got) { render(); return S.mails.get(key) === form && !form.sending ? alert(form.error) : undefined; }
    if (!newCanWait(key)) return render();
  }
  const up = new Map<File, { url: string; name: string; mimetype?: string; size: number }>();
  for (let todo = [...(S.attach.get(key) || [])]; todo.length; todo = (S.attach.get(key) || []).filter((f) => !up.has(f))) {
    S.stashing = key;
    render();
    try {
      for (const [f, c] of await Promise.all(todo.map(async (f) => [f, await fileContent(f)] as const))) up.set(f, { url: c.url, name: f.name, mimetype: c.info.mimetype, size: f.size });
    } catch {
      S.stashing = null;
      render();
      return alert(T('Prílohy sa nepodarilo odložiť (asus neodpovedá). Ostali v poli.'));
    }
  }
  S.stashing = null;
  if (!newCanWait(key)) return render(); // sent or thrown away during the upload
  const m = S.mails.get(key);
  const files = (S.attach.get(key) || []).map((f) => up.get(f)!);
  const item = {
    id: newStashId(), at: Date.now(), pos: Date.now(), remind, ...(files.length ? { files } : {}),
    ...(m ? { room: m.reply || MAIL, body: (m.text || '').trim(), mail: { to: m.to, cc: m.cc, subject: m.subject, from: m.from } }
      : { room: EDU_NEW, body: (S.drafts.get(key) || '').trim(), edu: eduOf(eduNew(key)) }),
  };
  if (!stashDo({ op: 'add', item }, ...(m?.stash ? [{ op: 'del' as const, id: m.stash }] : []))) return render();
  if (S.selected === key) selectAfter({ key } as Entry);
  doneBoxStash(key);
  dropNew(key);
  // An answer in a mail thread waits with its thread, as a chat's draft does.
  const thread = m?.reply ? entryOf(m.reply) : null;
  if (thread) setChatState(thread.key, { remind });
  render();
}

/** A stashed new message opens where it was written: a mail in the mail form (it leaves the stash once sent), an
 *  EduPage message in its own; one with files leaves the stash once it is sent, as files do not survive a reload. */
export async function takeNew(it: NewStash) {
  if (it.room !== EDU_NEW) return takeMailDraft(it);
  const key = addEdu(it.edu);
  if (it.body) setDraft(key, it.body);
  if (!it.files?.length) { stashDo({ op: 'del', id: it.id }); return select(key); }
  hiddenHere.add(it.id);
  stashMemo.of.clear();
  select(key);
  try {
    const files = await stashedFiles(it as Parameters<typeof stashedFiles>[0]);
    S.attach.set(key, [...(S.attach.get(key) || []), ...files]);
    for (const f of files) imageSize(f);
    boxStash.set(key, [it.id]);
  } catch {
    // Without its files it stays stashed; what opened goes, unless Karchi wrote on meanwhile.
    hiddenHere.delete(it.id);
    stashMemo.of.clear();
    if ((S.drafts.get(key) || '').trim() === (it.body || '').trim()) { if (S.selected === key) select(null); dropNew(key); }
    alert(T('Prílohy sa nepodarilo stiahnuť, ostali odložené.'));
  }
  render();
}
/** A row of a stashed new message whose time came: opens it. */
export const takeStashKey = (key: string) => { const it = stashedBy(key); if (it) void takeNew(it); };

/** „Zahodiť koncept“: the draft goes, with the stashed one it was opened from. */
export function discardNew(key: string) {
  const it = stashedBy(key);
  const m = S.mails.get(key);
  if (m?.sending || !confirm(T`Zahodiť koncept pre ${it ? stashedTitle(it) : newTitle(key)}?`)) return;
  if (it) {
    stashDo({ op: 'del', id: it.id });
    const form = [...S.mails].find(([, x]) => x.stash === it.id && !x.changed && !x.sent)?.[0]; // open, with nothing changed in it
    if (form && S.selected === form) select(null);
    if (form) dropNew(form);
    return render();
  }
  if (m?.stash) mailStashDone(m);
  if (S.selected === key) select(null);
  doneBoxStash(key);
  dropNew(key);
  render();
}
/** The stashed draft a mail was made from is done (sent or thrown away): it leaves the stash and its thread comes back. */
export function mailStashDone(m: MailDraft) {
  const it = (stashNow().items || []).find((x) => x.id === m.stash);
  if (!it) return;
  if (it.room !== MAIL) wakeWith(it);
  stashDo({ op: 'del', id: it.id });
}
/** The right click on a new message's row. */
export function newMenu(o: Overlay) {
  const key = o.key as string;
  const run = (fn: () => unknown) => () => { S.overlay = null; void fn(); render(); };
  return ctxMenu(o, [[
    !isNew(key) || newCanWait(key) ? ctxItem(icon('alarm-clock'), T('Odložiť…'), isNew(key) ? 'Ctrl+S' : null, run(() => openStashAsk({ id: key }))) : null,
    ctxItem(icon('trash'), T('Zahodiť koncept'), null, run(() => discardNew(key)), true)]]);
}
