// What a feature check gets: Weft open in Chromium against the pretend server of tests/fixtures (run.ts starts both),
// signed in through /demo, with the inbox on screen (with --naozaj: Karchi's real data on asus, as him). A check drives
// it the way Karchi does (keyboard first) and throws an Error that says what he would see instead, when the feature does
// not work.
import type { ElementHandle, Page } from 'puppeteer-core';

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

/** Finds an element and uses it (a click, a picture). A panel drawn whole (Settings, a profile: `opaque`) may be
 *  replaced by a render in between; puppeteer then refuses before any mouse event, and the element that took its place
 *  is used, as Karchi's mouse would: at most one click ever goes out. A refusal of an element that still stands on the
 *  page (a hidden one) fails the check at once. */
export async function onReplaced<T>(find: () => Promise<ElementHandle<Element> | null>, use: (e: ElementHandle<Element>) => Promise<T>, what: string): Promise<T> {
  for (let i = 0; ; i++) {
    const e = await find();
    if (!e) return fail(what);
    try { return await use(e); } catch (err) {
      if (i >= 20 || await e.evaluate((x) => x.isConnected)) throw err;
    }
  }
}

/** Where the element `sel` stands, scrolled into the middle and measured at once, so no render comes in between. */
export async function boxOf(page: Page, sel: string) {
  for (let i = 0; i < 100; i++) {
    const b = await page.evaluate((s) => {
      const e = document.querySelector(s);
      e?.scrollIntoView({ block: 'center' });
      const r = e?.getBoundingClientRect();
      return r?.width && r.height ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
    }, sel);
    if (b) return b;
    await Bun.sleep(50);
  }
  return fail(`${sel} nie je na obrazovke`);
}

/** Clicks the first element matching `sel` whose text starts with `text`. */
export const clickText = (page: Page, sel: string, text: string) => onReplaced(async () => {
  for (const e of await page.$$(sel)) if ((await e.evaluate((x) => x.textContent ?? '')).trim().startsWith(text)) return e;
  return null;
}, (e) => e.click(), `${sel} „${text}“ nie je na stránke`);

/** page.click, hover, focus and type of a check, safe against a render in between (focus on a replaced element does
 *  nothing and says nothing, so the keys pressed next would go nowhere). */
function steady(page: Page) {
  const focus = page.focus.bind(page);
  page.click = (sel, options) => onReplaced(() => page.$(sel), (e) => e.click(options), `${sel} nie je na stránke`);
  page.hover = (sel) => onReplaced(() => page.$(sel), (e) => e.hover(), `${sel} nie je na stránke`);
  page.type = async (sel, text, options) => { await page.focus(sel); await page.keyboard.type(text, options); };
  page.focus = async (sel) => {
    for (let i = 0; i < 20; i++) {
      await focus(sel);
      if (await page.evaluate((s) => !!document.activeElement?.matches(s), sel)) return;
      await Bun.sleep(50);
    }
    fail(`${sel} nezoberie klávesnicu`);
  };
}

export function weft(page: Page, base: string, cut: { api: boolean }, naozaj = false): Weft {
  steady(page);
  const key = async (combo: string) => {
    const keys = combo.split('+');
    for (const k of keys.slice(0, -1)) await page.keyboard.down(k as 'Control');
    await page.keyboard.press(keys.at(-1) as 'k');
    for (const k of keys.slice(0, -1).reverse()) await page.keyboard.up(k as 'Control');
  };
  const texts = (sel: string) => page.$$eval(sel, (els) => els.map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ').trim()));
  const openChat = async (name: string) => {
    await onReplaced(async () => {
      for (const row of await page.$$('.side .item')) if ((await row.evaluate((e) => (e as HTMLElement).innerText)).includes(name)) return row;
      return null;
    }, (row) => row.click(), `v inboxe nie je chat ${name}`);
    await page.waitForSelector('[data-scroll=chat] [data-event]', { timeout: 10000 }).catch(() => fail(`chat ${name} sa neotvoril so správami`));
  };
  const offline = async (on: boolean) => { cut.api = on; };
  return { page, base, naozaj, key, openChat, texts, offline };
}
