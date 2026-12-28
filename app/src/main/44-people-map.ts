import { T } from '../i18n.ts';
import { icon } from '../icons.ts';
import { S, h, inIdle, putAccount, render, runFor, select } from './all.ts';

/** A sub-group of a branch (a class's choir, a family's branch), as server/people names it. */
export type MapSub = { id: string; name: string };
/** A branch of the map (a school class, a family): its colour and its sub-groups. */
export type MapBranch = { id: string; name: string; color: string; subs?: MapSub[] };
/** A person on the map: `b` are their branches (`branch` or `branch/sub`), `was` where they used to be (also in `b`, drawn faded). */
export type MapPerson = {
  id: string; name: string; alias?: string[]; b: string[]; was?: string[]; sib?: string; sibq?: boolean; rel?: string; note?: string;
  /** Where they live, „Bratislava, Dúbravka“; a question mark at the end: not sure. */
  place?: string;
  unsure?: boolean; n?: number; first?: string; last?: string; rooms?: string[]; hide?: boolean;
};
/** The map as server/people makes it (FRIENDS). */
export type PeopleData = { at?: unknown; branches: MapBranch[]; people: MapPerson[] };
/** Karchi's corrections to one person (FRIEND_EDITS); a field set to undefined is dropped. */
export type PersonEdit = { name?: string; b?: string[]; was?: string[]; hide?: boolean; place?: string };
/** A hub on the map: a branch (`sub` unset) or a sub-group, placed at angle `a`. */
export type MapHub = { x: number; y: number; a: number; span?: number; sub?: MapSub; b: MapBranch };
/** A person's circle: their hubs `an` (`past`: the ones they left), where it sits and its radius; `el` and `w` are set when drawn, `t` once their name shows. */
export type MapNode = {
  p: MapPerson; an: MapHub[]; past: Set<MapHub>; pullOf: (x: MapHub) => number; x: number; y: number; r: number;
  el?: SVGGElement; t?: SVGTextElement; w?: number;
};
export type MapLayout = { hubs: Map<string, MapHub>; nodes: MapNode[] };
export type MapView = { k: number; x: number; y: number };
type BranchRow = { id: string; name: string; color: string; subs?: MapSub[]; ref?: string; sub?: boolean };
type LabelRect = { x: number; y: number; w: number; h: number };
type Pt = { x: number; y: number; x0: number; y0: number };
type PersonWords = { direct: string; all: string };
/** The map's state (`pm`): the search, the open person and the drawing. peopleView() sets the drawing's fields before anything reads them. */
export interface PeopleMap {
  shown: boolean; el: HTMLElement; view: MapView; sel: string | null; query: string; hits: string[]; hit: number; off: Set<string>;
  key: string; nodes: Map<string, MapNode>; hubs: Map<string, MapHub>; people: MapPerson[]; size: Map<string, number>;
  svg: SVGSVGElement; world: SVGElement; card: HTMLElement; input: HTMLInputElement; none: HTMLElement; tip: SVGTextElement;
  /** Each person's threads on the map, and the words a person is found by: `direct` without the note. */
  threads: { el: SVGPathElement; of: string[] }[]; words: Map<string, PersonWords>; names: SVGGElement; box: DOMRect | null; k: number;
  hover: string | null; labels: number; moved: boolean; resize: ResizeObserver; size2: string;
  naming: boolean; drafts: Record<string, string>; renaming: string | null; renameText: string | null; placing: string | null;
}

// ------------------------------------------------------------------ people map

// The map of the people Karchi knows (Ctrl+M), made on asus by server/people from his whole message history:
// { branches: [{ id, name, color, subs: [{ id, name }] }], people: [{ id, name, alias, b: ['school/3b', 'school/choir'],
//   was: ['school/choir'] (where they used to be: also in b, drawn faded and dashed), sib, sibq (a guess from the surname),
//   rel, note, place, unsure, n, first, last, rooms }] }. His own corrections live apart in FRIEND_EDITS ({ [id]: { b, was, hide, place } })
// so a new map from asus never overwrites them.
export const FRIENDS = 'sk.karchi.friends';
export const FRIEND_EDITS = 'sk.karchi.friends.edits';
export const pm = { shown: false, el: null, view: null, sel: null, query: '', hits: [], hit: 0, off: new Set(JSON.parse(localStorage.getItem('ep_people_off') || '[]') as string[]) } as unknown as PeopleMap;
export const branchOf = (ref: string) => ref.split('/')[0]!;
export const xml = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** A chip in a branch's colour (h() cannot set a custom property). */
export const colored = (color: string, el: HTMLElement) => { el.style.setProperty('--c', color); return el; };
export const fold = (s: string | undefined) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** People with Karchi's corrections applied, hidden ones and switched-off branches left out. */
export function mapPeople(): MapPerson[] {
  const edits = (S.account[FRIEND_EDITS] || {}) as Record<string, PersonEdit>;
  // A name Karchi gave keeps the old one as an alias, so the search still finds the nickname.
  const rename = (p: MapPerson, e: PersonEdit) => (e.name && e.name !== p.name ? { alias: [p.name, ...(p.alias || [])].filter((x) => x !== e.name) } : {});
  return ((S.account[FRIENDS] as PeopleData | undefined)?.people || []).map((p) => (edits[p.id] ? { ...p, ...edits[p.id], ...rename(p, edits[p.id]!) } : p))
    .map((p) => (p.was ? { ...p, was: p.was.filter((r) => p.b.includes(r)) } : p))
    .filter((p) => (pm.shown || !p.hide) && p.b.some((ref) => !pm.off.has(branchOf(ref))));
}

/** Positions for everyone: Karchi in the middle, a hub per branch on a ring, a sub-hub per group around it, and each
 *  person pulled by a thread to every (sub)hub they belong to. People of several branches settle between them, as in
 *  Kumu or Obsidian's graph. Computed once per map; nothing moves afterwards.
 *  Yields as it goes, so an idle moment can take a part of it. */
export function* layoutPeople(branches: MapBranch[], people: MapPerson[]): Generator<void, MapLayout, void> {
  const seed = (s: string) => { let x = 2166136261; for (const ch of s) x = Math.imul(x ^ ch.charCodeAt(0), 16777619); return ((x >>> 0) % 1000) / 1000; };
  const count = new Map<string, number>(branches.map((b): [string, number] => [b.id, 0]));
  for (const p of people) for (const ref of new Set(p.b.map(branchOf))) count.set(ref, (count.get(ref) || 0) + 1);
  const shown = branches.filter((b) => count.get(b.id));
  const weight = shown.map((b) => Math.sqrt(count.get(b.id)!) + 4); // a small branch (Rodina) still gets room for its name
  const total = weight.reduce((a, w) => a + w, 0);
  const hubs = new Map<string, MapHub>();
  let at = -Math.PI / 2;
  shown.forEach((b, i) => {
    const span = (weight[i]! / total) * Math.PI * 2;
    const a = at + span / 2;
    at += span;
    const r = 380 + 22 * Math.sqrt(count.get(b.id)!);
    hubs.set(b.id, { x: Math.cos(a) * r, y: Math.sin(a) * r, a, span, b });
    const subs = (b.subs || []).filter((s) => people.some((p) => p.b.includes(`${b.id}/${s.id}`)));
    subs.forEach((s, j) => {
      // Sub-hubs fan out away from the middle, at least ~20° apart so their names do not collide.
      const fan = Math.max(Math.min(span * 0.8, 2.2), 0.35 * (subs.length - 1));
      const sa = a + (subs.length > 1 ? (j / (subs.length - 1) - 0.5) * fan : 0);
      hubs.set(`${b.id}/${s.id}`, { x: Math.cos(a) * r + Math.cos(sa) * 230, y: Math.sin(a) * r + Math.sin(sa) * 230, a: sa, sub: s, b });
    });
  });
  const nodes = people.map((p) => {
    const an: MapHub[] = [];
    const past = new Set<MapHub>();
    for (const ref of p.b) {
      const hub = hubs.get(ref) || hubs.get(branchOf(ref));
      if (!hub || an.includes(hub)) continue;
      an.push(hub);
      if (p.was?.includes(ref)) past.add(hub);
    }
    // Where they belong now pulls harder than where they used to be.
    const pullOf = (x: MapHub) => (past.has(x) && past.size < an.length ? 0.35 : 1);
    const sum = an.reduce((s, x) => s + pullOf(x), 0);
    const cx = an.reduce((s, x) => s + x.x * pullOf(x), 0) / sum;
    const cy = an.reduce((s, x) => s + x.y * pullOf(x), 0) / sum;
    const a = seed(p.id) * Math.PI * 2;
    const d = 30 + seed(`${p.id}.`) * 90;
    return { p, an, past, pullOf, x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d, r: 4 + 3 * Math.log10(1 + (p.n || 0)) };
  });
  // Springs to the anchors, and no two people overlap (a grid keeps it linear). The numbers live in flat arrays: this
  // runs hundreds of thousands of times.
  const N = nodes.length;
  const X = Float64Array.from(nodes, (n) => n.x), Y = Float64Array.from(nodes, (n) => n.y), R = Float64Array.from(nodes, (n) => n.r);
  const from = new Int32Array(N + 1);
  nodes.forEach((n, i) => { from[i + 1] = from[i]! + n.an.length; });
  const all = nodes.flatMap((n) => n.an.map((an) => ({ x: an.x, y: an.y, rest: an.sub ? 60 : 90, pull: n.pullOf(an) })));
  const AX = Float64Array.from(all, (a) => a.x), AY = Float64Array.from(all, (a) => a.y), rest = Float64Array.from(all, (a) => a.rest), pulls = Float64Array.from(all, (a) => a.pull);
  const next = new Int32Array(N), EDGE = 8;
  let grid = new Int32Array(0);
  const settle = (heat: number) => {
    for (let i = 0; i < N; i++) for (let k = from[i]!; k < from[i + 1]!; k++) {
      const dx = AX[k]! - X[i]!, dy = AY[k]! - Y[i]!;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const pull = (d - rest[k]!) * 0.03 * heat * pulls[k]!;
      X[i]! += (dx / d) * pull;
      Y[i]! += (dy / d) * pull;
    }
    // Who stands in each square of the grid: its first one, each next one by `next`.
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < N; i++) { x0 = Math.min(x0, X[i]!); x1 = Math.max(x1, X[i]!); y0 = Math.min(y0, Y[i]!); y1 = Math.max(y1, Y[i]!); }
    // Room around everybody: a push of this step may carry somebody a few squares out.
    const left = Math.floor(x0 / 40) - EDGE, top = Math.floor(y0 / 40) - EDGE, wide = Math.floor(x1 / 40) + EDGE - left + 1, high = Math.floor(y1 / 40) + EDGE - top + 1;
    if (grid.length < wide * high) grid = new Int32Array(wide * high);
    grid.fill(-1);
    for (let i = N - 1; i >= 0; i--) {
      const k = (Math.floor(X[i]! / 40) - left) * high + Math.floor(Y[i]! / 40) - top;
      next[i] = grid[k]!;
      grid[k] = i;
    }
    for (let n = 0; n < N; n++) {
      const gx = Math.floor(X[n]! / 40) - left, gy = Math.floor(Y[n]! / 40) - top;
      for (let i = Math.max(0, gx - 1); i <= gx + 1 && i < wide; i++) for (let j = Math.max(0, gy - 1); j <= gy + 1 && j < high; j++) for (let m = grid[i * high + j]!; m >= 0; m = next[m]!) {
        if (m === n) continue;
        const dx = X[n]! - X[m]!, dy = Y[n]! - Y[m]!, min = R[n]! + R[m]! + 6;
        const dd = dx * dx + dy * dy;
        if (dd >= min * min) continue;
        const d = Math.sqrt(dd) || 0.01, push = (min - d) / 2;
        X[n]! += (dx / d) * push;
        Y[n]! += (dy / d) * push;
        X[m]! -= (dx / d) * push;
        Y[m]! -= (dy / d) * push;
      }
    }
  };
  // With every branch switched off there is nobody to settle, and no bounds to make a grid from.
  for (let step = 0; N && step < 160; step++) { settle(1 - step / 160); yield; }
  nodes.forEach((n, i) => { n.x = X[i]!; n.y = Y[i]!; });
  return { hubs, nodes };
}

/** A circle split into one slice per branch: Karchi's people of several branches show every colour they carry. */
/** `past` colours (branches the person has left) are faded slices. */
export function slices(x: number, y: number, r: number, colors: string[], past: Set<string> = new Set<string>()) {
  const f = (v: number) => v.toFixed(1);
  const faded = (c: string) => (past.has(c) ? ' fill-opacity=".3"' : '');
  if (colors.length === 1) return `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="${colors[0]}"${faded(colors[0]!)}/>`;
  return colors.map((c, i) => {
    const a0 = (i / colors.length) * Math.PI * 2 - Math.PI / 2;
    const a1 = ((i + 1) / colors.length) * Math.PI * 2 - Math.PI / 2;
    const p = (a: number) => `${(x + Math.cos(a) * r).toFixed(1)} ${(y + Math.sin(a) * r).toFixed(1)}`;
    return `<path d="M${f(x)} ${f(y)}L${p(a0)}A${f(r)} ${f(r)} 0 0 1 ${p(a1)}Z" fill="${c}"${faded(c)}/>`;
  }).join('');
}
/** Branches a person has left entirely: every ref of it is in `was` (out of the choir but still in the class keeps the school). */
export const leftBranches = (p: MapPerson) => new Set([...new Set(p.b.map(branchOf))].filter((id) => p.b.filter((r) => branchOf(r) === id).every((r) => p.was?.includes(r))));

/** The map's SVG markup layer by layer, from data that came from the homeserver; every text goes through xml(). */
export function* mapMarkup(branches: MapBranch[], lay: MapLayout): Generator<string, void, void> {
  const color = new Map<string, string>(branches.map((b): [string, string] => [b.id, b.color]));
  let out: string[] = ['<g class="threads">'];
  const f = (v: number) => v.toFixed(1);
  for (const [ref, hub] of lay.hubs) {
    const from = hub.sub ? lay.hubs.get(hub.b.id)! : { x: 0, y: 0 };
    out.push(`<path data-hub="${xml(ref)}" d="M${f(from.x)} ${f(from.y)}L${f(hub.x)} ${f(hub.y)}" stroke="${hub.b.color}" class="${hub.sub ? 'stem' : 'trunk'}"/>`);
  }
  for (const n of lay.nodes) for (const an of n.an) {
    // A slight bend, so threads into one hub read as a bundle rather than a fan of straight lines.
    const mx = (n.x + an.x) / 2 + (an.y - n.y) * 0.12;
    const my = (n.y + an.y) / 2 - (an.x - n.x) * 0.12;
    out.push(`<path data-of="${xml(n.p.id)}"${n.past.has(an) ? ' class="past"' : ''} d="M${f(n.x)} ${f(n.y)}Q${f(mx)} ${f(my)} ${f(an.x)} ${f(an.y)}" stroke="${an.b.color}"/>`);
  }
  const sibs = new Map<string, MapNode[]>();
  for (const n of lay.nodes) if (n.p.sib) sibs.set(n.p.sib, [...(sibs.get(n.p.sib) || []), n]);
  for (const group of sibs.values()) for (let i = 1; i < group.length; i++) {
    const [a, b]: [MapNode, MapNode] = [group[i - 1]!, group[i]!];
    out.push(`<path class="sib${a.p.sibq || b.p.sibq ? ' guess' : ''}" data-of="${xml(a.p.id)} ${xml(b.p.id)}" d="M${f(a.x)} ${f(a.y)}L${f(b.x)} ${f(b.y)}"/>`);
  }
  yield `${out.join('')}</g>`;
  out = ['<g class="hubs">'];
  out.push(`<circle class="me" cx="0" cy="0" r="22"/><text class="mename" x="0" y="0">${T('Ty')}</text>`);
  for (const [ref, hub] of lay.hubs) {
    out.push(`<circle class="${hub.sub ? 'subhub' : 'hub'}" data-hub="${xml(ref)}" cx="${f(hub.x)}" cy="${f(hub.y)}" r="${hub.sub ? 7 : 13}" fill="${hub.b.color}"/>`);
  }
  yield `${out.join('')}</g>`;
  out = ['<g class="people">'];
  for (const n of lay.nodes) {
    // Someone who has left every branch is a faded circle; someone who left one of several, a faded slice.
    const ids = [...new Set(n.p.b.map(branchOf))].filter((id) => color.has(id));
    const left = leftBranches(n.p);
    const past = new Set(ids.filter((id) => left.has(id) && left.size < ids.length).map((id) => color.get(id)!));
    out.push(`<g class="pnode${n.r >= 9 ? ' big' : ''}${n.p.hide ? ' gone' : ''}${left.size === ids.length ? ' former' : ''}" data-id="${xml(n.p.id)}">${slices(n.x, n.y, n.r, ids.map((id) => color.get(id)!), past)}</g>`);
  }
  yield `${out.join('')}</g>`;
  // People's names in a layer of their own, above every circle, so no one's circle covers a name; nameOf puts them in.
  // Branch names last, so a person's name never covers one.
  out = ['<g class="pnames"></g><g class="hubnames">'];
  // Each name points away from the middle, so neighbouring branches' names spread apart instead of colliding.
  for (const [ref, hub] of lay.hubs) {
    const [c, s]: [number, number] = [Math.cos(hub.a), Math.sin(hub.a)];
    const r = (hub.sub ? 7 : 13) + 2;
    const anchor = c > 0.12 ? 'start' : c < -0.12 ? 'end' : 'middle';
    const dy = anchor === 'middle' ? (s < 0 ? -0.4 : 1.1) : s * 0.4 + 0.35;
    out.push(`<text class="${hub.sub ? 'subhub' : 'hub'}" data-hub="${xml(ref)}" x="${f(hub.x + c * r)}" y="${f(hub.y + s * r)}" `
      + `dx="${(anchor === 'middle' ? 0 : c * 0.3).toFixed(2)}em" dy="${dy.toFixed(2)}em" style="text-anchor:${anchor}">${xml(hub.sub ? hub.sub.name : hub.b.name)}</text>`);
  }
  out.push('</g><text class="tip" dominant-baseline="hanging" visibility="hidden"></text>');
  yield out.join('');
}

const SVG = 'http://www.w3.org/2000/svg';
/** A map ready to be shown: everybody's place, the drawing and the words each is found by. */
type DrawnMap = { people: MapPerson[]; lay: MapLayout; world: SVGGElement; threads: PeopleMap['threads']; words: Map<string, PersonWords> };
/** The map being drawn ahead, or drawn and not opened yet. */
type Drawing = { key: string; work: Generator<void, void, void>; map: DrawnMap | null };
let ahead: Drawing | null = null;
const mapKey = (data: PeopleData) => [data.at, JSON.stringify(S.account[FRIEND_EDITS] || {}), [...pm.off].join(), pm.shown, pm.naming].join('|');
function drawMap(data: PeopleData, key: string): Drawing {
  const it = { key, map: null } as unknown as Drawing;
  it.work = (function* () {
    const people = mapPeople();
    const lay = yield* layoutPeople(data.branches, people);
    const world = document.createElementNS(SVG, 'g'); // ui-ignore: the people map
    for (const layer of mapMarkup(data.branches, lay)) {
      yield;
      const g = document.createElementNS(SVG, 'g'); // ui-ignore: the people map
      g.innerHTML = layer; // escaped by mapMarkup
      world.append(...g.childNodes);
      yield;
    }
    const nodes = new Map(lay.nodes.map((n): [string, MapNode] => [n.p.id, n]));
    for (const g of world.querySelectorAll<SVGGElement>('.pnode')) nodes.get(g.dataset.id!)!.el = g;
    yield;
    const threads = [...world.querySelectorAll<SVGPathElement>('.threads path[data-of]')].map((el) => ({ el, of: el.dataset.of!.split(' ') }));
    const words = new Map<string, PersonWords>();
    for (const p of people) { yield; words.set(p.id, wordsOf(p)); }
    it.map = { people, lay, world, threads, words };
  })();
  return it;
}
/** Draws the map in idle moments once its data came, so opening it does not wait for that. */
let aheadOf: unknown[] = [];
export function warmMap() {
  const data = S.account[FRIENDS] as PeopleData | undefined;
  const of = [data, S.account[FRIEND_EDITS]];
  if (!data?.people?.length || S.panel === 'people' || of.every((x, i) => x === aheadOf[i])) return;
  aheadOf = of;
  const key = mapKey(data);
  if (key === pm.key || key === ahead?.key) return;
  const it = ahead = drawMap(data, key);
  inIdle((function* () { while (ahead === it && !it.work.next().done) yield; })());
}
/** A person's name on the map, there from the first time it shows, under the name `before`. */
const nameOf = (n: MapNode, before: SVGTextElement | null = null): SVGTextElement => {
  if (n.t) return n.t;
  const t = document.createElementNS(SVG, 'text');
  t.dataset.id = n.p.id;
  for (const [k, v] of [['x', n.x.toFixed(1)], ['y', (n.y + n.r + 2).toFixed(1)], ['dominant-baseline', 'hanging']] as const) t.setAttribute(k, v);
  t.textContent = n.p.name;
  pm.names.insertBefore(t, before);
  return n.t = t;
};

/** The map element is built once per map and kept across renders, so its zoom, scroll and search stay put. */
export function peopleView(): HTMLElement {
  const data = S.account[FRIENDS] as PeopleData | undefined;
  if (!data?.people?.length) return h('div', { class: 'empty' }, T('Mapa ľudí ešte nie je. Vytvára ju server/people na asuse.'));
  const key = mapKey(data);
  if (pm.el && pm.key === key) { syncPeopleCard(); return pm.el; }
  pm.key = key;
  const it = ahead?.key === key ? ahead : drawMap(data, key);
  runFor(it.work, Infinity);
  ahead = null;
  const { people, lay, world, threads, words } = it.map!;
  const was = pm.sel && pm.nodes?.get(pm.sel);
  pm.nodes = new Map(lay.nodes.map((n): [string, MapNode] => [n.p.id, n]));
  pm.hubs = lay.hubs;
  pm.people = people;
  pm.size = new Map<string, number>(); // people per branch and sub-branch: the bigger one's name wins a collision
  for (const p of people) for (const ref of new Set(p.b.flatMap((r) => [r, branchOf(r)]))) pm.size.set(ref, (pm.size.get(ref) || 0) + 1);
  if (pm.sel && !pm.nodes.has(pm.sel)) pm.sel = null;
  // A correction moves the open person between branches: the view follows them, so they stay where they were.
  const now = pm.sel && pm.nodes.get(pm.sel);
  if (was && now && pm.view) pm.view = { ...pm.view, x: pm.view.x - (now.x - was.x) * pm.view.k, y: pm.view.y - (now.y - was.y) * pm.view.k };
  const svgEl = document.createElementNS(SVG, 'svg'); // ui-ignore: the people map is a drawing, not an icon
  svgEl.setAttribute('class', 'pmap');
  svgEl.append(world);
  Object.assign(pm, { threads, words, names: world.querySelector('.pnames') });
  mapFont = '';
  pm.box = null;
  pm.k = 0;
  const chips = h('div', { class: 'pchips' }, data.branches.map((b) => colored(b.color, h('button', {
    class: `pchip${pm.off.has(b.id) ? ' off' : ''}`, title: pm.off.has(b.id) ? T('Zobraziť') : T('Skryť'),
    onclick: () => { pm.off.has(b.id) ? pm.off.delete(b.id) : pm.off.add(b.id); localStorage.setItem('ep_people_off', JSON.stringify([...pm.off])); render(); },
  }, h('i'), b.name))),
  // Hidden people stay one click away, faded, so hiding is never a one-way door.
  Object.values((S.account[FRIEND_EDITS] || {}) as Record<string, PersonEdit>).some((e) => e.hide)
    ? h('button', { class: `pchip ghostchip${pm.shown ? '' : ' off'}`, onclick: () => { pm.shown = !pm.shown; render(); } }, pm.shown ? T('Skryť skrytých') : T('Ukázať skrytých')) : null,
    nicknamed(people).length ? h('button', { class: `pchip ghostchip${pm.naming ? '' : ' off'}`, onclick: () => setNaming(!pm.naming) }, T`Doplniť mená (${nicknamed(people).length})`) : null);
  const input = h('input', {
    class: 'psearch', type: 'search', placeholder: T('Hľadať človeka, skupinu alebo družinu'), value: pm.query, 'data-root': '__people',
    oninput: (e: Event) => { pm.query = (e.target as HTMLInputElement).value; findPeople(); },
    onkeydown: (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); stepHit(e.key === 'ArrowDown' ? 1 : -1); }
      else if (e.key === 'Enter' && pm.hits.length) { e.preventDefault(); pickPerson(pm.hits[pm.hit]!); }
      else if (e.key === 'Escape' && (pm.sel || pm.query)) { e.preventDefault(); e.stopPropagation(); clearPeople(); }
    },
  });
  const card = h('div', { class: 'pcard', hidden: true });
  const none = h('div', { class: 'pnone', hidden: true }, T('Nikto taký na mape nie je.'));
  const stage = h('div', { class: 'pstage' }, svgEl, card, none, pm.naming ? namingList(people) : null);
  pm.el = h('div', { class: 'people' }, h('div', { class: 'phead pbar' }, input, chips), stage);
  Object.assign(pm, { svg: svgEl, world, card, input, none, tip: world.querySelector('.tip'), hover: null });
  wireMap(stage);
  // A name being typed stays: its card is built now, so the field is in the page when render puts the cursor back.
  if (pm.renaming) syncPeopleCard();
  // A rebuilt map (a correction, a chip, a new map) keeps where Karchi was looking.
  requestAnimationFrame(() => { if (pm.view) applyView(); else fitMap(); findPeople(false); syncPeopleCard(); });
  return pm.el;
}

let mapFont = '';
export const ruler = document.createElement('canvas').getContext('2d')!;
/** Width on screen of a map text, whose size does not change with the zoom. */
export function textWidth(text: string, font: string) {
  ruler.font = `${font} ${mapFont ||= getComputedStyle(document.body).fontFamily}`;
  return ruler.measureText(text).width;
}
export const hubFont = (t: SVGTextElement) => (t.classList.contains('hub') ? (pm.svg.classList.contains('narrow') ? '700 14px' : '700 17px') : '600 13px');

/** The map's box on the screen, read once a frame: reading it after each change would lay the whole map out again. */
function mapBox(): DOMRect {
  if (!pm.box?.width) {
    pm.box = pm.svg.getBoundingClientRect();
    requestAnimationFrame(() => { pm.box = null; });
  }
  return pm.box;
}

/** The whole map in view. Branch names keep their size on screen, so the map shrinks until each one fits too. */
export function fitMap() {
  const box = mapBox();
  if (!box.width) return;
  const all = [...pm.nodes.values(), ...pm.hubs.values()];
  if (!all.length) return; // every branch switched off
  const [x0, x1]: [number, number] = [Math.min(...all.map((n) => n.x)), Math.max(...all.map((n) => n.x))];
  const [y0, y1]: [number, number] = [Math.min(...all.map((n) => n.y)), Math.max(...all.map((n) => n.y))];
  const [cx, cy]: [number, number] = [(x0 + x1) / 2, (y0 + y1) / 2];
  // A narrow screen has no room for names pointing sideways: they sit centred on their branch there.
  const narrow = box.width < 600;
  pm.svg.classList.toggle('narrow', narrow);
  let k = Math.min((box.width - 24) / (x1 - x0 || 1), (box.height - 24) / (y1 - y0 || 1));
  for (const t of pm.world.querySelectorAll<SVGTextElement>('.hubnames text')) {
    const hub = pm.hubs.get(t.dataset.hub!)!;
    const w = textWidth(t.textContent!, hubFont(t));
    const anchor = narrow ? 'middle' : t.style.textAnchor;
    const [dx, dy]: [number, number] = [hub.x - cx, hub.y - cy];
    const roomX = box.width / 2 - 8 - (anchor === 'middle' ? w / 2 : w);
    const outward = anchor === 'middle' || (anchor === 'start') === dx > 0;
    if (outward && dx && roomX > 0) k = Math.min(k, roomX / Math.abs(dx));
    const roomY = box.height / 2 - 30;
    if (dy && roomY > 0) k = Math.min(k, roomY / Math.abs(dy));
  }
  pm.view = { k, x: box.width / 2 - cx * k, y: box.height / 2 - cy * k };
  pm.moved = false;
  applyView();
}
export function applyView() {
  // The map never scrolls away into emptiness, corners included: someone is always within 40 % of the view's smaller
  // side from its middle. When no one is, the view moves just enough toward the nearest person.
  const box = mapBox();
  if (box.width && pm.nodes?.size) {
    const v = pm.view;
    const [cx, cy]: [number, number] = [(box.width / 2 - v.x) / v.k, (box.height / 2 - v.y) / v.k];
    let near: MapNode | null = null;
    let best = Infinity;
    for (const n of pm.nodes.values()) { const d = Math.hypot(n.x - cx, n.y - cy); if (d < best) [best, near] = [d, n]; }
    const reach = (0.4 * Math.min(box.width, box.height)) / v.k;
    if (best > reach) {
      const pull = (best - reach) / best;
      v.x -= (near!.x - cx) * pull * v.k;
      v.y -= (near!.y - cy) * pull * v.k;
    }
  }
  const { k, x, y } = pm.view;
  pm.world.setAttribute('transform', `translate(${x} ${y}) scale(${k})`);
  // Text keeps one size on screen. Only its layers know the zoom: on the whole map a new one would restyle every thread
  // and circle too, and moving the map changes none.
  if (pm.k !== k) for (const g of pm.world.querySelectorAll<SVGElement>(':scope > .hubs, :scope > .pnames, :scope > .hubnames, :scope > .tip')) g.style.setProperty('--k', k as unknown as string);
  pm.k = k;
  pm.labels ||= requestAnimationFrame(placeLabels);
}
/** Which names show and where. Found and open people first (a search is for their names), then branch names, then
    the people he writes with most. A name that would cover another moves just below or above its place, or stays
    hidden until there is room for it (hovering shows it), as graph tools like Obsidian do. */
export function placeLabels() {
  pm.labels = 0;
  if (!pm.view || !pm.svg.isConnected) return;
  const { k, x: vx, y: vy } = pm.view;
  const box = mapBox();
  const taken: LabelRect[] = [];
  const free = (r: LabelRect) => r.x >= 0 && r.x + r.w <= box.width && r.y >= 0 && r.y + r.h <= box.height
    && !taken.some((t) => r.x < t.x + t.w && t.x < r.x + r.w && r.y < t.y + t.h && t.y < r.y + r.h);
  // How far from its place a name's first free spot is (0 when it must show anyway); undefined: it stays hidden.
  const spot = (r: LabelRect, must: boolean) => {
    let d = [0, 15, -15, 30, -30, 45, -45, 60, -60, 75, -75].find((dy) => free({ ...r, y: r.y + dy }));
    if (d === undefined && must) d = 0;
    if (d !== undefined) taken.push({ ...r, y: r.y + d });
    return d;
  };
  const put = (el: SVGTextElement, d: number) => {
    el.dataset.dw = (d / k) as unknown as string; // the nudge in map units, as the transform holds it
    if (d) el.setAttribute('transform', `translate(0 ${(d / k).toFixed(2)})`);
    else el.removeAttribute('transform');
  };
  // Measured before anything moves: each read after a change would lay the map out again.
  const hubs = [...pm.world.querySelectorAll<SVGTextElement>('.hubnames text')].map((t) => ({ t, b: t.getBoundingClientRect() }));
  const finding = pm.svg.classList.contains('finding');
  const narrow = pm.svg.classList.contains('narrow');
  const marked = (n: MapNode) => n.el!.classList.contains('hit') || n.el!.classList.contains('on');
  const shown = new Map<MapNode, number>();
  const person = (n: MapNode, must: boolean) => {
    n.w ??= textWidth(n.p.name, '400 12px');
    const r = { x: vx + n.x * k - n.w / 2 - 2, y: vy + (n.y + n.r + 2) * k, w: n.w + 4, h: 15 };
    const d = r.x + r.w > 0 && r.x < box.width && r.y > -20 && r.y < box.height ? spot(r, must) : undefined;
    if (d !== undefined) shown.set(n, d);
  };
  const order = [...pm.nodes.values()].sort((a, b) => (b.p.n || 0) - (a.p.n || 0));
  for (const n of order) if (marked(n)) person(n, true);
  // Main branches before sub-branches, bigger before smaller. A main branch shows even when crowded; on a phone's
  // overview the sub-branches wait for a zoom, so the main ones get the room.
  const rank = (t: SVGTextElement) => (t.classList.contains('hub') ? 1e6 : 0) + (pm.size.get(t.dataset.hub!) || 0);
  for (const { t, b } of hubs.sort((x, y) => rank(y.t) - rank(x.t))) {
    const r = { x: b.x - box.x, y: b.y - box.y - (+t.dataset.dw! || 0) * k, w: b.width, h: b.height };
    const main = t.classList.contains('hub');
    const d = main || !narrow || k > 0.5 ? spot(r, main) : undefined;
    put(t, d || 0);
    t.classList.toggle('cut', d === undefined);
  }
  // Overview: branch names only. Searching: only the people found.
  if (!finding && k > 0.7) for (const n of order) if (!marked(n) && !n.el!.classList.contains('gone')) person(n, false);
  // From the last one, so each new name goes under the one after it: crowded names cover each other in the people's order.
  let above: SVGTextElement | null = null;
  for (const n of [...pm.nodes.values()].reverse()) {
    const d = shown.get(n);
    if (d === undefined && !n.t) continue;
    const t = above = nameOf(n, above);
    if (d !== undefined) put(t, d);
    const c = n.el!.classList;
    t.setAttribute('class', [shown.has(n) && 'lbl', pm.hover === n.p.id && 'hov', ...['on', 'cur', 'hit', 'gone'].filter((x) => c.contains(x))].filter(Boolean).join(' '));
  }
}
export function mapZoom(px: number, py: number, factor: number) {
  const v = pm.view;
  const k = Math.min(8, Math.max(0.15, v.k * factor));
  pm.view = { k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k };
  pm.moved = true;
  applyView();
}

/** Drag or two fingers on a touchpad to move, pinch or Ctrl+wheel to zoom (as in Figma), click a person to see them. */
export function wireMap(stage: HTMLElement) {
  const svgEl = pm.svg;
  const pts = new Map<number, Pt>();
  let moved = false;
  svgEl.addEventListener('wheel', (e) => {
    e.preventDefault();
    const box = svgEl.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) {
      // A touchpad pinch arrives as Ctrl+wheel in small steps (2–10), a mouse wheel's notch as ~100: the log keeps
      // small steps nearly as they are and tames big ones, without a jump in between.
      const step = Math.sign(e.deltaY) * 10 * Math.log1p(Math.abs(e.deltaY) / 10);
      return mapZoom(e.clientX - box.left, e.clientY - box.top, Math.exp(-step * 0.01));
    }
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? box.height : 1; // lines or pages, in Firefox
    pm.view.x -= e.deltaX * unit;
    pm.view.y -= e.deltaY * unit;
    pm.moved = true;
    applyView();
  }, { passive: false });
  // A person under the pointer, by their circle or by their name.
  const personAt = (el: SVGElement) => el.closest<SVGGElement>('.pnode')?.dataset.id || (el.closest('.pnames') && el.dataset.id) || null;
  svgEl.addEventListener('pointerover', (e) => {
    const id = personAt(e.target as SVGElement);
    if (id === pm.hover) return;
    if (pm.hover) pm.nodes.get(pm.hover)?.t?.classList.remove('hov');
    pm.hover = id;
    const n = (id && pm.nodes.get(id)) as MapNode | null | undefined;
    if (n) nameOf(n).classList.add('hov');
    // The name of whoever the pointer is on, above everything (other names, branch names, the dimming of a search).
    pm.tip.setAttribute('visibility', n ? 'visible' : 'hidden');
    // Where the name shows now (placeLabels may have moved it off a crowded spot), so it does not jump.
    const dw = n?.t?.classList.contains('lbl') ? +n.t.dataset.dw! || 0 : 0;
    if (n) { pm.tip.setAttribute('x', n.x.toFixed(1)); pm.tip.setAttribute('y', (n.y + n.r + 2 + dw).toFixed(1)); pm.tip.textContent = n.p.name; }
  });
  // The mouse leaving the map (to another window) takes the name with it.
  svgEl.addEventListener('pointerleave', () => {
    if (pm.hover) pm.nodes.get(pm.hover)?.t?.classList.remove('hov');
    pm.hover = null;
    pm.tip.setAttribute('visibility', 'hidden');
  });
  svgEl.addEventListener('pointerdown', (e) => {
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
    moved = false;
  });
  svgEl.addEventListener('pointermove', (e) => {
    const last = pts.get(e.pointerId);
    if (!last) return;
    if (!e.buttons) return pts.delete(e.pointerId); // let go outside the map
    const box = svgEl.getBoundingClientRect();
    if (pts.size === 2) {
      const [a, b] = [...pts.values()] as [Pt, Pt];
      const other = a === last ? b : a;
      const before = Math.hypot(last.x - other.x, last.y - other.y);
      const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      if (before > 0) mapZoom((e.clientX + other.x) / 2 - box.left, (e.clientY + other.y) / 2 - box.top, after / before);
    } else {
      pm.view.x += e.clientX - last.x;
      pm.view.y += e.clientY - last.y;
      pm.moved = true;
      applyView();
    }
    // A press turns into a drag 4 px from where it started, and only then is captured: a capture from the press
    // would send the click to the svg, not to the person.
    if (Math.hypot(e.clientX - last.x0, e.clientY - last.y0) > 4 && !svgEl.hasPointerCapture(e.pointerId)) {
      moved = true;
      svgEl.setPointerCapture(e.pointerId);
    }
    pts.set(e.pointerId, { ...last, x: e.clientX, y: e.clientY });
  });
  const up = (e: PointerEvent) => pts.delete(e.pointerId);
  svgEl.addEventListener('pointerup', up);
  svgEl.addEventListener('pointercancel', up);
  svgEl.addEventListener('click', (e) => {
    if (moved) return;
    const id = personAt(e.target as SVGElement);
    const hub = (e.target as SVGElement).closest<SVGElement>('[data-hub]');
    if (id) pickPerson(id);
    else if (hub) { pm.query = hubName(hub.dataset.hub!); pm.input.value = pm.query; findPeople(); }
    else pickPerson(null);
  });
  pm.resize?.disconnect();
  // Refits until he zooms or drags it himself; a phone turned to landscape still gets its names placed for the new width.
  pm.resize = new ResizeObserver(() => {
    const { width, height } = stage.getBoundingClientRect();
    if (pm.size2 === `${width}x${height}`) return; // a rebuilt map, not a new size
    pm.size2 = `${width}x${height}`;
    pm.box = null;
    if (!pm.view || !pm.moved) return fitMap();
    pm.svg.classList.toggle('narrow', pm.svg.getBoundingClientRect().width < 600);
    pm.labels ||= requestAnimationFrame(placeLabels);
  });
  pm.resize.observe(stage);
}

export const hubName = (ref: string): string => {
  const b = (S.account[FRIENDS] as PeopleData).branches.find((x) => x.id === branchOf(ref));
  return ref.includes('/') ? b?.subs?.find((s) => `${b.id}/${s.id}` === ref)?.name || '' : b?.name || '';
};
/** Names and groups a person is found by: name, real name, every name they used, their branches and groups. */
export const personWords = (p: MapPerson) => fold([p.name, ...(p.alias || []), ...p.b.map(hubName), p.rel, p.place, p.note].filter(Boolean).join(' '));
const wordsOf = (p: MapPerson): PersonWords => ({ direct: fold([p.name, ...(p.alias || []), ...p.b.map(hubName), p.rel, p.place].filter(Boolean).join(' ')), all: personWords(p) });

/** Highlights the people matching the search; the arrows walk through them, Enter opens one. */
export function findPeople(move = true) {
  mapBox(); // read before the classes below change: after them the whole map would be laid out for it
  const words = fold(pm.query).split(/\s+/).filter(Boolean);
  // Who matches by name or branch comes before who only mentions the word in a note ("rodina" → family first).
  const found = words.length ? pm.people.filter((p) => { const { all } = pm.words.get(p.id)!; return words.every((w) => all.includes(w)); }) : [];
  const direct = new Map(found.map((p) => { const x = pm.words.get(p.id)!.direct; return [p.id, words.every((w) => x.includes(w)) ? 1 : 0]; }));
  pm.hits = found.sort((a, b) => direct.get(b.id)! - direct.get(a.id)! || (b.n || 0) - (a.n || 0)).map((p) => p.id);
  pm.hit = 0;
  const hits = new Set(pm.hits);
  pm.svg.classList.toggle('finding', words.length > 0);
  for (const [id, n] of pm.nodes) n.el!.classList.toggle('hit', hits.has(id));
  for (const t of pm.threads) t.el.classList.toggle('hit', t.of.some((id) => hits.has(id)));
  pm.none.hidden = !(words.length && !pm.hits.length);
  if (move && pm.hits.length === 1) centerOn(pm.hits[0]!);
  else if (move && pm.hits.length) showNodes(pm.hits);
  syncPeopleCard();
}
/** Zooms so that all these people are in view (a group or družina that was searched for). */
export function showNodes(ids: string[]) {
  let ns = ids.map((id) => pm.nodes.get(id)).filter(Boolean) as MapNode[];
  const box = mapBox();
  if (!ns.length || !box.width) return;
  // Zoom on where most of them are: a few far away (a teacher who is also in another branch) would otherwise keep the
  // view so wide that the names of the rest pile up. The far ones stay highlighted and named, a drag away.
  if (ns.length > 5) {
    const mid = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1]!;
    const [mx, my]: [number, number] = [mid(ns.map((n) => n.x)), mid(ns.map((n) => n.y))];
    ns = ns.sort((a, b) => Math.hypot(a.x - mx, a.y - my) - Math.hypot(b.x - mx, b.y - my)).slice(0, Math.ceil(ns.length * 0.8));
  }
  const [x0, x1, y0, y1]: [number, number, number, number] = [Math.min(...ns.map((n) => n.x)), Math.max(...ns.map((n) => n.x)), Math.min(...ns.map((n) => n.y)), Math.max(...ns.map((n) => n.y))];
  const room = box.width > 700 ? 340 : 0; // the card on the right
  const k = Math.min(2.5, (box.width - room - 80) / (x1 - x0 + 1), (box.height - 80) / (y1 - y0 + 1));
  pm.view = { k, x: (box.width - room) / 2 - ((x0 + x1) / 2) * k, y: box.height / 2 - ((y0 + y1) / 2) * k };
  applyView();
}
/** Esc: the open person and the search go away together; the next Esc closes the map. */
export function clearPeople() {
  pm.query = '';
  pm.input.value = '';
  pm.sel = null;
  findPeople();
}
export function stepHit(step: number) {
  if (!pm.hits.length) return;
  pm.hit = (pm.hit + step + pm.hits.length) % pm.hits.length;
  centerOn(pm.hits[pm.hit]!);
  syncPeopleCard();
}
export function centerOn(id: string) {
  const n = pm.nodes.get(id);
  if (!n || !pm.view) return;
  const box = mapBox();
  const k = Math.max(pm.view.k, 1.4);
  pm.view = { k, x: box.width / 2 - n.x * k, y: box.height / 2 - n.y * k };
  applyView();
}
export function pickPerson(id: string | null) {
  pm.sel = id;
  if (id) centerOn(id);
  syncPeopleCard();
}

/** The open person's card, and their threads lit up on the map. */
export function syncPeopleCard() {
  if (!pm.svg) return;
  // A search shows the first one's card, except on a phone, where the card would cover the others found.
  const roomy = mapBox().width > 700 || pm.hits.length === 1;
  const id = pm.sel || (pm.hits.length && roomy ? pm.hits[pm.hit] : null);
  const p = id && pm.people.find((x) => x.id === id);
  const near = new Set(p ? [p.id, ...pm.people.filter((x) => p.sib && x.sib === p.sib).map((x) => x.id)] : []);
  pm.svg.classList.toggle('focus', !!p);
  for (const [who, n] of pm.nodes) { n.el!.classList.toggle('on', near.has(who)); n.el!.classList.toggle('cur', who === id); }
  pm.labels ||= requestAnimationFrame(placeLabels);
  for (const t of pm.threads) t.el.classList.toggle('on', t.of.some((x) => x === id));
  pm.card.hidden = !p;
  if (!p) return pm.card.replaceChildren();
  // While Karchi renames someone, a re-render (a sync) leaves the field alone: rebuilding it would blur it, and a blur
  // saves the name half-typed.
  if (pm.renaming === p.id && pm.card.querySelector('.prename')) return;
  if (pm.placing === p.id && pm.card.querySelector('.pplace')) return;
  const data = S.account[FRIENDS] as PeopleData;
  const sibs = pm.people.filter((x) => p.sib && x.sib === p.sib && x.id !== p.id);
  const mine = new Set(p.b);
  const room = (p.rooms || []).find((r) => S.rooms.has(r));
  const span = p.first ? (p.first === p.last ? p.first : `${p.first} – ${p.last}`) : '';
  pm.card.replaceChildren(...([
    h('div', { class: 'pctop' },
      pm.renaming === p.id ? h('input', {
        class: 'prename', value: pm.renameText ?? p.name, placeholder: T('Meno a priezvisko'), 'data-root': '__rename',
        oninput: (e: Event) => { pm.renameText = (e.target as HTMLInputElement).value; }, // a sync re-render keeps what is typed
        onkeydown: (e: KeyboardEvent) => {
          if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); pm.renaming = null; syncPeopleCard(); }
        },
        // Saved when Karchi leaves the field; empty brings back the name from the map. A re-render moves the map in the
        // page, which blurs the field for a moment and focuses it again: that is not leaving it.
        onblur: (e: FocusEvent) => {
          const el = e.target as HTMLInputElement;
          setTimeout(() => {
            // Back in a name field (the same, or the rebuilt card's after a new map): still renaming.
            if (pm.renaming !== p.id || document.activeElement?.classList.contains('prename')) return;
            pm.renaming = null;
            const name = el.value.trim();
            const given = ((S.account[FRIEND_EDITS] || {}) as Record<string, PersonEdit>)[p.id]?.name;
            if (name ? name !== p.name : given) editPerson(p, { name: name || undefined }); else syncPeopleCard();
          });
        },
      }) : h('b', { class: 'pname', title: T('Premenovať'), onclick: () => startRename(p.id) }, p.name),
      p.alias ? h('small', {}, p.alias.slice(0, 2).join(', ')) : null,
      h('button', { class: 'pcx', title: T('Zavrieť (Esc)'), onclick: () => pickPerson(null) }, icon('close'))),
    p.note ? h('p', {}, p.note) : null,
    placeField(p),
    p.unsure ? h('p', { class: 'pstat' }, T('Zaradené podľa pár správ, nemusí sedieť. Oprav vetvy nižšie.')) : null,
    p.rel ? h('p', { class: 'prel' }, p.rel) : null,
    sibs.length ? h('p', { class: 'psibs' }, p.sibq ? T('Asi súrodenci (rovnaké priezvisko): ') : T('Súrodenci: '), sibs.map((s, i) => [i ? ', ' : '', h('a', { href: '#', onclick: (e: Event) => { e.preventDefault(); pickPerson(s.id); } }, s.name)])) : null,
    p.n ? h('p', { class: 'pstat' }, T`${p.n} správ${span ? `, ${span}` : ''}`) : null,
    // Where the person belongs; a click moves them in or out of a branch (saved only on Karchi's homeserver).
    h('div', { class: 'pbranches' }, data.branches.flatMap((b): BranchRow[] => [b, ...(b.subs || []).map((s): BranchRow => ({ ...s, ref: `${b.id}/${s.id}`, color: b.color, sub: true }))])
      .filter((x) => (x.sub ? mine.has(x.ref!) : true))
      .map((x) => {
        const ref = x.ref || x.id;
        const on = x.sub || p.b.some((r) => branchOf(r) === ref);
        const past = on && (x.sub ? !!p.was?.includes(ref) : leftBranches(p).has(ref));
        const title = !on ? T('Pridať do tejto vetvy') : past ? T('Odobrať úplne') : T('Už tu nie je (predtým)');
        return colored(x.color, h('button', { class: `pchip${on ? '' : ' off'}${past ? ' past' : ''}${x.sub ? ' sub' : ''}`, title, onclick: () => toggleBranch(p, ref) },
          h('i'), x.name, past ? h('small', {}, T('predtým')) : null));
      })),
    h('div', { class: 'pacts' },
      room ? h('button', { class: 'primary', onclick: () => { S.panel = null; select(room); } }, T('Otvoriť chat')) : null,
      h('button', { class: 'ghost', onclick: () => startRename(p.id) }, T('Premenovať')),
      p.hide ? h('button', { class: 'ghost', onclick: () => editPerson(p, { hide: false }) }, T('Vrátiť na mapu'))
        : h('button', { class: 'ghost', onclick: () => editPerson(p, { hide: true }) }, T('Skryť z mapy'))),
  ].filter(Boolean) as (Node | string)[]));
}

/** Where the person lives, always a field in the card; saved when it is left, emptied it goes back to the map's own. */
function placeField(p: MapPerson) {
  return h('label', { class: 'pwhere' }, T('Býva'), h('input', {
    class: 'pplace', value: p.place || '', placeholder: T('mesto, na konci ? keď to nie je isté'), 'data-root': '__place',
    onfocus: () => { pm.placing = p.id; },
    onkeydown: (e: KeyboardEvent) => {
      const el = e.target as HTMLInputElement;
      if (e.key === 'Enter') { e.preventDefault(); el.blur(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); el.value = p.place || ''; el.blur(); }
    },
    // As with the name: a re-render takes the focus for a moment and gives it back, that is not leaving the field.
    onblur: (e: FocusEvent) => {
      const el = e.target as HTMLInputElement;
      setTimeout(() => {
        if (pm.placing !== p.id || document.activeElement === el) return;
        pm.placing = null;
        const place = el.value.trim();
        if (place !== (p.place || '')) editPerson(p, { place: place || undefined }); else syncPeopleCard();
      });
    },
  }));
}

/** A click on a branch in the card steps through: in it now → used to be (predtým) → not in it → in it now. */
export function toggleBranch(p: MapPerson, ref: string) {
  const has = p.b.filter((r) => r === ref || branchOf(r) === ref);
  const was = p.was || [];
  if (!has.length) return editPerson(p, { b: [...p.b, ref], was });
  if (!has.every((r) => was.includes(r))) return editPerson(p, { b: p.b, was: [...new Set([...was, ...has])] });
  const b = p.b.filter((r) => !has.includes(r));
  if (!b.length) return editPerson(p, { hide: true });
  editPerson(p, { b, was: was.filter((r) => b.includes(r)) });
}
/** "Jana Nováková", not "janka_n", "Janka" or "𝒥𝒶𝓃𝓀𝒶": two words of plain letters (as server/people's full()). */
export const fullName = (n: string) => (n.match(/\p{L}{2,}/gu) || []).length >= 2 && !/[\d_.@]/.test(n) && n.normalize('NFKC') === n
  && [...n.trim()].every((ch) => /[\p{L}\s'-]/u.test(ch));
/** People on the map known only by a nickname, the ones he writes with most first. */
export const nicknamed = (people: MapPerson[]) => people.filter((p) => !p.hide && !fullName(p.name)).sort((a, b) => (b.n || 0) - (a.n || 0));
export function setNaming(on: boolean) {
  pm.naming = on;
  pm.drafts = {}; // closing the list (Esc, ✕) drops a half-typed name, as Esc does in the card
  render();
  if (on) requestAnimationFrame(() => pm.el.querySelector<HTMLInputElement>('.pnaming input')?.focus());
}
/** "Doplniť mená": every nickname in one list, with what tells who it is; Enter saves the real name and goes on to the
 *  next one, so naming 190 people is typing, not 190 cards. */
export function namingList(people: MapPerson[]): HTMLElement {
  const rows = nicknamed(people);
  pm.drafts ||= {};
  // A name is saved when its field is left (Enter, Tab or a click elsewhere). A save rebuilds the map and this list,
  // which blurs the field for a moment; render then focuses the same row's field again, so that is not leaving it.
  const leave = (p: MapPerson, root: string) => setTimeout(() => {
    if (!pm.naming || (document.activeElement as HTMLElement | null)?.dataset?.root === root) return;
    const name = (pm.drafts[p.id] || '').trim();
    delete pm.drafts[p.id];
    if (name && name !== p.name) editPerson(p, { name });
    // The field with the cursor stays in view after the list is rebuilt.
    requestAnimationFrame(() => document.activeElement?.closest?.('.nrow')?.scrollIntoView({ block: 'nearest' }));
  });
  return h('div', { class: 'pnaming', 'data-scroll': 'naming' },
    h('div', { class: 'ntop' }, h('b', {}, T('Doplniť mená')), h('small', {}, T('Napíš meno a priezvisko, Enter ho uloží a ide na ďalšieho. Prezývka ostane ako druhé meno.')),
      // mousedown keeps focus in the field, so no save rebuilds the list under the pointer before the click lands
      h('button', { class: 'pcx', title: T('Zavrieť (Esc)'), onmousedown: (e: Event) => e.preventDefault(), onclick: () => setNaming(false) }, icon('close'))),
    rows.map((p) => h('label', { class: 'nrow' },
      h('span', { class: 'nwho' }, h('b', {}, p.name, p.alias ? h('small', { class: 'nalias' }, T` aj ${p.alias.slice(0, 2).join(', ')}`) : null),
        h('small', {}, [...new Set(p.b.map(hubName))].slice(0, 3).join(', '), p.n ? T`, ${p.n} správ` : '', p.note ? ` – ${p.note}` : '')),
      h('input', {
        placeholder: T('Meno a priezvisko'), 'data-root': `__name:${p.id}`, value: pm.drafts[p.id] || '',
        oninput: (e: Event) => { pm.drafts[p.id] = (e.target as HTMLInputElement).value; },
        onblur: () => leave(p, `__name:${p.id}`),
        onkeydown: (e: KeyboardEvent) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            const next = (e.target as HTMLElement).closest('.nrow')!.nextElementSibling?.querySelector<HTMLInputElement>('input');
            if (next) next.focus(); else (e.target as HTMLElement).blur();
          } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setNaming(false); }
        },
      }))));
}

/** The card's name becomes a field: Karchi writes the real name instead of a nickname. */
export function startRename(id: string) {
  pm.sel = id; // the card stays this person's while the name is typed, whatever a search shows
  pm.renaming = id;
  pm.renameText = null;
  syncPeopleCard();
  const input = pm.card.querySelector<HTMLInputElement>('.prename');
  input?.focus();
  input?.select();
}
export function editPerson(p: MapPerson, change: PersonEdit) {
  const all = { ...(S.account[FRIEND_EDITS] || {}) } as Record<string, PersonEdit>;
  // A field set to undefined is dropped: an emptied name goes back to the map's.
  all[p.id] = Object.fromEntries(Object.entries({ ...all[p.id], ...change }).filter(([, v]) => v !== undefined)) as PersonEdit;
  S.account[FRIEND_EDITS] = all;
  if (change.hide) pm.sel = null;
  putAccount(FRIEND_EDITS, all).catch(() => alert(T('Zmena sa neuložila.')));
  render();
}
