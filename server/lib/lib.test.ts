import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bearer, body, fail, json } from './http.ts';
import { Matrix, MatrixError } from './matrix.ts';
import { isGlobal, publicGet, publicOnce, publicPost } from './public-net.ts';
import { home, Limit, localpart, namespaces, pythonRegex, UnreadablePattern, Users } from './users.ts';

const dir = mkdtempSync(join(tmpdir(), 'weft-lib-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// A homeserver that knows three tokens: the owner, a friend and a WhatsApp puppet.
const TOKENS: Record<string, string> = { owner: '@owner:example.org', friend: '@janka:example.org', puppet: '@whatsapp_421900:example.org', bot: '@whatsappbot:example.org', signal: '@signal_7:example.org', other: '@x:elsewhere.org' };
let calls = 0;
const hs = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  routes: {
    '/_matrix/client/v3/account/whoami': (req) => {
      calls++;
      const user = TOKENS[bearer(req)];
      return user ? json({ user_id: user }) : json({ errcode: 'M_UNKNOWN_TOKEN', error: 'nope' }, 401);
    },
    '/_matrix/client/v3/user/:user/account_data/:type': (req) =>
      req.method === 'PUT' ? json({}) : json({ errcode: 'M_NOT_FOUND', error: 'none' }, 404),
    '/_matrix/client/v3/rooms/:room/send/:type/:txn': (req) => json({ event_id: `$${req.params.txn}` }),
  },
});
afterAll(() => hs.stop());
const HS = `http://127.0.0.1:${hs.port}`;

const appservices = join(dir, 'appservices');
beforeAll(() => {
  Bun.spawnSync(['mkdir', '-p', appservices]);
  writeFileSync(join(appservices, 'whatsapp.yaml'), [
    'id: whatsapp', 'sender_localpart: whatsappbot', 'namespaces:', '  users:',
    '    - regex: "@whatsapp_.*:example\\\\.org"', '      exclusive: true',
    '    - regex: "@.*:example\\\\.org"', '      exclusive: false',
  ].join('\n'));
  writeFileSync(join(appservices, 'note.yaml'), ': not yaml [');
  writeFileSync(join(appservices, 'signal.yaml'), [
    'id: signal', 'sender_localpart: signalbot', 'namespaces:', '  users:',
    '    - regex: "(?i)@SIGNAL_.*:example\\\\.org"', '      exclusive: yes',
  ].join('\n'));
});

describe('users', () => {
  test('localpart and home folders match the Python version', () => {
    expect(localpart('@janka:example.org')).toBe('janka');
    expect(localpart('janka')).toBe('');
    expect(home(dir, '@owner:example.org', '@owner:example.org')).toBe(dir);
    // home: every character but a-z 0-9 _ = - becomes %xx, so "." and ".." can never be a folder.
    expect(home(dir, '@Jan.Ko:example.org', '@owner:example.org')).toBe(join(dir, 'users', '%4aan%2e%4bo'));
    expect(home(dir, '@..:example.org', '@owner:example.org')).toBe(join(dir, 'users', '%2e%2e'));
    expect(statSync(join(dir, 'users', '%2e%2e')).mode & 0o777).toBe(0o700);
    expect(() => home(dir, '@a b:example.org', '@owner:example.org')).toThrow();
  });

  test('namespaces: exclusive users and bots, a broken file skipped', () => {
    const { patterns, bots } = namespaces(appservices);
    expect([...bots].sort()).toEqual(['signalbot', 'whatsappbot']);
    // PyYAML's `exclusive: yes` is true and Python's leading (?i) applies to the whole pattern.
    expect(patterns).toHaveLength(2);
    expect(patterns.some((p) => p.test('@signal_1:example.org'))).toBe(true);
  });

  test('who: people of this server only, cached', async () => {
    const users = new Users({ hs: HS, owner: '@owner:example.org', appserviceDir: appservices });
    expect(await users.who('owner')).toBe('@owner:example.org');
    expect(await users.who('friend')).toBe('@janka:example.org');
    expect(await users.who('puppet')).toBeNull();
    expect(await users.who('bot')).toBeNull();
    expect(await users.who('signal')).toBeNull();
    expect(await users.who('other')).toBeNull();
    expect(await users.who('bad')).toBeNull();
    expect(await users.who('')).toBeNull();
    const before = calls;
    expect(await users.who('friend')).toBe('@janka:example.org');
    expect(calls).toBe(before);
  });

  test('the owner is a person even when the registrations cannot be read', async () => {
    const users = new Users({ hs: () => HS, owner: '@owner:example.org', appserviceDir: join(dir, 'missing') });
    expect(await users.who('owner')).toBe('@owner:example.org');
  });

  test('a pattern Python reads but JS cannot: nobody but the owner is a person', async () => {
    const odd = join(dir, 'odd');
    Bun.spawnSync(['mkdir', '-p', odd]);
    writeFileSync(join(odd, 'x.yaml'), 'namespaces:\n  users:\n    - regex: "@x_(?#a comment).*"\n      exclusive: true\n');
    const users = new Users({ hs: HS, owner: '@owner:example.org', appserviceDir: odd });
    expect(await users.who('friend')).toBeNull();
    expect(await users.who('owner')).toBe('@owner:example.org');
  });

  test.each([
    ['(?x) @pup_ .* ', '@pup_1:example.org', 'unreadable'],
    ['@pup_[a-z]+:example\\.org\\Z', '@pup_a:example.org', 'unreadable'],
    ['(?i)@PUP_.*', '@pup_1:example.org', true],
    ['@pup_(', '@pup_1', 'unreadable'],
    ['(?ix)@pup_.*', '@pup_1', 'unreadable'],
    ['@pup(?>_)1', '@pup_1', 'unreadable'],
    ['@pup_.*+', '@pup_1', 'unreadable'],
    ['@[]a]pup_.*', '@apup_1', 'unreadable'],
    ['\\N{COMMERCIAL AT}pup_.*', '@pup_1', 'unreadable'],
    ['\\U00000040pup_.*', '@pup_1', 'unreadable'],
    ['@pup_.{,3}', '@pup_1', 'unreadable'],
    ['(?i)(?m)@pup_.*', '@pup_1', 'unreadable'],
    ['@(?P<n>pup)_.*', '@pup_1', 'unreadable'],
    ['@(?:a*)*b|@a.*', '@aaa', 'unreadable'],
    ['@whatsapp_(?:[0-9]+)+x', '@whatsapp_1x', 'unreadable'],
    ['@a.*b.*c.*', '@abc', 'unreadable'],
    ['@pup_a{0,4294967295}', '@pup_a', 'unreadable'],
    ['@a|b|c|d|e|f|g|h|i|j', '@a', 'unreadable'],
    ['^@whatsapp_.*:example\\.org$', '@whatsapp_1:example.org', true],
    ['@whatsapp_[0-9a-z\\-]+:example\\.org', '@whatsapp_421-x:example.org', true],
    ['@(?:discord|discordg)_[0-9]{5,20}:example\\.org', '@discord_123456:example.org', true],
  ])('pythonRegex(%s)', (source, user, expected) => {
    let got: boolean | string;
    try {
      got = pythonRegex(source).test(user);
    } catch (e) {
      got = e instanceof UnreadablePattern ? 'unreadable' : 'skipped';
    }
    expect(got).toBe(expected);
  });

  test('users/ keeps the umask mode, the person 700', () => {
    expect(statSync(join(dir, 'users')).mode & 0o077).not.toBe(0);
  });

  test('Limit: count per window and key', () => {
    const limit = new Limit(2, 60);
    expect([limit.take('a'), limit.take('a'), limit.take('a'), limit.take('b')]).toEqual([true, true, false, true]);
  });
});

describe('public-net', () => {
  // Expected values are Python's ipaddress.ip_address(x).is_global (what the Python services checked), except multicast
  // (224.0.0.0/4, ff00::/8) and IPv6 outside 2000::/3, which this version refuses too.
  test.each([
    ['8.8.8.8', true], ['1.1.1.1', true], ['127.0.0.1', false], ['10.1.2.3', false], ['172.16.0.1', false],
    ['192.168.1.1', false], ['100.64.0.1', false], ['169.254.1.1', false], ['0.0.0.0', false], ['224.0.0.1', false],
    ['192.0.2.1', false], ['2a00:1450:4001::1', true], ['::1', false], ['fe80::1', false], ['fd00::1', false],
    ['::ffff:127.0.0.1', false], ['2002:7f00:1::1', false], ['3fff::1', false], ['::ffff:8.8.8.8', true], ['2001:db8::1', false], ['fc00::1', false], ['ff02::1', false],
    ['not an ip', false],
  ])('isGlobal(%s) = %p', (ip, expected) => {
    expect(isGlobal(ip)).toBe(expected);
  });

  test('refuses this machine by IP, by name and through a redirect', async () => {
    await expect(publicGet(`${HS}/_matrix/client/v3/account/whoami`)).rejects.toThrow('not on the internet');
    await expect(publicGet(`http://localhost:${hs.port}/`)).rejects.toThrow('not on the internet');
    await expect(publicGet('ftp://example.org/')).rejects.toThrow('not http');
    // An IP literal skips DNS (and with it the lookup's check): publicOnce refuses it itself.
    for (const host of [`127.0.0.1:${hs.port}`, `[::1]:${hs.port}`, `[::ffff:127.0.0.1]:${hs.port}`]) {
      await expect(publicOnce(new URL(`http://${host}/`), {}, 2_000, 1_000)).rejects.toThrow('not on the internet');
    }
    await expect(publicPost(`http://localhost:${hs.port}/u`, 'List-Unsubscribe=One-Click')).rejects.toThrow('not on the internet');
    await expect(publicPost(`http://127.0.0.1:${hs.port}/u`, 'List-Unsubscribe=One-Click')).rejects.toThrow('not on the internet');
    await expect(publicPost('mailto:x@example.org', '')).rejects.toThrow('not http');
  });
});

describe('http and matrix', () => {
  test('bearer from the header or the query', () => {
    expect(bearer(new Request('http://x/', { headers: { Authorization: 'Bearer abc' } }))).toBe('abc');
    expect(bearer(new Request('http://x/?access_token=q'))).toBe('q');
    expect(bearer(new Request('http://x/'))).toBe('');
  });

  test('json, fail and body', async () => {
    expect(await json({ a: 1 }).json()).toEqual({ a: 1 });
    expect(fail(403, 'no').status).toBe(403);
    expect(await body(new Request('http://x/', { method: 'POST', body: '[1]' }))).toBeNull();
    expect(await body(new Request('http://x/', { method: 'POST', body: '{"a":1}' }))).toEqual({ a: 1 });
  });

  test('Matrix: whoami, missing account data, send with a txn id', async () => {
    const m = new Matrix(HS, 'friend');
    expect(await m.whoami()).toBe('@janka:example.org');
    expect(await m.accountData('@janka:example.org', 'sk.karchi.x')).toBeNull();
    expect(await m.send('!r:example.org', 'm.room.message', { body: 'x' }, 'tx1')).toBe('$tx1');
    await expect(new Matrix(HS, 'bad').whoami()).rejects.toBeInstanceOf(MatrixError);
  });
});
