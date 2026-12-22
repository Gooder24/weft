// The public page (GET / of the invited people's address, for a browser that is not signed in to Weft).
import { cloth } from './cloth.ts';
import { WORDS, type Lang } from './words.ts';

export const WINDOWS = 'https://github.com/Gooder24/weft/releases/download/windows/Weft-Setup.exe';
const CODE = 'https://github.com/Gooder24/weft';
type Net = { name: string; icon: string; color: string };
// Each thread wears its network's own colour /* brand */
// Selvedge takes only what the networks offer themselves, Fringe adds bridges they do not (tools/prehlad/tos.ts, `kanal`).
const SELVEDGE: Net[] = [
  { name: 'Gmail', icon: 'gmail.ico', color: '#ea4335' }, { name: 'Outlook', icon: 'outlook.png', color: '#0f78d4' },
  { name: 'Teams', icon: 'teams.png', color: '#7b83eb' }, { name: 'Telegram', icon: 'telegram.svg', color: '#2aabee' },
  { name: 'Matrix', icon: 'matrix.svg', color: 'var(--link)' },
];
/** What invited people connect today. */
const FRINGE: Net[] = [
  { name: 'Messenger', icon: 'messenger.ico', color: '#0a7cff' }, { name: 'Instagram', icon: 'instagram.png', color: '#e1306c' },
  { name: 'WhatsApp', icon: 'whatsapp.webp', color: '#25b864' }, { name: 'Discord', icon: 'discord.png', color: '#5865f2' },
];
/** Files of the app this page shows (index.ts serves only these). */
export const ICONS = [...SELVEDGE, ...FRINGE].map((n) => n.icon);

/** Runs before anything is drawn: whoever has Weft here (signed in, the desktop app, an invitation link) goes to it. */
export const GATE = `try{if(!/^\\/landing/.test(location.pathname)&&(window.desktop||localStorage.getItem('ep_token')||/^#weft-setup=/.test(location.hash)))location.replace('/app'+location.hash)}catch(e){}`;

const nets = (list: Net[]) => `<ul class="nets">${list.map((n) => `<li><img src="/landing/icon/${n.icon}" alt="" width="24" height="24">${n.name}</li>`).join('')}</ul>`;

export function page(lang: Lang) {
  const w = WORDS[lang];
  const other = lang === 'sk' ? 'en' : 'sk';
  const img = (name: string, alt: string, width: number, height: number, lazy = true) =>
    `<img src="/landing/img/${name}-${lang}.webp" alt="${alt}" width="${width}" height="${height}"${lazy ? ' loading="lazy"' : ''}>`;
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<script>${GATE}</script>
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${w.title}</title>
<meta name="description" content="${w.about}">
<meta property="og:title" content="${w.title}">
<meta property="og:description" content="${w.about}">
<meta property="og:type" content="website">
<meta property="og:image" content="https://weft.dvoriste.xyz/landing/img/inbox-${lang}.webp">
<link rel="icon" href="/landing/icon/icon.svg" type="image/svg+xml">
<link rel="preload" href="/landing/font.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/landing/landing.css">
<script type="module" src="/landing/client.js"></script>
</head>
<body>
<a class="skip" href="#obsah">${w.skip}</a>
<header class="top wrap">
  <a class="name" href="/landing?lang=${lang}"><img src="/landing/icon/icon.svg" alt="" width="33" height="33">Weft</a>
  <a href="/landing?lang=${other}" lang="${other}" title="${w.otherTitle}">${w.other}</a>
</header>
<main id="obsah">
  <section class="hero wrap">
    <div class="say">
      <h1>${w.h1}</h1>
      <p class="lead">${w.lead}</p>
      <p class="does"><a class="btn main" href="#beta">${w.join}</a><a class="btn" href="${WINDOWS}">${w.get}</a></p>
      <p class="small">${w.invite}</p>
    </div>
    <div class="loom">
      <ul>${FRINGE.map((n) => `<li><img src="/landing/icon/${n.icon}" alt="${n.name}" title="${n.name}" width="40" height="40"></li>`).join('')}</ul>
      ${cloth({ bundles: FRINGE.map((n) => ({ color: n.color, threads: 10 })), lead: 4, rows: 19, label: w.cloth })}
    </div>
  </section>
  <figure class="big wrap">${img('inbox', w.shot, 1180, 664, false)}<figcaption class="small">${w.caption}</figcaption></figure>

  <section class="wrap pair">
    <div><h2>${w.waitH}</h2><p>${w.wait}</p></div>
    ${img('wait', w.waitAlt, 560, 380)}
  </section>
  <section class="wrap pair wide">
    ${img('chat', w.chatAlt, 700, 460)}
    <div><h2>${w.oneH}</h2><p>${w.one}</p><h2>${w.calH}</h2><p>${w.cal}</p></div>
  </section>
  <section class="wrap also"><h2>${w.moreH}</h2><ul>${w.more.map((x) => `<li>${x}</li>`).join('')}</ul></section>

  <section class="band"><div class="wrap host">
    <h2>${w.hostH}</h2>
    <div>${w.host.map((x) => `<p>${x}</p>`).join('')}</div>
    <p class="own"><strong>${w.ownH}</strong> ${w.own} <a href="${CODE}">${w.ownLink}</a></p>
  </div></section>

  <section class="wrap">
    <h2>${w.edH}</h2><p class="under">${w.ed}</p>
    <div class="editions">
      <div>${cloth({ bundles: SELVEDGE.map((n) => ({ color: n.color, threads: 8 })), rows: 6, tail: 5 })}
        <h3>Selvedge</h3><p>${w.selvedge}</p><p class="small">${w.soon}</p>${nets(SELVEDGE)}</div>
      <div>${cloth({ bundles: FRINGE.flatMap((n, i) => [{ color: SELVEDGE[i]!.color, threads: 5 }, { color: n.color, threads: 5, loose: true }]), rows: 6, tail: 5 })}
        <h3>Fringe</h3><p>${w.fringe}</p><p class="small">${w.now}</p>${nets(FRINGE)}</div>
    </div>
  </section>

  <section class="wrap">
    <h2>${w.devH}</h2>
    <ul class="devices">
      <li><h3>Windows</h3><p>${w.windows}</p><a class="btn" href="${WINDOWS}">${w.download}</a></li>
      <li><h3>${w.browser}</h3><p>${w.browserText}</p><a class="btn" href="/app">${w.free}</a></li>
      <li><h3>Mac</h3><p>${w.mac}</p><a class="btn" href="#beta" data-want="mac">${w.tell}</a></li>
      <li><h3>Android</h3><p>${w.android}</p><a class="btn" href="#beta" data-want="android">${w.tell}</a></li>
    </ul>
  </section>

  <section class="band" id="beta"><div class="wrap join">
    <div><h2>${w.formH}</h2><p>${w.formText}</p></div>
    <form novalidate data-words="${JSON.stringify(w.form).replaceAll('&', '&amp;').replaceAll('"', '&quot;')}">
      <label for="email">${w.email}</label>
      <input id="email" name="email" type="email" autocomplete="email" maxlength="200" required aria-describedby="say">
      <fieldset><legend>${w.where}</legend>
        ${[['windows', 'Windows'], ['mac', 'Mac'], ['android', 'Android'], ['web', w.web]].map(([v, t]) => `<label><input type="checkbox" name="where" value="${v}">${t}</label>`).join('')}
      </fieldset>
      <fieldset><legend>${w.which}</legend>
        <label><input type="radio" name="edition" value="selvedge">${w.selvedgeShort}</label>
        <label><input type="radio" name="edition" value="fringe" checked>${w.fringeShort}</label>
      </fieldset>
      <p class="pot" aria-hidden="true"><label>Web <input name="website" tabindex="-1" autocomplete="off"></label></p>
      <button class="btn main">${w.send}</button>
      <p class="small" id="say" role="status"></p>
      <p class="small">${w.privacy}</p>
    </form>
  </div></section>
</main>
<footer class="wrap">
  <p class="small">${w.foot} <a href="${CODE}">GitHub</a></p>
  <div class="hem">${cloth({ bundles: [{ color: 'var(--soft)', threads: 98, loose: true }], rows: 0, tail: 6 })}<button type="button" class="thread" aria-label="${w.thread}"></button></div>
</footer>
</body>
</html>`;
}
