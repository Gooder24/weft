import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Service } from '../api/service.ts';
import landing, { limiter } from './index.ts';
import { page } from './page.ts';

const folder = mkdtempSync(join(tmpdir(), 'weft-landing-test-'));
let service: Service;
beforeAll(() => { process.env.LANDING_DATA = folder; service = landing(); });
afterAll(() => { delete process.env.LANDING_DATA; rmSync(folder, { recursive: true, force: true }); });

const get = (path: string, headers: Record<string, string> = {}) => service.fetch!(new Request(`http://x${path}`, { headers }));
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  service.fetch!(new Request(`http://x${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) }));
const rows = () => new Database(join(folder, 'waitlist.db'), { readonly: true }).query('SELECT * FROM waitlist').all() as Record<string, unknown>[];
const good = { email: 'jana@example.org', where: ['mac', 'android'], edition: 'fringe', lang: 'sk' };

describe('the page', () => {
  test('speaks the browser\'s language, else the one asked for', async () => {
    const lang = async (r: Response | Promise<Response>) => /<html lang="(..)"/.exec(await (await r).text())?.[1];
    expect(await lang(get('/', { 'Accept-Language': 'sk-SK,sk;q=0.9' }))).toBe('sk');
    expect(await lang(get('/', { 'Accept-Language': 'de' }))).toBe('en');
    expect(await lang(get('/landing?lang=sk', { 'Accept-Language': 'en' }))).toBe('sk');
  });
  test('every file it names is served', async () => {
    const files = new Set([...(page('sk') + page('en')).matchAll(/(?:src|href)="(\/landing\/[^"]+)"/g)].map((m) => m[1]!));
    expect(files.size).toBeGreaterThan(15);
    for (const f of files) expect([f, (await get(f)).status]).toEqual([f, 200]);
  });
  test('nothing else is', async () => {
    for (const f of ['/landing/icon/index.html', '/landing/img/../index.ts', '/landing/img/%2e%2e%2findex.ts', '/landing/waitlist.db', '/landing/words.ts']) expect((await get(f)).status).toBe(404);
  });
});

describe('the waiting list', () => {
  test('a sign-up is kept for its owner only, and its token deletes it', async () => {
    const { token } = await (await post('/landing/join', good)).json();
    expect(rows()).toMatchObject([{ token, email: 'jana@example.org', devices: 'mac,android', edition: 'fringe', lang: 'sk' }]);
    expect(statSync(join(folder, 'waitlist.db')).mode & 0o777).toBe(0o600);
    await post('/landing/leave', { token: 'someone-else' });
    expect(rows()).toHaveLength(1);
    await post('/landing/leave', { token });
    expect(rows()).toHaveLength(0);
  });
  test('a wrong one is refused', async () => {
    for (const bad of [{ ...good, email: 'jana' }, { ...good, email: 'a@b' }, { ...good, email: `${'a'.repeat(200)}@example.org` }, { ...good, email: 'x@y.sk\nz' }, { ...good, where: [] }, { ...good, where: ['fridge'] }, [], 'no json']) {
      expect((await post('/landing/join', bad)).status).toBe(400);
    }
    expect((await post('/landing/join', good, { 'Content-Type': 'text/plain' })).status).toBe(400);
    expect((await post('/landing/join', { ...good, more: 'x'.repeat(3000) })).status).toBe(400);
    expect(rows()).toHaveLength(0);
  });
  test('a robot that fills the hidden field is told yes and not kept', async () => {
    expect((await post('/landing/join', { ...good, website: 'http://spam.example' })).status).toBe(200);
    expect(rows()).toHaveLength(0);
  });
  test('one address signs up five times an hour, another still may', async () => {
    const from = async (ip: string) => (await post('/landing/join', good, { 'CF-Connecting-IP': ip })).status;
    for (let i = 0; i < 5; i++) expect(await from('192.0.2.1')).toBe(200);
    expect(await from('192.0.2.1')).toBe(429);
    expect(await from('192.0.2.2')).toBe(200);
  });
  test('the limit ends with its hour', () => {
    const ok = limiter(1, 1000);
    expect([ok('a', 0), ok('a', 999), ok('a', 1000)]).toEqual([true, false, true]);
  });
});
