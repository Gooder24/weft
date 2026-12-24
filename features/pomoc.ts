// What several checks do the same way. Apart from weft.ts, as a change of that one runs every check.
import type { Page } from 'puppeteer-core';
import { fail, type Weft } from './weft.ts';

/** The pretend account's data, read and written the way Weft does it. */
export const account = (page: Page) => ({
  put: (type: string, content: unknown) => page.evaluate(async (t, c) => {
    const r = await fetch(`/_matrix/client/v3/user/me/account_data/${t}`, { method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('ep_token')}` }, body: JSON.stringify(c) });
    return r.status;
  }, type, content),
  get: (type: string) => page.evaluate(async (t) => {
    const r = await fetch(`/_matrix/client/v3/user/me/account_data/${t}`, { headers: { authorization: `Bearer ${localStorage.getItem('ep_token')}` } });
    return r.ok ? r.json() : {};
  }, type),
});

/** A reading window from now until `left` ms later (negative: it is over). */
export function readingWindow(page: Page, left: number) {
  const now = Date.now(), end = now + left;
  return account(page).put('sk.karchi.window', { day: new Date().toLocaleDateString('sv'), start: Math.min(now, end) - 500, end, used: 1, count: 3, minutes: 10 });
}

/** Settings by the keyboard, on one of their tabs. */
export async function openSettings({ page, key }: Weft, tab: string) {
  await key('Control+,');
  await page.waitForSelector(`.setnav [data-tab="${tab}"]`, { timeout: 8000 }).catch(() => fail('Ctrl+, neotvorí Nastavenia'));
  // Settings is drawn whole on each render: the click finds the tab in the page, not a handle a render may have replaced.
  await page.$eval(`.setnav [data-tab="${tab}"]`, (e) => (e as HTMLElement).click());
}

/** Writes a time into the event editor. */
export async function time(page: Page, hm: string) {
  await page.click('[data-root=__calTime]');
  await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control');
  await page.keyboard.type(hm);
  await page.keyboard.press('Tab');
}

export type Ev = { event_id: string; type: string; sender: string; content: Record<string, unknown>; redacts?: string };
export const ME = '@you:demo.localhost', GROUP = '!krivan:demo.localhost';

/** A group's copy (server/mirror) against the pretend server. */
export async function skupina({ page, base }: Weft) {
  const get = async <T>(path: string) => (await (await fetch(`${base}${path}`)).json()) as T;
  const say = (chat: string, who: string, text: string, answer = '') => get(`/_demo/say?chat=${encodeURIComponent(chat)}&who=${who}&text=${encodeURIComponent(text)}&answer=${encodeURIComponent(answer)}`);
  const line = async (room: string) => (await get<{ timeline?: Ev[] }>(`/_demo/room?id=${encodeURIComponent(room)}`)).timeline ?? [];
  /** The texts sent in Karchi's name into a room. */
  const sent = async (room: string) => (await line(room)).filter((e) => e.sender === ME && e.type === 'm.room.message').map((e) => String(e.content.body));
  const wait = async (ok: () => Promise<boolean>, what: () => Promise<string>) => { for (let i = 0; i < 80; i++) { if (await ok()) return; await Bun.sleep(100); } fail(await what()); };
  const told = (room: string, words: string) => wait(async () => (await sent(room)).some((x) => x.includes(words)), async () => `neprišlo „${words}“, prišlo: ${(await sent(room)).join(' | ')}`);
  const click = async (sel: string, words: string) => {
    if (!await page.evaluate((s, w) => { const el = [...document.querySelectorAll<HTMLElement>(s)].find((e) => e.innerText.includes(w)); el?.click(); return !!el; }, sel, words)) fail(`nie je tu „${words}“`);
  };
  // The pretend server numbers the groups it makes; other checks may have made some.
  const made = (await get<{ groups: unknown[] }>('/_demo/groups')).groups.length;
  return { get, say, line, sent, wait, told, click, made, COPY: `!group${made + 1}:demo.localhost` };
}
