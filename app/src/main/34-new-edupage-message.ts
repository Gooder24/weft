import { T } from '../i18n.ts';
import type { Content, EduChip, EduNew, EduRecipient, Overlay, ViewNode } from '../types.ts';
import { icon } from '../icons.ts';
import { EDU_FILES, ONLY_ASK, OPTIONS_KEY, RECIPIENTS_KEY, RECIPIENT_KEY, S, TO_KEY, addEdu, avatar, boxNow, closeThread, cmdInput, deleteDraft, doneBoxStash, eduAtts, eduOf, eduBridge, eduOutStart, eduPut, h, highlighted, isEduNew, isMailKey, keepRetry, listScroll, mailFrom, mailLimit, nameScore, newHas, norm, openOverlay, openStashAsk, render, renderSoon, resultRow, retryOf, saveNew, select, setDraft, takeFiles, threads, txnId } from './all.ts';
// ------------------------------------------------------------------ new EduPage message („Komu“)

export const EDU_NEW = 'edu:new'; // a new EduPage message's key starts with it (S.selected, its draft); the stash's room for them
export const EDU_GROUPS = new Set<string | undefined>(['class', 'group', 'all']);
/** A row of Ctrl+N's EduPage list: a recipient of the school's data, a ghost who wrote, or a whole class (`whole`). */
export type EduEntry = {
  id?: string; ghost?: string; name: string; kind?: string; parents?: unknown; count?: number; gender?: string;
  classTeacherOf?: string[]; cls?: string; children?: string[]; teacher?: string; classid?: string; whole?: boolean; [k: string]: unknown;
};
/** What the bridge's GET /weft/contacts answers: the school's people, and Karchi's role with the recipients it lists. */
type EduContacts = { contacts?: { id?: unknown; name?: unknown }[]; role?: string; recipients?: EduRecipient[] };

/** Whom a new EduPage message can go to, from the bridge (by Karchi's role at school), and the teachers by ghost. */
export async function loadEduSchool() {
  try {
    const data = await eduBridge<EduContacts>('GET', 'contacts');
    for (const c of data.contacts || []) if (typeof c?.id === 'string' && typeof c.name === 'string') S.eduPeople.set(c.id, c.name);
    if (Array.isArray(data.recipients)) {
      S.eduSchool = { role: data.role || 'student', recipients: data.recipients.filter((r) => typeof r?.id === 'string' && typeof r.name === 'string') };
    }
  } catch { /* an older bridge, or EduPage offline: Ctrl+N lists the teachers by ghost as before */ }
}

/** A new message's „Komu“ list ({ id, name, kind, parents?, withParents } from the school's list, or { ghost, name }
 *  for someone who wrote and is not in it) and a teacher's options, by its key (60-new-drafts.ts), kept on this device
 *  until it is sent. */
export const eduNew = (key: string): EduNew => (S.eduNews[key] ||= eduOf(null));
export const eduChip = (r: EduEntry): EduChip => ({ id: r.id, name: r.name, kind: r.kind, ...(r.parents ? { parents: r.parents } : {}), withParents: false });
export const eduSame = (a: EduChip, b: EduChip) => (a.id ? a.id === b.id : a.ghost === b.ghost);
/** Someone who wrote to Karchi on EduPage: their entry in the school's list, else that ghost alone. */
export function eduChipOfGhost(mxid: string): EduChip {
  const r = S.eduSchool.recipients.find((x) => x.ghost === mxid);
  return r ? eduChip(r) : { ghost: mxid, name: eduName(mxid), kind: 'person' };
}
/** Whom the message goes to, in words: „III. A a rodičia, Jana Nová“. */
export const eduToLabel = (to: EduChip[]) => to.map((c) => (c.withParents && c.parents ? T`${c.name} a rodičia` : c.name)).join(', ');

/** An older window's one-person message (`edu:@ghost`) becomes a new message to them, with its draft and files. */
export function eduFromGhost(mxid: string) {
  const old = `edu:${mxid}`;
  const key = addEdu({ to: [eduChipOfGhost(mxid)] });
  if (S.drafts.get(old)) setDraft(key, S.drafts.get(old)!);
  if (S.drafts.has(old)) deleteDraft(old);
  if (S.attach.has(old)) { S.attach.set(key, S.attach.get(old)!); S.attach.delete(old); }
  S.selected = key;
}

/** Ctrl+N's pick: a new message to it (the one already begun to it, as a chat opens with its draft), or (from „Pridať“)
 *  one more in the open message's „Komu“ list. Someone outside the school's list gets a message alone: the bridge sends
 *  those by their ghost. */
export function eduPick(chip: EduChip, add: boolean | undefined) {
  S.overlay = null;
  if (add && isEduNew(S.selected)) {
    const n = eduNew(S.selected);
    const keep = chip.id ? n.to.filter((c) => c.id) : [];
    n.to = keep.some((c) => eduSame(c, chip)) ? keep : [...keep, chip];
    saveNew();
  } else {
    const begun = Object.keys(S.eduNews).find((key) => newHas(key) && S.eduNews[key]!.to.length === 1 && eduSame(S.eduNews[key]!.to[0]!, chip));
    select(begun || addEdu({ to: [chip] }));
  }
  S.focusComposer = true;
  render();
}
export function eduAddMore() {
  openOverlay('new', { contacts: [], only: 'edupage', eduAdd: true });
  const o = S.overlay;
  loadEduSchool().then(() => { if (S.overlay === o) render(); });
}
export function eduRemove(key: string, chip: EduChip) {
  const n = eduNew(key);
  n.to = n.to.filter((c) => !eduSame(c, chip));
  saveNew();
  render();
}
export function eduParents(key: string, chip: EduChip) {
  const c = eduNew(key).to.find((x) => eduSame(x, chip));
  if (c) c.withParents = !c.withParents;
  saveNew();
  render();
}

export const pupils = (n: number) => (n === 1 ? T('1 žiak') : n >= 2 && n <= 4 ? T`${n} žiaci` : T`${n} žiakov`);
/** One line under a row of the EduPage list: who it is or who is in it. */
export function eduWho(r: EduEntry) {
  const female = r.gender === 'F';
  switch (r.kind) {
    case 'teacher': return r.classTeacherOf?.length
      ? (female ? T`Triedna učiteľka ${r.classTeacherOf.join(', ')}` : T`Triedny učiteľ ${r.classTeacherOf.join(', ')}`)
      : (female ? T('Učiteľka') : T('Učiteľ'));
    case 'student': return r.cls ? T`Žiak · ${r.cls}` : T('Žiak');
    case 'parent': return r.children?.length ? T`Rodič · ${r.children.join(', ')}` : T('Rodič');
    case 'class': return r.count ? T`Trieda · ${pupils(r.count)}` : T('Trieda');
    case 'group': return [r.teacher, r.count ? pupils(r.count) : ''].filter(Boolean).join(' · ') || T('Skupina');
    case 'all': return T('Celá škola');
    default: return T('Písal(a) ti na EduPage');
  }
}

/** Ctrl+N narrowed to EduPage: classes (Enter opens one: the whole class or someone in it), teachers with the ones
 *  who wrote lately on top, subject groups, and for a teacher the whole school; typing searches everyone. From the
 *  message's „Pridať“ (o.eduAdd) a pick joins its „Komu“ list. */
export function eduPickView(o: Overlay) {
  const query = norm(o.query!).trim();
  const { role, recipients } = S.eduSchool;
  const lastBy = new Map<string, number>();
  for (const t of threads()) lastBy.set(t.root.sender, Math.max(lastBy.get(t.root.sender) || 0, t.last));
  const recent = (r: EduEntry) => (r.ghost && lastBy.get(r.ghost)) || 0;
  const listed = new Set(recipients.map((r) => r.ghost).filter(Boolean));
  const others = [...S.names].filter(([id]) => /^@edupage_(ucitel|student|rodic)/.test(id) && !listed.has(id))
    .map(([id, name]) => ({ ghost: id, name, kind: 'person' }));
  // From „Pridať“ only the school's entries: someone outside it can get a message only alone.
  const everyone: EduEntry[] = [...recipients, ...(o.eduAdd ? [] : others)];
  const matching = (list: EduEntry[]) => (query
    ? list.map((r) => ({ r, score: nameScore(r.name, query) })).filter((x) => x.score >= 0)
      .sort((a, b) => a.score - b.score || recent(b.r) - recent(a.r)).map((x) => x.r)
    : list);
  const inClass = o.eduClass && recipients.find((r) => r.id === o.eduClass);
  let sections: [string, EduEntry[]][];
  if (inClass) {
    const cid = inClass.id.replace(/^StudTrieda/, '');
    sections = [
      [inClass.name, query ? [] : [{ ...inClass, whole: true }]],
      [role === 'teacher' ? T('Žiaci') : T('Spolužiaci'), matching(everyone.filter((r) => r.kind === 'student' && r.classid === cid))],
      [T('Rodičia'), matching(everyone.filter((r) => r.kind === 'parent' && r.classid === cid))],
    ];
  } else if (query) {
    sections = [[T('Na EduPage'), matching(everyone).slice(0, 200)]];
  } else {
    const teachers = everyone.filter((r) => r.kind === 'teacher' || r.kind === 'person')
      .sort((a, b) => recent(b) - recent(a) || a.name.localeCompare(b.name, 'sk'));
    sections = [
      [role === 'teacher' ? T('Triedy') : T('Tvoja trieda'), everyone.filter((r) => r.kind === 'class')],
      [T('Učitelia'), teachers],
      [T('Skupiny predmetov'), everyone.filter((r) => r.kind === 'group')],
      [T('Celá škola'), everyone.filter((r) => r.kind === 'all')],
    ];
  }
  sections = sections.filter(([, list]) => list.length);
  const inList = new Set(o.eduAdd && S.selected ? eduNew(S.selected).to.map((c) => c.id || c.ghost) : []);
  const go = (r: EduEntry) => (r.kind === 'class' && !r.whole && !inClass
    ? () => { Object.assign(o, { eduClass: r.id, query: '', index: 0 }); render(); }
    : () => eduPick(r.kind === 'person' ? { ghost: r.ghost, name: r.name, kind: 'person' } : eduChip(r), o.eduAdd));
  o.flat = sections.flatMap(([, list]) => list.map(go));
  if (o.index! >= o.flat.length) o.index = 0;
  const badge = h('img', { class: 'badge', src: '/edupage.png', alt: '' });
  let i = 0;
  return [
    cmdInput(o, inClass ? T`Komu v ${inClass.name}?` : o.eduAdd ? T('Koho ešte pridať do správy?') : ONLY_ASK.edupage!()),
    h('div', { class: 'results', ...listScroll(o) },
      sections.map(([title, list]) => [h('div', { class: 'rsec' }, title), list.map((r) => resultRow(o, r, i++, [
        h('div', { class: 'avwrap' }, EDU_GROUPS.has(r.kind) ? h('div', { class: 'icon grpicon' }, icon('users')) : avatar('', r.name, 40), badge),
        h('div', { class: 'rmeta' },
          h('b', {}, r.whole ? T`Celá trieda ${r.name}` : highlighted(r.name, o.query)),
          h('small', {}, r.whole ? T`${pupils(r.count || 0)} · aj rodičom zapneš v správe`
            : r.kind === 'class' && !inClass ? T`${eduWho(r)} · Enter: celá trieda alebo niekto z nej`
              : r.parents ? T`${eduWho(r)} · aj rodičom zapneš v správe` : eduWho(r))),
        inList.has(r.id || r.ghost) ? h('span', { class: 'grpcheck' }, icon('check')) : null,
      ]))]),
      sections.length ? null : h('div', { class: 'empty' }, T('Nikoho takého na EduPage nepoznám.')),
      h('div', { class: 'rnote dim' }, inClass ? T('Esc sa vráti ku všetkým na EduPage.') : o.eduAdd ? T('Esc sa vráti k správe.') : T('Esc sa vráti ku všetkým sieťam.'))),
  ];
}

/** The new EduPage message: „Komu“ (people, classes and groups, each pupil, class or group with or without their
 *  parents), a teacher's options, then text and files. Once sent it becomes a thread like any other. */
export function newEduView(key: string) {
  const n = eduNew(key);
  const teacher = S.eduSchool.role === 'teacher';
  const one = n.to.length === 1 && !EDU_GROUPS.has(n.to[0]!.kind) ? n.to[0]! : null;
  const area = h('textarea', {
    rows: 1,
    value: S.drafts.get(key) || '',
    placeholder: n.to.length ? T('Správa… (Enter odošle, Shift+Enter nový riadok)') : T('Najprv pridaj, komu správa pôjde'),
    'data-root': key,
    oninput: (e: { target: HTMLTextAreaElement }) => { setDraft(key, e.target.value); if (!newHas(key)) doneBoxStash(key); autosize(e.target); renderSoon(); },
    onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.shiftKey && !e.altKey) { e.preventDefault(); sendEdu(key); } },
  });
  return h('div', { class: 'detail chat' },
    h('div', { class: 'chead' },
      h('button', { class: 'back', title: T('Späť'), onclick: closeThread }, '‹'),
      one ? avatar('', one.name, 36) : h('div', { class: 'icon grpicon' }, icon('users')),
      h('div', { class: 'ctitle' }, h('b', {}, one ? T`Nová správa: ${one.name}` : T('Nová správa')), h('small', {}, h('img', { src: '/edupage.png', alt: '' }), 'EduPage'))),
    h('div', { class: 'eduto' },
      h('span', { class: 'dim' }, T('Komu:')),
      n.to.map((c) => h('span', { class: 'chip on educhip', 'data-key': c.id || c.ghost },
        h('span', {}, c.name),
        c.parents ? h('button', {
          class: `parents${c.withParents ? ' on' : ''}`, 'aria-pressed': String(!!c.withParents),
          title: c.withParents ? T`Pôjde aj rodičom: ${c.name}. Klik ich odoberie.` : T`Pôjde len žiakom, nie rodičom: ${c.name}. Klik pridá rodičov.`,
          onclick: () => eduParents(key, c),
        }, c.withParents ? icon('check') : null, T('aj rodičom')) : null,
        h('button', { class: 'x', title: T`Odobrať: ${c.name}`, onclick: () => eduRemove(key, c) }, icon('close')))),
      n.to.every((c) => c.id) ? h('button', { class: 'chip', title: T('Pridať ďalšieho adresáta: triedu, skupinu alebo človeka'), onclick: eduAddMore }, icon('plus'), T('Pridať')) : null),
    teacher && n.to.length ? h('div', { class: 'eduopts' },
      h('label', {}, h('input', { type: 'checkbox', checked: n.important, onchange: (e: { target: HTMLInputElement }) => { n.important = e.target.checked; saveNew(); render(); } }),
        T('Dôležitá · EduPage ukáže, kto si ju prečítal')),
      h('label', {}, T('Odpovede:'), h('select', { onchange: (e: { target: HTMLSelectElement }) => { n.replies = e.target.value; saveNew(); render(); } },
        [['all', T('všetkým')], ['author', T('len mne')], ['none', T('bez odpovedí')]].map(([v, label]) => h('option', { value: v, selected: n.replies === v }, label))))) : null,
    h('div', { class: 'msgs' }, h('div', { class: 'cstart' }, n.to.length
      ? T`Pôjde cez EduPage: ${eduToLabel(n.to)}.`
      : T('Pridaj, komu správa pôjde: triedu, skupinu predmetu, spolužiaka alebo učiteľa.'))),
    h('div', { class: 'ccompose' }, eduNote(key), eduAtts(key), h('div', { class: 'crow' },
      h('input', { type: 'file', multiple: true, hidden: true, onchange: (e: { target: HTMLInputElement }) => { const files = [...e.target.files!]; e.target.value = ''; takeFiles(files); } }),
      h('button', { class: 'attach', title: T('Pridať prílohu (aj Ctrl+V alebo pretiahnutím)'), onclick: (e: MouseEvent) => (e.currentTarget as HTMLElement).parentNode!.querySelector<HTMLInputElement>('input[type=file]')!.click() }, icon('plus')),
      area,
      newHas(key) ? h('button', { class: 'gifbtn stashbtn', title: T('Odložiť koncept na neskôr, aj s pripomienkou; uvidíš ho v každom okne (Ctrl+S)'), onclick: () => openStashAsk({ id: key }) }, icon('clipboard-note'), h('span', {}, T('Odložiť'))) : null,
      h('button', { class: 'send', title: T('Odoslať (Enter)'), disabled: !n.to.length, onclick: () => sendEdu(key) }, icon('arrow-up')))));
}

/** EduPage carries text only: a picture offered to it is turned down here, not lost on the way. */
export const eduNote = (key: string): HTMLElement | null => (S.eduNote === `big:${key}`
  ? h('div', { class: 'note' }, isMailKey(key) ? T`Prílohy spolu nad ${mailLimit(S.mails.get(key)).mb} MB ${mailFrom(S.mails.get(key))?.app.name || 'Gmail'} neprenesie.` : T('Súbor väčší ako 25 MB EduPage neprenesie.')) : null);

/** A person's name for a new EduPage message: from their messages, else from the school's teacher list. */
export const eduName = (mxid: string) => S.names.get(mxid) || S.eduPeople.get(mxid) || mxid;

/** Whom a new EduPage message goes to and how, as Karchi chose it (kept across a reload, unlike the school's data). */
export const eduChoice = (n: EduNew) => ({ to: n.to.map((c) => [c.id || null, c.ghost || null, !!(c.withParents && c.parents)]), important: n.important, replies: n.replies });

export let eduSchoolLoad: Promise<void> | null = null;
export async function sendEdu(key: string) {
  const n = eduNew(key);
  // After a reload the school's data (Karchi's role, so a teacher's options) is not read yet: read it first. Two
  // presses wait for the same read, and the first one takes the box.
  if (n.to.length && n.to.every((c) => c.id) && !S.eduSchool.role) await (eduSchoolLoad ||= loadEduSchool().finally(() => { eduSchoolLoad = null; }));
  const text = (S.drafts.get(key) || '').trim();
  const files = S.attach.get(key) || [];
  if ((!text && !files.length) || !S.roomId || !n.to.length) return;
  const content: Content = { msgtype: 'm.text', body: text || files.map((f) => f.name).join(', '), [TO_KEY]: eduToLabel(n.to) };
  if (n.to.every((c) => c.id)) {
    content[RECIPIENTS_KEY] = n.to.map((c) => (c.withParents && c.parents ? c.parents : c.id));
    if (S.eduSchool.role === 'teacher') content[OPTIONS_KEY] = { important: n.important, replies: n.replies };
    // One teacher also by ghost, which an older bridge sends by.
    const ghost = n.to.length === 1 && n.to[0]!.kind === 'teacher' && S.eduSchool.recipients.find((r) => r.id === n.to[0]!.id)?.ghost;
    if (ghost) content[RECIPIENT_KEY] = ghost;
  } else content[RECIPIENT_KEY] = n.to[0]!.ghost;
  // The same message is the same choices: what the school's data adds may not be loaded again after a reload.
  const sig = JSON.stringify({ text, ...eduChoice(n) });
  const box = boxNow(key); // the box as this message left it: recipients added meanwhile keep it from being emptied
  const again = retryOf(key, sig, files);
  const txn = again?.txns[0] || txnId();
  if (files.length && again?.uploaded) content[EDU_FILES] = again.uploaded;
  const choice = JSON.stringify(eduChoice(n));
  const to = structuredClone(n);
  const it = eduOutStart({ txn, key, room: S.roomId, text, content, files: files.map((f) => f.name), uploaded: !files.length || !!again?.uploaded, to }, files);
  deleteDraft(key);
  S.attach.delete(key);
  render();
  const went = await eduPut(it);
  if (went === 'busy') return;
  if (went === 'sent' || went === 'waiting') {
    // The message is on its way: its form is done, unless Karchi wrote on in it or changed whom it goes to meanwhile.
    doneBoxStash(key);
    if (JSON.stringify(eduChoice(n)) === choice && !newHas(key)) { delete S.eduNews[key]; saveNew(); }
    // Still on the new message: it opens as its thread (waiting, it says so there). Gone elsewhere: Weft stays there.
    if (S.selected === key && !newHas(key)) {
      const id = it.id || txn;
      S.justSent = id;
      select(id);
    }
    return render();
  }
  // Refused: a draft again with its files and „Komu“, beside what Karchi began in its box meanwhile.
  const back = newHas(key) ? addEdu(to) : key;
  if (text) setDraft(back, text);
  if (files.length) S.attach.set(back, files);
  eduTakeBackTo(back, to);
  keepRetry(back, { sig, box, files, txns: [txn], uploaded: it.content[EDU_FILES] });
  alert(back === key && S.selected === key ? T('Správa sa neodoslala. Skús to znova.') : T`Správa sa neodoslala, ostala v inboxe ako koncept: ${text || files.map((f) => f.name).join(', ')}`);
  render();
}

/** A new message that came back: its „Komu“ and options too, when its list is empty. */
export function eduTakeBackTo(key: string, to: unknown) {
  const was = eduOf(to);
  if (!isEduNew(key) || !was.to.length || S.eduNews[key]?.to.length) return;
  S.eduNews[key] = was;
  saveNew();
}

const SIZES_ITSELF = !!globalThis.CSS?.supports?.('field-sizing', 'content');
export function autosize(el: HTMLTextAreaElement) {
  // The browser sizes a one-line box by its text alone; measuring it here would lay the window out three times a key.
  if (SIZES_ITSELF && el.rows === 1) {
    if (el.style.getPropertyValue('field-sizing') !== 'content') {
      el.style.setProperty('field-sizing', 'content');
      Object.assign(el.style, { height: 'auto', maxHeight: '200px', overflowY: 'auto' });
    }
    (el as HTMLTextAreaElement & ViewNode)._sized = el.value;
    return;
  }
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight + el.offsetHeight - el.clientHeight, 200)}px`;
  el.style.overflowY = el.scrollHeight > el.clientHeight ? 'auto' : 'hidden';
  (el as HTMLTextAreaElement & ViewNode)._sized = el.value; // the patch keeps this height; render() sizes the box again only when its text changed
}
