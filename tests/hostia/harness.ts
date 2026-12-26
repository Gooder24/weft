// A throwaway homeserver with three people (the owner and two invited friends) and a bridge's puppet, for checking
// that each Weft service keeps every person's data to that person.
//
//     await using hs = await Server.start();
//     hs.owner, hs.anna, hs.boris   // [user_id, token]
//     hs.puppet                     // [user_id, appservice token, user_id query] of a bridge's ghost
//     await hs.service(['bun', 'server/api/main.ts', '--only', 'feed', '--port', String(port)], {...}, port)  // waits until it listens
//
// TUWUNEL=~/matrix-spike/bin/tuwunel by default; KEEP=1 keeps its folder.
import { mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection, createServer, type AddressInfo } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { Subprocess } from 'bun';

const TUWUNEL = (process.env.TUWUNEL ?? '~/matrix-spike/bin/tuwunel').replace(/^~(?=\/)/, homedir());
const NAME = 'weft.test';
const failed: string[] = [];
const hex = (n: number) => randomBytes(n).toString('hex');
const esc = NAME.replaceAll('.', '\\.');

export function ok(name: string, passed: unknown, detail: unknown = '') {
  console.log((passed ? 'ok   ' : 'FAIL ') + name + (detail !== '' && !passed ? `  (${typeof detail === 'string' ? detail : JSON.stringify(detail)})` : ''));
  if (!passed) failed.push(name);
}

export function done(): never {
  console.log(`\n${failed.length ? `${failed.length} failed: ${failed.join(', ')}` : 'all passed'}`);
  process.exit(failed.length ? 1 : 0);
}

export function freePort(): Promise<number> {
  return new Promise((resolve) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as AddressInfo; s.close(() => resolve(port)); }); });
}

// A service's answer as parsed JSON: the checks read into it freely, and a wrong guess fails the check.
export type Body = any;

/** [status, JSON or text] of one request; never throws for an HTTP error. */
export async function call(method: string, url: string, body?: unknown, token?: string | null, headers: Record<string, string> = {}): Promise<[number, Body]> {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  try { return [res.status, JSON.parse(text)]; } catch { return [res.status, text]; }
}

export async function api(url: string, method: string, p: string, body?: unknown, token?: string): Promise<{ status: number; data: Body }> {
  const res = await fetch(url + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: Body;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

export async function until<T>(fn: () => T | PromiseLike<T>, seconds = 30): Promise<Awaited<T> | undefined> {
  const end = Date.now() + seconds * 1e3;
  let v: Awaited<T> | undefined;
  while (Date.now() < end) {
    try { v = await fn(); } catch { v = undefined; }
    if (v) return v;
    await Bun.sleep(200);
  }
  return v;
}

export async function waitPort(port: number, seconds = 30) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    const up = await new Promise<boolean>((resolve) => {
      const s = createConnection({ host: '127.0.0.1', port }, () => { s.destroy(); resolve(true); });
      s.on('error', () => resolve(false));
    });
    if (up) return;
    await Bun.sleep(100);
  }
  throw new Error(`nothing listens on ${port}`);
}

export class Server {
  readonly base = mkdtempSync(join(tmpdir(), 'weft-hostia-'));
  readonly appservices = join(this.base, 'appservices');
  readonly asToken = hex(16);
  readonly dpToken = hex(16);
  private procs: Subprocess[] = [];
  owner!: [string, string];
  anna!: [string, string];
  boris!: [string, string];
  puppet!: [string, string, string];
  private constructor(readonly port: number) {}
  get url() { return `http://127.0.0.1:${this.port}`; }

  static async start(): Promise<Server> {
    const hs = new Server(await freePort());
    try { await hs.boot(); } catch (e) { await hs[Symbol.asyncDispose](); throw e; }
    return hs;
  }

  private async boot() {
    mkdirSync(this.appservices);
    // A bridge like the real ones: an exclusive namespace of ghosts and a bot.
    writeFileSync(join(this.appservices, 'netbridge.yaml'), [
      'id: netbridge', 'url: null', `as_token: ${this.asToken}`, `hs_token: ${hex(16)}`,
      'sender_localpart: netbot', 'rate_limited: false', 'namespaces:', '  users:',
      `  - regex: ^@net_.*:${esc}$`, '    exclusive: true',
      `  - regex: ^@netbot:${esc}$`, '    exclusive: true', ''].join('\n'));
    writeFileSync(join(this.appservices, 'doublepuppet.yaml'), [
      'id: doublepuppet', 'url: null', `as_token: ${this.dpToken}`, `hs_token: ${hex(16)}`,
      'sender_localpart: doublepuppet', 'rate_limited: false', 'namespaces:', '  users:',
      `  - regex: '@.*:${esc}'`, '    exclusive: false', ''].join('\n'));
    const reg = hex(8);
    const conf = join(this.base, 'tuwunel.toml');
    writeFileSync(conf, [
      '[global]', `server_name = "${NAME}"`, `database_path = "${join(this.base, 'db')}"`, 'address = ["127.0.0.1"]',
      `port = ${this.port}`, 'allow_registration = true', `registration_token = "${reg}"`, 'allow_federation = false',
      'new_user_displayname_suffix = ""', 'log = "warn"', 'log_colors = false',
      `appservice_dir = "${this.appservices}"`, ''].join('\n'));
    const log = openSync(join(this.base, 'hs.log'), 'w');
    this.procs.push(Bun.spawn([TUWUNEL, '-c', conf], { stdout: log, stderr: log }));
    await waitPort(this.port, 60);
    this.owner = await this.register('karchi', reg);
    this.anna = await this.register('anna', reg);
    this.boris = await this.register('boris', reg);
    const ghost = `@net_ghost:${NAME}`;
    await call('POST', `${this.url}/_matrix/client/v3/register`, { type: 'm.login.application_service', username: 'net_ghost' }, this.asToken);
    this.puppet = [ghost, this.asToken, ghost];
  }

  private async register(user: string, reg: string): Promise<[string, string]> {
    const body: Record<string, unknown> = { username: user, password: hex(12), initial_device_display_name: 'test' };
    let [status, data] = await call('POST', `${this.url}/_matrix/client/v3/register`, body);
    if (status === 401) {
      body.auth = { type: 'm.login.registration_token', token: reg, session: data?.session };
      [status, data] = await call('POST', `${this.url}/_matrix/client/v3/register`, body);
    }
    if (status !== 200) throw new Error(`register ${user}: ${status} ${JSON.stringify(data)}`);
    return [data.user_id, data.access_token];
  }

  /** Starts a service with HS, OWNER and APPSERVICE_DIR set; returns its port (env PORT). */
  async service(argv: string[], env: Record<string, string>, port?: number): Promise<number> {
    port ??= await freePort();
    const log = openSync(join(this.base, `svc-${port}.log`), 'w');
    this.procs.push(Bun.spawn(argv, {
      env: { ...process.env, HS: this.url, OWNER: this.owner[0], APPSERVICE_DIR: this.appservices, PORT: String(port), ...env },
      stdout: log, stderr: log,
    }));
    await waitPort(port);
    return port;
  }

  async [Symbol.asyncDispose]() {
    for (const p of this.procs.reverse()) {
      p.kill();
      if (await Promise.race([p.exited.then(() => true), Bun.sleep(10_000).then(() => false)]) === false) p.kill(9);
    }
    if (!process.env.KEEP) rmSync(this.base, { recursive: true, force: true });
    else console.log('kept', this.base);
  }
}
