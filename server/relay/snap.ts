// The script of snap.html: draws the chat the relay put into #data as Weft's chatView does. It runs in Chromium as
// snap.js (the relay transpiles it next to the page), so it imports nothing.
type Message = {
  kind: string; text?: string; src?: string; w?: number; h?: number; caption?: string; mine: boolean; name: string;
  avatar: string | null; time: string; grouped: boolean; day: string | null;
};
type Snap = { title: string; hidden: boolean; group: boolean; avatar: string | null; net: { name: string; icon: string } | null; messages: Message[] };

const d = JSON.parse(document.getElementById('data')!.textContent!) as Snap;
const el = (tag: string, cls?: string | null, ...kids: (Node | string | null | undefined)[]) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  for (const k of kids) if (k != null) n.append(k);
  return n;
};
// Weft's avatar: the picture, else initials on a colour of their own (app/src/main/22-view.ts hue/initialsOf).
const hue = (t: string) => [...String(t)].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 360, 7);
const initials = (t: string) => String(t).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0]!.toUpperCase()).join('') || '?';
// A hidden person keeps a colour of their own (apart from the others in a group) but no letters.
const avatar = (src: string | null, name: string, cls: string) => {
  if (src) return Object.assign(el('img', cls) as HTMLImageElement, { src, alt: '' });
  const n = el('div', `${cls} initials`, d.hidden ? '' : initials(name));
  n.style.background = `hsl(${hue(name)} 45% 64%)`;
  return n;
};
const root = document.getElementById('snap')!;
const icon = d.net?.icon && !d.hidden ? Object.assign(el('img') as HTMLImageElement, { src: d.net.icon, alt: d.net.name }) : null;
// Hidden, the head shows only the network: its icon in the avatar's place and its name.
const head = d.hidden && d.net?.icon ? avatar(d.net.icon, d.title, 'av') : avatar(d.avatar, d.title, 'av');
root.append(el('div', 'chead', head, el('span', 'ctitle', el('b', null, d.title), icon)));
const msgs = el('div', 'msgs');
for (const m of d.messages) {
  if (m.day) msgs.append(el('div', 'cday', m.day));
  let body: HTMLElement;
  if (m.kind === 'image') {
    body = el('div', 'mimg');
    Object.assign(body.style, { width: `${m.w}px`, height: `${m.h}px` });
    body.append(Object.assign(el('img') as HTMLImageElement, { src: m.src, alt: '' }));
  } else {
    body = el('div', m.kind === 'label' ? 'mtext mlabel' : 'mtext', m.text);
  }
  const bubble = el('div', 'bubble', body, m.caption ? el('div', 'mtext', m.caption) : null, el('span', 'mtime', m.time));
  const row = el('div', 'mrow', m.mine ? null : m.grouped ? el('div', 'mav') : avatar(m.avatar, m.name, 'mav'), bubble);
  msgs.append(el('div', `msg${m.mine ? ' mine' : ''}${m.grouped ? ' grouped' : ''}`, !m.mine && d.group && !m.grouped ? el('div', 'mname', m.name) : null, row));
}
root.append(msgs);
