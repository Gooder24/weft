#!/usr/bin/env bun
// Weft on a real iOS, as Karchi gets it there: Safari → Share → Add to Home Screen → opened from its icon. Runs on a Mac
// with Xcode (.github/workflows/iphone.yml) against the pretend server; every name and chat is made up.
//
//   bun tests/iphone/run.ts <simulator udid> <folder with WebDriverAgentRunner-Runner.app>
//
// WebDriverAgent (Appium's, the built simulator release) taps and reads the screen over HTTP on 127.0.0.1:8100.
// A picture of each step goes to tests/iphone/out, with the screen's tree when one fails.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp, serve } from '../fixtures/homeserver.ts';

const [udid, wda] = process.argv.slice(2);
if (!udid || !wda) throw new Error('usage: bun tests/iphone/run.ts <udid> <wda folder>');
const ROOT = join(import.meta.dir, '../..'), OUT = join(import.meta.dir, 'out');
mkdirSync(OUT, { recursive: true });
/** Never spawnSync: the pretend server runs in this process and has to answer meanwhile. */
async function sim(...args: string[]) {
  const r = Bun.spawn(['xcrun', 'simctl', ...args], { stdout: 'ignore', stderr: 'pipe' });
  const said = await new Response(r.stderr).text();
  if (await r.exited) throw new Error(`simctl ${args[0]}: ${said}`);
}

type Rect = { x: number; y: number; width: number; height: number };
let session = '';
async function wd<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`http://127.0.0.1:8100${path === '/wda/homescreen' ? '' : session}${path}`, { method, body: body ? JSON.stringify(body) : undefined, headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(180000) })
    .catch((e) => { throw new Error(`${method} ${path} ${JSON.stringify(body ?? '').slice(0, 120)}: ${(e as Error).message}`); }); // a hosted Mac is slow at times
  const data = await res.json() as { value: T & { error?: string; message?: string } };
  if (!res.ok) throw new Error(`${method} ${path}: ${data.value?.error} ${data.value?.message?.slice(0, 200)}`);
  return data.value;
}
const idOf = (e: Record<string, string>) => Object.values(e)[0]!;
const askedAs = new Map<string, string>();
/** What is on the screen now; one that iOS draws again under the look is looked at again. */
async function find(predicate: string): Promise<string[]> {
  for (let i = 0; ; i++) try {
    return (await wd<Record<string, string>[]>('POST', '/elements', { using: 'predicate string', value: predicate })).map(idOf).map((id) => { askedAs.set(id, predicate); return id; });
  } catch (e) { if (i >= 5 || !String(e).includes('stale')) throw e; await Bun.sleep(700); }
}
/** Where it is; an element iOS drew again meanwhile is looked for again. */
async function rect(id: string): Promise<Rect> {
  for (let i = 0; ; i++) try { return await wd<Rect>('GET', `/element/${id}/rect`); } catch (e) {
    if (i >= 5 || !String(e).includes('stale')) throw e;
    await Bun.sleep(500);
    id = (await find(askedAs.get(id)!))[0] ?? id;
  }
}
let step = 0;
async function picture(name: string) {
  console.log(`${Math.round(performance.now() / 1000)} s: ${name}`);
  const file = join(OUT, `${String(++step).padStart(2, '0')}-${name}`);
  await sim('io', udid!, 'screenshot', `${file}.png`);
  if (name === 'fail') writeFileSync(`${file}.xml`, await wd<string>('GET', '/source').catch((e) => String(e)));
}
const fail = (what: string): Promise<never> => Promise.reject(new Error(what));
/** The first of these on the screen, waited for: long, as one look may take a hosted Mac half a minute. */
async function see(predicate: string, what: string, ms = 120000) {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(400)) { const [id] = await find(predicate).catch(() => []); if (id) return id; }
  return fail(what);
}
const tap = async (id: string) => { const r = await rect(id); await tapAt(r.x + r.width / 2, r.y + r.height / 2); };
async function tapAt(x: number, y: number) {
  await wd('POST', '/actions', { actions: [{ type: 'pointer', id: 'finger', parameters: { pointerType: 'touch' }, actions: [
    { type: 'pointerMove', duration: 0, x: Math.round(x), y: Math.round(y) }, { type: 'pointerDown' }, { type: 'pause', duration: 80 }, { type: 'pointerUp' }] }] });
  await Bun.sleep(700);
}
/** Taps it until that shows, as a slow Mac loses a tap now and then. */
async function tapFor(what: string, shows: string, why: string) {
  for (let i = 0; i < 6; i++) {
    const [it] = await find(what);
    if (it) await tap(it);
    for (let k = 0; k < 4; k++) { const [id] = await find(shows); if (id) return id; await Bun.sleep(500); }
  }
  return fail(why);
}
const home = async () => { await wd('POST', '/wda/homescreen', {}); await Bun.sleep(1500); };
/** iOS explains swiping between letters over its first keyboard. */
const pastTheTip = async () => { const [go] = await find('label == "Continue" AND visible == 1'); if (go) await tap(go); };
const label = (text: string) => `label CONTAINS "${text}" AND visible == 1`;

const stage = mkdtempSync(join(tmpdir(), 'weft-iphone-'));
buildApp(ROOT, stage);
// what iOS says of its heights, printed when they change
writeFileSync(join(stage, 'probe.js'), `let was = ''; const v = visualViewport; setInterval(() => {
  const now = ['standalone ' + navigator.standalone, 'inner ' + innerHeight, 'view ' + v.height + '+' + v.offsetTop, 'scroll ' + scrollY, 'client ' + document.documentElement.clientHeight, 'app ' + (document.querySelector('#app') || {}).offsetHeight].join(', ');
  if (now !== was) { was = now; fetch('http://127.0.0.1:8791/?' + encodeURIComponent(now), { mode: 'no-cors' }); } }, 300);`);
writeFileSync(join(stage, 'index.html'), readFileSync(join(stage, 'index.html'), 'utf8').replace('</body>', '<script src="/probe.js"></script></body>'));
const heights = Bun.serve({ hostname: '127.0.0.1', port: 8791, fetch(r) { console.log(`heights: ${decodeURIComponent(new URL(r.url).search.slice(1))}`); return new Response('ok'); } });
const demo = serve({ app: stage, port: 8790, answer: false });
const at = (path: string) => fetch(demo.url + path);

try {
  // no lesson over the first keyboard, and no long animations
  await sim('spawn', udid, 'defaults', 'write', 'com.apple.keyboard.preferences', 'DidShowContinuousPathIntroduction', '-bool', 'true');
  await sim('spawn', udid, 'defaults', 'write', 'com.apple.Accessibility', 'ReduceMotionEnabled', '-bool', 'true');
  await sim('install', udid, join(wda, 'WebDriverAgentRunner-Runner.app'));
  await sim('launch', udid, 'com.facebook.WebDriverAgentRunner.xctrunner');
  for (let i = 0; ; i++) {
    if (await fetch('http://127.0.0.1:8100/status').then((r) => r.ok, () => false)) break;
    if (i > 90) throw new Error('WebDriverAgent does not answer');
    await Bun.sleep(1000);
  }
  const s = await wd<{ sessionId?: string }>('POST', '/session', { capabilities: { alwaysMatch: {} } });
  session = `/session/${s.sessionId ?? (await (await fetch('http://127.0.0.1:8100/status')).json() as { sessionId: string }).sessionId}`;
  // never wait for a screen to stand still, which a hosted Mac does for a minute
  await wd('POST', '/appium/settings', { settings: { waitForIdleTimeout: 0, animationCoolOffTimeout: 0 } });

  await at('/_demo/phone');
  for (let i = 0; ; i++) try { await sim('openurl', udid, `${demo.url}/`); break; } catch (e) { if (i >= 3) throw e; } // the first start of Safari on a cold Mac may time out
  await see(label('Prihlásiť ma bez hesla'), 'V Safari nie je tlačidlo na prihlásenie bez hesla');
  await picture('safari');

  // iOS explains its new bar over it once
  const TIP = 'name == "xmark.circle.fill" AND visible == 1', MENU = 'name == "MoreMenuButton" AND type == "XCUIElementTypeButton" AND visible == 1';
  for (let i = 0; i < 6; i++) { const [tip] = await find(TIP); if (tip) await tap(tip); else if (i > 1 && (await find(MENU)).length) break; await Bun.sleep(700); }
  // Share is in the bar, or from iOS 26 in the menu beside the address
  let [share] = await find('label == "Share" AND type == "XCUIElementTypeButton" AND visible == 1');
  share ??= await tapFor(MENU, 'label == "Share" AND visible == 1', 'V ponuke Safari nie je Zdieľať');
  await tap(share);
  await see('label == "Copy" AND visible == 1', 'Zdieľať sa neotvorilo');
  await picture('share');
  let [add] = await find('label == "Add to Home Screen" AND visible == 1');
  if (!add) { const [more] = await find('label == "View More" AND visible == 1'); if (more) await tap(more); }
  for (let i = 0; !add && i < 4; i++) { await wd('POST', '/wda/dragfromtoforduration', { fromX: 180, fromY: 560, toX: 180, toY: 200, duration: 0.1 }); await Bun.sleep(800); [add] = await find('label == "Add to Home Screen" AND visible == 1'); }
  await tap(add ?? await fail('V Zdieľať nie je Pridať na plochu'));
  const ok = await see('label == "Add" AND type == "XCUIElementTypeButton" AND enabled == 1 AND visible == 1', 'Chýba tlačidlo Pridať');
  await picture('add');
  await pastTheTip();
  await tap(ok);
  await Bun.sleep(2000);
  await home();
  let [icon] = await find('name == "Weft" AND type == "XCUIElementTypeIcon" AND visible == 1');
  for (let i = 0; !icon && i < 4; i++) { await wd('POST', '/wda/dragfromtoforduration', { fromX: 330, fromY: 350, toX: 30, toY: 350, duration: 0.05 }); await Bun.sleep(1200); [icon] = await find('name == "Weft" AND type == "XCUIElementTypeIcon" AND visible == 1'); }
  await picture('home');
  await tap(icon ?? await fail('Na ploche nie je ikona Weft'));

  // from the icon: the chats at once, no name or password, no browser bars
  await see(label('Lucia'), 'Weft z plochy sa neprihlásil sám');
  await picture('inbox');
  if ((await find('label == "Share" AND visible == 1')).length || (await find('name == "TabBarItemTitle" AND visible == 1')).length) await fail('Weft z plochy má lištu prehliadača');

  // a chat with the keyboard: its head stays on the screen, the box is right above the keyboard
  let box = '';
  for (let i = 0; !box && i < 5; i++) {
    await tap(await see(label('Lucia'), 'Chat nie je v zozname'));
    await Bun.sleep(1500);
    [box = ''] = await find('type == "XCUIElementTypeTextView" AND visible == 1');
    // a hosted Mac may hold the finger so long that the chat's menu opens: a tap beside it closes it
    if (!box && (await find(label('Archivovať'))).length) { await tapAt(187, 30); console.log('the tap became a long press'); }
  }
  if (!box) await fail('V chate nie je pole na písanie');
  await tapFor('type == "XCUIElementTypeTextView" AND visible == 1', 'type == "XCUIElementTypeKeyboard"', 'Klávesnica sa neotvorila');
  await Bun.sleep(1200);
  await pastTheTip();
  await picture('keyboard');
  const keys = await rect((await find('type == "XCUIElementTypeKeyboard"'))[0]!);
  const field = await rect(await see('type == "XCUIElementTypeTextView" AND visible == 1', 'Pole zmizlo za klávesnicou'));
  const back = await rect(await see('label == "‹" AND type == "XCUIElementTypeButton"', 'Hlavička chatu zmizla'));
  if (back.y < 0) await fail(`Hlavička chatu odišla nad displej (${back.y})`);
  const [bar] = await find('type == "XCUIElementTypeToolbar" AND visible == 1'); // iOS's own ‹ › ✓ over the keys
  const top = Math.min(keys.y, bar ? (await rect(bar)).y : keys.y);
  if (field.y + field.height > top) await fail(`Pole na písanie je pod klávesnicou (${field.y + field.height} > ${top})`);
  await wd('POST', '/wda/keys', { value: [...'Ahoj z iPhonu'] });
  await tap(await see('label BEGINSWITH "Odoslať" AND type == "XCUIElementTypeButton"', 'Chýba Odoslať'));
  await see(label('Ahoj z iPhonu'), 'Správa nie je v chate');
  await picture('sent');

  // another app for a while, then back: what came meanwhile is there without a reload
  await home();
  await Bun.sleep(20000);
  await at(`/_demo/say?chat=lucia&who=lucia&text=${encodeURIComponent('Prišlo medzitým')}`);
  const weft = () => find('name == "Weft" AND type == "XCUIElementTypeIcon" AND visible == 1');
  await tap((await weft())[0] ?? await fail('Ikona zmizla'));
  const from = Date.now();
  await see(label('Prišlo medzitým'), 'Po návrate nová správa neprišla');
  console.log(`after coming back the new message took ${Date.now() - from} ms`);
  await Bun.sleep(1500);
  await picture('back');

  // the server is out of reach (no VPN): it still opens with the chats, signed in
  demo.cut(true);
  await home();
  await wd('POST', '/wda/apps/terminate', { bundleId: 'com.apple.webapp' }).then((was) => console.log(`web app ended: it took ${was}`), (e) => console.log(`web app not ended: ${e}`));
  await tap((await weft())[0]!);
  await see(label('Pixel Club'), 'Bez servera sa Weft neotvoril s chatmi'); // Lucia's chat was read above
  await picture('offline');
  demo.cut(false);
  await at(`/_demo/say?chat=lucia&who=lucia&text=${encodeURIComponent('Sieť je späť')}`);
  await see(label('Sieť je späť'), 'Keď sa server vrátil, správa neprišla');
  await picture('online');
  console.log('iphone: ok');
} catch (e) {
  await picture('fail').catch(() => {});
  throw e;
} finally {
  demo.server.stop(true);
  heights.stop(true);
}
process.exit(0);
