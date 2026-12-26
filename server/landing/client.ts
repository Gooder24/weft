// The public page's script (GET /landing/client.js, through Bun's transpiler): the sign-up form and the loose thread.
export {};
const form = document.querySelector('form')!;
const say = document.getElementById('say')!;
const email = form.elements.namedItem('email') as HTMLInputElement;
const button = form.querySelector<HTMLButtonElement>('button.main')!;
const W = JSON.parse(form.dataset.words!) as Record<'sending' | 'done' | 'leave' | 'left' | 'bad' | 'where' | 'many' | 'failed', string>;

const boxes = () => [...form.querySelectorAll<HTMLInputElement>('input[name=where]')];
const want = (what: string) => { const box = boxes().find((b) => b.value === what); if (box) box.checked = true; };
/** The device in hand is ticked ahead. */
want(/Android/i.test(navigator.userAgent) ? 'android' : /Mac OS X/i.test(navigator.userAgent) ? 'mac' : /Windows/i.test(navigator.userAgent) ? 'windows' : 'web');
// On a Mac the button on top downloads the Mac app (an iPad says it is a Mac too, but has a touch screen).
if (/Mac OS X/i.test(navigator.userAgent) && !/iPhone|iPad/i.test(navigator.userAgent) && navigator.maxTouchPoints < 2) {
  const top = document.querySelector<HTMLAnchorElement>('a[data-mac]')!;
  top.href = top.dataset.mac!;
  top.textContent = top.dataset.get!;
}
for (const a of document.querySelectorAll<HTMLElement>('[data-want]')) {
  // by hand: following #beta would take the keys away from the field again
  a.addEventListener('click', (e) => {
    e.preventDefault();
    want(a.dataset.want!);
    document.getElementById('beta')!.scrollIntoView();
    email.focus({ preventScroll: true });
  });
}

function tell(text: string, bad = false, ...more: Node[]) {
  say.className = bad ? 'small bad' : 'small';
  say.replaceChildren(text, ...more);
}
const post = (path: string, body: unknown) => fetch(`/landing/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = new FormData(form);
  const bad = !email.value.trim() || !email.checkValidity();
  email.setAttribute('aria-invalid', String(bad));
  if (bad) { tell(W.bad, true); return email.focus(); }
  if (!data.getAll('where').length) { tell(W.where, true); return boxes()[0]?.focus(); }
  button.disabled = true;
  tell(W.sending);
  try {
    const res = await post('join', { email: email.value.trim(), where: data.getAll('where'), edition: data.get('edition'), website: data.get('website'), lang: document.documentElement.lang });
    if (!res.ok) { tell(res.status === 429 ? W.many : res.status === 400 ? W.bad : W.failed, true); return; }
    const { token } = await res.json() as { token: string };
    const leave = document.createElement('button');
    leave.type = 'button';
    leave.textContent = W.leave;
    leave.addEventListener('click', async () => {
      const gone = await post('leave', { token }).catch(() => null);
      if (gone?.ok) tell(W.left); else tell(W.failed, true);
    });
    tell(`${W.done} ${email.value.trim()}. `, false, leave);
    form.reset();
  } catch { tell(W.failed, true); } finally { button.disabled = false; }
});

const thread = document.querySelector<HTMLButtonElement>('.thread')!;
thread.addEventListener('click', () => {
  thread.classList.add('pulled');
  setTimeout(() => { location.href = '/prehlad/'; }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 380);
});
