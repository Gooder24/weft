// Counts the DOM mutations that one render with nothing changed causes, first with a chat open and then again. The
// plan's criterion is 0 for both: this exits 1 when either pass reports more. Run by tests/rewrite/run.sh on real data.
import { openStart, withPage } from './page.ts';

async function main(): Promise<void> {
  await withPage(async (c) => {
    const p = c.page;
    await openStart(c);

    // 2. idle with sync running: nothing is touched, so every long frame here is background work
    // What a render with nothing changed still touches in the DOM (should be nothing).
    await new Promise<void>((r) => setTimeout(r, 8000));
    const pt = await p.evaluate(() => { const e = document.querySelectorAll<HTMLElement>('.sidelist > .item')[1]!; const r = e.getBoundingClientRect(); return { x: r.x + 60, y: r.y + 20 }; });
    await p.mouse.click(pt.x, pt.y); await new Promise<void>((r) => setTimeout(r, 3000));
    console.log(await p.evaluate(() => {
      const list = document.querySelector<HTMLElement>('.sidelist')!;
      const live = [...list.childNodes];
      const items = window.__dbg.sideItems();
      const desc = (n: Node): string => {
        if (n.nodeType !== 1) return n.nodeName;
        const e = n as HTMLElement;
        const key = e.dataset?.key;
        return `${e.tagName}${key ? '#' + key.slice(0, 6) : ''}${e.parentNode === list ? '(live)' : ''}`;
      };
      return 'live: ' + live.slice(0, 4).map(desc).join(' ') + ' ... ' + live.length + '\nnew: ' + items.slice(0, 4).map(desc).join(' ') + ' ... ' + items.length;
    }));
    for (const where of ['chat open', 'again']) {
      const out = await p.evaluate(() => {
        const recs: MutationRecord[] = [];
        const mo = new MutationObserver((l) => recs.push(...l));
        mo.observe(document.getElementById('app')!, { subtree: true, childList: true, attributes: true, characterData: true, attributeOldValue: true });
        window.__dbg.render();
        recs.push(...mo.takeRecords()); mo.disconnect();
        const tag = (n: Node): string => {
          if (n.nodeType !== 1) return n.nodeName;
          const cls: unknown = (n as Element).className;
          const base = (cls as { baseVal?: unknown } | null | undefined)?.baseVal ?? cls;
          return `${(n as Element).tagName.toLowerCase()}.${String(base).split(' ')[0]}`;
        };
        const by: Record<string, number> = {};
        for (const r of recs) {
          const k = r.type === 'attributes' ? `attr ${r.attributeName} on ${tag(r.target)}` : r.type === 'childList' ? `children of ${tag(r.target)} +${[...r.addedNodes].map(tag).join(',')} -${[...r.removedNodes].map(tag).join(',')}`.slice(0, 160) : `text in ${tag(r.target.parentNode!)}`;
          by[k] = (by[k] || 0) + 1;
        }
        const ex = recs.filter((r) => r.type === 'attributes').slice(0, 4).map((r) => `${r.attributeName}: ${String(r.oldValue).slice(0, 60)} -> ${String((r.target as Element).getAttribute(r.attributeName as string)).slice(0, 60)}`);
        return { n: recs.length, top: Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 15), ex };
      });
      console.log(where, out.n, 'mutations'); for (const [k, n] of out.top) console.log(String(n).padStart(5), k); console.log(out.ex.join('\n'));
      if (out.n > 0) process.exitCode = 1;
    }
  });
}

main().catch((e: unknown) => { console.error(e); process.exitCode = 1; });
