import { T } from '../i18n.ts';
import type { BridgeContact, CallError, Child, GroupPerson, Obj, Overlay } from '../types.ts';
import { icon } from '../icons.ts';
import { APPS, LINKS, REMOTE_TIMEOUT, S, appLabel, avatar, call, closeOverlay, cmdInput, contactList, discordProfileUrl, dmPartner, eduChipOfGhost, eduDown, eduPick, eduPickView, entries, entryRooms, ghostKey, h, hiddenApps, highlighted, isPriamo, linkArchived, listScroll, mailAccounts, memberName, nameScore, norm, openDiscord, openMail, openNewChat, openRemote, prov, q, remoteAsk, remoteDrop, remoteSearch, remoteView, render, resultRow, select, togglePanel, txnId } from './all.ts';
// ------------------------------------------------------------------ new WhatsApp group
/** A participant WhatsApp did not add: the bridge's invitation to the group, when it has one. */
type FailedInvite = { user_mxid?: string; dm_room_mxid?: string; invite_content?: Obj; invite_event_type?: string };
type CreatedGroup = { mxid?: string; failed_participants?: Record<string, FailedInvite> };
type MatrixAsk = { user?: string; room?: string };
/** A row of Ctrl+N's start list: its icon, title and note, and what it does. */
type StartRow = { go: () => void; av: Child[]; title: string; note: string; chip?: string; logo?: string };
type DiscordOpen = Parameters<typeof openDiscord>[0] & { chat?: string };
/** What startChat is given: a row of Ctrl+N's list, a Discord friend's key, or a person a network found (main/36). */
export type ChatStart = { key?: string; app?: string | null; login?: string | null; contact?: BridgeContact };

/* Ctrl+N → „Nová skupina na WhatsAppe“: people of Karchi's WhatsApp chats and contacts or a full number, a name, and
 * the bridge's POST /v3/create_group/group (mautrix-whatsapp v26.10: a name of up to 100 characters, at least one
 * other member; Weft asks for a name, as WhatsApp's own app does). WhatsApp tells every member at once, so the
 * group is made only after Karchi confirms it. Someone whose privacy refuses being added gets the group's
 * invitation in their own chat only when Karchi says so. */
export const GROUP_NAME_MAX = 100;
export const waApp = () => LINKS.find((a) => a.id === 'whatsapp')!;
export const waLogin = () => (S.links.whatsapp || []).find((l) => ['CONNECTED', 'CONNECTING', 'BACKFILLING'].includes((l.state?.state_event as string | undefined) || 'CONNECTED'));

export function openGroup(o: Overlay) {
  remoteDrop(o);
  Object.assign(o, { remote: null, group: { name: '', picked: [], state: 'idle', error: '', checking: '' }, query: '', index: 0 });
  render();
}
export function openNewGroup() {
  openNewChat();
  openGroup(S.overlay!);
}

/** People of a network (WhatsApp) Karchi can add to a group: those of his chats there, then the bridge's contacts. `id` is what the bridge
 *  takes (a ghost's Matrix id or a WhatsApp user id), `key` the person as ghostKey names them. */
export function groupPeople(o: Overlay, app = 'whatsapp') {
  const out: GroupPerson[] = [];
  const seen = new Set<string>();
  for (const e of entries(true, true)) for (const r of entryRooms(e)) { // a merged chat's person too
    if (r.app !== app || r.archiveOnly) continue;
    const p = dmPartner(r);
    const key = p && ghostKey(p[0]);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ id: p[0], key, name: memberName(r, p[0]), avatar: p[1].avatar, sortTs: e.sortTs });
  }
  for (const c of o.contacts || []) {
    const key = `${app}:${c.id}`;
    if (c.app !== app || seen.has(key)) continue;
    seen.add(key);
    out.push({ id: c.id!, key, name: c.name || c.id!, avatar: c.avatar_url, sortTs: 0, ...(typeof c.mxid === 'string' ? { mxid: c.mxid } : {}) });
  }
  return out;
}

export const groupFocus = () => document.querySelector<HTMLElement>('.cmd.new .cmdinput, .cmd.mirror .cmdinput')?.focus();
export function groupToggle(o: Overlay, x: GroupPerson) {
  const g = o.group!;
  g.picked = g.picked.some((p) => p.key === x.key) ? g.picked.filter((p) => p.key !== x.key) : [...g.picked, x];
  Object.assign(o, { query: '', index: 0 });
  g.error = '';
  render();
  groupFocus();
}

/** A full number typed in: WhatsApp says whether it has it (one GET), and then it is added like a contact. */
export async function groupNumber(o: Overlay, number: string) {
  const g = o.group!;
  const login = waLogin();
  if (g.checking) return;
  if (!login) { g.error = T('WhatsApp nie je pripojený.'); return render(); }
  Object.assign(g, { checking: number, error: '' });
  render();
  try {
    const c = await call<{ id?: string; name?: string; avatar_url?: string }>('GET', `/resolve_identifier/${q(number)}?user_id=${q(S.userId!)}&login_id=${q(login!.id)}`, undefined, waApp().base, AbortSignal.timeout(REMOTE_TIMEOUT));
    if (typeof c?.id !== 'string') throw new Error('');
    if (S.overlay !== o || o.group !== g) return;
    g.checking = '';
    const x = { id: c.id, key: `whatsapp:${c.id}`, name: c.name || `+${number}`, avatar: c.avatar_url, sortTs: 0 };
    if (g.picked.some((p) => p.key === x.key)) { Object.assign(o, { query: '', index: 0 }); render(); return void groupFocus(); } // already in: adding never removes
    groupToggle(o, x);
  } catch {
    if (S.overlay !== o || o.group !== g) return;
    Object.assign(g, { checking: '', error: T`WhatsApp číslo +${number} nepozná (alebo práve neodpovedá).` });
    render();
  }
}

export async function createGroup(o: Overlay) {
  const g = o.group!;
  if (!g || g.state === 'creating') return;
  const login = waLogin();
  const name = g.name.trim();
  const bytes = new TextEncoder().encode(name).length; // the bridge counts bytes: a letter with a diacritic is two
  g.error = !login ? T('WhatsApp nie je pripojený.') : !g.picked.length ? T('Pridaj aspoň jedného človeka.') : !name ? T('Napíš názov skupiny.')
    : bytes > GROUP_NAME_MAX ? T`Názov je pre WhatsApp pridlhý: ${bytes} zo ${GROUP_NAME_MAX} (písmeno s diakritikou sa ráta za dve, emoji za štyri).` : '';
  if (g.error) { render(); return void (!login || !g.picked.length ? groupFocus() : document.querySelector<HTMLElement>('.cmd.new .grpname')?.focus()); }
  if (!confirm(T`Vytvoriť skupinu „${name}“ na WhatsAppe s ľuďmi: ${g.picked.map((p) => p.name).join(', ')}? WhatsApp im to hneď oznámi.`)) return;
  g.state = 'creating';
  render();
  try {
    const data = await call<CreatedGroup>('POST', `/create_group/group?user_id=${q(S.userId!)}&login_id=${q(login!.id)}`,
      { name: { name }, participants: g.picked.map((p) => p.id) }, waApp().base);
    if (!data.mxid) throw new Error(T('most nevrátil chat skupiny'));
    if (S.overlay === o) S.overlay = null;
    select(data.mxid);
    render();
    const failed = Object.entries(data.failed_participants || {});
    if (failed.length) await groupInvites(failed, g.picked);
  } catch (err) {
    g.state = 'idle';
    g.error = T`Skupinu sa nepodarilo vytvoriť: ${(err as CallError).message || T('neznáma chyba')}`;
    if (S.overlay === o) render(); else alert(g.error); // closed by a click beside it meanwhile
  }
}

/** Members WhatsApp did not add (their privacy settings): the bridge gives each an invitation to the group, which
 *  goes to that person's own chat only once Karchi agrees. */
export async function groupInvites(failed: [string, FailedInvite][], picked: GroupPerson[]) {
  const nameOf = ([id, f]: [string, FailedInvite]) => picked.find((p) => p.id === id || p.id === f.user_mxid || (f.user_mxid && p.key === ghostKey(f.user_mxid)))?.name || id;
  const can = failed.filter(([, f]) => f.invite_content && f.dm_room_mxid);
  const all = failed.map(nameOf).join(', ');
  if (!can.length) return alert(T`WhatsApp do skupiny nepridal: ${all}. Pozvi ich odkazom na skupinu vo WhatsAppe.`);
  if (!confirm(T`WhatsApp do skupiny nepridal: ${all} (nedovoľuje to ich súkromie). Poslať pozvánku do skupiny do chatu s: ${can.map(nameOf).join(', ')}?`)) return;
  for (const one of can) {
    const [, f] = one;
    try {
      await call('PUT', `/rooms/${q(f.dm_room_mxid!)}/send/${f.invite_event_type || 'm.room.message'}/${txnId()}`, f.invite_content);
    } catch (err) {
      alert(T`Pozvánku pre ${nameOf(one)} sa nepodarilo poslať: ${(err as CallError).message}`);
    }
  }
}

export function groupView(o: Overlay) {
  const g = o.group!;
  const query = norm(o.query!).trim();
  const picked = new Set(g.picked.map((p) => p.key));
  const people = groupPeople(o)
    .map((x) => ({ x, score: query ? nameScore(x.name, query) : 0 }))
    .filter((p) => p.score >= 0)
    .sort((a, b) => a.score - b.score || b.x.sortTs! - a.x.sortTs!)
    .slice(0, 30)
    .map((p) => p.x);
  const ask = remoteAsk('whatsapp', o.query!);
  const number = ask.kind === 'id' ? ask.value : '';
  o.flat = [...(number ? [() => groupNumber(o, number)] : []), ...people.map((x) => () => groupToggle(o, x))];
  if (o.index! >= o.flat!.length) o.index = 0;
  const shift = number ? 1 : 0;
  const busy = g.state === 'creating';
  const app = waApp();
  return [
    cmdInput(o, T('Meno alebo číslo s predvoľbou')),
    g.picked.length ? h('div', { class: 'chips' }, g.picked.map((p) => h('button', {
      class: 'chip on', 'data-key': p.key, title: T('Odobrať zo skupiny'), disabled: busy, onclick: () => groupToggle(o, p),
    }, `${p.name} ×`))) : null,
    h('div', { class: 'results', ...listScroll(o) },
      number ? resultRow(o, null, 0, [
        h('div', { class: 'avwrap' }, h('div', { class: 'icon grpicon' }, icon('plus')), h('img', { class: 'badge', src: app.icon, alt: '' })),
        h('div', { class: 'rmeta' }, h('b', {}, T`Pridať +${number}`),
          h('small', {}, g.checking === number ? T('Overujem na WhatsAppe…') : T('WhatsApp najprv overí, či toto číslo má'))),
      ]) : null,
      people.length ? [h('div', { class: 'rsec' }, T('Ľudia na WhatsAppe')), people.map((x, i) => resultRow(o, x, i + shift, [
        h('div', { class: 'avwrap' }, avatar(x.avatar!, x.name, 40), h('img', { class: 'badge', src: app.icon, alt: '' })),
        h('div', { class: 'rmeta' }, h('b', {}, highlighted(x.name, o.query!)), h('small', {}, picked.has(x.key) ? T('V skupine · Enter odoberie') : T('Enter pridá'))),
        picked.has(x.key) ? h('span', { class: 'grpcheck' }, icon('check')) : null,
      ]))] : number ? null : h('div', { class: 'empty' }, T('Nikoho takého na WhatsAppe nepoznám. Napíš celé číslo s predvoľbou.'))),
    h('div', { class: 'grpform' },
      h('input', {
        class: 'grpname', 'data-root': '__overlay-groupname', placeholder: T('Názov skupiny'), maxlength: GROUP_NAME_MAX, value: g.name, disabled: busy,
        oninput: (e: { target: HTMLInputElement }) => { g.name = e.target.value; if (g.error) { g.error = ''; render(); } },
        onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); createGroup(o); } },
      }),
      h('button', { class: 'chip go', disabled: busy, onclick: () => createGroup(o) }, busy ? T('Vytváram…') : T('Vytvoriť skupinu'))),
    h('div', { class: 'rnote grperr' }, g.error), // always there, so clearing it never redraws the name field
    h('div', { class: 'rnote dim' }, T('Enter pridá alebo odoberie človeka, Ctrl+Enter vytvorí skupinu, Esc sa vráti k tvojim kontaktom.')),
  ];
}

/** Ctrl+N's Matrix row while a Matrix account is connected: a whole @name:server (a DM) or #alias:server (a room),
 *  or, with nothing typed or "matrix" typed, the row that starts one. */
export function matrixAsk(o: Overlay): MatrixAsk | null {
  if (o.link || !S.links.matrix?.length || hiddenApps().has('matrix')) return null;
  const text = o.query!.trim();
  // A Priamo address only through the Priamo account, any other only through another one: neither reaches the other's.
  if (/^@[^:\s]+:[^\s]+$/.test(text)) return S.links.matrix.some((l) => isPriamo(l.id) === isPriamo(text)) ? { user: text } : null;
  if (/^[#!][^:\s]+:[^\s]+$/.test(text)) return { room: text };
  if (/^[@#][^\s]*$/.test(text)) return {}; // an address being typed keeps the row
  const query = norm(text);
  return !query || nameScore('novy chat matrix miestnost', query) >= 0 ? {} : null;
}

/** Opens the Matrix DM or joins the room; with nothing typed yet it puts "@" in the field to type the address. */
export async function matrixStart(o: Overlay, mx: MatrixAsk) {
  // A contact's Priamo address goes through the Priamo account, any other through the other Matrix account.
  if (mx.user) return startChat({ app: 'matrix', contact: { id: mx.user }, login: S.links.matrix?.find((l) => isPriamo(l.id) === isPriamo(mx.user))?.id });
  if (!mx.room) {
    if (!/^[@#]/.test(o.query!.trim())) o.query = '@';
    o.index = 0;
    render();
    // The caret goes after the "@", so the address is typed behind it.
    const field = document.querySelector<HTMLInputElement>('.cmd.new .cmdinput');
    if (field) { field.focus(); field.setSelectionRange(field.value.length, field.value.length); }
    return;
  }
  remoteDrop(o);
  S.overlay = null;
  render();
  try {
    const data = await prov<{ room_id: string }>(LINKS.find((a) => a.id === 'matrix')!, 'POST', '/join', { room: mx.room });
    select(data.room_id);
    render();
  } catch (err) {
    alert(T`Do miestnosti sa nepodarilo vstúpiť: ${(err as CallError).message}`);
  }
}

export let chatOpening: string | null = null; // the chat being opened: a second Enter or click while the bridge answers opens nothing more
export async function startChat(x: ChatStart) {
  // Picked for an old chat's "Hľadať inak" (writeOther): the old history goes with the chosen one's chat.
  const link = S.overlay?.link;
  const known = x.key || x.contact?.dm_room_mxid;
  if (known?.startsWith('edu:@')) return eduPick(eduChipOfGhost(known.slice(4)), false);
  const id = known || `${x.app}:${x.contact?.id}`;
  if (chatOpening === id) return;
  remoteDrop(S.overlay);
  S.overlay = null;
  chatOpening = id;
  try {
    if (link && known?.startsWith('!')) return await linkArchived(link, known);
    if (x.contact?.discord && !known) return await openDiscord(x.contact.discord as DiscordOpen, link || ((x.contact.discord as DiscordOpen).chat ? `archive:${(x.contact.discord as DiscordOpen).chat}` : null));
    if (x.contact?.discordProfile && !known) return void window.open(discordProfileUrl(x.contact.discordProfile), '_blank', 'noopener');
    if (known) {
      return select(known);
    }
    render();
    const app = LINKS.find((a) => a.id === x.app)!;
    const data = await call<{ dm_room_mxid?: string }>('POST', `/create_dm/${q(x.contact!.id!)}?user_id=${q(S.userId!)}${x.login ? `&login_id=${q(x.login)}` : ''}`, {}, app.base);
    if (data.dm_room_mxid && link) await linkArchived(link, data.dm_room_mxid);
    else if (data.dm_room_mxid) select(data.dm_room_mxid);
  } catch (err) {
    alert(T`Chat sa nepodarilo otvoriť: ${(err as CallError).message}`);
  } finally {
    chatOpening = null;
  }
}

/* Ctrl+N's rows that start on one network, one per connected network, so where to begin on each is in sight with the
 * field empty (or when what is typed names the network): EduPage and Discord narrow the list to their people, the
 * networks that look people up open their network mode, Gmail and Outlook a new mail from that app's account. */
export const START_NETS = [
  { id: 'edupage', words: 'edupage skola ucitel trieda rodicia', title: () => T('Správa na EduPage'), note: () => T('Triede, skupine, spolužiakovi aj rodičom alebo učiteľovi') },
  { id: 'whatsapp', words: 'whatsapp cislo telefon', title: () => T('Nové číslo na WhatsAppe'), note: () => T('Napíš číslo, napr. 0900 123 456') },
  { id: 'teams', words: 'teams microsoft skola praca', title: () => T('Chat v Teams'), note: () => T('Človek zo školy alebo firmy, podľa mena alebo e-mailu') },
  { id: 'messenger', words: 'messenger facebook', title: () => T('Človek na Messengeri'), note: () => T('Podľa mena alebo ID profilu') },
  { id: 'instagram', words: 'instagram ig', title: () => T('Človek na Instagrame'), note: () => T('Podľa mena alebo @používateľa') },
  { id: 'discord', words: 'discord', title: () => T('Priateľ na Discorde'), note: () => T('Z tvojich priateľov') },
  { id: 'gmail', mail: true, words: 'gmail novy mail email google', title: () => T('Nový mail z Gmailu'), note: () => T('Z tvojho účtu Gmail') },
  { id: 'outlook', mail: true, words: 'outlook novy mail email microsoft', title: () => T('Nový mail z Outlooku'), note: () => T('Z tvojho účtu Outlook') },
];
// The list narrowed to one network's people (o.only): what its field asks.
export const ONLY_ASK: Record<string, () => string> = { edupage: () => T('Komu na EduPage? Trieda, skupina, spolužiak alebo učiteľ'), discord: () => T('Ktorému priateľovi na Discorde?') };

export function startNets(o: Overlay, query: string, mailTo: string): StartRow[] {
  const hidden = hiddenApps();
  const accounts = mailAccounts();
  const linked = (id: string) => id === 'edupage' ? S.logins.length > 0 : !!S.links[id]?.length;
  // EduPage lost its saved login: the row leads to signing in again, as the other networks' modes say.
  const eduOut = eduDown();
  return START_NETS.filter((n) => !hidden.has(n.id) && linked(n.id)
    && (n.mail ? accounts.some((l) => l.app.id === n.id) && (!query || mailTo || nameScore(n.words, query) >= 0) : !query || nameScore(n.words, query) >= 0))
    .map((n) => {
      const app = (APPS.find((a) => a.id === n.id) || LINKS.find((a) => a.id === n.id))!;
      const out = n.id === 'edupage' && eduOut;
      const go = n.mail ? () => openMail(mailTo, '', accounts.find((l) => l.app.id === n.id)!.key)
        : out ? () => { closeOverlay(); togglePanel('settings', 'accounts'); }
        : ONLY_ASK[n.id] ? () => { Object.assign(o, { only: n.id, query: '', index: 0 }); render(); }
        : () => openRemote(o, n.id);
      return {
        go,
        av: [h('div', { class: `icon ${n.mail ? 'mailicon' : 'grpicon'}` }, icon(n.mail ? 'mail' : 'pencil')), h('img', { class: 'badge', src: app.icon, alt: '' })],
        title: n.mail && mailTo ? T`Nový mail pre ${mailTo}` : n.title(),
        chip: app.name, logo: app.icon,
        note: n.mail && mailTo ? n.title() : out ? T('EduPage je odpojený · otvorí Nastavenia → Účty') : n.note(),
      };
    });
}

export function newChatView(o: Overlay) {
  if (o.remote) return remoteView(o);
  if (o.group) return groupView(o);
  if (o.only === 'edupage' && S.eduSchool.recipients.length) return eduPickView(o);
  const query = norm(o.query!).trim();
  const people = contactList(o)
    .filter((x) => !o.only || x.app === o.only)
    .map((x) => ({ x, score: query ? nameScore(x.name, query) : 0 }))
    .filter((p) => p.score >= 0)
    .sort((a, b) => a.score - b.score || b.x.sortTs! - a.x.sortTs!)
    .slice(0, o.only ? 200 : 30);
  // Mail (Gmail, Outlook): a new mail, to the address being typed when it is one.
  const mailTo = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(o.query!.trim()) ? o.query!.trim() : '';
  // The last row leaves Weft's own people for one network's search (ArrowUp from the top reaches it).
  const outside = () => openRemote(o, o.link && S.rooms.get(o.link)?.archiveTo?.app);
  // WhatsApp: a new group, and a number typed here asks WhatsApp for it at once (the network mode, one Enter).
  const wa = !!S.links.whatsapp?.length && !hiddenApps().has('whatsapp');
  const waAsk = remoteAsk('whatsapp', o.query!);
  const number = wa && !o.only && waAsk.kind === 'id' ? waAsk.value : '';
  const group = wa && !o.link && !o.only && (!query || nameScore('nova skupina whatsapp group', query) >= 0);
  // Matrix: a chat with @name:server or a room by #alias:server, typed whole.
  const mx = o.only ? null : matrixAsk(o);
  const waIcon = LINKS.find((a) => a.id === 'whatsapp')!.icon;
  const mxApp = LINKS.find((a) => a.id === 'matrix')!;
  const mxRow = mx ? [{ go: () => matrixStart(o, mx),
    av: [h('div', { class: 'icon grpicon' }, icon(mx.room ? 'users' : 'plus')), h('img', { class: 'badge', src: mx.user && isPriamo(mx.user) ? '/priamo.svg' : mxApp.icon, alt: '' })],
    title: mx.user && isPriamo(mx.user) ? T`Nový chat cez Priamo s ${mx.user}` : mx.user ? T`Nový chat na Matrixe s ${mx.user}` : mx.room ? T`Vstúpiť do ${mx.room}` : T('Nový chat na Matrixe'),
    note: mx.user || mx.room ? appLabel(mxApp) : T('Napíš @meno:server alebo #miestnosť:server'), chip: mxApp.name, logo: mxApp.icon }] : [];
  // Typed straight hits (a number, a mail address, @name:server) come first; then where to start on each network,
  // then Nedávni.
  const starts = o.link || o.only ? [] : startNets(o, query, mailTo);
  const top: StartRow[] = [
    ...(mailTo ? starts : []),
    ...(number ? [{ go: () => { openRemote(o, 'whatsapp'); remoteSearch(o); },
      av: [h('div', { class: 'icon grpicon' }, icon('search')), h('img', { class: 'badge', src: waIcon, alt: '' })],
      title: T`Napísať na WhatsApp +${number}`, note: T('WhatsApp najprv overí, či toto číslo má') }] : []),
    ...(mx && (mx.user || mx.room) ? mxRow : []),
  ];
  const nets: StartRow[] = [
    ...(mailTo ? [] : starts),
    ...(group ? [{ go: () => openGroup(o),
      av: [h('div', { class: 'icon grpicon' }, icon('users')), h('img', { class: 'badge', src: waIcon, alt: '' })],
      title: T('Nová skupina na WhatsAppe'), note: T('Vyber ľudí a názov · WhatsApp im to hneď oznámi'), chip: T('Skupina'), logo: waIcon }] : []),
    ...(mx && !mx.user && !mx.room ? mxRow : []),
  ];
  // Where to start on each network comes first, as one compact row of chips (Karchi, 2026-12-06: „siete hore“); the
  // keyboard still starts on the newest person, so Enter in an empty field opens them and ↑ reaches the chips.
  o.flat = [...top.map((t) => t.go), ...nets.map((t) => t.go), ...people.map(({ x }) => () => startChat(x)), ...(o.only ? [] : [outside])];
  if (o.index! >= o.flat!.length) o.index = 0;
  const shift = top.length + nets.length;
  if (!query && !o.navigated && o.index === 0 && people.length) o.index = shift;
  const startRow = (t: StartRow, i: number) => resultRow(o, null, i, [h('div', { class: 'avwrap' }, t.av), h('div', { class: 'rmeta' }, h('b', {}, t.title), h('small', {}, t.note))]);
  const chip = (t: StartRow, i: number) => h('span', { title: `${t.title} · ${t.note}` }, resultRow(o, null, i, [t.logo ? h('img', { class: 'chiplogo', src: t.logo, alt: '' }) : null, h('span', {}, t.chip || t.title)], ' chip'));
  const onlyApp = o.only && APPS.find((a) => a.id === o.only);
  return [
    cmdInput(o, o.link ? T`Kto je ${S.rooms.get(o.link)?.bridgeName || 'to'}? Jeho stará história pôjde s ním` : o.only ? ONLY_ASK[o.only]!() : T('Komu chceš napísať?')),
    h('div', { class: 'results', ...listScroll(o) },
      top.map(startRow),
      nets.length ? h('div', { class: 'netchips', role: 'group', 'aria-label': T('Začať nový chat') }, nets.map((t, i) => chip(t, i + top.length))) : null,
      people.length ? [h('div', { class: 'rsec' }, onlyApp ? onlyApp.name : query ? T('Ľudia') : T('Nedávni')), people.map(({ x }, i) => resultRow(o, x, i + shift, [
        h('div', { class: 'avwrap' }, avatar(x.avatar!, x.name, 40), APPS.find((a) => a.id === x.app) ? h('img', { class: 'badge', src: APPS.find((a) => a.id === x.app)!.icon, alt: '' }) : null),
        h('div', { class: 'rmeta' }, h('b', {}, highlighted(x.name, o.query!)), h('small', {}, [APPS.find((a) => a.id === x.app)?.name || '', x.note].filter(Boolean).join(' · '))),
      ]))] : h('div', { class: 'empty' }, T('Nikoho takého nepoznám.')),
      o.only ? h('div', { class: 'rnote dim' }, T('Esc sa vráti ku všetkým sieťam.')) : resultRow(o, null, o.flat.length - 1, [
        h('div', { class: 'avwrap' }, h('div', { class: 'icon outside' }, icon('search'))),
        h('div', { class: 'rmeta' }, h('b', {}, o.query!.trim() ? T`Hľadať „${o.query!.trim()}“ mimo kontaktov` : T('Hľadať mimo kontaktov')),
          h('small', {}, T('Instagram, Messenger, WhatsApp alebo Teams · jedna sieť, až po Enter'))),
      ], ' outside')),
  ];
}
