// Behaviour checks of the patching render on real data: a render keeps the draft, caret, focus, scroll and the elements
// the page wires by hand; the inbox draws only the rows in sight; chats, search, settings and reactions still work.
// Every write is answered by the proxy in page.ts, so nothing reaches real people. Run by tests/rewrite/run.sh, which
// stages the built client with the window.__dbg hook. Prints ok/FAIL per check and ends with ALL OK or FAILED (exit 1).
import { openStart, withPage, type Room, type Ev } from './page.ts';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  await withPage(async (c) => {
    const p = c.page;
    await openStart(c);
    // 2. idle with sync running: nothing is touched, so every long frame here is background work
    const phase = (name: string) => { console.log(`-- ${name}`); return p.evaluate((n) => { window.__perf.phase = n; }, name); };
    await phase('idle');
    // Behaviour checks for the patching render (no measuring): every write is faked by the proxy above.
    const fails: string[] = [];
    const ok = (name: string, cond: unknown, info: unknown = ''): void => {
      console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${info ? ` (${info})` : ''}`);
      if (!cond) fails.push(name);
    };
    const rerender = () => p.evaluate(() => window.__dbg.render());
    await sleep(8000);
    // 1. the inbox draws only rows in sight, and scrolling brings the rest
    const side = await p.evaluate(() => ({ total: window.__dbg.sideLast().shown.length, drawn: document.querySelectorAll('.sidelist > .item').length }));
    ok('list draws a window of rows', side.total <= 60 ? side.drawn === side.total : side.drawn < side.total && side.drawn >= 20, `${side.drawn}/${side.total}`);
    const lastKey = await p.evaluate(() => window.__dbg.sideLast().shown.at(-1)?.key);
    await p.evaluate(() => { const l = document.querySelector<HTMLElement>('.sidelist')!; l.scrollTop = l.scrollHeight; });
    await sleep(400);
    const atEnd = await p.evaluate((k) => {
      const l = document.querySelector<HTMLElement>('.sidelist')!;
      const el = [...l.querySelectorAll<HTMLElement>('.item')].find((e) => e.dataset.key === k);
      if (!el) return null;
      const a = el.getBoundingClientRect(), b = l.getBoundingClientRect();
      return a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
    }, lastKey);
    ok('scrolled to the end, the last chat is drawn and in sight', atEnd === true);
    // scroll somewhere in the middle: the rows in sight are real rows, not spacer
    await p.evaluate(() => { const l = document.querySelector<HTMLElement>('.sidelist')!; l.scrollTop = l.scrollHeight / 2; });
    await sleep(400);
    const mid = await p.evaluate(() => {
      const l = document.querySelector<HTMLElement>('.sidelist')!;
      const b = l.getBoundingClientRect();
      const el = document.elementFromPoint(b.left + 60, b.top + b.height / 2);
      return el?.closest('.item') ? 'item' : el?.className || el?.tagName;
    });
    ok('middle of the list shows a row', mid === 'item', mid);
    // the row order matches the data
    const order = await p.evaluate(() => {
      const keys = window.__dbg.sideLast().shown.map((e) => e.key);
      const drawn = [...document.querySelectorAll<HTMLElement>('.sidelist > .item')].map((e) => e.dataset.key as string);
      const i = keys.indexOf(drawn[0] as string);
      return drawn.every((k, j) => keys[i + j] === k);
    });
    ok('drawn rows follow the list order', order);
    // Codex review of c21b2bb: a list scrolled far down, then a shorter folder, must not draw an empty window.
    {
      const r = await p.evaluate(async () => {
        const d = window.__dbg;
        d.S.box = 'inbox'; d.render();
        const l = document.querySelector<HTMLElement>('.sidelist')!;
        l.scrollTop = l.scrollHeight;
        await new Promise<void>((f) => requestAnimationFrame(() => f()));
        return { range: d.sideRange(80), total: d.sideLast().shown.length };
      });
      ok('the list window never starts past the end of a shorter list', r.total <= 60 || (r.range[0] < 80 && r.range[1] === 80), JSON.stringify(r));
    }
    for (const box of ['archive', 'low', 'reminders']) {
      const r = await p.evaluate(async (box: string) => {
        const d = window.__dbg;
        d.S.box = 'inbox'; d.render();
        const l = document.querySelector<HTMLElement>('.sidelist')!;
        l.scrollTop = l.scrollHeight; l.dispatchEvent(new Event('scroll'));
        await new Promise<void>((f) => requestAnimationFrame(() => requestAnimationFrame(() => f())));
        d.S.box = box; d.render();
        await new Promise<void>((f) => requestAnimationFrame(() => requestAnimationFrame(() => f())));
        const lr = l.getBoundingClientRect();
        const seen = [...document.querySelectorAll<HTMLElement>('.sidelist > .item')].filter((e) => { const b = e.getBoundingClientRect(); return b.bottom > lr.top && b.top < lr.bottom; }).length;
        const n = d.sideLast().shown.length;
        d.S.box = 'inbox'; d.render();
        return { n, seen };
      }, box);
      ok(`shorter folder after a deep scroll shows rows (${box})`, r.n === 0 || r.seen > 0, JSON.stringify(r));
    }
    await p.evaluate(() => { document.querySelector<HTMLElement>('.sidelist')!.scrollTop = 0; });
    await sleep(400);
    // 2. open a chat: it opens at its end (or on the new-messages line)
    const openNth = async (i: number): Promise<string | undefined> => {
      const pt = await p.evaluate((i: number) => {
        const e = document.querySelectorAll<HTMLElement>('.sidelist > .item')[i]!;
        const r = e.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2, key: e.dataset.key };
      }, i);
      await p.mouse.click(pt.x, pt.y);
      await p.waitForFunction(() => document.querySelector('[data-scroll=chat] [data-event], .detail .paper'), { timeout: 20000 }).catch(() => {});
      await sleep(1500);
      return pt.key;
    };
    let k1: string | undefined;
    for (let i = 0; i < 8 && !k1; i++) { const k = await openNth(i); if (!String(k).startsWith('merge:') && await p.$('.ccompose textarea')) k1 = k; } // a plain chat: a merged one draws several rooms
    ok('a chat with a message box opened', !!k1);
    const end = await p.evaluate(() => { const c = document.querySelector<HTMLElement>('[data-scroll=chat]')!; return { gap: c.scrollHeight - c.scrollTop - c.clientHeight, line: !!c.querySelector('.cnew') }; });
    ok('chat opens at its end or the new line', end.gap <= 2 || end.line, JSON.stringify(end));
    // 3. typing survives a render: text, caret and focus
    await p.locator('.ccompose textarea').click();
    await p.keyboard.type('skúška patchu');
    await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowLeft');
    await rerender(); await rerender();
    const typed = await p.evaluate(() => { const t = document.querySelector<HTMLTextAreaElement>('.ccompose textarea')!; return { v: t.value, at: t.selectionStart, focus: document.activeElement === t }; });
    ok('draft, caret and focus kept through renders', typed.v === 'skúška patchu' && typed.at === typed.v.length - 2 && typed.focus, JSON.stringify(typed));
    // the same textarea element stays (no rebuild)
    const same = await p.evaluate(() => { const t = document.querySelector('.ccompose textarea'); window.__keep = t; window.__dbg.render(); return document.querySelector('.ccompose textarea') === t; });
    ok('message box element is kept by a render', same);
    // 4. switch chats: own draft per chat, the old one shows as a draft in the list
    let k2: string | undefined;
    for (let i = 0; i < 10 && !k2; i++) { const k = await openNth(i); if (k !== k1 && await p.$('.ccompose textarea')) k2 = k; }
    const other = await p.evaluate(() => document.querySelector<HTMLTextAreaElement>('.ccompose textarea')?.value);
    ok('another chat has its own empty box', k2 && other === '', JSON.stringify(other));
    const draftRow = await p.evaluate((k: string) => document.querySelector<HTMLElement>(`.sidelist > .item[data-key="${CSS.escape(k)}"] .draftmark`)?.parentElement?.textContent || '', k1!);
    ok('first chat shows its draft in the list', draftRow.includes('skúška patchu'), draftRow);
    const selOne = await p.evaluate(() => document.querySelectorAll('.sidelist > .item.sel').length);
    ok('exactly one row is selected', selOne === 1, String(selOne));
    // a fresh pane per chat: the new chat is at its end too
    const end2 = await p.evaluate(() => { const c = document.querySelector<HTMLElement>('[data-scroll=chat]'); return c ? c.scrollHeight - c.scrollTop - c.clientHeight : 0; });
    ok('second chat at its end', end2 <= 2 || await p.evaluate(() => !!document.querySelector('.cnew')), String(end2));
    // back to the first: the draft is in its box
    await p.evaluate((k: string) => window.__dbg.select(k), k1!); await sleep(800);
    const back = await p.evaluate(() => document.querySelector<HTMLTextAreaElement>('.ccompose textarea')?.value);
    ok('draft back in the first chat', back === 'skúška patchu', JSON.stringify(back));
    // "seen" says when: a receipt from yesterday 14:32 on the account's last message reads "včera 14:32"
    const seen = await p.evaluate(() => {
      const S = window.__dbg.S; const l = window.__dbg.sideLast();
      const r: Room | undefined = [...(l.shown || []), ...(l.pool || [])].find((e) => e.key === S.selected)?.room || S.rooms.get(S.selected!);
      if (!r) return 'no room';
      const mine = [...r.events.values()].filter((e) => e.sender === S.userId && !e.pending && e.type === 'm.room.message').sort((a, b) => a.origin_server_ts - b.origin_server_ts).pop();
      if (!mine) return null;
      const d = new Date(); d.setDate(d.getDate() - 1); d.setHours(14, 32, 0, 0);
      const kept: [string, string | undefined, number | undefined][] = [];
      const log: [Room['receiptLog'], boolean] = [r.receiptLog, r.receiptAsk];
      r.receiptLog = null; r.receiptAsk = true; // the archive's real log would say when they really saw it
      for (const [id, m] of r.members) if (m.membership === 'join' && id !== S.userId) { kept.push([id, r.receipts.get(id), r.receiptAt.get(id)]); r.receipts.set(id, mine.event_id); r.receiptAt.set(id, +d); }
      r.version++; window.__dbg.render();
      const t = document.querySelector<HTMLElement>('[data-scroll=chat] .seen')?.getAttribute('title') || '';
      for (const [id, e, at] of kept) { if (e) r.receipts.set(id, e); else r.receipts.delete(id); if (at) r.receiptAt.set(id, at); else r.receiptAt.delete(id); }
      [r.receiptLog, r.receiptAsk] = log;
      r.version++; window.__dbg.render();
      return t;
    });
    ok('seen line carries when it was seen', seen === null || /^(Videné|Videli:.*) včera 14:32/.test(seen), JSON.stringify(seen));
    // hovering an older message of the account's own says when it was seen, from the archive's receipt log
    const hoverSeen = async (base: boolean): Promise<string | null> => {
      const id = await p.evaluate((base: boolean) => {
        const S = window.__dbg.S; const l = window.__dbg.sideLast();
        const r: Room = [...(l.shown || []), ...(l.pool || [])].find((e) => e.key === S.selected)?.room || S.rooms.get(S.selected!)!;
        const mine = [...document.querySelectorAll<HTMLElement>('[data-scroll=chat] .msg.mine[data-event]')]
          .map((e) => r.events.get(e.dataset.event as string))
          .filter((e): e is Ev => !!e && !e.pending);
        if (mine.length < 2) return null;
        const older = mine[mine.length - 2]!, last = mine[mine.length - 1]!;
        const d = new Date(); d.setDate(d.getDate() - 1); d.setHours(14, 32, 0, 0);
        const on = base ? last : older;
        r.receiptAsk = true; // no real fetch replaces this log during the check
        r.receiptLog = [...r.members].filter(([u, m]) => m.membership === 'join' && u !== S.userId).map(([u]) => ({ user: u, event: on.event_id, ts: +d, event_ts: on.origin_server_ts, base }));
        document.querySelector(`[data-event="${CSS.escape(older.event_id)}"] .macts`)?.remove();
        document.querySelector<HTMLElement>(`[data-event="${CSS.escape(older.event_id)}"]`)!.scrollIntoView({ block: 'center' });
        return older.event_id;
      }, base);
      if (!id) return null;
      await p.mouse.move(5, 5); await sleep(200);
      await p.hover(`[data-event="${id}"] .bubble`); await sleep(300);
      return p.evaluate((id: string) => document.querySelector<HTMLElement>(`[data-event="${CSS.escape(id)}"] .mseen`)?.textContent || '', id);
    };
    const exact = await hoverSeen(false), later = await hoverSeen(true);
    await p.mouse.move(5, 5);
    await p.evaluate(() => {
      const S = window.__dbg.S;
      for (const r of S.rooms.values()) { r.receiptAsk = false; r.receiptLog = null; }
      window.__dbg.hover(null);
      document.querySelectorAll('.macts').forEach((e) => e.remove());
      window.__dbg.render();
    });
    ok('hover on an older message says when it was seen', exact === null || /včera 14:32/.test(exact) && !/\d:\d\d/.test(exact.replaceAll('včera 14:32', '')), JSON.stringify(exact));
    ok('a base receipt on a later message says seen without a time', later === null || /Viden/.test(later) && !/\d:\d\d/.test(later), JSON.stringify(later));
    // 5. sending clears the box (the send is faked)
    await p.locator('.ccompose textarea').click();
    await p.keyboard.press('End');
    await p.evaluate(() => { const t = document.querySelector<HTMLTextAreaElement>('.ccompose textarea')!; t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true })); });
    await rerender();
    ok('emptied box stays empty', await p.evaluate(() => document.querySelector<HTMLTextAreaElement>('.ccompose textarea')!.value === ''));
    // 6. scrolled up in a chat, a render keeps the place
    const kept = await p.evaluate(async () => {
      const c = document.querySelector<HTMLElement>('[data-scroll=chat]')!;
      if (c.scrollHeight - c.clientHeight < 400) return 'short';
      c.scrollTop = Math.max(0, c.scrollHeight - c.clientHeight - 350);
      await new Promise<void>((r) => setTimeout(r, 100));
      const at = c.scrollTop;
      window.__dbg.render(); window.__dbg.render();
      return Math.abs(c.scrollTop - at);
    });
    ok('scrolled-up chat keeps its place through renders', kept === 'short' || kept <= 2, String(kept));
    // 6a. a new message arriving while typing (injected locally, never sent): drawn at the end, the box keeps
    // its text, caret and focus, and the chat stays at its end
    await p.evaluate(() => { const c = document.querySelector<HTMLElement>('[data-scroll=chat]')!; c.scrollTop = c.scrollHeight; });
    await p.locator('.ccompose textarea').click(); await p.keyboard.type('píšem');
    await sleep(200);
    const arrived = await p.evaluate(async (k: string) => {
      const r = window.__dbg.S.rooms.get(k)!;
      const id = `$local-test-${Date.now()}`;
      // The account's own message from another device: messages of others may be held for the next batch.
      r.events.set(id, { event_id: id, type: 'm.room.message', sender: window.__dbg.S.userId, origin_server_ts: Date.now(), content: { msgtype: 'm.text', body: 'testovacia správa (len lokálne)' } });
      r.version++;
      const t = document.querySelector<HTMLTextAreaElement>('.ccompose textarea')!;
      const before = { v: t.value, at: t.selectionStart };
      window.__dbg.render();
      await new Promise<void>((res) => requestAnimationFrame(() => requestAnimationFrame(() => res())));
      const c = document.querySelector<HTMLElement>('[data-scroll=chat]')!;
      const last = [...c.querySelectorAll<HTMLElement>('[data-event]')].at(-1)?.dataset.event;
      const t2 = document.querySelector<HTMLTextAreaElement>('.ccompose textarea')!;
      const out = { last: last === id, gap: c.scrollHeight - c.scrollTop - c.clientHeight, same: t2 === t, v: t2.value === before.v, at: t2.selectionStart === before.at, focus: document.activeElement === t2 };
      r.events.delete(id); r.version++; window.__dbg.render();
      return out;
    }, k1!);
    ok('new message drawn at the end, box and scroll untouched', arrived.last && arrived.gap <= 2 && arrived.same && arrived.v && arrived.at && arrived.focus, JSON.stringify(arrived));
    await p.evaluate(() => { const t = document.querySelector<HTMLTextAreaElement>('.ccompose textarea')!; t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true })); });
    // 6c. scrolling up draws older messages in order, without duplicates, and keeps the place
    const grow = await p.evaluate(async () => {
      const c = document.querySelector<HTMLElement>('[data-scroll=chat]')!;
      const count = () => c.querySelectorAll('[data-event]').length;
      const n0 = count();
      for (let i = 0; i < 4; i++) { c.scrollTop = 0; c.dispatchEvent(new Event('scroll')); await new Promise<void>((r) => setTimeout(r, 700)); }
      const ids = [...c.querySelectorAll<HTMLElement>('.msg[data-event]')].map((e) => e.dataset.event);
      return { n0, n1: count(), dup: ids.length - new Set(ids).size };
    });
    ok('scrolling up draws more messages, none twice', grow.n1 >= grow.n0 && grow.dup === 0, JSON.stringify(grow));
    const ordered = await p.evaluate((k: string) => {
      const r = window.__dbg.S.rooms.get(k)!;
      const ids = [...document.querySelectorAll<HTMLElement>('[data-scroll=chat] .msg[data-event]')].map((e) => e.dataset.event as string);
      const ts = ids.map((id) => r.events.get(id)?.origin_server_ts ?? 0);
      return ts.every((t, i) => { const prev = ts[i - 1]; return i === 0 || (prev !== undefined && prev <= t) || !t || !prev; });
    }, k1!);
    ok('drawn messages are in time order', ordered);
    // 6b. the reaction bar: built on hover only, and it works (the reaction is faked by the proxy)
    await p.evaluate(() => { const c = document.querySelector<HTMLElement>('[data-scroll=chat]')!; c.scrollTop = c.scrollHeight; });
    await sleep(300);
    const bars0 = await p.evaluate(() => document.querySelectorAll('.macts').length);
    const target = await p.evaluate(() => {
      const rows = [...document.querySelectorAll<HTMLElement>('.msg:not(.pending) .mrow')].filter((r) => r.querySelector('.bubble'));
      const c = document.querySelector<HTMLElement>('[data-scroll=chat]')!.getBoundingClientRect();
      const row = rows.reverse().find((r) => { const b = r.getBoundingClientRect(); return b.top > c.top + 60 && b.bottom < c.bottom - 10; });
      if (!row) return null;
      const b = row.querySelector('.bubble')!.getBoundingClientRect();
      return { x: b.x + b.width / 2, y: b.y + b.height / 2, id: row.closest<HTMLElement>('.msg')!.dataset.event as string };
    });
    if (target) {
      await p.mouse.move(target.x, target.y); await sleep(200);
      const bar = await p.evaluate((id: string) => { const m = document.querySelector<HTMLElement>(`.msg[data-event="${CSS.escape(id)}"]`); const a = m?.querySelector<HTMLElement>('.macts'); return a ? getComputedStyle(a).visibility : 'none'; }, target.id);
      ok('reaction bar shows on hover', bar === 'visible', bar);
      await rerender();
      ok('hovered bar survives a render', await p.evaluate((id: string) => !!document.querySelector(`.msg[data-event="${CSS.escape(id)}"] .macts`), target.id));
      ok('no bars built for messages not hovered', bars0 === 0, String(bars0));
      const qr = await p.evaluate((id: string) => {
        const b = document.querySelector<HTMLElement>(`.msg[data-event="${CSS.escape(id)}"] .macts .qr`);
        if (!b) return null;
        const r = b.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2, key: b.textContent ?? '' };
      }, target.id);
      if (qr) {
        await p.mouse.click(qr.x, qr.y); await sleep(600);
        const shown = await p.evaluate((id: string, key: string) => [...document.querySelectorAll<HTMLElement>(`.msg[data-event="${CSS.escape(id)}"] .reacts .react`)].some((b) => (b.textContent ?? '').startsWith(key)), target.id, qr.key);
        ok('quick reaction shows on the message', shown);
      } else ok('quick reaction button present', false);
    } else console.log('skip: no message in sight to hover');
    // 7. context menu on a row and Esc
    const row0 = await p.evaluate(() => { const e = document.querySelector<HTMLElement>('.sidelist > .item')!; const r = e.getBoundingClientRect(); return { x: r.x + 40, y: r.y + 20 }; });
    await p.mouse.click(row0.x, row0.y, { button: 'right' }); await sleep(300);
    ok('right click opens the menu', !!(await p.$('.veil, .ctxmenu, .cmd.menu, .menu')));
    await p.keyboard.press('Escape'); await sleep(300);
    // 8. Ctrl+K search finds and closes
    await p.keyboard.down('Control'); await p.keyboard.press('k'); await p.keyboard.up('Control'); await sleep(300);
    await p.keyboard.type('a'); await sleep(500);
    const res = await p.evaluate(() => document.querySelectorAll('.cmd .res').length);
    ok('search shows results', res > 0, String(res));
    await rerender();
    ok('search field keeps its text through a render', await p.evaluate(() => document.querySelector<HTMLInputElement>('.cmdinput')?.value === 'a' && document.activeElement === document.querySelector('.cmdinput')));
    await p.keyboard.press('Escape'); await sleep(300);
    ok('search closed', !(await p.$('.cmdinput')));
    // 9. settings panel opens and closes
    await p.evaluate(() => window.__dbg.togglePanel('settings')); await sleep(500);
    ok('settings panel open', !!(await p.$('.panel')));
    const pane = () => p.evaluate(() => [document.querySelector<HTMLElement>('.setnav [aria-selected="true"]')?.dataset.tab, document.querySelector('.setpane h3')?.textContent]);
    ok('settings opens on Správy', JSON.stringify(await pane()) === JSON.stringify(['messages', 'Nové správy']), await pane());
    await p.locator('.setnav [data-tab="feed"]').click(); await sleep(300);
    ok('settings tab click shows Feed', JSON.stringify(await pane()) === JSON.stringify(['feed', 'Instagram']), await pane());
    await p.keyboard.press('ArrowDown'); await sleep(300);
    ok('settings ArrowDown moves to Účty with focus', (await pane())[0] === 'accounts' && await p.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.tab === 'accounts'), await pane());
    await p.evaluate(() => window.__dbg.togglePanel('settings', 'access')); await sleep(300);
    ok('entry point with a tab keeps settings open on it', !!(await p.$('.panel')) && (await pane())[0] === 'access', await pane());
    await p.evaluate(() => { window.__dbg.S.setTab = 'messages'; window.__dbg.render(); }); await sleep(200);
    await p.evaluate(() => window.__dbg.togglePanel('settings')); await sleep(300);
    ok('settings panel closed', !(await p.$('.panel')));
    // 10. pictures still arrive in the list
    await sleep(3000);
    const pics = await p.evaluate(() => document.querySelectorAll('.sidelist img.av[src^="blob:"]').length);
    ok('avatars arrive as pictures', pics > 0, String(pics));
    // 11. a click on a row still works after many renders (handlers are the newest)
    for (let i = 0; i < 5; i++) await rerender();
    const k3 = await openNth(2);
    // A merged chat's row is merge:<id> while the address names the chat it writes through (one of the group).
    ok('row click opens its chat after renders', await p.evaluate((k: string) => {
      const at = decodeURIComponent(location.hash.slice(1));
      const groups: { id: string; rooms: string[] }[] = window.__dbg.S.account['sk.karchi.merges']?.groups || [];
      return at === k || (k.startsWith('merge:') && !!groups.find((g) => `merge:${g.id}` === k)?.rooms.includes(at));
    }, k3!), k3);
    console.log(fails.length ? `FAILED ${fails.length}: ${fails.join('; ')}` : 'ALL OK');
    if (fails.length) process.exitCode = 1;
  });
}

main().catch((e: unknown) => { console.error(e); process.exitCode = 1; });
