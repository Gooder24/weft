// Weft on a phone's home screen (Karchi, 2027-01-02): his own phone is signed in by its place in the VPN
// (server/phonelogin), iOS's keyboard never pushes the chat off the screen. How the phone gets there: docs/telefon.md.
import { T } from '../i18n.ts';
import type { CallError } from '../types.ts';
import { S, boot, call, h, render, saveSession, show } from './all.ts';

const LOGIN = '/_phone/login';
/** Karchi signed out on this device himself: then nothing signs it in again without a tap. */
const OUT = 'ep_signed_out';
/** Only WebKit on iPhone and iPad knows this property. */
const IOS = CSS.supports('-webkit-touch-callout', 'none');
/** Opened from its icon, without the browser's bars. iOS keeps its storage apart from Safari's, so it signs in by itself. */
const fromIcon = () => (navigator as { standalone?: boolean }).standalone === true || matchMedia('(display-mode: standalone)').matches;

let offered = false;
const signedOut = () => !S.token && (S.view === 'welcome' || S.view === 'login');

/** Asks whether this device is one the server signs in without a password; the one opened from its icon then goes in. */
export async function phoneOffer() {
  // the VPN wakes together with the phone: the first question may come too early
  for (let tries = 0; tries < 8 && signedOut(); tries++) {
    try {
      offered = (await fetch(LOGIN, { cache: 'no-store', signal: AbortSignal.timeout(5000) })).status === 204;
      break;
    } catch { await new Promise((r) => setTimeout(r, 1500)); }
  }
  if (!offered || !signedOut() || S.busy) return;
  if (fromIcon() && !localStorage.getItem(OUT)) await phoneSignIn();
  else render();
}

async function phoneSignIn() {
  if (S.busy) return;
  S.busy = true; S.error = ''; render();
  try {
    const { login_token: token } = await call<{ login_token: string }>('POST', LOGIN, undefined, '', AbortSignal.timeout(20000));
    const me = await call<{ access_token: string; user_id: string }>('POST', '/login', { type: 'm.login.token', token, initial_device_display_name: T('Weft v telefóne') });
    saveSession(me.access_token, me.user_id);
    S.busy = false;
    void boot();
  } catch (err) {
    S.busy = false;
    S.error = (err as CallError).status ? T('Server ťa teraz neprihlásil. Skús to znova.') : T('Weft neodpovedá. Je v telefóne zapnutý Tailscale?');
    show('login');
  }
}
export const phoneStay = () => localStorage.setItem(OUT, '1');
export const phoneIn = () => localStorage.removeItem(OUT);
export const phoneOffered = () => offered;

/** On the first screens of a phone the server knows: one button instead of a name and a password. */
export const phoneButton = () => !offered ? [] : [
  h('button', { class: 'primary', type: 'button', disabled: S.busy, onclick: () => void phoneSignIn() }, S.busy ? T('Prihlasujem…') : T('Prihlásiť ma bez hesla')),
  IOS && !fromIcon() ? h('p', {}, T('Ako appka: dole Zdieľať (aj pod •••) → Pridať na plochu. Z plochy ťa Weft prihlási sám.')) : null,
];

if (IOS) {
  // Safari zooms the page in at a field with text under 16 px and leaves it so; pinching still works there.
  const meta = document.querySelector<HTMLMetaElement>('meta[name=viewport]');
  if (meta) meta.content += ', maximum-scale=1';
  // The keyboard covers the page instead of making it smaller, and iOS moves it up with the chat's head: Weft takes
  // the height that is left and stays at the top.
  // Opened from its icon, innerHeight shrinks with the keyboard too and 100dvh does not, so the height is measured
  // against the tallest one seen at this width.
  const view = window.visualViewport;
  let tallest = 0, width = 0;
  const fit = () => {
    if (!view || view.scale > 1.01) return; // zoomed in by fingers
    if (Math.abs(view.width - width) > 1) { width = view.width; tallest = 0; }
    tallest = Math.max(tallest, view.height);
    const keyboard = tallest - view.height > 80;
    document.documentElement.style.setProperty('--app-h', keyboard ? `${Math.floor(view.height)}px` : '100dvh');
    if (keyboard || view.offsetTop || window.scrollY) window.scrollTo(0, 0);
  };
  fit();
  view?.addEventListener('resize', fit);
  view?.addEventListener('scroll', fit);
}
