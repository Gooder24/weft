import { T } from '../i18n.ts';
import * as Cal from '../calendar.ts';
import { icon } from '../icons.ts';
import { setKit } from '../set-kit.ts';
import type { IconName } from '../icons.ts';
import type { ApiError } from './01-api.ts';
import type { CallError, Child, Ev, LinkApp, LinkAgain, LinkField, LinkFlow, LinkStep, Login, Obj, Room } from '../types.ts';
import { renderSoon, show, labsSettings, offered, mailSettings, setKeys, BROWSER_PREF, weftBrowser, CONNECTORS, DISCORD_BETA, EDU_ICONS, EDU_KINDS, MADE_BY_PREF, MARK, RULES, S, appAccounts, signOutWeft, appLabel, appOf, batchSettings, beeperSettings, cal, calendarSettings, call, callWindow, canFollowWindow, closeThread, discordBeta, downAccounts, downKey, eduAll, eduFacts, eduRules, eduState, edupageLogout, feed, h, kindIcon, kindRule, msFeat, notOffered, noticeFact, noticeLook, putAccount, q, render, seenLabel, setPref, subjectColor, subjectMine, timeLabel, renderPanel, renderPanelSoon } from './all.ts';
import { botSettings } from './63-discord-bot.ts';
// ------------------------------------------------------------------ chat accounts

type EduRules = ReturnType<typeof eduRules>;
type Facts = NonNullable<ReturnType<typeof eduFacts>>;
type EduSubject = NonNullable<Facts['subjects']>[number] & { why?: string[] };
type KindPatch = Partial<ReturnType<typeof kindRule>>;
type Connector = (typeof CONNECTORS)[number];
type Guild = { id: string; name: string; bridging_mode?: string };
type PhoneRow = { id: string; name: string; seen?: number; items: number };
type PhoneCode = { code: string; expires: number; since: number; address?: string };

/** Chat apps Karchi connects himself. Like Beeper, he logs in on the service's own page in a
 *  login window of the desktop shell (window.desktop), never by giving the bridge a password:
 *  Meta flagged the password route (Messenger iOS API) on 2026-11-03 and forced a password reset.
 *  Gmail signs in on Google's page in Karchi's own browser, where Google knows him (a new browser gets
 *  "couldn't verify it's you"), and he pastes the address Google sends him back to; an app password
 *  stays as the other way in. Outlook and Teams sign in the same way on Microsoft's page (server/microsoft). */
export const LINKS: LinkApp[] = [
  // The Meta bridge searches people but keeps no contact list: GET /contacts answers 404.
  { id: 'messenger', name: 'Messenger', icon: '/messenger.ico', base: '/_bridges/messenger/_matrix/provision/v3', flow: 'facebook', noContactList: true, multi: true },
  // guardsRelogin: its bridge refuses another account's cookies when a login is signed in again (our patch,
  // server/bridges/instagram-relogin.patch), so that login's id may go with the new sign-in.
  { id: 'instagram', name: 'Instagram', icon: '/instagram.png', base: '/_bridges/instagram/_matrix/provision/v3', flow: 'instagram', noContactList: true, guardsRelogin: true, multi: true },
  // WhatsApp pairs as a linked device: Karchi scans a QR code with his phone. Pairing by phone number
  // and code stays as a fallback; on 2026-11-05 WhatsApp accepted the code but never finished pairing.
  // No login window is needed, so it works outside the desktop app too.
  {
    id: 'whatsapp', name: 'WhatsApp', icon: '/whatsapp.webp', base: '/_bridges/whatsapp/_matrix/provision/v3', flow: 'qr', anywhere: true, multi: true,
    otherFlow: { qr: ['phone', T('Pripojiť kódom cez telefónne číslo')], phone: ['qr', T('Pripojiť QR kódom')] },
    // Menu names as in WhatsApp's English help; the app shows them in its own language.
    hints: {
      qr: T('Na mobile vo WhatsAppe: Settings → Linked devices → Link a device, a naskenuj tento kód.'),
      code: T('Na mobile vo WhatsAppe: Settings → Linked devices → Link a device → Link with phone number instead, a zadaj tento kód.'),
    },
  },
  // Telegram pairs as a linked device (mautrix-telegram, QR code or phone number + code + optional 2FA password).
  // No login window is needed, so it works outside the desktop app too.
  {
    id: 'telegram', name: 'Telegram', icon: '/telegram.svg', base: '/_bridges/telegram/_matrix/provision/v3', flow: 'qr', anywhere: true, multi: true,
    otherFlow: { qr: ['phone', T('Pripojiť kódom cez telefónne číslo')], phone: ['qr', T('Pripojiť QR kódom')] },
    hints: {
      qr: T('Na mobile v Telegrame: Settings → Devices → Link Desktop Device, a naskenuj tento kód.'),
    },
    fields: {
      'fi.mau.telegram.login.code': { name: T('Prihlasovací kód'), description: T('Kód, ktorý Telegram poslal do tvojej appky alebo cez SMS.') },
      'fi.mau.telegram.login.password': { name: T('Heslo (2FA)'), description: T('Ak máš v Telegrame zapnuté dvojstupňové overenie.') },
    },
  },
  // Any number of Gmail addresses, each its own login (multi): the bridge has no people to search.
  {
    id: 'gmail', name: 'Gmail', icon: '/gmail.ico', base: '/_bridges/gmail/_matrix/provision/v3', flow: 'google',
    beta: true, anywhere: true, multi: true, noContactList: true, noSearch: true,
    otherFlow: { google: ['password', T('Pripojiť heslom aplikácie')], password: ['google', T('Pripojiť cez Google')] },
  },
  // Outlook mail and Teams chats: any number of Microsoft accounts each, signed in separately (one bridge, two APIs).
  {
    id: 'outlook', name: 'Outlook', icon: '/outlook.png', base: '/_bridges/outlook/_matrix/provision/v3', flow: 'microsoft',
    anywhere: true, multi: true, noContactList: true, noSearch: true,
  },
  {
    id: 'teams', name: 'Teams', icon: '/teams.png', base: '/_bridges/teams/_matrix/provision/v3', flow: 'microsoft',
    anywhere: true, multi: true, noContactList: true,
  },
  // Karchi's account on another Matrix server (matrix.org, beeper.com): one login, its own encrypted device "Weft";
  // a chat starts by @name:server or a room by #alias:server in Ctrl+N (github.com/Gooder24/matrix-matrix).
  {
    id: 'matrix', name: 'Matrix', icon: '/matrix.svg', base: '/_bridges/matrix/_matrix/provision/v3', flow: 'password',
    beta: true, anywhere: true, noContactList: true, noSearch: true,
    otherFlow: { password: ['token', T('Pripojiť prístupovým tokenom')], token: ['password', T('Pripojiť heslom')] },
    // The bridge (github.com/Gooder24/matrix-matrix) names its fields in English: Weft shows them in its own language,
    // and a token sign-in starts at Beeper's server.
    fields: {
      homeserver: { name: T('Server'), description: T('matrix.org alebo adresa tvojho servera; prázdne vezme server z mena') },
      username: { name: T('Používateľ'), description: T('@ty:matrix.org alebo len meno') },
      password: { name: T('Heslo') },
      token: { name: T('Prístupový token'), description: T('Token relácie, ktorú si necháš; odhlásenie vo Wefte ju neukončí.') },
    },
    defaults: { token: { homeserver: 'https://matrix.beeper.com' } },
    instructions: T('Prihlás sa do svojho Matrix účtu. Weft si pridá vlastné zariadenie s vlastnými kľúčmi.'),
  },
  // X direct messages (mautrix-twitter, Karchi's account only): the bridge's cookie step signs in on x.com in the shell's
  // login window, out through asus as x270 blocks x.com. No contact list or search; a chat starts by @username.
  {
    id: 'x', name: 'X', icon: '/x.svg', base: '/_bridges/twitter/_matrix/provision/v3', flow: 'cookies',
    beta: true, noContactList: true, noSearch: true,
  },
  {
    id: 'discord', name: 'Discord', icon: '/discord.png', legacy: '/_bridges/discord/_matrix/provision/v1',
    // The legacy Discord bridge has no cookie step: the shell picks the token from the web client's API calls.
    login: {
      url: 'https://discord.com/login',
      wait_for_url_pattern: '^https://discord\\.com/channels/',
      fields: [{ id: 'token', required: true, sources: [{ type: 'request_header', name: 'Authorization', request_url_regex: '^https://discord\\.com/api/' }] }],
    },
  },
];

/** bridgev2 provisioning with Matrix auth: the bridge wants the user id next to the token. */
export const prov = <R = Obj>(app: LinkApp, method: string, path: string, body?: unknown): Promise<R> =>
  call<R>(method, `${path}${path.includes('?') ? '&' : '?'}user_id=${q(S.userId as string)}`, body ?? (method === 'POST' ? {} : undefined), app.base);

export let linksRun = 0;
export async function refreshLinks() {
  S.linksAt = Date.now();
  const run = ++linksRun;
  const fresh: Record<string, Login[] | null> = {};
  await Promise.all(LINKS.map(async (app) => {
    try {
      if (app.legacy) {
        const ping = await call<{ Discord?: { logged_in?: boolean; id: string; connected?: boolean } }>('GET', '/ping', undefined, app.legacy);
        fresh[app.id] = ping.Discord?.logged_in
          ? [{ id: ping.Discord.id, name: 'Discord', state: { state_event: ping.Discord.connected ? 'CONNECTED' : 'CONNECTING' } }]
          : [];
      } else {
        const who = await prov<{ logins?: Login[]; network?: unknown }>(app, 'GET', '/whoami');
        // An SPA fallback (HTML 200 parsed as {}) has neither logins nor network: treat as unoffered (404).
        if (!('logins' in who) && !('network' in who)) throw Object.assign(new Error('not offered'), { status: 404 });
        fresh[app.id] = who.logins || [];
      }
      S.linksAbsent.delete(app.id);
    } catch (err) {
      fresh[app.id] = null;
      if (notOffered((err as CallError).status)) S.linksAbsent.add(app.id); // not offered here: Settings leaves it out
    }
  }));
  // An older answer that comes after a newer one (a check while a sign-in finished) never wins.
  if (run !== linksRun) return;
  const before = JSON.stringify(S.links);
  Object.assign(S.links, fresh);
  // A bar hidden for one breakage shows again when the account breaks the next time.
  if (S.dismissed) { const now = new Set(downAccounts().map(downKey)); for (const k of S.dismissed) if (!now.has(k)) S.dismissed.delete(k); }
  // The inbox bar follows a login that broke or came back, not only Settings; never under a login form.
  if (S.view === 'main' && S.panel !== 'link' && JSON.stringify(S.links) !== before) renderSoon();
  else if (S.panel === 'settings') renderPanelSoon();
}

/** Bridge states change without Weft asking: the Meta and WhatsApp bridges' bots post each change into their rooms
 *  (applySync), and Gmail, Outlook, Teams and Discord are asked every 5 minutes while Weft is in sight. */
export let linksTimer: ReturnType<typeof setTimeout> | null = null;
export function linksSoon(ms = 1000) {
  clearTimeout(linksTimer!);
  linksTimer = setTimeout(() => { if (S.token && S.view === 'main' && !S.offline) refreshLinks(); }, ms);
}
setInterval(() => { if (document.visibilityState === 'visible' && Date.now() - (S.linksAt || 0) > 5 * 60e3) linksSoon(0); }, 60e3);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - (S.linksAt || 0) > 60e3) linksSoon(0); });

/** A login the bridge lost for good: only signing in again brings it back (Meta ends its web sessions by itself now
 *  and then: BAD_CREDENTIALS, "xs cookie was deleted"). A reconnect the bridge does itself is not one. */
export const signedOut = (l: Login | null | undefined) => {
  const s = l?.state;
  return !!s && (['BAD_CREDENTIALS', 'LOGGED_OUT'].includes(s.state_event as string) || s.user_action === 'RELOGIN'
    || (s.state_event === 'UNKNOWN_ERROR' && /logged out|relogin|not logged in/i.test((s.message as string | undefined) || '')));
};

/** Signs a lost login (or a network whose login is gone: null) in again. Only a bridge that refuses another account
 *  gets the login's id: with it, finishing as another account would delete this login. Without it the same account
 *  takes its own login back (its chats stay) and another account becomes a second login. */
export const signInAgain = (app: LinkApp, login: Login | null) => startLink(app, app.flow, app.guardsRelogin ? login : null, login || {});

/** `full`: Outlook and Teams ask for every feature ticked even right after a refused or closed full sign-in. */
export const linkStartPath = (flow: string, login: Login | null | undefined, full?: boolean) => `/login/start/${flow}${login ? `?login_id=${q(login.id)}` : full ? '?full=1' : ''}`;

export function startLink(app: LinkApp, flow: string = app.flow!, relogin: Login | null = null, again: LinkAgain | null = null) {
  S.panel = 'link';
  const l: LinkFlow = S.link = { app, flow, relogin, again, id: null, step: null, error: '', busy: true };
  render();
  if (!window.desktop && !app.anywhere) return;
  if (app.legacy) return discordLogin(l);
  // Outlook and Teams sign in only once the feature choice being saved is on the bridge, whichever button started it.
  (app.flow === 'microsoft' ? msFeat.chain : Promise.resolve())
    .then(() => (S.link === l ? prov<LinkStep>(app, 'POST', linkStartPath(flow, relogin, again?.full)) : null)) // closed while waiting: no sign-in
    .then((step) => { if (step && S.link === l) { l.id = step.login_id; advance(step); } })
    .catch((err: Error) => { if (S.link === l) { l.error = err.message; l.busy = false; render(); } });
}

/** Drops the bridge's current login and starts the app's other way in (WhatsApp: QR or phone code). */
export function switchFlow(flow: string) {
  const l = S.link!;
  if (l.id) prov(l.app, 'POST', `/login/cancel/${q(l.id)}`).catch(() => {});
  startLink(l.app, flow, l.relogin, l.again);
}

/** QR login steps: the generator loads the first time a bridge shows one. */
export let qrcode: QRCodeFactory | null = null;
export function qrImage(data: string): HTMLElement {
  if (!qrcode) {
    import('qrcode-generator').then((m) => { qrcode = m.default; render(); });
    return h('p', {}, T('Kreslím QR kód…'));
  }
  const qr = qrcode(0, 'L');
  qr.addData(data);
  qr.make();
  // Whole pixels per module and a 4-module white margin keep it sharp and scannable in the dark theme.
  const cell = Math.max(2, Math.floor(260 / (qr.getModuleCount() + 8)));
  return h('img', { class: 'qr', src: qr.createDataURL(cell), alt: T('QR kód') });
}

/** Shows the bridge's next login step, or finishes when the account is connected. */
export function advance(step: LinkStep) {
  const l = S.link;
  if (!l) return;
  if (step.type === 'complete') {
    S.link = null;
    S.panel = 'settings';
    S.setTab = 'accounts';
    S.acctOpen = l.app.id; // the network's row opens, so the new account is in sight
    if (S.msConsent) delete S.msConsent[l.app.id];
    refreshLinks();
    render();
    // Signed in again as somebody else: that is a second login, and the lost one still waits.
    const done = step.complete?.user_login_id;
    if (l.again?.id && done && String(done) !== String(l.again.id)) {
      // After the paint, so it stands over Settings and not over the closed login.
      setTimeout(() => alert(T`Prihlásil si sa iným účtom ${l.app.name}. ${l.again!.name || l.again!.id} ostáva odhlásený: prihlás sa znova jeho účtom, alebo ho v Nastaveniach odhlás.`), 50);
    }
    return;
  }
  l.step = step;
  l.busy = false;
  render();
  if (step.type === 'cookies') {
    window.desktop!.collect({ ...step.cookies, title: T`Prihlásenie: ${l.app.name}` })
      .then((values) => S.link === l && submitLink(values))
      .catch((err: Error) => { if (S.link === l) { l.error = err.message; render(); } });
  }
  if (step.type === 'display_and_wait') {
    prov<LinkStep>(l.app, 'POST', `/login/step/${q(l.id!)}/${q(step.step_id)}/display_and_wait`)
      .then((next) => S.link === l && advance(next))
      .catch((err: Error) => { if (S.link === l) { l.error = err.message; render(); } });
  }
}

export function submitLink(values: Record<string, string>) {
  const l = S.link!;
  l.busy = true;
  l.error = '';
  l.values = values;
  l.draft = null;
  render();
  prov<LinkStep>(l.app, 'POST', `/login/step/${q(l.id!)}/${q(l.step!.step_id)}/${l.step!.type}`, values)
    .then((next) => S.link === l && advance(next))
    .catch((err: ApiError) => {
      if (S.link !== l) return;
      // The Instagram bridge refuses cookies of another account on reconnect, which would replace the login.
      l.error = err.errcode === 'SK.KARCHI.WRONG_ACCOUNT'
        ? T('Prihlás sa do pôvodného Instagram účtu. Tento účet sa líši; pôvodné pripojenie ostalo zachované.')
        // Meta wants a check (confirm phone or email, "was this you"): it has to be finished before the login counts.
        : /challenge|checkpoint/i.test(err.message)
          ? T`${l.app.name} chce najprv overiť, že si to ty. Skús znova a overenie dokonči v prihlasovacom okne (alebo v appke ${l.app.name}); okno sa potom zavrie samo.`
          : err.message;
      // A Google address that is not one (nothing traded yet) leaves the sign-in open: paste the right one.
      if (l.step!['sk.karchi.open_url'] && err.errcode === 'SK.KARCHI.INVALID_INPUT') { l.busy = false; render(); return; }
      // Cookie login needs a deliberate retry; automatically reopening the window can loop on a challenge.
      if (l.step!.type === 'cookies') { l.busy = false; render(); return; }
      // A failed form step ends the login on the bridge: start a fresh one so the form works again.

      prov<LinkStep>(l.app, 'POST', linkStartPath(l.flow, l.relogin))
        .then((step) => { if (S.link === l) { l.id = step.login_id; advance(step); } })
        .catch(() => { if (S.link === l) { l.busy = false; render(); } });
    });
}

export function cancelLink() {
  const l = S.link;
  window.desktop?.cancelCollect();
  if (l?.id) prov(l.app, 'POST', `/login/cancel/${q(l.id)}`).catch(() => {});
  S.link = null;
  S.panel = 'settings';
  S.setTab = 'accounts';
  render();
}

export function discordLogin(l: LinkFlow) {
  window.desktop!.collect({ ...l.app.login, title: T('Prihlásenie: Discord') })
    .then((values) => call('POST', '/login/token', { token: values.token }, l.app.legacy))
    .then(() => S.link === l && advance({ type: 'complete' } as LinkStep))
    .catch((err: Error) => { if (S.link === l) { l.error = err.message; l.busy = false; render(); } });
  l.step = { type: 'window' } as LinkStep;
  l.busy = false;
  render();
}

export async function unlink(app: LinkApp, login: Login, label = app.name) {
  if (!confirm(T`Odhlásiť ${label}? Správy ostanú, nové prestanú chodiť.`)) return;
  try {
    if (app.legacy) await call('POST', '/logout', {}, app.legacy);
    else await prov(app, 'POST', `/logout/${q(login.id)}`);
  } catch (err) {
    alert(T`Odhlásenie ${label} zlyhalo: ${(err as Error).message}`);
  }
  refreshLinks();
}

/** One login step of a bridge: a form (user_input, cookies) or something to show and wait on. */
export function linkView(): HTMLElement {
  const l = S.link!;
  const step = l?.step;
  const head = h('h2', {}, h('img', { class: 'appicon', src: l.app.icon, alt: '' }), l.again ? T`Znova prihlásiť ${l.app.name}` : T`Pripojiť ${l.app.name}`,
    l.again?.name ? h('small', {}, ` · ${l.again.name}`) : null);
  const err = l.error ? h('div', { class: 'err' }, l.error) : null;
  const cancel = h('button', { class: 'ghost', type: 'button', onclick: cancelLink }, T('Zrušiť'));
  if (!window.desktop && !l.app.anywhere) {
    return h('div', { class: 'form inpanel' }, head,
      h('p', {}, T`${l.app.name} sa pripája v desktopovej appke Weft na x270: prihlásiš sa tam na stránke ${l.app.name} ako vždy.`), cancel);
  }
  const [flow, flowLabel] = l.app.otherFlow?.[l.flow] || [];
  const other = flow ? h('button', { class: 'ghost', type: 'button', onclick: () => switchFlow(flow) }, flowLabel) : null;
  if (!step) return h('div', { class: 'form inpanel' }, head, err || h('p', {}, T('Pripájam sa k mostu…')), h('div', { class: 'row' }, cancel, err ? other : null));
  if (step.type === 'cookies' || step.type === 'window') {
    return h('div', { class: 'form inpanel' }, head,
      h('p', {}, T`Prihlás sa v okne ${l.app.name}, ktoré sa otvorilo. Keď budeš prihlásený, okno sa samo zavrie.`), err, h('div', { class: 'row' }, err ? h('button', { class: 'primary', onclick: () => switchFlow(l.flow) }, T('Skúsiť znova')) : null, cancel));
  }
  if (step.type === 'display_and_wait') {
    const d = step.display_and_wait || {};
    // A failed wait ends the login on the bridge, so the code on screen no longer works.
    if (err) {
      return h('div', { class: 'form inpanel' }, head, err,
        h('div', { class: 'row' }, h('button', { class: 'primary', type: 'button', onclick: () => switchFlow(l.flow) }, T('Skúsiť znova')), cancel), other);
    }
    return h('div', { class: 'form inpanel' }, head,
      h('p', {}, l.app.hints?.[d.type!] || step.instructions || ''),
      d.data ? (d.type === 'qr' ? qrImage(d.data) : h('div', { class: 'code' }, d.data)) : null,
      h('div', { class: 'row' }, cancel, other));
  }
  const fields = step.type === 'cookies'
    ? (step.cookies?.fields || []).map((f): LinkField => ({ id: f.id, name: f.id, type: 'text', optional: !f.required, description: T`Cookie ${f.id} z ${step.cookies?.url || T('prehliadača')}` }))
    : (step.user_input?.fields || []).map((f): LinkField => (f.type === 'phone_number'
      ? { ...f, name: T('Telefónne číslo'), description: T('V medzinárodnom tvare, napríklad +421 905 123 456.') }
      : { ...f, ...l.app.fields?.[f.id], default_value: f.default_value || l.app.defaults?.[l.flow]?.[f.id] }));
  const inputs = fields.map((f): [LinkField, HTMLInputElement] => [f, (f.type === 'select'
    ? h('select', { name: f.id }, (f.options || []).map((o) => h('option', { value: o }, o)))
    : h('input', {
      name: f.id,
      type: f.type === 'password' ? 'password' : f.type === 'phone_number' ? 'tel' : 'text',
      // Never offer Weft's own saved login here: a bridge's password (an EduPage or Google app password) is another one.
      autocomplete: f.type === 'password' ? 'new-password' : f.type === '2fa_code' ? 'one-time-code' : 'off',
      required: !f.optional,
      // What is typed survives a re-render (a window focus redraws everything); after a failed submit only the
      // non-secret fields come back, and not a Google sign-in's address (its code works once).
      value: l.draft?.[f.id] ?? ((f.type !== 'password' && !step['sk.karchi.open_url'] && l.values?.[f.id]) || f.default_value || ''),
      oninput: (e: Event) => { (l.draft ||= {})[f.id] = (e.target as HTMLInputElement).value; },
      'data-root': `__link-${f.id}`,
    })) as HTMLInputElement]);
  return h('form', {
    class: 'form inpanel',
    onsubmit: (e: Event) => { e.preventDefault(); submitLink(Object.fromEntries(inputs.map(([f, el]): [string, string] => [f.id, el.value]))); },
  },
  head,
  (l.app.instructions || step.instructions) ? h('p', {}, l.app.instructions || step.instructions) : null,
  // A sign-in page to open in Karchi's browser (Gmail through Google, Outlook and Teams through Microsoft); the desktop
  // shell hands it to the default browser.
  step['sk.karchi.open_url'] ? h('div', { class: 'row' },
    h('button', { class: 'primary', type: 'button', onclick: () => window.open(step['sk.karchi.open_url'], '_blank', 'noopener') }, step['sk.karchi.open_label'] || T('Otvoriť Google'))) : null,
  inputs.map(([f, el]) => h('label', {}, f.name, el, f.description ? h('small', {}, f.description) : null)),
  err,
  h('div', { class: 'row' }, h('button', { class: 'primary', type: 'submit', disabled: l.busy }, l.busy ? T('Prihlasujem…') : T('Pokračovať')), cancel),
  other);
}

/** The shape every pane of Settings is built in (app/src/set-kit.ts). */
export const sk = setKit(h, () => renderPanel());

// Settings: one section at a time, chosen on the left (on a phone, tabs along the top). Arrow keys move
// between sections; a disconnected account shows on its section's name.
export const SET_TABS_ALL: [string, string][] = [['messages', T('Správy')], ['mail', T('Maily')], ['edupage', 'EduPage'], ['calendar', T('Kalendár')], ['feed', 'Feed'], ['accounts', T('Účty')], ['access', T('Prístupnosť')], ['labs', 'Labs']];
/** Pages of their own inside Účty (Karchi, 2026-12-14: „nech edupage je stránka sama osebe ale v accounts aj mail“):
 *  not in the menu, reached from their row in Účty, with „‹ Účty“ back; the menu shows Účty meanwhile. */
export const SET_PAGES: Record<string, string> = { edupage: 'accounts', mail: 'accounts' };
export function settingsTab(id: string) {
  S.setTab = id;
  renderPanel();
  const nav = SET_PAGES[id] ? null : document.querySelector<HTMLElement>(`.setnav [data-tab="${id}"]`);
  (nav || document.querySelector<HTMLElement>('.setpane [data-root="set-back"]'))?.focus();
}
export function settingsView(): HTMLElement {
  // Tabs of services this server does not offer this account stay out.
  const tabs = SET_TABS_ALL.filter(([id]) => !(id === 'mail' && !offered.mail()) && !(id === 'edupage' && S.edupage === false) && !(id === 'calendar' && cal.absent) && !(id === 'feed' && S.feedAbsent));
  const tab = tabs.some(([id]) => id === S.setTab) ? S.setTab : 'messages';
  const menu = tabs.filter(([id]) => !SET_PAGES[id]);
  const here = SET_PAGES[tab] || tab;
  const down = downAccounts();
  const pane = ({ messages: batchSettings, mail: mailSettings, edupage: eduSettings, calendar: calendarSettings, feed: feed.settings, accounts: accountSettings, access: accessSettings, labs: labsSettings } as Record<string, () => Child>)[tab]!();
  const move = (ev: KeyboardEvent) => {
    const step = ({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 } as Record<string, number>)[ev.key];
    if (!step) return;
    ev.preventDefault();
    const i = menu.findIndex(([id]) => id === here);
    settingsTab(menu[(i + step + menu.length) % menu.length]![0]);
  };
  const title = tabs.find(([id]) => id === tab)![1];
  return h('div', { class: 'settings', ...(tab === 'mail' ? { onkeydown: setKeys } : {}) },
    h('div', { class: 'setnav', role: 'tablist', 'aria-label': T('Nastavenia'), 'aria-orientation': 'vertical', onkeydown: move },
      h('h2', {}, T('Nastavenia')),
      menu.map(([id, label]) => h('button', {
        type: 'button', role: 'tab', 'data-tab': id, 'aria-selected': String(id === here), tabindex: id === here ? 0 : -1,
        class: id === here ? 'on' : '', onclick: () => settingsTab(id),
      }, h('span', {}, label), id === 'accounts' && down.length ? h('small', { class: 'setwarn' }, T`odpojené: ${down.length}`) : null))),
    h('div', { class: 'form inpanel setpane', 'data-scroll': `settings:${tab}`, role: 'tabpanel', 'aria-label': title },
      SET_PAGES[tab] ? h('div', { class: 'set-page', 'data-key': `page:${tab}` },
        h('button', { type: 'button', class: 'ghost set-back', 'data-root': 'set-back', onclick: () => settingsTab(SET_PAGES[tab]!) }, icon('chevron-left'), h('span', {}, tabs.find(([id]) => id === SET_PAGES[tab])![1])),
        h('h2', {}, title)) : null,
      pane));
}

// Settings → EduPage: how each type of school notice is made and shown, and which subjects are Karchi's. The bridge
// works out the facts from EduPage's own data (FACTS); everything here is his word over them (RULES), undone the same way.
export const KIND_HINTS: Record<string, string> = {
  znamka: T('Nová známka.'), homework: T('Úloha s termínom a materiálom.'), event: T('Písomky, akcie a voľno.'), signin: T('Prihlasovanie na akcie a voľby.'),
  student_absent: T('Chýbanie zapísané v triednej knihe.'), ospravedlnenka: T('Ospravedlnenie chýbania.'), testpridelenie: T('Test pridelený na EduPage.'),
  testvysledok: T('Výsledok testu.'), contest: T('Súťaže a výzvy.'), payments: T('Platby.'), strava_kredit: T('Kredit v jedálni.'),
  strava_vydaj: T('Výdaj obeda. Skryté: bridge ich ani nepošle.'), stravamenu: T('Jedálny lístok.'), pipnutie: T('Pípnutie kartou pri vchode. Skryté: bridge ich ani nepošle.'),
  lost: T('Nájdené veci.'), genotif: T('Oznamy EduPage všetkým žiakom.'),
  substitution: T('Len „nahraté nové suplovanie“ pre celú školu; tvoje suplované hodiny sú v kalendári.'), confirmation: T('Učiteľ potvrdil, že si prečítal tvoju správu.'),
};
export const SHOW_MODES: [string, string][] = [['inbox', T('V inboxe')], ['quiet', T('Potichu')], ['hidden', T('Skryť')]];
export const WHY: Record<string, string> = { rozvrh: 'rozvrh', 'známky': T('známky'), 'zoznam žiakov': T('menuje ťa medzi žiakmi'), 'skupina predmetu': T('píše tvojej skupine') };

export async function putRules(next: EduRules) {
  S.account[RULES] = next;
  render();
  await putAccount(RULES, next).catch(() => alert(T('Nastavenie sa neuložilo.')));
}
export function setKindRule(kind: string, patch: KindPatch) {
  const rules = eduRules();
  if ('show' in patch && MADE_BY_PREF[kind]) setPref(MADE_BY_PREF[kind]!, patch.show !== 'hidden');
  putRules({ ...rules, kinds: { ...rules.kinds, [kind]: { ...rules.kinds?.[kind], ...patch } } });
}
/** Checking a subject back to what EduPage says forgets Karchi's word on it. */
export function setSubjectMine(s: EduSubject, mine: boolean) {
  const rules = eduRules();
  const subjects = { ...rules.subjects };
  if (mine === (s.mine !== false)) delete subjects[s.id]; else subjects[s.id] = mine;
  putRules({ ...rules, subjects });
}
/** A type's mark as it shows now: its newest notice's (a subject colour needs one), else the rule's own. */
export function kindPreview(kind: string, notices: Ev[]) {
  const last = notices.findLast((ev) => ev.content['sk.karchi.edupage.kind'] === kind && (kindRule(kind).color !== 'subject' || noticeFact(ev)?.subject));
  if (last) return noticeLook(last);
  const rule = kindRule(kind);
  return { color: Cal.isHexColor(rule.color) ? rule.color : '', mark: EDU_ICONS[rule.icon] || EDU_KINDS[kind]?.[1] };
}
export function eduKindEditor(kind: string) {
  const rule = kindRule(kind);
  const pick = (on: boolean, attrs: Record<string, unknown>, ...kids: Child[]) => h('button', { type: 'button', 'aria-pressed': String(on), class: on ? 'on' : '', ...attrs }, ...kids);
  return h('div', { class: 'ekedit', 'data-key': `${kind}-edit` },
    h('small', {}, T('Farba')),
    h('div', { class: 'swatches' },
      pick(!rule.color, { onclick: () => setKindRule(kind, { color: '' }) }, T('Pôvodná')),
      pick(rule.color === 'subject', { onclick: () => setKindRule(kind, { color: 'subject' }) }, T('Podľa predmetu')),
      Cal.ACCENT_PALETTE.map((c) => pick(rule.color === c, { class: `sw${rule.color === c ? ' on' : ''}`, title: c, 'aria-label': c, style: { background: c }, onclick: () => setKindRule(kind, { color: c }) }))),
    h('small', {}, T('Značka')),
    h('div', { class: 'swatches' },
      pick(!rule.icon, { onclick: () => setKindRule(kind, { icon: '' }) }, T('Pôvodná')),
      Object.entries(EDU_ICONS).map(([id, mark]) => pick(rule.icon === id, { class: `ic${rule.icon === id ? ' on' : ''}`, 'aria-label': id, onclick: () => setKindRule(kind, { icon: id }) }, icon(mark as IconName)))));
}
export function eduSettings() {
  const facts = eduFacts();
  const rules = eduRules();
  const notices = eduAll().filter((ev) => ev.content.msgtype === 'm.notice' && ev.content[MARK]);
  const count = (pred: (ev: Ev) => unknown) => notices.filter(pred).length;
  const kindOfEv = (ev: Ev) => ev.content['sk.karchi.edupage.kind'] || '';
  const kinds = Object.keys(EDU_KINDS);
  const subjects: EduSubject[] = facts?.subjects || [];
  const hiddenIn = (id: string) => count((ev) => noticeFact(ev)?.subject === id && !subjectMine(id));
  const forOthers = count((ev) => noticeFact(ev)?.others);
  const login = S.logins[0];
  return [
    sk.section(T('Účet'), login
      ? sk.row({ lead: h('img', { class: 'appicon', src: '/edupage.png', alt: '' }), label: login.name, note: eduState(login) || T('pripojené'),
        control: h('button', { class: 'ghost danger', onclick: edupageLogout }, T('Odhlásiť EduPage')) })
      : sk.row({ lead: h('img', { class: 'appicon', src: '/edupage.png', alt: '' }), label: 'EduPage', note: T('nepripojené'),
        control: h('button', { class: 'primary', type: 'button', onclick: () => { S.panel = null; show('connect'); } }, T('Pripojiť')) })),
    sk.section(T('Typy oznamov'), sk.list('edu-kinds', kinds.map((kind) => {
      const rule = kindRule(kind);
      const n = count((ev) => kindOfEv(ev) === kind);
      const open = S.eduKindOpen === kind;
      return [
        sk.choice({ key: kind, cls: `ekind${open ? ' open' : ''}`, label: EDU_KINDS[kind]![0], note: `${(KIND_HINTS[kind] || '').replace(/\.$/, '') === EDU_KINDS[kind]![0] ? '' : KIND_HINTS[kind] || ''}${n ? ` ${T`Prišlo: ${n}.`}` : ''}`.trim(),
          lead: h('button', { type: 'button', class: 'ekmark', title: T('Farba a značka'), 'aria-expanded': String(open),
            onclick: () => { S.eduKindOpen = open ? null : kind; render(); } }, kindIcon(kind, kindPreview(kind, notices))),
          value: rule.show, options: SHOW_MODES, change: (id) => setKindRule(kind, { show: id }) }),
        open ? h('div', { class: 'set-sub', 'data-key': `${kind}-sub` }, eduKindEditor(kind)) : null,
      ];
    }))),
    sk.foot(T('Potichu: oznam je v inboxe, ale nesvieti ako nový. Klik na značku zmení jej farbu a tvar.')),
    sk.section(T('Moje predmety'),
      facts ? null : sk.row({ label: T('Zatiaľ všetky'), note: T('EduPage ešte neposlal, ktoré predmety sú tvoje; dovtedy sa ukazuje všetko.') }),
      sk.list('edu-subjects', subjects.map((s) => {
        const said = typeof rules.subjects?.[s.id] === 'boolean';
        const hidden = hiddenIn(s.id);
        const why = s.why?.length ? s.why.map((w) => WHY[w] || w).join(', ') : T('EduPage o ňom nič tvoje nehovorí');
        return sk.toggle({ key: s.id, cls: 'esubj', label: s.name, on: subjectMine(s.id), change: (on) => setSubjectMine(s, on),
          lead: h('i', { class: 'esubj-dot', style: { background: subjectColor(s.id) || 'var(--line-strong)' } }),
          note: [why, said ? T('nastavené ručne') : '', hidden ? T`skrytých oznamov: ${hidden}` : ''].filter(Boolean).join(', ') });
      })),
      facts ? sk.more({ id: 'edu-subjects-how', label: T('Ako Weft zistí moje predmety') }, () =>
        h('p', {}, T('Weft to zistí z EduPage sám: tvoj rozvrh, tvoje známky, keď ťa EduPage menuje medzi žiakmi alebo píše tvojej skupine predmetu. Oznamy predmetu, ktorý nie je tvoj, sa skryjú a jeho testy nejdú do kalendára. Tu to len opravíš. Farby sú z kalendára (EduPage rozvrh).'))) : null),
    sk.section(T('Iní žiaci'),
      sk.toggle({ label: T('Ukázať aj oznamy pre iných žiakov a skupiny'), on: !!rules.others, change: (on) => putRules({ ...eduRules(), others: on }),
        note: T`Keď EduPage menuje žiakov či skupinu bez teba.${forOthers ? T` Takých je ${forOthers}.` : ''}` })),
  ];
}

/** Účty: every account in one list; a disconnected one says so in its row. */
/** Discord servers Karchi switched off in Settings → Účty: their channels are in no list, search or count, in Weft
 *  and in `weft`. The bridge keeps them, so switching one back on is instant. { off: { [guild id]: name } } */
export const DISCORD_SERVERS = 'sk.karchi.discord.servers';
export const serversOff = (): Record<string, string> => (S.account[DISCORD_SERVERS]?.off as Record<string, string> | undefined) || {};
/** An old channel only the archive has is titled "Server / channel" (server/archive/history.ts). */
export const serverOff = (r: Room, off: Record<string, string>) => r.app === 'discord' && (r.serverId ? r.serverId in off
  : r.archiveOnly && Object.values(off).some((name) => r.bridgeName?.startsWith(`${name} / `)));

export async function loadDiscordServers() {
  try {
    S.discordServers = (await call<{ guilds?: Guild[] }>('GET', '/guilds', undefined, LINKS.find((a) => a.id === 'discord')!.legacy)).guilds || [];
  } catch {
    S.discordServers = null;
  }
  if (S.panel === 'settings') renderPanelSoon();
}

/** On: a server the bridge has not taken yet is bridged with all its channels (new messages only: the bridge
 *  fetches no channel history). Off: Weft only stops showing it. */
export async function setServerShown(g: Guild, on: boolean) {
  const off = { ...serversOff() };
  // A busy checkbox is disabled and loses the keyboard; it gets it back once the bridge answered.
  const had = (document.activeElement as HTMLElement | null)?.dataset?.root === `dcserver:${g.id}`;
  const back = () => { if (had && (!document.activeElement || document.activeElement === document.body)) document.querySelector<HTMLElement>(`[data-root="dcserver:${g.id}"]`)?.focus(); };
  if (on && g.bridging_mode === 'nothing') {
    S.serverBusy = g.id;
    render();
    try {
      await call('POST', `/guilds/${g.id}`, { auto_create_channels: true }, LINKS.find((a) => a.id === 'discord')!.legacy);
    } catch (err) {
      alert(T`Server ${g.name} sa nepripojil: ${(err as Error).message}`);
      return;
    } finally {
      S.serverBusy = null;
      loadDiscordServers().then(() => requestAnimationFrame(back)); // once the panel is drawn
    }
  }
  if (on) delete off[g.id]; else off[g.id] = g.name;
  if (!on && S.rooms.get(S.selected!)?.serverId === g.id) closeThread();
  await putAccount(DISCORD_SERVERS, { off }).catch(() => alert(T('Nastavenie sa neuložilo.')));
  render();
  back();
}

export function discordServers() {
  if (!S.links.discord?.length) return null;
  if (S.discordServers === undefined) { S.discordServers = 'loading'; loadDiscordServers(); }
  const list: Guild[] = Array.isArray(S.discordServers) ? [...(S.discordServers as Guild[])].sort((a, b) => a.name.localeCompare(b.name, 'sk')) : [];
  const off = serversOff();
  return [
    S.discordServers === null ? sk.row({ label: T('Servery'), note: T('Most Discordu neodpovedá.') }) : !Array.isArray(S.discordServers) ? sk.row({ label: T('Servery'), note: T('Zisťujem…') }) : null,
    sk.list('discord-servers', list.map((g) => sk.toggle({ key: g.id, label: g.name, note: S.serverBusy === g.id ? T('pripájam…') : T('server'), on: g.bridging_mode !== 'nothing' && !(g.id in off),
      disabled: S.serverBusy === g.id, change: (on) => setServerShown(g, on), input: { 'data-root': `dcserver:${g.id}` } }))),
    list.length ? h('p', {}, T('Zapnutý server má vo Wefte svoje kanály a chodia z neho nové správy; staršie než zapnutie tu nebudú. Vypnutý sa neukazuje vo Wefte ani vo weft.')) : null,
  ];
}

/** An account row that opens its options below it (`S.acctOpen`), by click, Enter or Space; it keeps the keyboard. */
export function openableAcct(id: string, src: string, name: string, sub: string) {
  const open = S.acctOpen === id;
  return h('button', {
    type: 'button', class: `set-row set-more acct click${open ? ' open' : ''}`, 'aria-expanded': String(open), 'data-key': `acct:${id}`, 'data-root': `acct:${id}`,
    onclick: () => { S.acctOpen = open ? null : id; render(); },
  },
    h('span', { class: 'set-lead' }, h('img', { class: 'appicon', src, alt: '' })),
    h('span', { class: 'set-text' }, h('span', { class: 'set-label' }, name), sub ? h('small', { class: 'set-note' }, sub) : null),
    icon('chevron-right'));
}

/** A row of Účty that opens a page of its own (SET_PAGES). */
export const pageRow = (id: string, lead: Child, name: string, sub: string) => h('button', {
  type: 'button', class: 'set-row set-more set-page-row', 'data-key': `page:${id}`, 'data-root': `page:${id}`, onclick: () => settingsTab(id),
}, h('span', { class: 'set-lead' }, lead), h('span', { class: 'set-text' }, h('span', { class: 'set-label' }, name), sub ? h('small', { class: 'set-note' }, sub) : null), icon('chevron-right'));

export function accountSettings() {
  const login = S.logins[0];
  return [
    sk.section(T('Siete'),
      S.edupage === false ? null : pageRow('edupage', h('img', { class: 'appicon', src: '/edupage.png', alt: '' }), 'EduPage',
        login ? login.name + (eduState(login) ? `, ${eduState(login)}` : '') : T('nepripojené')),
      LINKS.map((app) => {
        const logins = S.links[app.id];
        if (S.linksAbsent.has(app.id)) return null;
        // Outlook and Teams open even before the first account, so what Weft may do can be chosen before signing in.
        if (logins?.length || (logins && app.flow === 'microsoft')) return appAccounts(app, logins);
        return sk.row({ key: `acct:${app.id}`, cls: 'acct', lead: h('img', { class: 'appicon', src: app.icon, alt: '' }), label: appLabel(app),
          note: logins === undefined ? T('zisťujem…') : logins === null ? T('most neodpovedá') : T('nepripojené'),
          control: logins === null ? null : h('button', { class: 'primary', onclick: () => startLink(app) }, T('Pripojiť')) });
      })),
    offered.mail() ? sk.section(T('Maily'), pageRow('mail', icon('mail'), T('Maily podľa odosielateľov'), T('Gmail a Outlook: koho maily chceš v inboxe.'))) : null,
    connectorSettings(),
    botSettings(),
    phoneSettings(),
    callSettings(),
    beeperSettings(),
    sk.section(T('Weft na tomto zariadení'),
      sk.row({ key: 'acct:weft', label: T('Prihlásený'), note: S.userId || '', control: h('button', { class: 'ghost danger', type: 'button', onclick: signOutWeft }, T('Odhlásiť sa z Weftu')) })),
  ];
}

/* Settings → Účty → „Z mailov“: each connector on or off (server/connect, GET/PUT /_connect/connectors). Off stops
 * new items at once and keeps its chats; on again catches up on the last 30 days without repeating any. „Mazať maily“
 * (`trash`) moves each mail it took to Trash in Gmail or Outlook; a mail with a file stays. */
export async function loadConnectors(change?: { id: string; on?: boolean; trash?: boolean }) {
  try {
    const res = await fetch(change ? `/_connect/connectors/${q(change.id)}` : '/_connect/connectors', {
      method: change ? 'PUT' : 'GET', cache: 'no-store',
      headers: { Authorization: `Bearer ${S.token}`, ...(change ? { 'Content-Type': 'application/json' } : {}) },
      body: change ? JSON.stringify(change.trash === undefined ? { on: change.on } : { trash: change.trash }) : undefined,
    });
    if (!res.ok) throw Object.assign(new Error(String(res.status)), { status: res.status });
    S.connectors = ((await res.json()) as { connectors: Obj[] }).connectors;
  } catch (err) {
    if (change) alert(T('Nastavenie sa neuložilo.'));
    S.connectors = !change && notOffered((err as CallError).status) ? false : S.connectors ?? null;
  }
  renderPanelSoon();
}
export function connectorSettings() {
  const state = S.connectors;
  if (state === false) return null;
  return [
    sk.section(T('Z mailov'), CONNECTORS.filter((c) => !c.phone && !('bot' in c)).map(connectorRow)),
    sk.foot(T('Weft číta len maily, ktoré ti tieto služby už posielajú, a robí z nich chaty. Nikam sa neprihlasuje, takže ti účet nezablokujú.')),
  ];
}
export function connectorRow(c: Connector) {
  const state = S.connectors;
  if (state === false) return null; // no connectors on this server for this account
  const st = state?.find((x) => x.id === c.id);
  // Whether it works: when its newest mail came, and a mailbox that lost its login (then no new mail reaches it).
  const down = c.phone ? '' : downAccounts().filter((d) => d.id === 'gmail' || d.id === 'outlook').map((d) => d.name).join(', ');
  const last = c.phone || !st ? '' : down ? T`${down}: treba sa znova prihlásiť, nové maily neprídu.`
    : st.last ? T`Posledný mail: ${seenLabel(st.last as number)}.` : T('Zatiaľ žiadny mail.');
  const what = state === undefined ? T('zisťujem…') : !st ? T('služba neodpovedá')
    : st.on ? `${T`Chatov: ${st.chats}, správ: ${st.items}.`}${last ? ` ${last}` : ''}` : c.phone ? T('Vypnuté: čo telefón pošle, zahodí, chaty ostávajú.') : T('Vypnuté: nové maily nečíta, chaty ostávajú.');
  // What it does is its title: the line under it says how it stands.
  const row = sk.toggle({ key: `connector:${c.id}`, lead: h('img', { class: 'appicon', src: c.icon, alt: '' }), label: c.name, note: what, attrs: { title: c.about },
    on: !!st?.on, disabled: !st, change: (on) => loadConnectors({ id: c.id, on }) });
  if (!st?.on || typeof st.trash !== 'boolean') return row; // the phone's connectors have no mail
  return [row, h('div', { class: 'set-sub', 'data-key': `connector-sub:${c.id}` }, sk.toggle({ key: `connector-trash:${c.id}`, label: T('Mazať maily'),
    note: st.trash ? T`Mail, ktorý je už v chate, ide do Koša; s prílohou ostane. Presunuté: ${st.trashed}.` : null,
    on: st.trash, change: (trash) => loadConnectors({ id: c.id, trash }) }))];
}

/* Settings → Účty → „Telefón“: Karchi's phones with Weft Telefón (android/), which send SMS and the notifications of
 * the apps picked there (server/connect/phone.ts). „Pridať telefón“ shows a code for ten minutes; „Odpojiť“ ends that
 * phone's token at once. S.phones: undefined loading, null no answer, false not offered here; S.phoneCode the code being shown. */
export async function loadPhones(action?: { remove?: string; code?: boolean }) {
  try {
    const path = action?.remove ? `/_connect/phones/${q(action.remove)}` : action?.code ? '/_connect/phones/code' : '/_connect/phones';
    const res = await fetch(path, { method: action?.remove ? 'DELETE' : action?.code ? 'POST' : 'GET', cache: 'no-store', headers: { Authorization: `Bearer ${S.token}` } });
    if (!res.ok) throw Object.assign(new Error(String(res.status)), { status: res.status });
    const body = (await res.json()) as Obj & { phones: PhoneRow[] };
    if (action?.code) S.phoneCode = { ...body, since: (S.phones as Obj[] | undefined)?.length ?? 0 };
    else S.phones = body.phones;
    // A phone that claimed the code shows up in the list: the code goes away.
    if (S.phoneCode && !action?.code && ((S.phones as Obj[]).length > (S.phoneCode as PhoneCode).since || (S.phoneCode as PhoneCode).expires < Date.now())) S.phoneCode = null;
  } catch (err) {
    if (action) alert(T('Nepodarilo sa. Skús to znova.'));
    S.phones = !action && notOffered((err as CallError).status) ? false : S.phones ?? null;
  }
  renderPanelSoon();
  // While a code is shown, look every 5 s whether the phone came.
  clearTimeout((loadPhones as typeof loadPhones & { wait?: ReturnType<typeof setTimeout> }).wait);
  if (S.phoneCode) (loadPhones as typeof loadPhones & { wait?: ReturnType<typeof setTimeout> }).wait = setTimeout(() => { if (S.panel === 'settings' && S.phoneCode) loadPhones(); }, 5000);
}
export function phoneSettings() {
  const phones = S.phones;
  if (phones === false) return null;
  const code = S.phoneCode && (S.phoneCode as PhoneCode).expires > Date.now() ? (S.phoneCode as PhoneCode) : null;
  const when = (ts?: number) => ts ? seenLabel(ts) : T('ešte nič');
  // The phone reaches Weft on the address its certificate names (PHONE_URL on asus), not a tunnel or name this window uses.
  const base = (code && code.address) || location.origin;
  return sk.section(T('Telefón (beta)'),
    phones === undefined ? sk.row({ label: T('Telefóny'), note: T('zisťujem…') }) : phones === null ? sk.row({ label: T('Telefóny'), note: T('služba neodpovedá') })
      : (phones as PhoneRow[]).map((p) => sk.row({ key: `phone:${p.id}`, cls: 'acct', lead: h('img', { class: 'appicon', src: '/phone.svg', alt: '' }), label: p.name,
        note: T`Naposledy: ${when(p.seen)}, správ: ${p.items}`,
        control: h('button', { class: 'ghost danger', type: 'button', onclick: () => { if (confirm(T`Odpojiť ${p.name}? Prestane posielať; chaty ostanú.`)) loadPhones({ remove: p.id }); } }, T('Odpojiť')) })),
    phones === null ? null : sk.row({ key: 'phone:add', label: code ? T('Kód pre nový telefón') : T('Pridať telefón'), note: T('Appka Weft Telefón, Android 8 a novší, s Tailscale.'),
      control: h('button', { class: 'primary', type: 'button', onclick: () => loadPhones({ code: true }) }, code ? T('Nový kód') : T('Pridať telefón')) }),
    code ? h('div', { class: 'set-sub phonecode', 'data-key': 'phone:code' },
      h('p', {}, T('V appke Weft Telefón zadaj:')),
      h('p', {}, T('Adresa'), ' ', h('code', {}, base)),
      h('p', {}, T('Kód'), ' ', h('code', { class: 'big' }, code.code)),
      h('small', {}, T`Platí do ${timeLabel(code.expires)}, len pre jeden telefón. Keď sa telefón spojí, objaví sa tu.`),
      h('p', {}, T('Appku si stiahneš v telefóne z tejto adresy:'), ' ', h('code', {}, `${base}/_connect/phone/weft-telefon.apk`))) : null,
    // SMS, the apps' chats, then the networks from notifications (Snapchat…): a long list shows its first five.
    sk.list('phone-nets', CONNECTORS.filter((c) => c.phone).map(connectorRow)),
    sk.more({ id: 'phone-how', label: T('Čo appka Weft Telefón robí') }, () => [
      h('p', {}, T('Appka Weft Telefón (Android 8 a novší, s Tailscale) posiela SMS a notifikácie appiek, ktoré si v nej vyberieš. Číta len to, čo už máš v telefóne, takže ti žiadny účet nezablokujú.')),
      h('p', {}, T('Keď v nej zapneš „Posielať z Weftu“, odpíšeš odtiaľto: v chate SMS ako SMS, v chate appky na konkrétnu správu cez jej notifikáciu. Beta: zatiaľ neodskúšané na skutočnom telefóne.')),
      h('p', {}, T('Snapchat, TikTok, Threads, Bump, BeReal a Locket nemajú most, ktorý by účet neohrozil. Keď ich v appke zaškrtneš, ich notifikácie prídu ako chat ku každému človeku (aj s jeho obrázkom) a spoja sa s jeho chatmi na iných sieťach. Snap samotný sa otvára v Snapchate.'))]));
}

/** Settings → Prístupnosť: where links this computer blocks and a person's profile open (this device only; Weft's
 *  windows only in the desktop app). One choice for both, BROWSER_PREF; the shell reads it too (desktop/main.js linkWanted). */
export function accessSettings() {
  const can = canFollowWindow();
  const inWeft = can && weftBrowser();
  const pick = (weft: boolean) => { if (weft) localStorage.removeItem(BROWSER_PREF); else localStorage.setItem(BROWSER_PREF, 'browser'); render(); };
  // data-root: the panel is drawn anew on each change, and the choice keeps the keyboard.
  return sk.section(T('Prehliadač'),
    sk.choice({ label: T('Odkazy a profily'), value: inWeft ? 'weft' : 'browser', options: [['weft', T('Vo Wefte')], ['browser', T('V prehliadači')]],
      change: (v) => pick(v === 'weft'), disabled: (v) => v === 'weft' && !can, button: (v) => ({ 'data-root': `browser:${v}` }), wide: true,
      note: !can ? T('Vo Wefte to ide len v appke Weft na počítači. Len na tomto zariadení.')
        : inWeft ? T('Blokovaný odkaz a profil otvorí okno Weftu cez asus, len tú stránku. Len na tomto zariadení.')
          : T('Odkazy aj profily idú do tvojho prehliadača, blokované ostanú blokované. Len na tomto zariadení.') }),
    inWeft ? sk.more({ id: 'browser-how', label: T('Ako funguje okno Weftu') }, () => [
      h('p', {}, T('Odkaz, ktorý tento počítač blokuje (Instagram, Facebook, X), sa otvorí v okne, ktoré ide cez asus a ukáže len tú stránku. Klik inam ide do prehliadača, ak ho neblokuje, inak nikam.')),
      h('p', {}, T('Profil z Ctrl+N → Hľadať mimo kontaktov ukáže len meno a Sledovať či Pridať priateľa. Prihlásenie zdieľajú s oknom hovorov.'))]) : null);
}

/** The way out of the desktop shell's call windows: their own logins (never the bridges') are forgotten at once. */
export function callSettings() {
  if (!window.desktop?.forgetCalls) return null;
  const nets = window.desktop.callNetworks || [];
  const names = nets.filter(callWindow).map((id) => appOf(id)?.name || id).join(', ');
  return sk.section(T('Okno hovorov'),
    nets.includes('discord') ? sk.toggle({ label: T('Discord v okne hovoru (beta)'), on: discordBeta(),
      change: (on) => { if (on) localStorage.setItem(DISCORD_BETA, '1'); else localStorage.removeItem(DISCORD_BETA); render(); },
      note: T('Discord automatizáciu účtu zakazuje: riziko je malé, nie nulové. Len na tomto zariadení.') }) : null,
    nets.includes('discord') ? sk.more({ id: 'calls-discord-how', label: T('Ako volá Discord v okne') }, () =>
      h('p', {}, T('Telefón v DM otvorí chat v okne Weftu a okno samo stlačí hovor; v skupinovom DM zazvoní celej skupine. Keď je ten chat v okne už otvorený, zavoláš v ňom sám, a klik na iný DM bežiaci hovor zloží.'))) : null,
    sk.row({ label: T('Prihlásenie okna hovorov'), note: T`Hovor cez ${names} má vlastné prihlásenie; most ostáva prihlásený zvlášť.`,
      control: h('button', { class: 'ghost danger', type: 'button', onclick: async () => {
        if (!confirm(T('Zavrieť okno hovorov a odhlásiť ho?'))) return;
        try { await window.desktop!.forgetCalls(); alert(T('Okno hovorov je odhlásené.')); } catch { alert(T('Odhlásenie okna hovorov sa nepodarilo.')); }
      } }, T('Odhlásiť')) }));
}
