import { T } from '../i18n.ts';
import { icon } from '../icons.ts';
import type { Child } from '../types.ts';
import { LOOK_COLORS, LOOK_SHAPES, S, chatLookKey, fileContent, firstName, h, lookData, lookKey, lookOf, media, mediaInPlace, ref, render, setLook } from './all.ts';
// ------------------------------------------------------------------ a person's own look
// The profile's „Vzhľad“ (Karchi, 2026-12-14): a colour, a bubble shape and the chat's background of his own for one
// person, each „Automaticky“ or his. A colour is one of the four of the palette (kept as its number, so it follows the
// light and dark theme) or any other as #rrggbb, picked from a palette, by sliders, as a code, on a colour wheel or by
// the system's own picker. A shape is round, tip, square or octagon, with the corners' size. The background of the
// person's chat (always, also while chats look alike) is a colour, a pattern or a photo uploaded to the homeserver.
// Colours, corners and photos of his own have no class in app.css: lookSheet() writes one rule each into a <style>.

/** The background of a person's chat: a colour (#rrggbb), a pattern of app.css (.lookbg-p1…) or a photo (mxc). */
export type LookBg = { kind: 'color' | 'pattern' | 'photo'; value: string };
/** One person's (or group's) picks in `sk.karchi.people.look`. color: a palette number or #rrggbb; shape: LOOK_SHAPES
 *  or 3, the octagon; radius: the corners' size in px of a shape of his own. */
export type LookPerson = { color?: number | string | null; shape?: number | null; radius?: number | null; bg?: LookBg | null };

export const OCTAGON = 3; // a shape only picked, never given automatically (LOOK_SHAPES are the automatic ones)
export const SHAPE_NAMES = () => [...LOOK_SHAPES, T('Osemuholník')];
export const PATTERNS: [string, string][] = [['p1', T('Bodky')], ['p2', T('Prúžky')], ['p3', T('Mriežka')], ['p4', T('Šachovnica')], ['p5', T('Cikcak')], ['p6', T('Oblúky')]];
/** The palette's other colours (the four of the theme come first, by their numbers). */
export const PALETTE = ['#f28fad', '#c39bf0', '#8fa8f5', '#6fc3f0', '#5fd1b8', '#b7d96a', '#e6d35a', '#f0a35e', '#d9a679', '#e86464', '#4fa3e0', '#a3a3a3'];
/** The four colours of the theme as #rrggbb (app.css :root, dark and light), for a colour of his own that starts from one. */
const THEME_DARK = ['#e5786d', '#e2c08d', '#a1d289', '#abe7e6'];
const THEME_LIGHT = ['#b8443a', '#8a6420', '#3f7a2a', '#2b6e6d'];
export const themeHex = (i: number) => (lightScheme?.matches ? THEME_LIGHT : THEME_DARK)[i] || THEME_DARK[3]!;

export const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/.test(v);
/** '#abc', 'abc', '#AABBCC' or 'aabbcc' as '#aabbcc'; null when it is no colour. */
export function readHex(text: string) {
  const t = text.trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{3}$/.test(t)) return `#${[...t].map((c) => c + c).join('')}`;
  return /^[0-9a-f]{6}$/.test(t) ? `#${t}` : null;
}
const rgbOf = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hexOf = (rgb: number[]) => `#${rgb.map((x) => Math.round(Math.min(255, Math.max(0, x))).toString(16).padStart(2, '0')).join('')}`;
/** #rrggbb as [hue 0–360, saturation 0–100, lightness 0–100]. */
export function hslOf(hex: string): [number, number, number] {
  const [r, g, b] = rgbOf(hex).map((x) => x / 255) as [number, number, number];
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, Math.round(l * 100)];
  const s = d / (1 - Math.abs(2 * l - 1));
  const hh = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [Math.round(hh * 60), Math.round(s * 100), Math.round(l * 100)];
}
export function hexOfHsl(hh: number, s: number, l: number) {
  const S1 = s / 100, L = l / 100, a = S1 * Math.min(L, 1 - L);
  const f = (n: number) => { const k = (n + hh / 30) % 12; return 255 * (L - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))); };
  return hexOf([f(0), f(8), f(4)]);
}
/** Hue 0–360, saturation 0–1, value 0–1 (the colour wheel's) as #rrggbb. */
export function hexOfHsv(hh: number, s: number, v: number) {
  const f = (n: number) => { const k = (n + hh / 60) % 6; return 255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))); };
  return hexOf([f(5), f(3), f(1)]);
}
export function hsvOf(hex: string): [number, number, number] {
  const [r, g, b] = rgbOf(hex).map((x) => x / 255) as [number, number, number];
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  return [hslOf(hex)[0], max ? d / max : 0, max];
}
const luminance = (hex: string) => {
  const [r, g, b] = rgbOf(hex).map((x) => { const c = x / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** The colour as near as it can stay to itself while a name in it reads on every one of `backs` (4.5:1): mixed
 *  towards white on dark backgrounds, towards black on light ones. */
export function readableOn(hex: string, backs: string[]) {
  const to = luminance(backs[0]!) < 0.2 ? [255, 255, 255] : [0, 0, 0];
  const from = rgbOf(hex);
  for (let t = 0; t <= 1; t += 0.05) {
    const c = hexOf(from.map((x, i) => x + (to[i]! - x) * t));
    if (backs.every((b) => contrast(c, b) >= 4.5)) return c;
  }
  return hexOf(to);
}

// The theme's backgrounds behind names (app.css :root, dark and light): a colour of his own is made readable on both.
const BACKS = { dark: ['#000a07', '#0a1512'], light: ['#f4f6f3', '#ffffff'] };
const lightScheme = globalThis.matchMedia?.('(prefers-color-scheme: light)');
lightScheme?.addEventListener('change', () => { sheetFor = null; render(); });

/** A name in his own colour: readable on the theme's backgrounds and on a chat tinted 9 % with that colour. */
const nameColor = (hex: string, light: boolean) => {
  const backs = light ? BACKS.light : BACKS.dark;
  const tint = (b: string) => hexOf(rgbOf(b).map((x, i) => x + (rgbOf(hex)[i]! - x) * 0.09));
  return readableOn(hex, [...backs, ...backs.map(tint)]);
};
export const hexClass = (hex: string) => `look-h${hex.slice(1)}`;
/** The class of a shape of his own: its shape and corners (matched by app.css `.msg[class*='look-s']`). */
export const shapeClass = (shape: number, radius: number | null | undefined) => (radius == null ? `look-s${shape}` : `look-s${shape}r${radius}`);
export const bgClass = (bg: LookBg | null | undefined) => {
  if (!bg) return '';
  if (bg.kind === 'pattern') return ` lookbg lookbg-${bg.value}`;
  if (bg.kind === 'color' && isHex(bg.value)) return ` lookbg lookbg-c${bg.value.slice(1)}`;
  if (bg.kind === 'photo' && bg.value) return ` lookbg lookbg-m${(bg.value.split('/').pop() || '').replace(/[^\w-]/g, '')}`;
  return '';
};
/** The corners of a shape of his own, as border-radius. */
export function cornersOf(shape: number, radius: number) {
  if (shape === 1) return `${radius}px ${radius}px ${radius}px var(--bw)`;
  if (shape === 2) return `${Math.min(radius, 4)}px`;
  return `${radius}px`;
}

let sheetFor: unknown = null;
let sheetPhotos = '';
let sheetEl: HTMLStyleElement | null = null;
/** Writes the rules of every colour, corners and photo of his own into one <style> (again only when they changed). */
export function lookSheet() {
  const data = lookData();
  const people = Object.values(data.people || {}) as LookPerson[];
  const photos = people.map((p) => (p.bg?.kind === 'photo' ? `${p.bg.value}=${media(p.bg.value, 0)}` : '')).join('|');
  if (sheetFor === data && photos === sheetPhotos) return;
  sheetFor = data;
  sheetPhotos = photos;
  const rules = new Set<string>();
  const light = !!lightScheme?.matches;
  for (const p of people) {
    if (isHex(p.color)) rules.add(`.${hexClass(p.color)} { --who: ${p.color}; --who-text: ${nameColor(p.color, light)}; }`);
    if (p.shape != null && p.radius != null) rules.add(`.${shapeClass(p.shape, p.radius)} { --corners: ${cornersOf(p.shape, p.radius)};${p.shape === OCTAGON ? ' --corner-shape: bevel;' : ''} }`);
    if (p.bg?.kind === 'color' && isHex(p.bg.value)) rules.add(`.lookbg.lookbg-c${p.bg.value.slice(1)} { background: color-mix(in srgb, ${p.bg.value} 30%, var(--chatbg)); }`);
    const url = p.bg?.kind === 'photo' ? media(p.bg.value, 0) : '';
    if (url) rules.add(`.lookbg.${bgClass(p.bg).trim().split(' ').pop()} { background: linear-gradient(var(--chatveil), var(--chatveil)), url("${url}") center / cover no-repeat, var(--chatbg); }`);
  }
  if (!sheetEl) { sheetEl = document.createElement('style'); sheetEl.id = 'look-custom'; document.head.append(sheetEl); }
  sheetEl.textContent = [...rules].join('\n');
}

// ------------------------------------------------------------------ pickers
/** A pick while it is dragged (final false) or once let go (saved, drawn by render). The profile's panel is replaced
 *  whole by each render, which would end a drag, so a drag only restyles what shows it: the preview, the open chat of
 *  this person (their messages and its background) and the picker's own marks. */
export function setLookLive(key: string, patch: LookPerson, final: boolean) {
  if (final) return setLook(key, patch);
  const open = S.selected ? S.rooms.get(S.selected) : null;
  const boxes = [document.querySelector<HTMLElement>('.lookprev'), open && chatLookKey(open) === key ? document.querySelector<HTMLElement>('[data-scroll=chat]') : null].filter((x): x is HTMLElement => !!x);
  for (const box of boxes) {
    const theirs = [...box.querySelectorAll<HTMLElement>('.msg:not(.mine)')];
    if (isHex(patch.color)) for (const el of [box, ...theirs]) { el.classList.add('tinted'); el.style.setProperty('--who', patch.color); el.style.setProperty('--who-text', nameColor(patch.color, !!lightScheme?.matches)); }
    if (patch.radius != null) {
      const shape = (lookData().people?.[key] as LookPerson | undefined)?.shape ?? 0;
      for (const el of theirs) { el.classList.add('look-slive'); el.style.setProperty('--corners', cornersOf(shape, patch.radius)); if (shape === OCTAGON) el.style.setProperty('--corner-shape', 'bevel'); }
    }
    if (patch.bg?.kind === 'color' && isHex(patch.bg.value)) { box.classList.add('lookbg'); box.style.background = `color-mix(in srgb, ${patch.bg.value} 30%, var(--chatbg))`; }
  }
  const picker = document.querySelector<HTMLElement>(`.lookcolor[data-key="color-${patch.bg ? 'bg' : 'color'}"]`);
  const hex = patch.bg?.value ?? (isHex(patch.color) ? patch.color : '');
  if (picker && hex) {
    picker.querySelector<HTMLElement>('.swatch.big')!.style.background = hex;
    picker.querySelector<HTMLElement>('.lookrow code')!.textContent = hex;
    const [hh, sv] = hsvOf(hex);
    const dot = picker.querySelector<HTMLElement>('.lookdot');
    if (dot) Object.assign(dot.style, { left: `${50 + 50 * sv * Math.cos(hh * Math.PI / 180)}%`, top: `${50 + 50 * sv * Math.sin(hh * Math.PI / 180)}%`, background: hex });
  }
}
/** The profile's panel while a slider or the wheel is held: a render meanwhile (a sync bringing the last pick back)
 *  keeps this very panel instead of building it again, which would end the drag. */
let heldPanel: HTMLElement | null = null;
export function holdLookPanel(e: Event) {
  heldPanel = (e.currentTarget as HTMLElement).closest<HTMLElement>('.veil');
  const free = () => { heldPanel = null; removeEventListener('pointerup', free); removeEventListener('pointercancel', free); };
  addEventListener('pointerup', free);
  addEventListener('pointercancel', free);
}
/** The same while the colour's code is typed: until the field is left or its code taken. */
const holdLookField = (e: Event) => { heldPanel = (e.currentTarget as HTMLElement).closest<HTMLElement>('.veil'); };
const freeLookField = () => { heldPanel = null; };
/** The live panel to keep in place of a new one, while held. */
export const lookPanelHeld = () => (heldPanel?.isConnected ? ref(heldPanel) : null);
/** A slider's number beside it follows the drag. */
const showValue = (e: Event, unit = '') => { const v = (e.target as HTMLElement).parentElement?.querySelector('.lookval'); if (v) v.textContent = `${(e.target as HTMLInputElement).value}${unit}`; };

/** Which way each colour picker shows (palette, sliders, code, wheel), per picker; this window only. */
const pickWay = new Map<string, string>();
const WAYS: [string, string][] = [['palette', T('Paleta')], ['sliders', T('Posúvače')], ['code', T('Kód')], ['wheel', T('Kruh')]];
type EyeDropperCtor = new () => { open: () => Promise<{ sRGBHex: string }> };

/** Segments: one button per [value, label], the current one on. */
function segs(label: string, now: string, options: [string, Child][], pick: (v: string) => void, key: string) {
  return h('div', { class: 'seg lookpick', role: 'radiogroup', 'aria-label': label, 'data-key': key },
    options.map(([v, text]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(now === v), class: now === v ? 'on' : '', 'data-key': v, onclick: () => pick(v) }, text)));
}

/** A colour picked several ways. value: a palette number (themes: true) or #rrggbb; change(v, final): final once the
 *  pick is done (a click, a slider let go), else a live preview while dragging. */
export function colorPicker(id: string, value: number | string, themes: boolean, change: (v: number | string, final: boolean) => void) {
  const hex = isHex(value) ? value : themeHex(value as number);
  const way = pickWay.get(id) || 'palette';
  const [hh, s, l] = hslOf(hex);
  const slider = (label: string, max: number, now: number, track: string, make: (x: number) => string) => h('label', { class: 'lookslider', 'data-key': label },
    h('span', {}, label), h('input', { type: 'range', min: 0, max, value: String(now), class: track ? '' : 'lookhue', style: track ? { background: track } : {}, 'aria-label': label,
      onpointerdown: holdLookPanel,
      oninput: (e: Event) => { showValue(e); change(make(Number((e.target as HTMLInputElement).value)), false); },
      onchange: (e: Event) => change(make(Number((e.target as HTMLInputElement).value)), true) }),
    h('span', { class: 'lookval' }, String(now)));
  const body = way === 'sliders' ? h('div', { class: 'lookways', 'data-key': 'sliders' },
    slider(T('Odtieň'), 360, hh, '', (x) => hexOfHsl(x, s, l)),
    slider(T('Sýtosť'), 100, s, `linear-gradient(90deg, ${hexOfHsl(hh, 0, l)}, ${hexOfHsl(hh, 100, l)})`, (x) => hexOfHsl(hh, x, l)),
    slider(T('Svetlosť'), 100, l, `linear-gradient(90deg, #000000, ${hexOfHsl(hh, s, 50)}, #ffffff)`, (x) => hexOfHsl(hh, s, x)))
    : way === 'code' ? h('div', { class: 'lookways lookcode', 'data-key': 'code' },
      h('label', {}, h('span', {}, T('Kód farby')), h('input', { type: 'text', value: hex, spellcheck: false, maxLength: 7, 'aria-label': T('Kód farby'), class: 'lookhex',
        onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); },
        onfocus: holdLookField, onblur: freeLookField,
        onchange: (e: Event) => { freeLookField(); const v = readHex((e.target as HTMLInputElement).value); if (v) change(v, true); else { (e.target as HTMLInputElement).value = hex; } } })),
      h('label', { class: 'ghost looksys', title: T('Výber farby systému') }, T('Systémový výber'), h('input', { type: 'color', value: hex,
        oninput: (e: Event) => change((e.target as HTMLInputElement).value, false), onchange: (e: Event) => change((e.target as HTMLInputElement).value, true) })),
      'EyeDropper' in globalThis ? h('button', { type: 'button', class: 'ghost', onclick: () => new (globalThis as unknown as { EyeDropper: EyeDropperCtor }).EyeDropper().open().then((r) => { const v = readHex(r.sRGBHex); if (v) change(v, true); }, () => {}) }, T('Kvapkadlo')) : null)
      : way === 'wheel' ? wheel(hex, change)
        : h('div', { class: 'lookways lookpalette', 'data-key': 'palette' },
          [...themes ? LOOK_COLORS.map((name, i): [number | string, string] => [i, name]) : [], ...PALETTE.map((c): [string, string] => [c, c])].map(([v, name]) => h('button', {
            type: 'button', class: `lookchip${v === value ? ' on' : ''}`, title: name, 'aria-label': name, 'aria-pressed': String(v === value), 'data-key': String(v), onclick: () => change(v, true),
          }, h('i', { class: `swatch${typeof v === 'number' ? ` look-c${v}` : ''}`, style: typeof v === 'string' ? { background: v } : {} }))));
  return h('div', { class: 'lookcolor', 'data-key': `color-${id}` },
    segs(T('Ako vybrať farbu'), way, WAYS, (v) => { pickWay.set(id, v); render(); }, 'ways'),
    h('div', { class: 'lookrow' }, h('i', { class: `swatch big${isHex(value) ? '' : ` look-c${value}`}`, style: isHex(value) ? { background: hex } : {} }), h('code', {}, isHex(value) ? value : LOOK_COLORS[value as number])),
    body);
}

/** The colour wheel: hue around, saturation outwards, at full brightness; a click or a drag picks. */
function wheel(hex: string, change: (v: string, final: boolean) => void) {
  const [hh, s] = hsvOf(hex);
  const at = (e: PointerEvent) => {
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = e.clientX - box.left - box.width / 2, y = e.clientY - box.top - box.height / 2;
    return hexOfHsv((Math.atan2(y, x) * 180 / Math.PI + 360) % 360, Math.min(1, Math.hypot(x, y) / (box.width / 2)), 1);
  };
  const r = 50 * s, a = hh * Math.PI / 180;
  return h('div', { class: 'lookways', 'data-key': 'wheel' }, h('div', {
    class: 'lookwheel', role: 'img', 'aria-label': T('Farebný kruh'),
    onpointerdown: (e: PointerEvent) => { holdLookPanel(e); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); change(at(e), false); },
    onpointermove: (e: PointerEvent) => { if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) change(at(e), false); },
    onpointerup: (e: PointerEvent) => change(at(e), true),
  }, h('i', { class: 'lookdot', style: { left: `${50 + r * Math.cos(a)}%`, top: `${50 + r * Math.sin(a)}%`, background: hex } })));
}

let uploading = '';
/** Puts a photo up to the homeserver and makes it the background of key's chat. */
async function pickPhoto(key: string, file: File | undefined) {
  if (!file || !file.type.startsWith('image/')) return;
  uploading = key;
  render();
  try {
    const up = await fileContent(file);
    setLook(key, { bg: { kind: 'photo', value: up.url } });
  } catch {
    alert(T('Fotka sa nenahrala.'));
  } finally {
    uploading = '';
    render();
  }
}

/** The profile's „Vzhľad“: Karchi gives this person a colour, a shape and a chat background of his own, or leaves them
 *  automatic. A preview shows their message and his on that background. */
export function lookPicker(user: string, title: string) {
  const key = lookKey(user);
  const mine = (lookData().people?.[key] || {}) as LookPerson;
  const now = lookOf(key);
  lookSheet();
  const live = (patch: LookPerson) => (v: number | string, final: boolean) => setLookLive(key, patch.bg ? { bg: { kind: 'color', value: String(v) } } : { color: v }, final);
  const shape = mine.shape ?? null;
  const radius = mine.radius ?? (shape === OCTAGON ? 8 : 14);
  const bg = mine.bg || null;
  const bgWay = bg ? bg.kind : 'auto';
  const theirs = lookClassesOf(key);
  return h('section', { class: 'prof-sec', 'data-key': 'look' },
    h('h3', {}, T('Vzhľad')),
    h('h4', {}, T('Farba')),
    segs(T('Farba'), mine.color == null ? 'auto' : 'own', [['auto', T('Automaticky')], ['own', T('Vlastná')]],
      (v) => setLook(key, { color: v === 'auto' ? null : now.hex || (now.color ?? 3) }), 'color'),
    mine.color != null ? colorPicker('color', mine.color, true, (v, final) => setLookLive(key, { color: v }, final)) : null,
    h('h4', {}, T('Tvar správ')),
    segs(T('Tvar správ'), shape == null ? 'auto' : 'own', [['auto', T('Automaticky')], ['own', T('Vlastný')]],
      (v) => setLook(key, v === 'auto' ? { shape: null, radius: null } : { shape: now.shape ?? 0 }), 'shape'),
    shape != null ? [
      segs(T('Tvar'), String(shape), SHAPE_NAMES().map((name, i): [string, Child] => [String(i), [h('i', { class: `swatch shape ${i === OCTAGON ? 'look-s3' : `look-s${i}`}` }), name]]),
        (v) => setLook(key, { shape: Number(v) }), 'shapes'),
      shape !== 2 ? h('label', { class: 'lookslider', 'data-key': 'radius' }, h('span', {}, T('Rohy')),
        h('input', { type: 'range', min: 0, max: 20, value: String(radius), 'aria-label': T('Rohy'),
          onpointerdown: holdLookPanel,
          oninput: (e: Event) => { showValue(e, ' px'); setLookLive(key, { radius: Number((e.target as HTMLInputElement).value) }, false); },
          onchange: (e: Event) => setLookLive(key, { radius: Number((e.target as HTMLInputElement).value) }, true) }),
        h('span', { class: 'lookval' }, `${radius} px`)) : null,
    ] : null,
    h('h4', {}, T('Pozadie chatu')),
    segs(T('Pozadie chatu'), bgWay, [['auto', T('Automaticky')], ['color', T('Farba')], ['pattern', T('Vzor')], ['photo', T('Fotka')]], (v) => {
      if (v === 'auto') setLook(key, { bg: null });
      else if (v === 'color') setLook(key, { bg: { kind: 'color', value: bg?.kind === 'color' ? bg.value : now.hex || '#4fa3e0' } });
      else if (v === 'pattern') setLook(key, { bg: { kind: 'pattern', value: bg?.kind === 'pattern' ? bg.value : 'p1' } });
      else if (bg?.kind !== 'photo') (document.querySelector('.lookphoto input') as HTMLInputElement | null)?.click();
    }, 'bg'),
    bg?.kind === 'color' ? colorPicker('bg', bg.value, false, live({ bg })) : null,
    bg?.kind === 'pattern' ? h('div', { class: 'lookpatterns', 'data-key': 'patterns' }, PATTERNS.map(([id, name]) => h('button', {
      type: 'button', class: `lookpat${bg.value === id ? ' on' : ''}`, 'aria-pressed': String(bg.value === id), 'data-key': id, onclick: () => setLook(key, { bg: { kind: 'pattern', value: id } }),
    }, h('span', { class: `lookpatbox${theirs.tint} lookbg lookbg-${id}` }), name))) : null,
    h('label', { class: 'ghost lookphoto', hidden: !(bg?.kind === 'photo' || uploading === key), 'data-key': 'photo' },
      icon('images'), uploading === key ? T('Nahrávam…') : bg?.kind === 'photo' ? T('Iná fotka') : T('Vybrať fotku'),
      h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: (e: Event) => { pickPhoto(key, (e.target as HTMLInputElement).files?.[0]); (e.target as HTMLInputElement).value = ''; } })),
    // How their message and Karchi's look in that chat.
    h('div', { class: `lookdemo lookprev${theirs.tint}${bgClass(bg)}`, 'aria-hidden': 'true', 'data-key': 'preview' },
      h('div', { class: `msg${theirs.msg}` }, h('div', { class: 'mname' }, firstName(title) || title), h('div', { class: 'mrow' }, h('div', { class: 'bubble' }, T('Ahoj, ako sa máš?')))),
      h('div', { class: 'msg mine' }, h('div', { class: 'mrow' }, h('div', { class: 'bubble' }, T('Dobre, ďakujem.'))))),
    h('p', { class: 'muted' }, T('Platí pre váš chat aj pre jeho správy v skupinách, na každom zariadení. Vybraná farba sa ukáže, aj keď ostatné vyzerajú rovnako.')),
    // the photo's bytes load through media(): ask once so the sheet gets them
    bg?.kind === 'photo' ? mediaInPlace(bg.value, 0, () => h('span', { hidden: true }), () => h('span', { hidden: true })) : null);
}

/** The classes of a key's look: the chat's tint and a message's (colour and shape). */
export function lookClassesOf(key: string) {
  const l = lookOf(key);
  const tint = l.hex ? ` tinted ${hexClass(l.hex)}` : l.color != null ? ` tinted look-c${l.color}` : '';
  return { tint, msg: `${tint}${lookShapeClass(l)}` };
}
/** A look's shape class ('' for the plain round one). */
export function lookShapeClass(l: { shape: number | null; radius?: number | null }) {
  if (l.radius != null && l.shape != null) return ` ${shapeClass(l.shape, l.radius)}`;
  return l.shape ? ` look-s${l.shape}` : '';
}