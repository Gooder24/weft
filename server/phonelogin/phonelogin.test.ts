import { expect, test } from 'bun:test';
import { phoneLogin } from './index.ts';

const secret = 's'.repeat(32);
const make = () => {
  let minted = 0;
  const svc = phoneLogin({ ips: ['100.64.0.9', 'fd7a::9'], secret, port: 0, mint: async () => `t${++minted}` });
  const ask = (method: string, headers: Record<string, string>, path = `/${secret}/login`) =>
    svc.fetch!(new Request(`http://127.0.0.1${path}`, { method, headers }));
  return { ask, minted: () => minted };
};
const page = { 'X-Forwarded-Host': 'weft.test:8453', Origin: 'https://weft.test:8453' };

test('the phone gets a token on both of its addresses', async () => {
  const { ask } = make();
  expect((await ask('GET', { 'X-Forwarded-For': '100.64.0.9' })).status).toBe(204);
  expect(await (await ask('POST', { ...page, 'X-Forwarded-For': '100.64.0.9' })).json()).toEqual({ login_token: 't1' });
  expect((await ask('POST', { ...page, 'X-Forwarded-For': 'fd7a::9' })).status).toBe(200);
});

test('any other device, a list of addresses and a request without one get nothing', async () => {
  const { ask, minted } = make();
  for (const ip of ['100.64.0.8', '100.64.0.9, 100.64.0.8', '100.64.0.8, 100.64.0.9', '127.0.0.1', '']) {
    expect((await ask('GET', { 'X-Forwarded-For': ip })).status).toBe(403);
    expect((await ask('POST', { ...page, 'X-Forwarded-For': ip })).status).toBe(403);
  }
  expect((await ask('POST', page)).status).toBe(403);
  expect(minted()).toBe(0);
});

test('another page on the phone may not ask, and nobody asks without end', async () => {
  const { ask, minted } = make();
  const phone = { 'X-Forwarded-For': '100.64.0.9' };
  expect((await ask('POST', { ...phone, 'X-Forwarded-Host': 'weft.test:8453', Origin: 'https://evil.test' })).status).toBe(403);
  expect((await ask('POST', { ...phone, 'X-Forwarded-Host': 'weft.test:8453' })).status).toBe(403);
  expect(minted()).toBe(0);
  for (let i = 0; i < 5; i++) expect((await ask('POST', { ...page, ...phone })).status).toBe(200);
  expect((await ask('POST', { ...page, ...phone })).status).toBe(429);
  expect((await ask('POST', { ...page, ...phone }, `/${secret}/other`)).status).toBe(404);
  expect((await ask('POST', { ...page, ...phone }, '/_phone/login')).status).toBe(404); // without the secret path
});
