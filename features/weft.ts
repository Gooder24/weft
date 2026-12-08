// What a feature check gets: Weft open in Chromium against the pretend server of tests/fixtures (run.ts starts both),
// signed in through /demo, with the inbox on screen (with --naozaj: Karchi's real data on asus, as him). A check drives
// it the way Karchi does (keyboard first) and throws an Error that says what he would see instead, when the feature does
// not work.
import type { Page } from 'puppeteer-core';

export type Weft = {
  page: Page;
  /** http://127.0.0.1:<port> of the pretend server, or the real Weft with --naozaj. */
  base: string;
  /** Karchi's real Weft (run.ts --naozaj): his chats, not the pretend ones; only GET requests leave the page. */
  naozaj: boolean;
  /** Presses a combination like 'Control+Shift+F', the way the keyboard does. */
  key: (combo: string) => Promise<void>;
  /** Clicks the inbox row whose text contains `name` and waits for its messages. */
  openChat: (name: string) => Promise<void>;
  /** The visible text of every element matching `sel`, whitespace folded. */
  texts: (sel: string) => Promise<string[]>;
  /** Cuts Weft off from the server (asus unreachable, like the x270 offline): app files still load, the API does not. */
  offline: (on: boolean) => Promise<void>;
};

export const fail = (what: string): never => { throw new Error(what); };

/** Waits until `fn` in the page returns true; throws `what` when it does not within `ms`. */
export async function until(page: Page, fn: () => boolean, what: string, ms = 8000) {
  await page.waitForFunction(fn, { timeout: ms }).catch(() => fail(what));
}

export function weft(page: Page, base: string, cut: { api: boolean }, naozaj = false): Weft {
  const key = async (combo: string) => {
    const keys = combo.split('+');
    for (const k of keys.slice(0, -1)) await page.keyboard.down(k as 'Control');
    await page.keyboard.press(keys.at(-1) as 'k');
    for (const k of keys.slice(0, -1).reverse()) await page.keyboard.up(k as 'Control');
  };
  const texts = (sel: string) => page.$$eval(sel, (els) => els.map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ').trim()));
  const openChat = async (name: string) => {
    const rows = await page.$$('.side .item');
    let row: (typeof rows)[number] | undefined;
    for (const r of rows) if ((await r.evaluate((e) => (e as HTMLElement).innerText)).includes(name)) { row = r; break; }
    if (!row) return fail(`v inboxe nie je chat ${name}`);
    await row.click();
    await page.waitForSelector('[data-scroll=chat] [data-event]', { timeout: 10000 }).catch(() => fail(`chat ${name} sa neotvoril so správami`));
  };
  const offline = async (on: boolean) => { cut.api = on; };
  return { page, base, naozaj, key, openChat, texts, offline };
}
