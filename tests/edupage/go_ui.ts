// Weft's client against the EduPage bridge in Go (github.com/Gooder24/matrix-edupage) in Weft's mode, on a throwaway
// Tuwunel "weft.test" and the bridge's own stand-in for edupage.org (its tests/fakeserve, made-up school and people).
// Nothing leaves 127.0.0.1.
//
//   TUWUNEL=~/matrix-spike/bin/tuwunel tools/browser-slot bun tests/edupage/go_ui.ts
//
// It builds MATRIX_EDUPAGE (default ~/matrix-edupage) with the `go` on PATH, or takes BRIDGE_BIN and FAKE_BIN. Checks,
// through the page: the sign-in form in Slovak, signing in, the one EduPage room with the school's messages, „Komu“
// from the bridge's /weft/contacts, a message to a subject group reaching EduPage with ✓ in Weft, an important message confirmed on
// EduPage once its thread is opened in Weft, and an attachment copied through /weft/attachment.
import { execFileSync, spawn, type ChildProcess, type StdioOptions } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import * as readline from 'node:readline';
import puppeteer, { type Browser } from 'puppeteer-core';

// Parsed JSON answers (Matrix, the bridge, the fake) differ per endpoint; each check reads only the fields it names.
type Body = any;
type Fake = { control: string; template: string };
type Ev = { event_id: string; sender: string; content?: { body?: string } };
// The page's test hook (window.__weft, appended to app.js below): only what these checks read.
type WeftHook = {
  S: {
    homeSynced: boolean; edupage: boolean; view: string; logins?: Body[]; roomId: string | null; userId: string | null;
    events: Map<string, Ev>; selected: string | null; eduSent: Set<string>; overlay: Record<string, unknown>;
    eduSchool: { role?: string; recipients: { id: string }[] }; eduNews: Record<string, { to: { id: string }[] }>;
  };
  show(view: string): void;
  render(): void;
  openNewChat(): void;
  threads(): { root: Ev; replies: Ev[] }[];
  bridge(method: string, route: string, body?: unknown): Promise<Body>;
  eduBridge(method: string, route: string, body?: unknown): Promise<Body>;
};
declare global {
  interface Window {
    __weft: WeftHook;
  }
}

const ROOT = path.resolve(import.meta.dir, '../..');
const TUWUNEL = (process.env.TUWUNEL || 'tuwunel').replace(/^~/, os.homedir());
const SRC = (process.env.MATRIX_EDUPAGE || '~/matrix-edupage').replace(/^~/, os.homedir());
const secret = (): string => crypto.randomBytes(16).toString('hex');
let failed = 0;
const check = (name: string, ok: unknown, info: unknown = ''): void => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info && !ok ? ` (${String(info).slice(0, 400)})` : ''}`); };
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until<T>(fn: () => T | PromiseLike<T>, seconds = 30): Promise<Awaited<T> | undefined> {
  const end = Date.now() + seconds * 1e3;
  let v: Awaited<T> | undefined;
  while (Date.now() < end) {
    try { v = await fn(); } catch { v = undefined; }
    if (v) return v;
    await pause(200);
  }
  return v;
}
const freePort = (): Promise<number> => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as net.AddressInfo; s.close(() => resolve(port)); });
});

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'weft-edupage-go-'));
const procs: ChildProcess[] = [];
function start(cmd: string, args: string[], log: string, stdio?: StdioOptions): ChildProcess {
  const out = fs.openSync(path.join(base, log), 'a');
  const p = spawn(cmd, args, { stdio: stdio || ['ignore', out, out] });
  procs.push(p);
  return p;
}
function build(what: string, pkg: string): string {
  const bin = path.join(base, what);
  execFileSync('go', ['build', '-o', bin, pkg], { cwd: SRC, stdio: 'inherit' });
  return bin;
}

async function api(url: string, method: string, p: string, body: unknown, token?: string): Promise<{ status: number; data: Body }> {
  const res = await fetch(url + p, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: Body;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

const TYPES: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', json: 'application/json', png: 'image/png', ico: 'image/x-icon', webp: 'image/webp', woff2: 'font/woff2' };

(async () => {
  let browser: Browser | undefined;
  try {
    const bin = process.env.BRIDGE_BIN || build('matrix-edupage', './cmd/matrix-edupage');
    const fakeBin = process.env.FAKE_BIN || build('fakeserve', './tests/fakeserve');
    const fakeProc = start(fakeBin, [], 'fake.log', ['pipe', 'pipe', 'inherit']);
    const fake: Fake = JSON.parse(await new Promise<string>((resolve) => readline.createInterface({ input: fakeProc.stdout! }).once('line', resolve)));
    const writes = async (part: string): Promise<Body[]> => (await fetch(`${fake.control}/writes?part=${part}`)).json();

    const [hsPort, pb] = [await freePort(), await freePort()];
    const reg = secret();
    const apps = path.join(base, 'appservices');
    fs.mkdirSync(apps);
    const [asToken, hsToken, dpToken, provSecret] = [secret(), secret(), secret(), secret()];
    fs.writeFileSync(path.join(apps, 'edupage.yaml'), `id: edupage
url: http://127.0.0.1:${pb}
as_token: ${asToken}
hs_token: ${hsToken}
sender_localpart: edupagebot
rate_limited: false
receive_ephemeral: true
de.sorunome.msc2409.push_ephemeral: true
namespaces:
  users:
  - regex: '^@edupagebot:weft\\.test$'
    exclusive: true
  - regex: '^@edupage_.*:weft\\.test$'
    exclusive: true
`);
    fs.writeFileSync(path.join(apps, 'doublepuppet.yaml'), `id: doublepuppet
url: null
as_token: ${dpToken}
hs_token: ${secret()}
sender_localpart: doublepuppet
rate_limited: false
namespaces:
  users:
  - regex: '@.*:weft\\.test'
    exclusive: false
`);
    fs.mkdirSync(path.join(base, 'hs'));
    const conf = path.join(base, 'hs', 'tuwunel.toml');
    fs.writeFileSync(conf, ['[global]', 'server_name = "weft.test"', `database_path = "${path.join(base, 'hs', 'db')}"`,
      'address = ["127.0.0.1"]', `port = ${hsPort}`, 'allow_registration = true', `registration_token = "${reg}"`,
      'allow_federation = false', 'new_user_displayname_suffix = ""', 'log = "warn"', 'log_colors = false',
      `appservice_dir = "${apps}"`, ''].join('\n'));
    start(TUWUNEL, ['-c', conf], 'tuwunel.log');
    const local = `http://127.0.0.1:${hsPort}`;
    check('the homeserver starts', await until(async () => (await fetch(`${local}/_matrix/client/versions`)).ok));
    const body = { username: 'karchi', password: `pw-${reg}`, initial_device_display_name: 'test' };
    let r = await api(local, 'POST', '/_matrix/client/v3/register', body);
    if (r.status === 401) r = await api(local, 'POST', '/_matrix/client/v3/register', { ...body, auth: { type: 'm.login.registration_token', token: reg, session: r.data.session } });
    if (r.status !== 200) throw new Error(`register: ${JSON.stringify(r.data)}`);
    const karchi: { id: string; token: string } = { id: r.data.user_id, token: r.data.access_token };

    // The settings asus's config.yaml has for Weft's mode, with this test's servers and secrets.
    const config = path.join(base, 'config.yaml');
    fs.writeFileSync(config, `network:
    edupage_url: ${fake.template}
    poll_interval: 2s
    recent_days: 7
    initial_days: 0
    settle_days: 7
    arrivals: false
    meals: false
    max_file_size: 26214400
    weft:
        enabled: true
bridge:
    personal_filtering_spaces: false
    permissions:
        "${karchi.id}": admin
matrix:
    message_status_events: true
database:
    type: sqlite3-fk-wal
    uri: file:${path.join(base, 'bridge.db')}?_txlock=immediate
homeserver:
    address: ${local}
    domain: weft.test
appservice:
    address: http://127.0.0.1:${pb}
    hostname: 127.0.0.1
    port: ${pb}
    id: edupage
    bot:
        username: edupagebot
    as_token: ${asToken}
    hs_token: ${hsToken}
    username_template: edupage_{{.}}
double_puppet:
    secrets:
        weft.test: as_token:${dpToken}
provisioning:
    shared_secret: ${provSecret}
    allow_matrix_auth: true
logging:
    min_level: debug
    writers:
    - type: stdout
      format: json
`);
    start(bin, ['-c', config, '-n'], 'bridge.log');
    const PROV = `http://127.0.0.1:${pb}/_matrix/provision/v3`;
    check('the bridge starts', await until(async () => (await fetch(`${PROV}/whoami?user_id=${encodeURIComponent(karchi.id)}`, { headers: { Authorization: `Bearer ${karchi.token}` } })).ok));

    // Weft as on asus: the app from this tree, the homeserver behind it, /_bridges/edupage/ to the bridge; every other
    // Weft service answers 404 (not offered). A copy of app/ with one test-only line that hands the page's state over.
    const stage = path.join(base, 'app');
    // the client built from app/src (APP_DIR: another tree's app/, built from that tree)
    execFileSync('bun', ['tools/build-app.ts', '--flat', stage], { cwd: process.env.APP_DIR ? path.dirname(path.resolve(process.env.APP_DIR)) : ROOT, stdio: 'inherit' });
    fs.appendFileSync(path.join(stage, 'app.js'), '\nwindow.__weft = { S, show, render, bridge, eduBridge, openNewChat, threads };\n');
    browser = await puppeteer.launch({ executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox', '--lang=sk-SK'] });
    const page = await browser.newPage();
    const errors: string[] = [];
    const bridged: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('dialog', (d) => d.accept());
    await page.setViewport({ width: 1342, height: 800 });
    await page.evaluateOnNewDocument((t: string, u: string) => {
      if (navigator.serviceWorker) navigator.serviceWorker.register = () => Promise.reject(new Error('test'));
      localStorage.setItem('ep_token', t); localStorage.setItem('ep_user', u); localStorage.setItem('ep_show_all', '1');
    }, karchi.token, karchi.id);
    await page.setRequestInterception(true);
    page.on('request', async (req) => {
      const u = new URL(req.url());
      if (u.origin !== local) return req.continue();
      if (u.pathname.startsWith('/_bridges/edupage/')) {
        const rest = u.pathname.slice('/_bridges/edupage'.length);
        bridged.push(`${req.method()} ${rest}`);
        try {
          const res = await fetch(`http://127.0.0.1:${pb}${rest}${u.search}`, { method: req.method(), headers: req.headers(), body: req.postData() ?? undefined });
          return req.respond({ status: res.status, contentType: res.headers.get('content-type') || 'application/json', body: Buffer.from(await res.arrayBuffer()) });
        } catch (err) { return req.respond({ status: 502, body: String(err) }); }
      }
      if (u.pathname.startsWith('/_matrix/')) return req.continue();
      if (u.pathname.startsWith('/_') || u.pathname === '/release.json') return req.respond({ status: 404, contentType: 'application/json', body: '{"errcode":"M_NOT_FOUND"}' });
      const file = path.join(stage, u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname.slice(1)));
      if (file.startsWith(stage) && fs.existsSync(file) && fs.statSync(file).isFile()) {
        return req.respond({ status: 200, contentType: TYPES[file.split('.').pop()!] || 'application/octet-stream', body: fs.readFileSync(file) });
      }
      return req.respond({ status: 404, body: '' });
    });
    await page.goto(`${local}/`, { waitUntil: 'domcontentloaded' });
    check('Weft opens', !!(await until(() => page.evaluate(() => !!window.__weft?.S.homeSynced), 30)));

    // Settings' „Pripojiť“ on EduPage: the connect view with the Go bridge's fields in Slovak.
    await until(() => page.evaluate(() => window.__weft.S.edupage === true), 20);
    await page.evaluate(() => window.__weft.show('connect'));
    await until(() => page.$('form.form input[name=username]'), 20);
    const form = await page.evaluate(() => ({
      labels: [...document.querySelectorAll('form.form label')].map((l) => l.firstChild?.textContent?.trim()),
      text: (document.querySelector('form.form') as HTMLElement | null)?.innerText || '',
    }));
    check('the sign-in form speaks Slovak', ['Meno alebo e-mail', 'Heslo', 'Škola'].every((x) => form.labels.includes(x)) && form.text.includes('Prihlás sa rovnako ako na edupage.org.'), JSON.stringify(form));
    await page.type('input[name=username]', 'alex.pupil');
    await page.type('input[name=password]', 'wrong');
    await page.type('input[name=school]', 'myschool');
    await page.keyboard.press('Enter');
    const refused = await until(() => page.evaluate(() => (document.querySelector('form.form .err') as HTMLElement | null)?.innerText || ''), 20);
    check('a wrong password is said in Slovak', refused === 'EduPage neprijal meno alebo heslo.', refused);
    await page.evaluate(() => { for (const n of ['username', 'password', 'school']) (document.querySelector(`input[name=${n}]`) as HTMLInputElement).value = ''; });
    await page.type('input[name=username]', 'alex.pupil');
    await page.type('input[name=password]', 'secret');
    await page.type('input[name=school]', 'myschool');
    await page.keyboard.press('Enter');
    const login = await until(() => page.evaluate(() => {
      const { S } = window.__weft;
      return S.view !== 'connect' && S.logins?.length ? S.logins[0] : null;
    }), 40);
    check('signing in connects EduPage', !!login, JSON.stringify(login));

    // One room for the whole school, with its messages: Weft's S.roomId, whose threads are the inbox's EduPage rows.
    const room = await until(() => page.evaluate(() => {
      const { S } = window.__weft;
      return S.roomId && [...S.events.values()].some((e) => e.content?.body === 'Do you have the homework?') ? S.roomId : null;
    }), 60);
    check('the school comes as Weft\'s one EduPage room', !!room);
    const joined: string[] = (await api(local, 'GET', '/_matrix/client/v3/joined_rooms', undefined, karchi.token)).data.joined_rooms || [];
    const bridgeRooms: string[] = [];
    for (const id of joined) {
      const create = await api(local, 'GET', `/_matrix/client/v3/rooms/${encodeURIComponent(id)}/state/m.room.create/`, undefined, karchi.token);
      if (/^@edupagebot:/.test(create.data?.creator || '') || (await api(local, 'GET', `/_matrix/client/v3/rooms/${encodeURIComponent(id)}/members`, undefined, karchi.token)).data?.chunk?.some((m: { state_key: string }) => /^@edupagebot:/.test(m.state_key))) bridgeRooms.push(id);
    }
    check('…and no room per teacher', bridgeRooms.length === 1 && bridgeRooms[0] === room, JSON.stringify(bridgeRooms));
    // EduPage dated the replies of „Chain start“ before it; they are still its thread.
    check('replies dated before their thread\'s first message stay in that thread', await page.evaluate(() => {
      const { threads } = window.__weft;
      const t = threads().find((x) => x.root.content?.body === 'Chain start');
      return t?.replies.length === 5 && !threads().some((x) => /^Chain link/.test(x.root.content?.body || ''));
    }));
    check('the school\'s messages show in the inbox', !!(await until(() => page.evaluate(() => /Trip on Friday/.test(document.body.innerText) && /Chain start/.test(document.body.innerText)), 30)), await page.evaluate(() => document.body.innerText.slice(0, 600)));

    // „Komu“ from the bridge's /weft/contacts: a pupil's class and subject group.
    await page.evaluate(() => window.__weft.openNewChat());
    await until(() => page.$('.cmd.new .cmdinput'), 10);
    const school = await until(() => page.evaluate(() => window.__weft.S.eduSchool.recipients.length ? window.__weft.S.eduSchool : null), 15);
    check('Komu reads the school from the bridge\'s /weft/contacts', !!school && bridged.includes('GET /_matrix/provision/v3/weft/contacts') && !bridged.some((x) => x.endsWith('/v3/contacts')), bridged.filter((x) => /contacts/.test(x)).join());
    check('…by the pupil\'s role, with the class and the subject group', school?.role === 'student' && school.recipients.some((x) => x.id === 'StudTrieda7') && school.recipients.some((x) => x.id === 'StudPlan31'), JSON.stringify(school));
    await page.evaluate(() => { const { S, render } = window.__weft; Object.assign(S.overlay, { only: 'edupage', index: 0 }); render(); });
    const picked = await until(() => page.evaluate(() => {
      const row = [...document.querySelectorAll<HTMLElement>('.cmd.new .res')].find((x) => /Mathematics/.test(x.innerText));
      row?.click();
      return !!row;
    }), 10);
    check('the subject group is a row of the EduPage list', !!picked);
    check('…and opens a new message to it', !!(await until(() => page.evaluate(() => {
      const { S } = window.__weft;
      const n = S.eduNews[S.selected || ''];
      return !!n && n.to.length === 1 && n.to[0]!.id === 'StudPlan31';
    }), 10)));
    const before = (await writes('createItem')).length;
    await page.focus('.workspace-message textarea');
    await page.keyboard.type('Bring a calculator');
    await page.keyboard.press('Enter');
    const sent = await until(async () => {
      const all = await writes('createItem');
      return all.length > before ? all[all.length - 1] : null;
    }, 30);
    check('the message goes to EduPage to the subject group', sent?.form?.selectedUser?.[0] === 'StudPlan31', JSON.stringify(sent));
    const tick = await until(() => page.evaluate(() => {
      const { S } = window.__weft;
      const ev = [...S.events.values()].find((e) => e.content?.body === 'Bring a calculator' && e.sender === S.userId);
      return ev && S.eduSent.has(ev.event_id) && S.selected === ev.event_id && !!document.querySelector('.mstate.untold');
    }), 30);
    check('the bridge\'s ✓ shows beside it in Weft', !!tick, await page.evaluate(() => {
      const { S } = window.__weft;
      const ev = [...S.events.values()].find((e) => e.content?.body === 'Bring a calculator' && e.sender === S.userId);
      return JSON.stringify({ ev: ev?.event_id, sent: [...S.eduSent], sel: S.selected, marks: [...document.querySelectorAll('.mstate')].map((m) => m.className) });
    }));
    check('…once, as Karchi\'s own message', await page.evaluate(() => {
      const { S } = window.__weft;
      return [...S.events.values()].filter((e) => e.content?.body === 'Bring a calculator' && e.sender === S.userId).length === 1;
    }));

    // An important message (EduPage asks for a read confirmation): opening its thread in Weft confirms it on EduPage,
    // the call edupage.org's viewer makes, once; the confirmation EduPage then lists is Karchi's own, no news in Weft.
    const polledAt = async (): Promise<number> => (await api(local, 'GET', '/_matrix/client/v3/user/%40edupagebot%3Aweft.test/account_data/io.github.gooder24.edupage.poll', undefined, asToken)).data?.at || 0;
    const nextPoll = async (): Promise<void> => { const at = await polledAt(); await until(async () => (await polledAt()) > at, 20); };
    // Weft counts what was there when it first loaded the room as seen (`_all`); EduPage's times have whole seconds.
    check('Weft keeps what it saw', !!(await until(() => page.evaluate(() => {
      const seen = (window.__weft.S as unknown as { account: Record<string, { _all?: number } | undefined> }).account['sk.karchi.edupage.seen'];
      return !!seen?._all && Date.now() > seen._all + 1500;
    }), 30)));
    const added: Body = await (await fetch(`${fake.control}/add`, { method: 'POST', body: JSON.stringify({ typ: 'sprava', vlastnik: 'Ucitel11', vlastnik_meno: 'Bea Teacher', user: 'Student501', text: 'Read and confirm, please', data: { receipt: '1' } }) })).json();
    const unopened: Body = await (await fetch(`${fake.control}/add`, { method: 'POST', body: JSON.stringify({ typ: 'sprava', vlastnik: 'Ucitel12', vlastnik_meno: 'Cyril Teacher', user: 'Student501', text: 'Important but not opened', data: { receipt: '1' } }) })).json();
    check('the important messages come to Weft', !!(await until(() => page.evaluate(() => ['Read and confirm, please', 'Important but not opened'].every((t) => document.querySelector('.side')?.textContent?.includes(t))), 30)));
    // „Označiť ako prečítané“ in the row's menu is not reading it: EduPage hears nothing of it.
    const marked = await page.evaluate(async () => {
      const row = [...document.querySelectorAll<HTMLElement>('.side .item')].find((x) => x.innerText.includes('Important but not opened'));
      if (!row) return 'no row';
      const r = row.getBoundingClientRect();
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 5, clientY: r.top + 5 }));
      await new Promise((res) => setTimeout(res, 300));
      const it = [...document.querySelectorAll<HTMLElement>('button.mi')].find((x) => x.querySelector('.ml')?.textContent === 'Označiť ako prečítané');
      if (!it) return 'no menu item';
      it.click();
      await new Promise((res) => setTimeout(res, 800));
      const root = window.__weft.threads().find((t) => t.root.content?.body === 'Important but not opened')?.root.event_id || '';
      const account = (window.__weft.S as unknown as { account: Record<string, Record<string, number> | undefined> }).account;
      return root && account['sk.karchi.edupage.seen']?.[root] && !account['sk.karchi.edupage.opened']?.[root] ? 'ok' : `root ${root}, opened ${JSON.stringify(account['sk.karchi.edupage.opened'])}`;
    });
    check('a thread marked read without opening it is read, not opened', marked === 'ok', marked);
    await nextPoll();
    await nextPoll(); // the bridge has read what Weft saw and marked before this thread was opened
    check('nothing is confirmed before it is opened', (await writes('createConfirmation')).length === 0, JSON.stringify(await writes('createConfirmation')));
    const opened = await page.evaluate(() => {
      const row = [...document.querySelectorAll<HTMLElement>('.side .item')].find((x) => x.innerText.includes('Read and confirm, please'));
      row?.click();
      return !!row;
    });
    check('its inbox row opens it', opened);
    const confirmed = await until(async () => { const w = await writes('createConfirmation'); return w.length ? w : null; }, 30);
    check('opening it in Weft confirms reading it on EduPage', confirmed?.length === 1 && confirmed[0].form?.groupid?.[0] === String(added.id) && confirmed[0].form?.confirmType?.[0] === 'receipt', JSON.stringify(confirmed));
    await nextPoll();
    await nextPoll();
    const after: Body[] = await writes('createConfirmation');
    check('…once, and not the one only marked read', after.length === 1 && !after.some((w) => w.form?.groupid?.[0] === String(unopened.id)), JSON.stringify(after));
    check('Karchi\'s own confirmation does not come to Weft', await page.evaluate(() => ![...window.__weft.S.events.values()].some((e) => /^Potvrdené prečítanie/.test(e.content?.body || ''))));

    // An attachment of a message, copied into Matrix once through /weft/attachment.
    const src = `${fake.template.replace('{school}', 'myschool')}/files/trip.pdf`;
    const file = await page.evaluate((u: string) => window.__weft.eduBridge('POST', 'attachment', { url: u }).catch((e: Error) => ({ error: e.message })), src);
    check('an attachment is copied through /weft/attachment', typeof file?.url === 'string' && file.url.startsWith('mxc://') && file.name === 'trip.pdf', JSON.stringify(file));
    check('…asking the bridge\'s Weft path, not the Python one', bridged.includes('POST /_matrix/provision/v3/weft/attachment') && !bridged.includes('POST /_matrix/provision/v3/attachment'));

    // A window that has the token but not yet the user id still names the user to the bridge.
    const unnamed = await page.evaluate(async () => {
      const { S, bridge } = window.__weft;
      const user = S.userId;
      S.userId = null;
      try { return (await bridge('GET', '/whoami')).logins?.length; } catch (e) { return (e as Error).message; } finally { S.userId = user; }
    });
    check('the bridge learns the user from the homeserver when the window does not know it', unnamed === 1, unnamed);
    check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (err) {
    check('the run finishes', false, (err as Error).stack || String(err));
  } finally {
    if (browser) await browser.close().catch(() => {});
    for (const p of procs) p.kill('SIGTERM');
    await pause(500);
    if (failed && process.env.KEEP_LOGS) fs.cpSync(base, process.env.KEEP_LOGS, { recursive: true });
    fs.rmSync(base, { recursive: true, force: true });
    console.log(failed ? `${failed} FAILED` : 'all passed');
    process.exit(failed ? 1 : 0);
  }
})();
