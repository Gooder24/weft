# Weft

Karchi's own Beeper: one inbox for EduPage, Messenger, Instagram, Discord and WhatsApp. Self-hosted on asus,
reached only over Tailscale. The product name is Weft (English, for marketing; chats are threads woven into one
inbox). The logo is `assets/icon.svg` (copied to `app/icon.svg` as the favicon). The folder is still `spojka`, and
the desktop shell keeps `app.setName('Správy')` so its profile and login survive.

Talk to Karchi in Slovak, briefly. Code and comments in English. Git: commit to `main` and push to github.com/Gooder24/weft (skill `github`). Never commit
secrets, tokens or screenshots of his chats.

The repo is public. Code, comments, docs and commit messages carry no real names, school, class, addresses, IDs
or other personal details: examples are made up, local values live in `~/.config/weft/weft.env` on asus. The
old private history is github.com/Gooder24/weft-archive; never push it here (a pre-push hook in each checkout
refuses it and scans for the names in `~/weft-private/`). `GOAL-*.md` plans stay local (ignored).

## Where things are

- TypeScript is moving in (plan `docs/navrhy/2026-12-prepis/`): one root `package.json`, `tsconfig.json` and
  `bun.lock`; `bun run check` (tsc strict and `bun test ./server`) here and in CI (`.github/workflows/check.yml`).
  `server/lib/` holds what the services share (`users.ts` who a person is and where their data lives, `public-net.ts` downloads that
  reach only the internet, `http.ts`, `matrix.ts`, `config.ts`, `sqlite.ts`). `server/api/main.ts` is weft-api (unit `matrix-spike-weft-api`):
  the small services move into it one by one, each `server/<name>/index.ts` on its old port; `tools/deploy-api`
  deploys it to asus `~/matrix-spike/api/` (`WEFT_API_OFF` in its unit switches a service off). Moved so far: typing, when, things, sendlater,
  links, relay (its Chromium runs in a systemd scope of its own, 800 MB; check `TUWUNEL=~/matrix-spike/bin/tuwunel bun
  server/relay/tuwunel-check.ts`), calendar, feed, bridgeauth (Caddy's forward_auth, once `setup.py`), phonelogin (the phone's, below), landing (the public page, below), mirror (a group's copy, below). The people map (`server/people/people.ts`, Ctrl+M's
  data) runs from the same copy as its own weekly oneshot unit `matrix-spike-people`; check `bun test server/people`. Its npm package (`entities`) comes from `bun.lock`, installed on asus by the deploy.
  The archive (`server/archive/main.ts`, port 29324 behind `/_archive/`, data in asus `~/matrix-spike/archive/`) runs
  from the same copy as its own unit `matrix-spike-archive` (MemoryMax 384M): the API, the hourly mirror and `./local`
  copy, receipts, thumbnails by ffmpeg; the chat list, search and stats run in workers of their own
  (`query-worker.ts`), so they never hold other requests. Its importers are commands of the same `main.ts`
  (`instagram`, `messenger`, `beeper`, `collect`, `import-history`, `estimate`; list at its top), each backing up
  archive.db first. `server/archive/import-messenger-from-x270` (deployed beside it) takes Messenger's export from x270.
  Photos stored twice (a bridged one is in the homeserver's media and in the archive's) share their blocks on btrfs:
  `dedupe.ts`, weekly by `matrix-spike-archive-dedupe.timer`; the kernel compares the bytes, no file changes.
  Old voice messages play like new ones (`archivedVoice`; Karchi, 2026-12-29): one the bridges' older pages brought without
  its file is asked for only once he plays it (`GET /_archive/voice/<message id>`, one page of the bridge's history,
  `voiceFile`), until then its bars are all low, after it its waveform and length stay on the device (localStorage
  `ep_voice_waves`); the bridges keep them with `server/bridges/meta-weft-voice.patch`
  (asus build/meta-fb-seen and build/meta-ig-seen, branches `weft-fb-voice` and `weft-ig-voice` on `weft-fb-seen` and `weft-ig-seen`). Checks: `bun test server/archive`,
  `features/stare-hlasovky-sa-prehraju`.
- `app/` is the live client: TypeScript without a framework in `app/src/` (`app.ts` the entry, `main/NN-*.ts` the
  sections of the old app.js in their order through the barrel `main/all.ts`, beside them the modules that were files
  of their own: calendar, stash, when, feed, board…), static files (`app.css`, `index.html`, icons, fonts) beside it.
  `bun tools/build-app.ts` bundles it (`bun run build` → `dist/app`, what tests and `tools/demo` serve); chrono-node
  and qrcode-generator come from npm (`bun.lock`); `bun run check` typechecks all of it strict. Identifiers this file places „in app.js“ live in `app/src/main/`
  (`rg` finds them). This folder is the source of truth. Asus serves a copy from `~/matrix-spike/app/` at https://<asus's Tailscale address>:8443 (and plain HTTP on
  127.0.0.1:8080 for SSH tunnels). Published clients use immutable `/releases/<hash>/` assets. Update detection compares the loaded release
  with `/release.json`; an update discards nothing: drafts, picked files, the
  reply or edit in hand and a mail being written go along (`main/59-update-keeps.ts`: sessionStorage, files in the offline
  store, taken once at boot; check `features/aktualizacia-s-konceptmi`), and the stash is the account's. The button refuses only
  while something cannot go along (a recording, an upload, an open window or calendar editor, Feed) and says which; the
  update that comes by itself also waits while the open chat's box, files or a mail are unsent.
  It comes as a difference (`app/src/release-patch.ts`): the deploy makes one for each of the last 12 releases
  (`releases/patches/<new>/<old>.bin`, a few kB), the new release's worker makes its files from those the device has,
  checks their SHA-256 and downloads the release whole when anything does not fit; a device keeps its last three
  releases (check `features/aktualizacia-len-rozdiel`). Text files of a release go out as Brotli (`.br` beside each, Caddy's
  `precompressed br`).
- Rendering (`app/src/main/`): views build a fresh tree with `h()` and `render()` patches it into the live DOM
  (`patchChildren`), keeping focus, caret and scroll. A handler must not use an element built in the same render
  (the patch may keep the old one): find it from the event (`e.currentTarget`, `closest`). Views that wire
  elements by hand are wrapped in `opaque()` and replaced whole. Lists pair children by `data-key`/`data-event`.
  Weft must never stutter, also on x270 with his whole history (Karchi, 2026-12-24): what is long is a generator run
  in steps of 8 ms (`runFor`: Ctrl+K, Ctrl+F), a key in the message box redraws the box alone, news waits for a gap
  between keys (`refreshNews`), older messages and Ctrl+F redraw the chat alone (`renderChat`), a bubble is kept until
  something it shows changes (`bubbleReads`), what several views work out is worked out once a draw (`app/src/keep.ts`),
  the device's copies are written by `app/src/keep-worker.ts`, their pages never enter the chat's own room (`pageRoom`).
  Ctrl+K's index of old messages lies beside each copy (`words:<id>`, `app/src/search-worker.ts`), so a start does not read
  every message again: whoever writes `hist:<id>` marks it as old in the same transaction, and a change of what is read of a
  message (`keptText`, `words.ts`) raises `WORDS_FORM`.
  A picked chat is drawn before the list beside it
  (`renderOpened`), the first one after a start as fast as the next, as a made-up chat is drawn out of sight in idle
  moments (`69-first-chat.ts`), news is drawn in two halves (`renderList`, `renderBeside`), a chat's model takes a new
  message without being built again (`modelWithAdded`), messages out of sight are not laid out (`content-visibility` in `app.css`), older ones are added a few
  after each frame over those on the screen, which are not drawn again (`chatNearTop`, `drawOlder`), a chat left deep in its history opens there with a screenful drawn and the rest below
  it in idle moments (`chatBelow`, `data-cut`; check `features/chat-pamata-miesto`), and what only decorates a chat (a
  time to put in the calendar) is read after it is shown. A start asks the device for its copy before the app itself runs (`app/src/kept-copy.ts`, the first import) and
  takes only what changed: the archive's chat list `?since=`, minified releases; sync asks again at once
  when the network is back or the computer wakes (`05-sync.ts`). Numbers and their limits (before and after: `docs/rychlost-2026-12.md`): `tests/speed/speed.ts` (an
  account as large as his, `big.ts`, processor 4× slower; `--check` is `features/weft-sa-neseka`).
  The inbox draws only rows in sight. Every scrolling list and pane carries a `data-scroll` key (overlay lists
  `listScroll(o)`, Settings `settings:<tab>`), so a render keeps its place; the mouse marking a row never scrolls,
  the keyboard's choice comes into sight, a new query starts at the top. Opening a chat or thread (any way: a shortcut, a click, a link or reload,
  Alt+←) puts the keys in its message box (`focusOpened`; not on touch screens, not under an overlay); Esc in the
  empty box closes the chat. Checks: `tests/rewrite/run.sh` (`behave.ts`,
  `noop-mutations.ts`), `overenie/scroll/run.sh`, `overenie/fokus/run.sh`.
- Look: Weft wears Karchi's desktop (karchi-os `DESIGN.md`, desktop-future palette, Departure Mono 11 px),
  the same theme Kalendarix takes, with Kalendarix's rounding. New CSS uses the tokens at the top of `app.css`
  (`--accent` is a fill with `--accent-text` on it, `--link` the accent as text), no other colours, no shadows.
  Every button, row, icon and text follows `DESIGN.md` (icons only from `app/src/icons.ts`, pixelarticons at 24 px;
  texts Slovak in `T()` with English in `app/src/i18n-en.ts`, Settings → Správy → Jazyk); `bun tools/ui-check.ts` checks it
  (part of `bun run check`).
  Settings have one shape, like Beeper's (Karchi, 2026-12-13: „štruktúra a pravidlá, nech každý to nemá inak“): every pane
  builds with `app/src/set-kit.ts` (`sk`): sections over cards of rows, a row its name with one short note and its
  control at the right (a switch, segments, a select or a button), what is not needed all the time behind an arrow row
  that opens under it (`sk.more`), a list longer than 7 its first 5 rows and „Ukázať všetky (N)“ (`sk.list`; Karchi,
  2026-12-14). EduPage and Maily are pages of their own inside Účty (`SET_PAGES`: not in the menu, their row in Účty opens
  them, „‹ Účty“ back; Karchi, 2026-12-14). Check: `features/nastavenia-jeden-tvar`; ui-check refuses rows of their own.
- Invited people use Karchi's server through Weft.exe (`desktop/`, Tauri, never Electron for a new build (Karchi, 2026-12-22); built by `.github/workflows/windows-tauri.yml` into the
  release `windows`; the repository variable `WEFT_SERVER` is the address it opens, `/app` of the public name) or, on macOS 14 and newer, Weft.dmg (`mac-tauri.yml`, release `mac`, ad hoc signed; no call or follow windows, as WebKit has no DevTools protocol; its login windows keep a WebKit store each, `store_id`). They make an account with the
  invitation code, the homeserver's registration token (`registration_token_file` in asus `tuwunel.toml`). They reach
  asus through the Cloudflare tunnel `dell-spevnik`, whose connector runs on hp and which sends the public name to Caddy's site `http://:3482` on asus. That
  site lets only hp and dell connect and passes only an allowlist (the calendar's booking pages are 404 there until Karchi's yes): the app, Matrix's client API and the WhatsApp, Messenger,
  Instagram and Discord bridges. Those are the guests' own bridges, never Karchi's: asus `~/matrix-spike/<net>-guests/`
  (units `matrix-spike-<net>-guests`, appservices `<net>-guests.yaml`, ports 29350–29353), the same binaries with their
  own database, puppets (`whatsappg_`, `facebookg_`, `instagramg_`, `discordg_`) and `split_portals: true`, so a friend
  in one of Karchi's groups gets a room of their own, not his room with its history. Their permissions refuse Karchi,
  and Karchi's bridges admit only him. Discord gets the caller's own user id from weft-api's forward_auth (`server/bridgeauth/`, 127.0.0.1:29399)
  (`/_bridges/auth-guest`, header `X-Weft-User`). Weft leaves out what the server refuses an account (`notOffered` in
  app.js: 404 only, as the owner's services answer 401/403 for a moment; kept per account in localStorage `ep_absent:<user>`).
  Every account is a whole Weft with data of its own (Karchi, 2026-11-26: „celý weft pre každého a oddelené dáta“;
  plan `GOAL-hostia-weft.md`): the calendar, feed with its reading windows and Instagram session, send later (their
  Weft says hello on `/_sendlater/hello`, port 29336, and the service sends as them through the double puppet), links,
  the plan judge and „píše…“ answer any person of the server (`server/lib/users.ts`: a person is a local
  account outside every appservice's exclusive namespace; the owner's files stay where they were, everyone else's in
  `<data>/users/<localpart>/`; friends have per-person limits). Still Karchi's only: EduPage, mail, connectors,
  automations and the archive. Checks: `tests/hostia/` (a throwaway Tuwunel with the owner and two friends),
  `overenie/hostia/` (guest view, isolation).
- `server/landing/` (in weft-api, 127.0.0.1:29338) is the public page of the public name (Karchi, 2026-12-22): what Weft
  is, for people who should not need GitHub, in Slovak or English, hosted on our server first, with the Windows
  and Mac downloads and a waiting list (Android). Two editions, split as `kanal` in `tools/prehlad/tos.ts` (Karchi, 2026-12-20), named as bridges so the name says why they differ (Karchi, 2026-12-22: „anglicky a jedno slovo“), the same in the overview: Stonebridge (`stable`:
  only ways the networks offer themselves; none runs for guests yet, so the page says „Pripravujeme“) and Ropebridge (`fringe`, also the bridges
  they do not offer: today's four guest bridges, with the risk of a blocked account said on the page). Caddy's site `:3482` sends it `/` of a browser
  without the cookie `weft` and `/landing*`; `/app` sets that cookie and opens Weft at `/`, so the app's own addresses
  never moved. The loose thread in its foot („tajné tlačidlo pre mňa a developerov“) looks exactly like its
  neighbours, also under the mouse (Karchi, 2026-12-23: „nebude to vyčnievať a iba sa na to bude dať kliknúť“), and opens the
  overview of networks („Prehľad sietí“, `tools/prehlad/`, on hp :8100), which moved to `/prehlad/` and is linked nowhere else; an
  invited person opens Weft by „Mám pozvánku“; who has Weft there, the desktop app and an invitation link (`#weft-setup=`) go to `/app` by themselves
  (`GATE` in `page.ts`). The list is asus `~/matrix-spike/landing/waitlist.db`, read by `bun server/landing/list.ts`
  there; nobody is mailed by itself. Pictures: `tools/landing-shots.ts` (the demo's made-up people, only the networks a
  guest gets). Checks: `bun test server/landing`, `features/verejna-stranka`.
- `tools/prehlad/` („Prehľad sietí“): about a thousand platforms with messages in them, each with the method its messages
  come in and go out by through Matrix (Karchi, 2026-12-23): the methods in the order worth building in `metody.ts`,
  the platforms in `metody-data.json` (added only by `bun tools/prehlad/metody-pridaj.ts <file>`, which refuses a wrong
  record; `istota` `zdroj` only with a page somebody opened, else `odhad`), the ones written by hand in `siete.ts` and
  `platformy.ts` win over it. Beeper's cloud is never a way there (Karchi, 2026-12-23); a bridge
  somebody at Beeper wrote, run by us, is. Czech „datová schránka“ is never read by its API on its own: fetching the list
  legally delivers every message. Logos: `bun tools/prehlad/znacky.ts <ids>` on asus; live: `tools/prehlad/deploy.sh` on
  asus. Checks: `bun test tests/prehlad`, `features/prehlad-sieti`. The next step it points to, one connector for every
  platform that writes mails: `docs/navrhy/2026-12-chat-z-mailu/`.
- `desktop/` is the Electron shell, installed on x270 in `~/.local/share/spravy`. Its login windows go out through
  an `ssh -D` tunnel to asus and wait until Meta's checks are done.
  Checks: `overenie/ig-checkpoint/` (`window.cjs`, `tunnel.cjs`).
- The board („Nástenka“, Ctrl+B, desktop app only): files and text to Karchi's own devices that run the LocalSend app,
  without picking one (devices of the tailnet are defaults; a click on a device adds or removes it), kept on the board
  (newest 200) until Delete. The shell is a LocalSend v2 peer over HTTPS (`desktop/localsend.js`, wired in `main.js`,
  the page's side `app/src/board.ts`) with its own self-signed certificate in `board.json`, whose SHA-256 is its
  fingerprint (LocalSend 1.19 lets in only clients that show one); a device known by its certificate must show the
  same one again, and only a claim that certificate proves moves it to another address or off HTTPS. It listens on 53318, so the LocalSend app on the same computer keeps 53317 and still receives
  (devices learn the board's port from its announcements). It finds LocalSend by asking each online tailnet device on 53317 (multicast cannot cross
  Tailscale). It takes without asking what a device `tailscale status` lists sends over this machine's Tailscale
  address (a local network may give a device an address of Tailscale's range), and what a device once seen there sends
  from anywhere with the same certificate (one without a certificate moves only over the tailnet). „Aj v miestnej sieti“ is on unless Karchi turns it off (Karchi,
  2026-11-27): it listens on every interface with multicast, and files and text from outside the tailnet wait for
  Prijať in the corner (Enter only after it was a second in sight); off, it listens only on the Tailscale address. Arrivals
  go to Downloads (no folder of its own: Karchi, 2026-12-17) and show in the corner window like codes (photos and a song's cover as pictures; Enter opens or
  copies). The board reads like a paper (Karchi, 2026-12-13: „menej textu“): items under day headings, each its content
  with one line under it (from or to whom, the hour, a state only when something did not go), its buttons only for the
  pointer or the keyboard's choice, the head quiet while receiving works. On the board a photo shows as
  a picture, a video with its first frame and controls, an MP3 with its tag's cover (`app/src/id3-cover.ts`) and a
  player: the page asks the shell for the file's address (`media`), served only for a file the board holds, by parts,
  from the main window's own scheme (`weft-board://` in Electron, `http://weft-board.localhost` in WebView2). A send waits for the device's
  answer as long as LocalSend's own sender does (its Accept; a text it shows at once until Close), only reaching it is
  bounded (5 s); Zrušiť or Delete stops it. People with a Priamo chat are targets too („Kontaktom:“, one chip a person, never by default, a
  click picks one): text and files go into that chat as Karchi's messages and stay on the board in the window's
  localStorage `ep_board_priamo:<user>` (newest 200). A file goes by the path
  preload takes from the File itself (`webUtils`), so the page cannot name one. Our own protocol through asus comes
  later into the same board: `docs/navrhy/2026-11-nastenka/`. Checks: `tests/localsend/run.cjs`, `tests/localsend/cli.sh`
  (the official LocalSend CLI both ways, in its own network namespace),
  `SPRAVY_SELFTEST=board` (`desktop/selftest-board.js`, Electron under Xvfb), `overenie/nastenka/run.sh` (UI, on asus),
  `overenie/nastenka-app/` (the real LocalSend 1.19 desktop app against the board, two network namespaces, by hand).
- Server side lives only on asus in `~/matrix-spike/`: Tuwunel homeserver, bridges (mautrix-meta for
  Messenger and Instagram, legacy mautrix-discord, mautrix-whatsapp, own EduPage bridge), Caddy, systemd user
  units `matrix-spike-*` (`XDG_RUNTIME_DIR=/run/user/1000 systemctl --user ...`).
- EduPage is the bridge github.com/Gooder24/matrix-edupage (Go, mautrix-go bridgev2) in its Weft mode
  (`network.weft.enabled`) since 2026-11-28: asus binary `~/matrix-spike/bin/matrix-edupage` (built from that repo),
  config and `bridge.db` in `~/matrix-spike/edupage-go/`, unit `matrix-spike-edupage`, the same appservice
  `appservices/edupage.yaml` (bot `edupagebot`, ghosts `@edupage_*`), provisioning on 127.0.0.1:29321 behind Caddy's
  `/_bridges/edupage/`. Weft's mode keeps the Matrix contract of the Python bridge before it: one room for the whole
  school, every notice from the ghost „EduPage“, the item id in `sk.karchi.edupage`. It imports chat messages and school announcements into that room, including
  grade notifications, consent/sign-up requests and confirmations. Homework carries its deadline and the text
  and files of its material cards (read once, read-only; tests and cards that ask for an answer stay on EduPage). The full grade book stays in account data.
  Unknown text announcements are imported too; arrivals and meals remain optional. An important message (EduPage asks
  for a read confirmation) is confirmed on EduPage once Karchi opens its thread in Weft (Weft keeps the threads it opened in
  `sk.karchi.edupage.opened`, never one only marked read; the bridge reads it each poll and makes edupage.org's own
  `createConfirmation` call, once; threads opened before 2026-12-15 are not confirmed after the fact), and his own confirmations never come in (ones bridged before are taken
  back from the room). Each announcement type has
  its own name and mark in the inbox; a sign-up (Prihlasovanie) shows what it is, its window and Karchi's choice,
  and signing stays on EduPage. Which subjects and notices are Karchi's comes from EduPage's own data (bridge → account data
  `sk.karchi.edupage.facts`); Settings → EduPage (`sk.karchi.edupage.rules`) sets per notice type inbox/quiet/hidden,
  colour and mark, and overrides subjects; Weft, `weft read/search` and the Testy calendar follow it, and grades wear
  their subject's calendar colour (check: `overenie/edupage-rules/`). A new message (Ctrl+N → EduPage) goes to a „Komu“ list
  from the school's data by Karchi's role (bridge `GET /v3/weft/contacts` `recipients`): a pupil's class, subject groups,
  classmates and teachers, a teacher's every class, pupil and parent too, all teachers and pupils and the options
  Dôležitá and who may reply; each pupil, class or group with or without parents (EduPage's StudentOnly/Student,
  StudTrieda/Trieda, StudPlan/Plan ids), several in one message (check: `overenie/edupage-komu/`). Messages and
  replies carry files (uploaded to EduPage like its own form, 25 MB each). A reply in a thread that did not go to Karchi alone asks „Len <autor> / Všetkým“ (author by default;
  bridge account data `sk.karchi.edupage.replies`). A reply EduPage dated before its thread's first message still
  shows in that thread (`threads` in app.js). A message's attachments show like a homework's files: the bridge copies each from EduPage
  once Weft shows its message in an open thread, so a file shows with its size (`POST /v3/weft/attachment`, kept in `bridge.db`). Upcoming tests (exam events, homework titled as a test) go into the calendar „Testy“ at their lesson (uid `edupage-test-*`; the bridge writes through the calendar as Karchi's double puppet); a test naming pupils only when it names Karchi. A new substitution or school event notice in the timeline makes the bridge ask the timetable backend to read EduPage again at once (`timetable_url`).
  The sign-in's English steps and errors are Weft's Slovak by their ids (`eduStep`, `EDU_ERRORS`, `EDU_STATES` in
  app.js); Weft and `weft` call `/weft/<what>` first and the Python bridge's `/<what>` on its 404. The Python bridge
  is in git until d553aa4 (`server/edupage/bridge.py`); its state stays in asus `~/matrix-spike/edupage/state/`.
  `weft-import` (in that repo) took its state over: the login, the room as the portal, every message and notice by its
  EduPage id, people, kept items, attachments and the Testy and timetable records. A refused sign-in is tried again (the
  next poll, an hour, then every 6 hours) and Karchi is asked only from the second refusal, so one bad answer of EduPage
  no longer disconnects him (2026-12-29). The archive keeps the EduPage
  history it collected from the Python bridge before; it collects no more. Checks: the bridge's own tests in its repo (`go test ./...`,
  `TUWUNEL=… go test ./tests/e2e`), Weft against it `tests/edupage/go_ui.ts` (a throwaway Tuwunel and the bridge's
  stand-in for edupage.org), `overenie/edupage/edits.cjs`, `overenie/edupage-komu/`.
- Gmail is the bridge github.com/Gooder24/matrix-gmail (Go, since 2026-12-02; asus binary `~/matrix-spike/bin/matrix-gmail`
  built with `-tags=sqlite_fts5` for archive.db's full-text index, units `matrix-spike-gmail` (`serve`), `-gmail-import`
  (`import`) and `-gmail-cleanup` (`cleanup`) from `server/gmail/`, provisioning on 127.0.0.1:29323 behind Caddy's
  `/_bridges/gmail/`, state in asus `~/matrix-spike/gmail/state/`). `tools/deploy-gmail` tests and builds the commit in
  `server/gmail/matrix-gmail.commit` on asus and switches to it, going back by itself when it is not healthy (the Python
  bridge before it is in git until b7ab56b). It connects any number of Gmail
  accounts over IMAP, each signed in through Google (OAuth with Karchi's own Desktop client from
  `gmail/state/google-client.json`; he pastes the loopback address Google redirects to) or with a Google app
  password (state in `gmail/state/accounts.json`, mode 600).
  The import (unit `matrix-spike-gmail-import`) takes All Mail read-only into the archive, newest first,
  in resumable batches per account; it polls for new mail every five minutes. Attachments are content-addressed in `archive/media/gmail/` and served by the archive media API;
  `gmail_media_import` tracks read-only backfill of already archived mail.
  Mail no longer in the mailbox (deleted in Gmail: Trash, Spam, gone from All Mail; in Outlook Deleted Items, Junk or
  Recoverable Items) goes into archive.db's `mail_gone` (Gmail each pass, `gmail_uid` mapping UIDs to mail; Outlook
  every 10 minutes, `outlook_gone` what it marked, taken back once it is in the mailbox again),
  which the archive's chat list, so Maily and the inbox, leaves out; search and history keep it.
  New mail (Ctrl+N → Nový mail, with files up to 25 MB) goes out through Gmail's SMTP with the same login
  (`POST /send/<login>`); Gmail keeps it in Sent. Checks: `overenie/gmail-send/run.sh`.
  One-time codes: the bridge watches each account's INBOX with IMAP IDLE (read-only) and
  Weft shows a code in a small corner window within seconds (Enter copies, Esc closes; closing reaches every
  device); Settings → Účty → Gmail sets per account window / window and system notification / nothing. A sign-in
  link instead of a code (Claude's „secure link“, Wolt, Perplexity; `codes/link.go`, never a sign-in alert or a
  password reset) shows the same way with its site: Enter or a click opens it in the browser and closes the window
  everywhere. Outlook's codes and links come through the same bridge: it reads the Outlook rows of archive.db
  read-only (`codes/archive.go`, so within ~35 s of the mail), and Settings → Účty → Outlook sets their mode
  (`codes-modes.json`). Codes and links stay in the bridge's memory only. Mail of both (the archive's threads) is sorted by sender in the view „Maily“ (Karchi, 2026-12-07;
  design `docs/navrhy/2026-12-inbox-zero/`): the row „Maily · N nových“ on top of the inbox or Ctrl+J „Zobraziť: Maily“
  (`BOXES`; the inbox head has no menu since 2026-12-07, its view's name leads back to Inbox) lists one row per address
  with new mail Karchi has not decided on; C „Chcem“ brings that address's new mail into the inbox (unread, archivable,
  like a work address's, `workMailNew`; Karchi, 2026-12-14: mail of both comes only in a reading window, `mailNow`, and
  outside one the Maily row over the inbox is not there at all; Ctrl+é, Ctrl+0 by position, opens the view „Všetky
  maily“, `allmail` in `BOXES`: every mail thread of every account, unfiltered, as chat rows, again back to the inbox;
  a mail with a one-time code is in neither the inbox nor Maily unless Settings → Labs „Ukázať maily s kódom aj v
  inboxe“, `sk.karchi.labs` `codes`, lets it in: the archive says so from the whole mail of the last 45 days, `last.code`
  in `/_archive/chats`, with `app/src/mail-code.ts`, the bridge's `codes/find.go` in TypeScript, which `tools/deploy-api`
  ships beside it, and Weft reads the preview only where it does not; checks `bun test tests/mail-code` on the bridge's
  corpus, `bun test server/archive`, `features/maily-v-okne`), N „Nechcem“ (also O; Karchi 2026-12-13 merged Zrušiť odber into it, as
  Gmail, Superhuman, Clean Email and Inbox Zero do) never shows it again and unsubscribes, Ctrl+E „Videné“ and leaving
  a sender whose mail was in sight make it seen, and so does opening a mail anywhere (`seen` of its thread in the inbox
  state, `mailOpened`; Karchi, 2026-12-22): a seen mail is not in the inbox, also with the read chats shown, and with nothing
  new the Maily row is gone (`features/maily-videne`); an account marked „Práca: do inboxu“ stays out of it. A sender's
  page shows each mail's pictures small and its files, from Gmail and Outlook alike (`features/maily-prilohy`). The connector
  host (`server/connect/unsubscribe.ts`, `Host.optoutRound` each minute) takes every Nechcem two minutes after it
  (Chcem meanwhile sends nothing), five senders a round, and reads how the sender offers it from the List-Unsubscribe
  of its newest mail still in the mailbox (up to five tried) through the bridges' read-only `POST …/unsubscribe/headers`:
  one click (RFC 8058, the host POSTs it, public addresses only, no redirect followed; a 3xx answer counts as taken,
  as Substack answers 302 „unsubscribed_from=all“) or a mail from the same account (the bridge's `/send/<login>`) go
  out once; a discussion list (Google Groups, Mailman, Sympa: `groupOf`) is never left by
  itself, as that ends every member's mail, nor is a page-only one opened. What became of each is in its table `optout`
  (`GET /_connect/unsubscribe`). Whatever the way, once that was tried (`optoutDue`: the headers are read from a mail
  still in the mailbox; a sender whose mail was already gone is tried again on its next mail) the host moves what that
  address sends after the Nechcem to Trash (Outlook: Deleted Items) with the connectors' queue (`unsub:<address>`,
  files too), until Chcem. What it sent before goes too, once for each Nechcem (`trashPast`; Karchi, 2026-12-22), except mail
  with a file, orders and invoices (`PAPERS`) and people of a discussion list. Mails that only carried a sign-in code or
  link go to Trash an hour after they came, old ones too (`tokenRound`, the strict rule in `server/connect/token-mail.ts`,
  never a parcel's, a card's or an eSIM's code; off with `tokens: false` in `sk.karchi.mail`). Forwarding by itself: rules in
  Settings → Maily (`app/src/mail-forward.ts`, account data `sk.karchi.mail.forward`: an address or @domain, words of the
  subject, up to 5 e-mail addresses), each mail once (`forwardRound`, table `forwarded`, 50 a day a rule), never a sign-in
  code or his own accounts' mail, through the bridges' `POST …/forward` (Gmail over SMTP, Graph's forward); an answer that
  never came (`SK.KARCHI.MAYBE_SENT`) is not tried again. Check: `features/maily-samo-od-seba`. Settings → Maily
  lists every sender (filters 1–4, C/N, under each Nechcem how it went and „N mailov → kôš“; O there leaves a group
  through `POST /_connect/unsubscribe` after a window that says the whole group goes, or opens the page) and „Len nové
  / Všetky“. Account data `sk.karchi.mail.senders`, `sk.karchi.mail.seen`, `sk.karchi.mail`
  (`app/src/mail-senders.ts`, `main/48-mail-senders.ts`); the first count takes only the week before it as new. Checks:
  `tests/mail/` (`bun test tests/mail`, `bun tests/mail/ui.ts` against the made-up archive), `bun test server/connect`
  (`unsubscribe`), the bridges' `go test` (`TestHeaders`, `TestUnsubscribeHeaders`), `overenie/outlook-odkazy/link.cjs`. „Window and notification“ also reaches a closed Weft: an empty Web Push
  (the bridge's own VAPID key) to each phone or browser that allowed notifications, shown by `app/src/sw.ts`
  without the code; the desktop shell has no push and hears codes only while it is open (closing its window with
  Super+W or ✕ quits it, like Ctrl+Q; Karchi, 2026-11-23). Checks: `overenie/gmail-codes/` (`bridge.sh`, `ui.cjs`,
  `sw-push.cjs`).
- Outlook and Teams are the bridge github.com/Gooder24/matrix-microsoft (Go since 2026-12-02, the port of the Python bridge in git until b7ab56b;
  asus binary `~/matrix-spike/bin/matrix-microsoft`, unit `matrix-spike-microsoft` from `server/microsoft/`, state in
  `~/matrix-spike/microsoft/state/`, 127.0.0.1:29330 behind Caddy's `/_bridges/outlook/` and `/_bridges/teams/`;
  `tools/deploy-microsoft` like Gmail's, pinned in `server/microsoft/matrix-microsoft.commit`). Any number of Microsoft accounts of
  each, signed in on Microsoft's page through Microsoft Graph Command Line Tools (no own app needed; an Entra app in
  `microsoft/state/microsoft-client.json` replaces it; he pastes the `http://localhost` address it redirects to). A work sign-in asks at once for the permissions of every Outlook and Teams feature Karchi left ticked (Settings → Účty → Outlook or Teams → „Čo smie Weft“, one choice for both, `POST /features`, `state/features.json`; mail and chats always; the bridge never uses what is off); where users may not consent, an admin grants all of it for the whole organization with one link (`weft ms-consent`, `GET /consent`, also in the refusal), and the next sign-in asks only for mail and chats. Outlook works like Gmail: all mail read-only into the
  archive (`archive:outlook:…`, „Odpovedať mailom“; new mail every 30 s), Nový mail and `weft mail` send through Graph (20 MB of files).
  A mail's files are only listed in the archive (`message_media`, `outlook-…`; the bridge's table `outlook_files` says the
  old mail was gone through): asus takes each from the mailbox once Weft opens it and keeps it, so a mail gone from the
  mailbox before that has none.
  Teams one-to-one, group and meeting chats are real rooms through the appservice `appservices/teams.yaml`
  (ghosts `@teams_<Entra id>`, polled every 20 s): text, mentions, photos, files, replies, edits, deletions and
  reactions both ways, and Karchi's reading as Teams „videné“ (whole chat, only once he reached its newest message); an ended call or meeting comes as a call row („Call (3:12)“ marked `com.beeper.action_message`, `call_log`); Ctrl+N finds people of the school or work directory. Every chat Teams has gets a room once (its newest 20 messages, already read); older history is in the archive like Messenger's: the bridge's `GET /history` (the archive's bridge token) pages it as Weft scrolls, `bun main.ts history teams` (the archive) reads all of it ahead, photos into `archive/media/teams/`, files as their Teams link. Channels only those he turns on (below).
  The calendar (Outlook's and Teams' are one; Karchi, 2026-12-22) is read live and never stored by the bridge: `GET /calendar?from=&to=`
  every calendar of each account, colleagues' shared ones too, `POST /calendar` creates, changes, deletes and answers
  invitations (Microsoft itself writes to the invited); without the admin's consent the account answers `SK.KARCHI.NEEDS_CONSENT`
  with the link, asked again every 5 minutes. `app/src/main/64-microsoft-calendar.ts` lays it beside Weft's calendars (ids
  `ms:…`, never in `calendars.json`, the last copy in IndexedDB `ms-calendar`; a meeting already in Weft's calendar by its
  join link is not drawn twice), an unanswered invitation dashed; Settings → Kalendár → Outlook a Teams hides each. `weft cals` and
  `cal*` show and write it too (`server/cli/ms-calendar.ts`, uid `ms-<12 hex>`), never an event with invited people, as
  Microsoft writes to them. Checks: `features/kalendar-teams`, `bun test tests/ms-calendar`.
  Beside it (Karchi, 2026-12-22; all of it waits for the same consent, no scope was added): inviting offers people of the
  company and says who has time, only when and never what (`65-microsoft-people.ts`, `GET /people`, `POST /schedule`; a new
  mail's Komu offers them too); To Do is the calendar's „Úlohy“ and its days' whole-day strip (`66-microsoft-tasks.ts`,
  `/tasks`, last list in IndexedDB `ms-tasks`); a one-to-one Teams chat's head says who is available, asked a minute at a
  time while it is open, and Účty → Teams sets his own status, four hours at most without Teams open
  (`67-microsoft-presence.ts`, `/presence`); a team's channel he turns on in Účty → Teams → Kanály is a chat of posts and
  replies (`68-microsoft-channels.ts`, `/channels`, `r.postRoom`), read every 5 minutes and when opened, as Microsoft wants
  channels polled seldom, and what he wrote there is changed only in Teams (that scope is not in the consent).
  Checks: `features/kalendar-volno-kolegov`, `ulohy-microsoft`, `teams-dostupnost`, `teams-kanaly`. The rest:
  the bridge's own `go test ./...` (its races and edges), `overenie/microsoft/` (`check.py` the bridge against a fake
  Microsoft, `BRIDGE=<binary>` for the Go one, `run.sh` UI, `cli_mail.sh`).
- Matrix as a network (beta) is the bridge github.com/Gooder24/matrix-matrix (Go, mautrix-go bridgev2, encryption
  by goolm without libolm) since 2026-11-27: asus binary `~/matrix-spike/bin/matrix-matrix` (built from that repo),
  config and `bridge.db` in `~/matrix-spike/matrix-go/` (crypto in `crypto/`, one file per login), unit
  `matrix-spike-matrix`, the same appservice `appservices/matrix.yaml` (bot `matrixbot`, ghosts `@matrix_<escaped id>`),
  127.0.0.1:29333 behind Caddy's `/_bridges/matrix/`. One account on another homeserver (matrix.org, beeper.com),
  signed in by password or an access token, gets its own encrypted device „Weft“; text, files, replies, edits,
  reactions, receipts and typing both ways, no backfill, no invitations accepted (except on `accept_invites_on`
  servers: Priamo's), rooms that are bridges there left out; a second login there is Priamo (below).
  Its `m.bridge` protocol id is `github.com/Gooder24/matrix-matrix` (`NETWORKS`); Weft shows its English sign-in fields
  in Slovak (`fields` of the Matrix entry in `LINKS`). Ctrl+N starts a DM by `@name:server` and joins `#alias:server`
  (`POST /v3/join`). Sign-out ends the device there and deletes its keys and rooms. Weft's homeserver keeps federation
  off. Checks: the bridge's own tests in its repo, and Weft against it: `tests/matrix/go_ui.ts` (two throwaway
  Tuwunels, the page in a browser). Never restore an old `crypto/` file (old Olm/Megolm state breaks encryption): after
  a restore sign out and in again. The Python bridge before it (`server/matrix/bridge.py` on libolm, in git until
  d553aa4) and its state are in asus `~/matrix-spike/backups/matrix-python-20261127/` for a way back;
  its device on matrix.org was ended, so going back means signing in again there too.
  Its two old DMs were taken over as portal rows (a one-shot timer restarted the bridge after the first sign-in until
  they carried room features; done, kept in asus `~/matrix-spike/backups/dead-20261202/`).
- X (Twitter) direct messages (beta, Karchi's account only; 2026-12-18) are mautrix-twitter (github.com/mautrix/twitter,
  v0.2612.0 built with `-tags goolm` into asus `~/matrix-spike/bin/mautrix-twitter`, source `~/build/mautrix-twitter`),
  config and `bridge.db` in `~/matrix-spike/twitter/`, unit `matrix-spike-twitter` (MemoryMax 256M), appservice
  `appservices/twitter.yaml` (bot `twitterbot`, ghosts `@twitter_<id>`), 127.0.0.1:29337 behind Caddy's `/_bridges/twitter/`,
  backfill off. Its `m.bridge` protocol `twitter` is the app `x` (`NETWORKS`, `LINKS`, `APPS`); Settings → Účty → X signs in
  by the bridge's cookie step (ct0, auth_token) in the desktop shell's login window, out through asus as x270 blocks x.com.
  No contact list or search: a chat starts by @username (provisioning `create_dm`, which only checks that X lets him write).
  Check: `features/x-spravy`.
- Telegram (Karchi's account only; 2026-12-20) is mautrix-telegram (github.com/mautrix/telegram, v0.2612.0 prebuilt
  amd64 binary in asus `~/matrix-spike/bin/mautrix-telegram`), config and `mautrix-telegram.db` in
  `~/matrix-spike/telegram/`, unit `matrix-spike-telegram` (MemoryMax 256M), appservice `appservices/telegram.yaml`
  (bot `telegrambot`, ghosts `@telegram_<id>`), 127.0.0.1:29317 behind Caddy's `/_bridges/telegram/`, backfill off,
  `message_status_events: true`. Settings → Účty → Telegram signs in by QR code (`qr`, anywhere) or phone number + code
  + optional 2FA password (`phone`), using Karchi's own `api_id` and `api_hash` from my.telegram.org/apps.
  Check: `features/telegram-spravy`.
- The cleanup (`matrix-gmail cleanup`, `matrix-spike-gmail-cleanup.timer`) moves explicitly enabled accounts'
  Gmail Promotions and Social categories to Trash every five minutes on asus, including old mail.
  Policy: `gmail/state/cleanup-policy.json`; private audit/status alongside it. Never empty Trash or
  expunge; connecting a new account does not enable cleanup. This runs without x270 and does not import mail into rooms.
- `server/calendar/` is Weft's calendar (in weft-api, its data in asus `~/matrix-spike/calendar/data/`,
  127.0.0.1:29327 behind Caddy's `/_calendar/`; `core.ts` merge and edits, `index.ts` the file, its lock, the timetable
  and HTTP): Kalendarix's `calendars.json` layout, kept on asus on its own (Weft needs no Kalendarix, whose app is archived since 2026-12-26; the first change or timetable round starts an empty file). Ongoing two-way sync with x270's Kalendarix is not
  built (the Python attempt, never installed, is in git until d553aa4; a new one would be TypeScript). The timetable calendar `lifeos-edupage` (uids `…@lifeos`) is not Karchi's to edit: the service mirrors it every 2 minutes from Kalendarix EduPage's backend on dell (`TIMETABLE_URL`, github.com/Gooder24/kalendarix-edupage, the same source x270's Kalendarix reads), substitutions („Suplovanie:“ with the substitute), cancelled („Odpadlo:“, not drawn: Karchi, 2026-11-23) and moved lessons included, and in a merge asus's copy of it wins; an open Weft rechecks `/_calendar/doc?have=<version>` every 2 minutes. Checks: `server/calendar/calendar.test.ts`, `tests/hostia/calendar.ts` (each person's own), `overenie/timetable/ui.cjs`. The shared workspace shows the message list and calendar at startup; an open conversation takes the calendar's place, and Ctrl+D closes it (its draft kept) and focuses the calendar (`app/src/calendar.ts` +
  the calendar section of app.js); checks: `overenie/kalendar/run.sh`. Its editor does what Kalendarix's does: repetition
  (weekdays, nth/last weekday of the month, count or end date), reminder, category and second colour, and changing or
  deleting only one occurrence, it and the following, or the whole series; events move by dragging (a series moves
  whole); Settings → Kalendár adds and deletes calendars of Karchi's own (ops `addcal`, `delcal`; not the timetable, nor „Testy“, which the EduPage bridge finds by name), hides calendars in Weft only (`sk.karchi.calendar.shown`) and turns off single timetable subjects, by `titleKey` so their substituted lessons go too (`hiddenSubjects`; not drawn, no reminder). Check: `overenie/kalendar-kategorie/`. The rest of Kalendarix is there too (`app/src/kalendarix-files.ts`, its ics, phone, details and search code): a year view, a click opens an event's detail (lessons, place, parsed fields, neighbours, second colour, delete), `/` searches, Settings → Kalendár edits a calendar (name, category, colour, second colour by name: ops `updcal`, `accent`), keeps Karchi's own categories (`addcat`, `updcat`, `delcat`), imports and exports .ics (also dropped on the calendar), writes a file for an old phone (`sk.karchi.calendar.phone`) and subscribes to an .ics address, which asus downloads for the page (`/_calendar/fetch`, public addresses only) and Weft refreshes every 30 minutes (`feed`). Not taken over: the ActivityWatch lane and the mini-month (the year view jumps). Check: `overenie/kalendar-parity/run.sh`. A picture pasted (Ctrl+V) into an event's note, or added by „Pridať fotku“, is uploaded to the homeserver and kept as the event's `photos` (mxc addresses, Weft's own field: a ticket, a screenshot of a connection); the editor and the detail show them small, a click opens the viewer; Uložiť pressed during an upload saves once it is done (a failed one keeps the editor open). Off by default (Kalendarix gives every event 120 minutes for the phone), once Settings → Kalendár `notify` turns it on an event's reminder (`alarmMinutes`) shows a system notification at its time on each device where Weft runs
  (on x270 only while the desktop app is open; a missed one still comes until the event starts; a click
  opens the event with the keys in it); no Web Push to phones for it yet. Check: `overenie/pripomienky/run.sh`. Booking links
  (like cal.com; Karchi, 2026-12-15; `server/calendar/booking.ts`, each person of the server their own in `booking.json`
  beside their calendar): Settings → Kalendár → Rezervácie makes a link (length, video/call/in person, days and hours,
  notice, horizon, buffer, its calendar, whether he confirms, Teams for a video one); its public page
  `/_calendar/book/<slug>` (`book-page.ts`, no login, every file of it under `/_calendar/book`; reached
  only over Tailscale until Karchi says yes to `https://dvoriste.xyz/_calendar/book/<slug>`: a rule for those paths in
  hp's tunnel, hp let in for them in Caddy's guests' site and that address as `BOOKING_URL` in weft.env) offers only times free in his whole calendar (cancelled lessons, all-day and
  `busy: false` events do not block) and takes a name and an e-mail or phone, with a honeypot and limits per link,
  contact and IP. A pending booking is drawn dashed in the calendar (`rezervacie-cakaju`, read-only) and listed in
  Settings with a notification while Weft is open; Potvrdiť writes the event (`book-<id>`), for a Teams link after
  making the meeting through the Teams bridge's `POST /meeting/<login>`, Odmietnuť frees the time; the visitor's page
  shows the answer. Outlook's and Teams' busy times count too, for the owner only (`server/calendar/taken.ts`, the bridge's `GET /busy` with the archive's token; what was last known stays when it does not answer). Every event has „Spôsob“ (`mode`:
  video, call, inperson; `app/src/meet-mode.ts` reads it from a message's words or a meeting link, corpus
  `tests/meet-mode/`), a video one can get a Teams meeting when saved, and its detail shows „Pripojiť sa“ (`joinUrl`
  or a meeting link in the place). Checks: `bun test server/calendar tests/meet-mode`, `features/rezervacie`,
  `features/kalendar-sposob`. A message that names a time
  („zajtra o 17:00 tréning“, „v piatok test z mat“) gets „Pridať do kalendára“ under it: on the device chrono-node
  (npm) reads English and `app/src/when-sk.ts` is its Slovak, and `app/src/when.ts` judges what they
  found (rather none than a wrong one; corpus `tests/when/`); whether a doubted one („nemôžem“, „presúva sa“) is a
  plan the judge on asus decides (`server/when/` in weft-api, POST `/_when/judge`, a small model in llama.cpp, unit
  `matrix-spike-when-llm`, set up by `server/when/setup.sh`; without it Weft offers only the
  undoubted ones); the click opens the editor filled over the chat, ✕ and Settings → Kalendár turn it off (`sk.karchi.calendar` `dismissed`, `suggest`); check `overenie/kalendar-navrh/run.sh`. `weft cal-*` reads and writes
  the same rules. Checks: `overenie/calendar-repeat/` (`ui.cjs`, `check_ops.py`, `live.cjs`), `server/cli/weft.test.ts` (`weft cal-*` and its repetition against `app/src/calendar.ts`). Offline: `app/src/sw.ts` keeps the app's files,
  app.js keeps the inbox in IndexedDB; check: `overenie/offline/offline.cjs`. That copy is up to 15 s behind, so what Karchi
  reads or archives is noted at once (localStorage `ep_since_copy:<user>`, laid over it at the next start; a read whose
  receipt never left goes out then, as do the chats' changes `ep_late:<user>` keeps, one by one over the server's), and a start online keeps the copy's unread chats back („Sťahujem správy…“) until
  asus's first sync, at most 15 s (`copyUnsure`; Karchi, 2026-12-17; check `features/start-bez-precitanych`). Each device also keeps every chat's whole
  stored history there (`app/src/main/03-offline.ts`: live chats, the archive's old chats and mail threads; never asking a
  bridge) and, once a chat is whole, reads its older messages from that copy instead of asus (`keptReaches`, `readKept`);
  an import into the archive (`X-Weft-Imports` of `/_archive/chats`) makes it read them again. Settings → Správy → „Správy v
  zariadení“ says how far it is and stops when the device is full. Ctrl+K finds old messages in those copies too
  (`app/src/main/52-search-in-the-device.ts`: a worker, `app/src/search-worker.ts`, holds their words in memory,
  `app/src/device-search.ts`; it starts with the first Ctrl+K, in the desktop app by itself): asus's two searches are
  asked only while the device lacks something (`deviceHoldsAll`: a chat not whole, messages past a copy, the copies
  not read yet). With „Držať v zariadení aj fotky, videá a súbory“ there
  (per device, localStorage `ep_files`; on by itself only in the owner's desktop app, not an invited person's; off
  deletes the copy) the files of those messages are kept too (`app/src/main/51-files-in-the-device.ts`, cache
  `weft-files-v1`: only what asus has, a bridge or Discord is never asked) and open from the device before asus.
  Messages of one time (an album, two in one second on WhatsApp) show in the order they were sent: pages come newest
  first, so whatever pages history in calls `settleTies` (`app/src/page-order.ts`) after it.
  Checks: `bun test tests/page-order`, `features/offline-cela-historia`, `features/historia-zo-zariadenia`, `features/subory-v-zariadeni`,
  `features/hladanie-v-zariadeni`, `bun test tests/device-search`.
- Labs „Ľudia a správy“ (`app/src/main/61-labs.ts`, `sk.karchi.labs`): two of them ask the calendar judge's model on
  asus. „Bez odpovede“ takes a question or request unanswered 7 days after it was read (`sk.karchi.labs` `repliesAfter`: 3 or
  14; Karchi, 2026-12-25) by the rule in `app/src/attention.ts`; a text the rule lets go is
  asked about at POST `/_when/reply`, and what only the model found carries „Odhad“. „Moje veci“ (`70-my-things.ts`,
  `app/src/things.ts`) lists what Karchi sent to their own chats (a bridge's chat whose channel id is the account's own)
  in 30 days and to the board, by topic. It opens from the row under the calendar (`homeView`) and Ctrl+J, not from
  under the chats: it is no message to answer (Karchi, 2026-12-25). Only the links' addresses and what the bridge said of them go to POST
  `/_things/sort` (`server/things/`, owner only, port 29339), which sorts them in the background and reads a reel's
  caption through `/_links/resolve`, one each 20 s and at most 60 a day. A topic moved by hand is `sk.karchi.things`.
  „Spoločenstvá“ (`sk.karchi.communities`: a person's id → group names) also takes people of Co-Founder Matching; the
  group „Founderi“ alone keeps three things of each (`72-founders.ts`, `sk.karchi.founders`: LinkedIn, knows the idea,
  soured on them and why; Karchi, 2026-12-26, who refused states, next steps and proposals). Check: `features/labs-founderi`.
  Laya, a small classifier Karchi wanted to try for both (2026-12-25), was much worse: 7 of 20 waiting messages against
  20, 17 of 34 captions against 31. Checks: `bun test server/when server/things`, `features/labs-odpovede`, `features/labs-moje-veci`.
- Merged chats (like Beeper): one person's DMs on Messenger, Instagram, WhatsApp and Discord become one inbox row
  and one history. Clear cases merge on their own after each sync (`autoMerge`: the same full name, also with a middle
  name, only once on each network, or one person of the people map; same group ids on every device; Settings → Správy
  switches it off); others by Karchi's click (chat menu „Spojiť s…“, Ctrl+J, the suggestion under the title, or the
  list „Možno ten istý človek“ in Settings → Správy, where a short first name „Janka“/„Jana“ or a first name alone
  like „Majo“ is suggested but never merged on its own: Janko and Ján may be son and father). A pair taken apart or
  refused never merges again (`dismissed`). Account data `sk.karchi.merges`; the row's inbox state is under
  `merge:<id>`, `S.selected` stays a member room and the switch by the message box picks the network. Ctrl+K and `weft chats`
  show a merged chat as one row. Checks: `overenie/merged-chats/run.sh`, `overenie/auto-merge/run.sh`.
- Chats' look (Settings → Správy → Vzhľad chatov): everything alike (default), „Farba“ or „Farba a tvar“. Each chat's
  message area gets a faint tint (9 % of one of four palette colours: --message, --warning, --notice, --info; in
  light mode over --panel to keep 4.5:1), people's names and bubble edges wear a colour, and „Farba a tvar“ adds the
  bubble's corners. A one-to-one chat's colour is its person's (a merged chat's its group's), a group's its own, all
  from ids, so every device agrees. In a group a person with a chat with Karchi wears its colour; two of the same
  colour get different shapes when one is free, and the others share out the rest, colours before shapes (up to 12).
  Chat menu → „Farba chatu…“ and the profile's „Vzhľad“ pick colours (and the shape), shown in every mode. In the
  profile each is „Automaticky“ or his own (Karchi, 2026-12-14): a colour from the palette, by sliders (hue, saturation,
  lightness), as a #hex code, on a colour wheel, by the system's picker or eyedropper (kept as `#rrggbb`, a name in it
  made readable on the theme by `--who-text`); a shape Oblá, Cíp, Hranatá or Osemuholník (`corner-shape: bevel`) with
  „Rohy“; and the chat's background, always, also while chats look alike: a colour, one of six patterns or a photo
  uploaded to the homeserver. A drag restyles only what shows it and saves when let go (the profile panel is replaced
  whole by each render). `app/src/main/54-look-custom.ts` writes the rules of his own colours, corners and photos into
  `<style id="look-custom">`; such a look is never moved by a group's placement. Account data `sk.karchi.people.look`
  (`{ mode, people: { user | merge:<id> | room id: { color: n | '#rrggbb', shape, radius, bg: { kind: color | pattern
  | photo, value } } } }`; `lookClass` and `chatTint` in app.js; the class is part of bubbleKept's `sig`). Checks:
  `features/vzhlad-vlastny`, `overenie/ludia-vzhlad/run.sh`.
- A person's profile (their picture in the inbox, the chat's head or beside a group message, or chat menu → „Profil“):
  a merged person's picture of each network, each once with its network's mark, a click shows it large (Karchi,
  2026-12-14; check `features/profil-vsetky-fotky`); WhatsApp's „about“ text and the person's statuses of the last day,
  Discord's bio, pronouns, banner or colour, activity, mutual servers and connected accounts, each section only when the
  network gave something (no empty lines: about is often hidden, statuses come rarely). The bridges answer it through their provisioning APIs, patched (`server/bridges/whatsapp-weft-profile.patch`
  with `whatsmeow-status-stanza.patch`, which lets statuses into the status room, and `discord-weft-profile.patch`;
  build notes in each patch). The WhatsApp status room is no chat and never gets a receipt, so looking is never
  „videné“. Check: `overenie/profil-ludi/run.sh`.
  A click on the picture beside someone's message opens a small card out of it instead: how many messages the two
  wrote (theirs and Karchi's), since when, the longest run of days, how fast each answers and 24 months of counts,
  over the whole archive and every network of a merged chat (archive `GET /_archive/stats?room=…`, which first copies
  the rooms' newest messages from the homeserver); in a group it is Karchi's own chat with that person. Its name opens
  the profile. Check: `overenie/profil-karta/run.sh` (`stats_test.py`, `ui.cjs`).
- Where people are („Poloha ľudí“; design `docs/navrhy/2026-12-poloha/`): `app/src/location.ts` reads every position
  someone shared into one shape with where from and when: `m.location` from any bridge (WhatsApp, Messenger, Instagram,
  Matrix and Priamo), MSC3489 live location (`m.beacon_info` kept in `r.events`, `m.beacon`) and the WhatsApp bridge's
  notice that a live location runs only in its app. `app/src/main/56-location.ts` draws it: a card in the chat (the
  map, OpenStreetMap, opens only on a click: no tile is fetched), Ctrl+J „Poloha ľudí“ (each person once, newest,
  live first; Enter opens the chat there), the profile's „Poloha“, Settings → Správy → Poloha ľudí (account data
  `sk.karchi.location` `{ off?, days? }`, 1/7/30 days). It stores nothing beside the chats and leaves out what waits
  for a reading window. Not built yet, each waits for Karchi's yes: beacons through the Matrix bridge, the WhatsApp
  live location's first position, the phone's own location (Weft Telefón, OwnTracks) for guests. Checks:
  `bun test tests/location`, `features/poloha-ludi`.
- New chats (Ctrl+N, or „Nová“ in the inbox head): first one row of chips, one per connected network, that start on it
  (Karchi, 2026-12-06: „siete hore“), then recent people; the mark starts on the newest person, so Enter opens them and
  ↑ reaches the chips (Karchi, 2026-11-27) (`START_NETS`: EduPage
  narrows the list to classes, groups and people, Discord to its friends, WhatsApp, Teams, Messenger and Instagram open
  their network mode, Gmail and Outlook a new mail from that account); a typed number
  goes to WhatsApp at once (0900 123 456 is read as +421), and „Hľadať mimo
  kontaktov“ asks one network (Messenger and Instagram by name, WhatsApp by number, Teams in the directory).
  Check: `overenie/nova-sprava/run.sh`. „Nová
  skupina na WhatsAppe“ (also Ctrl+J) makes a group through the bridge's `POST /v3/create_group/group` after Karchi
  confirms; whom WhatsApp would not add gets the bridge's invitation in their chat only on a second yes. Check:
  `overenie/whatsapp-skupina/run.sh` (the bridge faked). „Pridať človeka do skupiny…“ (a group's member list, its menu,
  Ctrl+J; Karchi, 2026-12-25; `app/src/main/71-add-to-group.ts`) invites people of that network, on WhatsApp also saved
  contacts and a full number, into a WhatsApp, Messenger or Instagram group whose bridge says it may (`member_actions`),
  after a question, and says who did not get in and why (`features/pridat-cloveka-do-skupiny`). People on WhatsApp are named as Karchi saved
  them in his phone (asus `whatsapp/config.yaml` `displayname_template` starts with `.FullName`, not the guests' one). What tells people of one name apart (Karchi, 2026-12-17) stands
  under each name: the @username, number or address from the bridge's identifiers, and from Weft's own route
  `GET /v3/weft/profile/<id>` who of the people Karchi follows follows them (Instagram, one query a person as an opened
  profile makes: the first five rows by themselves, others once marked; the bridge keeps an answer an hour, asks once in
  1.5 s and 60 times an hour) or the line Messenger's search gave with the name (nothing asked). Patches
  `server/bridges/instagram-weft-profile.patch` (asus build/meta-ig-profile, branch `weft-ig-profile` on
  `weft-ig-open-thread`) and `messenger-weft-profile.patch` (asus build/meta-fb-profile, branch `weft-fb-profile` on
  `weft-calls`). Instagram's DM picker lists only people the login may write to, a few for a common name, so its
search_users also asks instagram.com's search box (`PolarisSearchBoxRefetchableQuery`; patch
`server/bridges/instagram-weft-search.patch`, asus build/meta-ig-search, branch `weft-ig-search` on `weft-ig-profile`):
a person it adds is looked up in the picker by exact username for the messaging id, and whom the picker does not know
even then Instagram lets nobody outside their circle write to (their profile's `remove_message_entrypoint`); Weft shows
them under „Instagram: napísať sa im nedá“ with their profile, from the bridge's `GET /v3/weft/search/closed` (Karchi,
2026-12-18: a public account he looked for was „nobody found“). Check: `features/ludia-mimo-kontaktov`. Following on Instagram and friend requests on Facebook have
  no bridge API (a ban risk): the profile link (a typed @username, a person found on either) opens the page in the
  system's browser, or with Settings → Prístupnosť → „Odkazy a profily“ „Vo Wefte“ (the default; per device, desktop app only) in the
  shell's follow window (`FOLLOW_NETS` in `desktop/main.js`): only the name and the follow / add-friend button, the
  rest hidden and unclickable, locked to the profile, out through asus and with the call window's login like a call
  window. Discord friends stay in Discord. Checks: `overenie/sledovat/` (`run.sh` the app, `selftest.sh` the window
  against stand-ins).
- Links this computer blocks (Karchi, 2026-12-14: „linky čo mi kamoši pošlú vedieť otvoriť … aj napriek všetkým
  blokátorom“): in the desktop app every link Weft opens goes through `openOutside` in `desktop/main.js`. When the
  system's browser would refuse it (a name `/etc/hosts` sends to loopback or 0.0.0.0, or Chromium's managed policy
  `URLBlocklist` without an `URLAllowlist` over it, read again at each click) it opens in the
  shell's link window out through asus like a call window (Instagram's and Facebook's with the call window's login,
  others in `call-link`), else in the browser as before. A shared video or post shows alone there (`LINK_FOCUS`;
  Karchi, 2026-12-14: „nič okrem videa vidno a nikde inde som nemohol kliknúť“): YouTube's player over the whole window
  without its title, logo, cards and suggestions (a short or live as an ordinary video), Instagram's and Facebook's
  video over the window with the browser's controls, else the picture with its carousel arrows, X's post without its
  buttons; the rest is hidden and takes no click, wheel or key, the network's dialogs (cookies, signing in) stay, and a
  page without one is shown whole with a note (check `features/odkaz-len-video`). YouTube goes straight, from its hour (see Feed). The window keeps to that link: its own load may redirect
  (t.co, youtu.be), and signing in and Google's cookie choice pass; a click elsewhere goes to the browser when that does
  not block it, and nowhere when it does. Settings → Prístupnosť → „Odkazy a profily“ → „V prehliadači“ (localStorage
  `ep_browser`, the same choice as the follow window's) turns it off. Not in the Tauri shell yet. Check: `SPRAVY_SELFTEST=link` (`desktop/selftest-link.js`;
  its header names `link-notunnel`, `link-real` on x270's own files and `link-live`, the real sites through asus).
- Karchi's typing goes out like Beeper's (`typingNote` in app.js, Settings → Správy → Písanie, account data
  `sk.karchi.typing`): Messenger, Instagram, WhatsApp and Discord show „píše…“ (the Discord appservice needs
  `receive_ephemeral: true` for it). A 15 s pause ends it. Once the network took it, his side of the chat shows what they see: his
  own bubble as a pill with hopping pixel dots (Weft's only running motion), centred under the chat's last message, whose
  card under the mouse says „Na Instagrame vidno, že píšeš“ (a refusal is said in words there). Whoever types to him hangs
  at the left under the last message as a pendant of faces and still dots, held 3 s past a stop so it never flickers;
  the mouse on it names each in full with „píše 12 s“ (`typingPend` in app.js, Karchi, 2026-12-13: no status line, it
  was unusable; both hang in the list's bottom padding from a mark of no height, so nothing moves a message; check
  `features/pise-privesok`). `server/typing/` (in weft-api,
  127.0.0.1:29334 behind Caddy's `/_typing/`) follows the bridgev2 bridges' journal for „Sent typing event“; legacy
  Discord logs no success, so it shows nothing. Checks: `overenie/typing-out/run.sh`, `server/typing/typing.test.ts`.
- How far Karchi's message got (`sendState`/`sendMark` in app.js), left of the time in each of his bubbles (12 px). One set of marks for
  every network, and nothing new is invented (Karchi, 2026-12-18: „musí byť zjednotené a nič nové sa nebude vymýšľať“): a
  new network or bridge fits onto these five and the faces; the bubble never shows it (no grey, no colour), no view draws
  a mark of its own, and changing the set needs his yes. `tools/ui-check.ts` (in `bun run check`, so CI on every push and
  pull request) refuses anything else: it fingerprints
  the code of the marks, allows its parts only where they are used today and freezes a message's element and bubble. The marks: paper plane = on its way
  to Weft's server, plane in a circle = on it but the network has not taken it, ✓ = the network took it, ✓ in a circle
  = delivered to the person's device, ✓? = the network took it and never tells more (Discord, Teams, EduPage, Co-Founder
  Matching, the phone's chats: not in `TELLS_MORE`; Karchi, 2026-12-17), then the face of whoever read up to it (Messenger-like: only at the newest message
  each person read; its title says when; a person's reaction counts as reading the message it is on, as
  people who turned read receipts off send none); the mark's title says it in words (`sendWords`). Until the network took it only the mark says so (Karchi, 2026-12-17: „šedé … nikde inde to nemajú“). Only what something says: the bridges' `com.beeper.message_send_status`
  from the room's own bridge bot, in a Discord DM from the other person's ghost, as whom the legacy bridge speaks there (mautrix `message_status_events: true` on asus since 2026-11-27, also the guests'
  bridges; Teams, Matrix and EduPage send SUCCESS themselves), `delivered_to_users` only from WhatsApp and Messenger's
  encrypted chats and only one-to-one, read receipts. Weft's messages from before `SEND_STATUS_SINCE` have no mark.
  Checks: `features/stav-spravy-neznamy`, `overenie/stav-spravy/ui.cjs` (and `merged.cjs`, a merged chat), `overenie/videli/faces.cjs` (reactions), `tests/edupage/go_ui.ts`,
  `tests/matrix/go_ui.ts`, `overenie/microsoft/check.py`.
- What Karchi reads on a network itself (its own app, the web) is read in Weft too (2026-12-24): his bridge puts his own
  receipt (double puppet) on the message the network reports, never past it. Live: Messenger, Instagram, WhatsApp, Discord
  (`MESSAGE_ACK`), X, Telegram, Matrix and Priamo (`m.read.private` too); Teams from the chat list the bridge reads
  anyway (`viewpoint.lastMessageReadDateTime`). After an outage: Discord's READY, Messenger's thread rows, Instagram's
  mailbox, WhatsApp's queue. Patches `server/bridges/discord-weft-seen.patch`, `messenger-weft-seen.patch` (asus build/meta-fb-seen, branch
  `weft-fb-seen` on `weft-fb-profile`), `instagram-weft-seen.patch` (build/meta-ig-seen, `weft-ig-seen` on
  `weft-ig-search`). EduPage says it only of an important message he confirmed (account data `sk.karchi.edupage.read`,
  written by the bridge). Tuwunel starts a room's count over at any newer receipt, also with messages after it, so
  `roomUnread` counts those itself. Checks: `features/precitane-na-platforme`, `TUWUNEL=… bun
  tests/receipts/tuwunel-check.ts`, the bridges' own tests.
- Mentions (like Beeper): „@“ in a Messenger, Instagram, WhatsApp or Discord chat lists its people; a picked or fully
  typed „@Name“ goes out as a Matrix mention (`formatted_body` matrix.to link + `m.mentions`), which the mautrix
  bridges turn into the network's own. A picked name stays that person (two of the same name, text typed after it,
  a reload: picks are kept with the draft in localStorage `ep_picks:<user>`). Drafts, replies, edits, send-later and
  the merged chat's network switch keep it; incoming mentions show as pills (`mentionsIn`, `textMessage`, `readMentions` in app.js). The list shows each Messenger and
  Instagram person's @username and a name for ghosts Meta never named (archive `GET /_archive/rooms/{room}/people`: the
  bridge's database, else the export's sender at the same millisecond), never an internal id. Checks:
  `overenie/mentions/run.sh`, `overenie/mentions-ui/` (`run.sh` before/after screenshots, `people_test.py`, `picks.cjs`).
- A shared Instagram post or reel comes as its picture until Weft asks the bridge for it once in sight
  (`resolve_media`); a post with several photos or videos then lists them all in `com.beeper.meta.carousel`
  (`server/bridges/instagram-carousel.patch`, asus build/meta branch `weft-ig-carousel` on `weft-archive-ig`). The bubble
  shows each small under the large one and the viewer pages through them; the bridge's fill-in edit never waits for a
  reading window. Posts resolved before 2026-11-20 keep one photo. Check: `overenie/ig-carousel/ui.cjs`.
  The bridge syncs only the first page of Instagram's inbox, so an old chat of the export may have no live room. It
  has the message box of any chat, never a search for its person (Karchi, 2026-12-14: „ak som už dal import … aby som
  tomu človeku mohol napísať“): Enter takes the text, opens that very thread by the id its export folder ends with
  (`POST /v3/create_dm/thread:<id>`, `server/bridges/instagram-open-thread.patch`, asus build/meta-carousel branch
  `weft-ig-open-thread`; a WhatsApp history chat by its number), waits until the live chat came by sync, moves the old
  history and what was typed meanwhile into it and sends exactly that text there; the live chat's own draft is never
  sent with it (`directCompose`, `openDirect`). Only when the bridge cannot open it does a note under the box give
  the reason and „Hľadať podľa mena“ (the old search, `reachArchived`). Check: `features/stary-chat-rovno-pisat`.
  A shared reel or story is its video alone, without the page's card or address; Preposlať (the hover bar, a right
  click on it, the viewer) shows the address without Instagram's tracking parameters and puts it into a picked chat's
  message box, unsent; „Kopírovať odkaz“ copies it. Check: `overenie/reels/ui.cjs`.
- A group for someone without an account on its network („Pridať niekoho bez účtu…“ in a group's chat menu and Ctrl+J;
  Karchi, 2026-12-17; his account only): `app/src/main/58-mirror.ts` makes a group of Karchi and them where they
  do have one, with the same name and picture (WhatsApp, and Messenger or Instagram from two people on; elsewhere the
  one-to-one chat), and `server/mirror/` (in weft-api, no port, state in asus `~/matrix-spike/mirror/`) copies every
  message there as Karchi's, each starting with its author's name; text without a name is Karchi's own to them alone.
  With „Môže písať do skupiny“ (off until he turns it on) what they write goes into the group through him, „Marek: …“ (their
  answer to his own words only after a 👍; in a one-to-one chat only an answer to a copy or a text starting with #).
  Replies, photos, edits, deletions and reactions (under the words they are on, by an edit while the network allows one,
  as nobody's phone rings for it; under a file as a line) come too, each once, in order, also after an outage; nothing
  while it is paused, and nothing from before the copy unless Karchi turns on „Poslať celú históriu“ (Karchi, 2026-12-17; in
  the form or later in the copy's settings): `past.ts` gathers the group once from the homeserver and the archive's stored
  messages (no bridge is asked) and sends it oldest first, a day's messages together under its date, each with its time
  and author in the text, as no network takes an older time, photos by themselves; slowly (a message each 6 s, 600 a
  day), behind whatever is new, from where it stopped after a restart. Turning writing off also drops what of theirs still waited. All it says to people is `app/src/mirror-text.ts` (always Slovak). Account data
  `sk.karchi.mirror` (the copies, written by Weft only) and `sk.karchi.mirror.state` (counts, what failed or waits, by
  the service only; without it Weft does not offer the feature). Its messages carry `sk.karchi.mirror` in their
  content, so they never count as Karchi's own: no read mark, no jump in the inbox, no end of „Na chvíľu“
  (`mirrorMark`), and outside a reading window they wait like other people's (`mirrorWords` in `isHeld`).
  The line under the group's name („Posiela sa na WhatsApp: …“, `mirrorHint`) says where it goes and opens the copy's
  settings. A Messenger or Instagram group without a picture of its own has none from the network (Instagram sends it
  empty and draws two members' faces), so Weft draws the same: the first two members with a picture (`groupFaces`,
  `roomPic` in `22-view.ts`), and its copy gets those two as one picture (`pictureFor`; „Dať fotku“ in the settings of a copy without one).
  With „Ukázať skupine, pokiaľ čítajú“ (`seen`, off until he turns it on; Karchi, 2026-12-17) `server/mirror/eye.ts` keeps
  Karchi's reaction 👁️ on the newest message of the group they read (their receipts in the copy, or whatever they write
  or react there), moved at most once in 15 s. More such people have a sign each and one message in the group says whose is
  whose; they pick another by „/znak 🦊“ in the copy (never forwarded; one the group often reacts with is taken with a
  better one offered). Networks that keep one reaction a person share 👀 where several stand on one message, and his own
  reaction is never replaced. Check: `features/skupina-oko-precitane`.
  The other way (Karchi, 2026-12-17): with „Smie vidieť, kto číta“ (`readers`, off until he turns it on; the group is told
  once) `server/mirror/readers.ts` follows the group's receipts and what each member writes or reacts to (tables `rd_*`,
  `sent.ts`/`sender`), and the person asks in the copy, never forwarded: „/videli“ (as an answer to a message, else the
  newest; their own messages too) answers who read it, who not yet and whose reading does not show; „/nastavenia“ says how
  it is set and on WhatsApp adds a poll (MSC3381, its votes come back through the bridge), „/reakcie zap|vyp“ and
  „/znak Jana 🦊“. With reactions on, Karchi's one reaction on each of the newest 10 copies says it: a member's sign when one
  read it, 2️⃣ 3️⃣ … for more, ✅ for all whose reading shows; at most once a minute, never on their own messages, never over
  Karchi's own reaction. Check: `features/skupina-kto-cital`.
  Check: `features/skupina-hlavicky`. Never try it on real people: checks `bun test server/mirror`, `TUWUNEL=… bun
  server/mirror/tuwunel-check.ts` (parts live, history, down, eye, readers), `features/skupina-pre-cloveka-bez-uctu` (the pretend server runs the real service).
- Copying (Karchi, 2026-12-06: „každá message alebo fotka alebo hocičo“): every message's ⋯ and right click offer
  „Kopírovať“ (text as it reads, a poll with its answers, text marked in it), and Ctrl+C on a picked message or in the
  viewer does the same; a photo goes to the clipboard as PNG, another file (video, voice, document) only in the desktop
  shell, which writes it to its profile's `clipboard/` folder and offers it as copied files (`copy-file` in
  `desktop/main.js`; check `SPRAVY_SELFTEST=copy`, `desktop/selftest-copy.js`, under Xvfb with xclip). The open chat says
  „Skopírované“ centred under its last message (`typingPend`). An older message from the archive (a mail too) has ⋯ and the menu for copying only,
  never Upraviť or Odstrániť; an EduPage thread copies a notice or reply by its right click, and Ctrl+C its first message.
- Deleting a message: „Odstrániť pre všetkých“ as long as the network lets him (WhatsApp 2 days), and on WhatsApp and X
  „Odstrániť u mňa“ for any message, own or theirs, however old (Karchi, 2026-12-25): WhatsApp through the bridge's
  `POST /v3/weft/delete-for-me/<room>/<event>` (`server/bridges/whatsapp-weft-delete.patch`, on top of
  `whatsapp-weft-profile.patch`), never by a redaction of his, which would delete for everyone. Check:
  `features/whatsapp-odstranit-u-mna`.
- Forwarding any other message („Preposlať“: the bar over a message, its ⋯ menu, Ctrl+J for the newest) sends a copy
  into a picked chat as Karchi's own new message: text without the quote it answers or mentions, a file or voice
  message as the same upload; a note over the message box says whether it went. The picker, like „Keď odpíše…“, stands
  over the open chat, not the inbox. Check: `overenie/forward/run.sh`.
  An e-mail address typed there instead of a name (a shared post's too) offers his mail accounts: the picked one opens a
  new mail with the text or file in it, unsent. Which account a new mail goes from by itself is one rule
  (`app/src/mail-account.ts`; Karchi, 2026-12-29): the one he last wrote to that address from (account data
  `sk.karchi.mail.from`, written when Weft's form sent), else the account of the address's own domain, else the first; the
  form's „Od“ follows the address until he picks one himself, and `weft mail` without `--from` takes the same. Checks:
  `bun test tests/mail`, `features/preposlat-na-mail`.
- `server/feed/` serves explicit daily reading on asus (in weft-api, its data in asus `~/matrix-spike/feed/data/`,
  localhost 29328 behind `/_feed/`; `core.ts` what it makes of RSS, Atom, X and Instagram, `xml.ts` reads XML the way
  Python did, through the same system libexpat over `bun:ffi`, `index.ts` windows, sources, Instagram and HTTP). Calendar occupies the unused message area and fits the full week/day without scrolling. Inbox, an open
  conversation and calendar share one workspace, without Calendar/Messages tabs. Feed opens through its
  bottom button or Ctrl+Shift+F without closing the conversation or discarding its draft.
  Feed and held messages share reading windows (`feed/data/window.json`, mirrored to account data
  `sk.karchi.window`): Karchi sets 1–8 a day himself in Settings → Správy (3 by default), each
  of 5–30 minutes (`feed/data/policy.json`, `POST /_feed/policy`); new ones come at midnight. With „Feed otvorí aj nové
  správy“ off (`sk.karchi.batches` `feedMessages: false`) Feed opens a window of its own (`feedOnly`, `msgEnd` the end
  of the last window that showed messages) and messages keep waiting; the eye (with its word „Ukázať“) during it
  lets them into the same window, no new one counted. The feed server keeps the count. Feed's button,
  the eye, the chat's bar and the palette open the next one through `POST /_feed/window`. Opening again, reloads,
  other devices and restarts get the running one with the same end. Leaving Feed keeps it; „Skončiť okno“ ends it
  (`/window/close`, also offline) and it still counts. Messages that came before its end stay shown. „V časoch“
  batch times open their own windows of the same length. Every change of count, length, mode („Keď chcem“/„V
  časoch“), times or letting EduPage through applies from tomorrow (policy `next`, batches `pending`; new times
  count from that midnight, `timesFrom`), so changing a setting never shows anything early. Holding more starts at once.
  There is no „Hneď“ mode any more (Karchi, 16. 11.): a stored `live` turns into „Keď chcem“ on
  the next sync. Collection only happens inside Feed,
  except the once-a-day reading for „Výber“ while its switch is on (below).
  „Práca“ never waits (Karchi, 2026-11-29: people, groups and whole accounts): a person (chat menu → „Práca: ukázať
  hneď“; their messages show at once, in groups too), a group (the same item in its menu; everything in it) or a whole
  account (Settings → Účty → the network → „Práca: celý účet“; every chat of that network, a Priamo chat is Matrix's);
  a Gmail or Outlook address (Settings → Účty → Gmail/Outlook → „Práca: do inboxu“): each thread that gets a mail after
  it was marked comes into the inbox unread until opened (`workMailNew`, read kept as inbox state `seen`; Weft then
  asks the archive with its sync, at most every 20 s, so within a minute; Gmail itself is read every 5 minutes); like a chat, a thread whose
  newest mail is Karchi's own reply is read. Ctrl+E archives it, Ctrl+Shift+U marks it unread. Listed in Settings → Správy. Account data
  `sk.karchi.work`, `{ [user id | room id | net:<app> | mail:<address>]: { name, since?, until? } }` (`roomCut` takes a
  room's and its network's); unmarking keeps `until`, so what was seen stays seen. Check: `overenie/work-people/run.sh`.
  Work chats stay among the inbox's rows (Karchi, 2026-12-13: „keď príde správa tak príde do main threadu“). „Na
  chvíľu“ (chat menu → „Ukázať na chvíľu…“, the held bar's „Tento chat na chvíľu…“, Ctrl+J; not on a work chat): a
  person or group shows at once until a time („Kým odpíšem“: until Karchi's next message there from any device, at
  most 1 h, `reply: true`, ended by `endTempOnReply` after each sync; 5/10/15/30 min, 1 h, own time; Karchi,
  2026-12-14), as a work entry `{ temp: true, until }`, listed in the section „Na chvíľu“ at the bottom of the side list
  (empty, it says how to add one) except while it has an unread message: then it is an inbox row; „Skončiť teraz“
  ends it. Check: `features/na-chvilu-kym-odpisem`.
  Nothing else comes out of a reading window (Karchi, 2026-12-13: „nemôže sa len tak žiadna konverzácia ukázať mimo
  okna“): the answer in a chat Karchi just wrote to waits too (the exception of 2026-11-27 is gone; `talkOf` only counts
  unread). Check: `features/okno-bez-vynimiek`.
  Checks: `overenie/reading-window/run.sh`.
  Sources are RSS/Atom, YouTube channels (a channel, @handle or video address is stored as the channel's feed) and X
  profiles (`x.com/<name>`, read without a login through FxTwitter's public API `api.fxtwitter.com/2/profile/<name>/statuses`).
  Refresh reads them at most every 10 minutes and Instagram once a day; „Obnovené“ is the last successful read and
  expired stories are never shown. Everything is read at once and shown in two steps (Karchi, 2026-12-15: „trvá dlho“):
  `POST /_feed/refresh {first: true}` answers once RSS, YouTube's channels and its bell are in, after 2.5 s at most with
  what came, and while the doc says `busy` Weft waits on `{rest: true}` for X and Instagram, which join by themselves
  (the button says „Dočítavam…“; check `features/feed-rychle-obnovenie`). Checks: `server/feed/feed.test.ts` (offline, fakes every source), `tests/hostia/feed.ts`.
  YouTube's notifications (Karchi, 2026-12-15: an unlisted stream his bell showed was missing, as no channel's RSS lists
  one) come in with the sources. Google refuses an embedded login window and a browser a program drives, so Zdroje a
  filtre → YouTube → Pripojiť has the desktop shell open the computer's own Chromium-family browser (Helium, Chromium,
  Chrome, Edge) with a fresh profile and nothing attached (`desktop/google-signin.js`, IPC `google-signin`; check
  `bun desktop/tests/google-signin.ts`); once Karchi signed in and closed that window, the same profile opens headless,
  its Google cookies are read and the profile is deleted. `POST /_feed/youtube/connect {google}` turns them into
  YouTube's own through YouTube's sign-in redirects (ServiceLogin → accounts.youtube.com/SetSID), the only ones kept
  (`feed/data/youtube-session.json`, mode 600, checked signed in before it is kept). Not in the Tauri shell yet. Each
  refresh asks YouTube's start page for the web client's version, then the bell as YouTube's web opens it, a
  `youtubei/v1/browse` of `FEnotifications_inbox` (since 2026-12 `notification/get_notification_menu` answers only the
  comments' inbox), signed with SAPISIDHASH. Its videos and streams (`ytn:<video id>`, `notice`, `live` for a stream or premiere, drawn
  „stream · z notifikácie“) join the tile of the source whose channel name matches (`channelKey`), else a tile of the
  channel's name (`source: 'youtube'`); a video the channel's RSS has never comes twice, one gone from the bell stays a
  week, and a failed read keeps what was read with the error. Odpojiť deletes the session and those items. Check:
  `features/feed-youtube-notifikacie`.
  YouTube in Feed (Karchi, 2026-12-24: „aby som mohol v Weft feede priamo v tej aplikácii“) plays in the reader of the
  desktop app, as YouTube's embedded player alone (`youtubePlayer` in feed.ts; the shell hides its title, logo and suggestions
  by `FOCUS_HIDE`). It spends the one hour of YouTube a day that KarchiOS counts and enforces
  (`/usr/lib/karchi/youtube`, socket `/run/karchi-youtube/socket`; `desktop/youtube.js`): Enter starts it, „Zastaviť čas“ pauses it,
  no answer from it is closed. A YouTube video from a message opens in the link window out of the same hour (`openYoutube`: it asks
  first when the hour does not run), never through asus, which would be the way around it and refuses its videos. Checks:
  `features/feed-youtube-hodina`, `SPRAVY_SELFTEST=link`.
  Feed is one grid of square tiles, newest first, filtered by Všetko/X/YouTube/Instagram/Novinky and then Karchi's own topics, a source's `category`
  set in Zdroje a filtre (preset „Open-source platby“; an item stays in its network's tab too) (keys 1–9, kept per
  user), each with its network's logo, one tile a profile (an Instagram account, an X profile, a YouTube channel; its
  newest post, „12 príspevkov“ on its last line; Karchi, 2026-12-06), an article of Novinky its own; Enter opens it
  whole in a reader (its posts 1 / N, ←/→ on to the next profile, Esc back; check `overenie/feed-profily/run.sh`). X posts are drawn
  from FxTwitter's data in a reading font (text, repost, quoted post, photos, video posters, counts), not embedded or
  screenshotted; pictures load once in sight through `/_feed/media`. Instagram's tab stays with „!“ and a sign-in row
  when its session is gone. Check: `overenie/feed-layout/run.sh` (on asus).
  Instagram feed uses its own session (`feed/data/instagram-session.json`, mode 600); it never reads
  the message bridge's credentials. Connect/disconnect in Feed → Zdroje a filtre using the desktop login
  window. Connecting clears the previous IG cache and today's collection limit, not the reading window; disconnecting clears
  IG content and media while retaining RSS. Only an explicit feed refresh, or the day's „Výber“, collects a bounded batch, one a day for both. Reconnect messages through Settings → Accounts →
  Instagram → Znova prihlásiť, retaining the existing login_id. Colours match Kalendarix 2 category/accent rules (`app/src/kalendarix-colors.ts`); legacy school calendars
  default to automatic subject accents unless explicitly disabled. Checks: `overenie/shared-workspace/run.sh`.
- `server/cli/weft.ts` is `weft`, Weft for agents (TypeScript on Bun since 2026-12-01; `args.ts` reads the command
  line as argparse did, `zoned.ts` keeps Europe/Bratislava times): chats, read, search, draft, send (with files;
  EduPage `--to` a teacher or `--reply`; `wa:+420…` a WhatsApp number without a chat), Gmail mail, calendar. `tools/deploy-api` copies it with weft-api and writes
  asus `~/matrix-spike/cli/weft`, the launcher every machine runs through karchi-skills `weft/` (over `ssh asus`); its
  own device „Weft: agenti“, token in `~/matrix-spike/cli/token`. Drafts go to account data `sk.karchi.drafts`; Weft puts
  each on top of the chat's stash once (only `weft` prunes that list), with the agent's
  name (`--by`, `WEFT_BY`, an MCP client's own). `weft waiting` lists who waits for his answer
  (`waiting.ts`: the last word in a one-to-one chat, a mention or an answer to him in a group, until he writes or reacts;
  bots, mail, school and connectors left out; `kind` only says what the words look like). A room prints as its first 8
  letters and is read alone from its state (~0.1 s; the whole list takes a /sync, 2–4 s), a live message's file is `weft file
  '$event'`, names of the last list are kept 10 minutes in `names.json` beside the token for reading only. `weft mcp`
  (`mcp.ts`) is waiting, chats, read, search and draft as an MCP server on stdio, for clients without a shell: each tool is
  one command line of a table, none sends. Checks: `server/cli/weft.test.ts`, `agent.test.ts` (what agents got wrong, and
  that MCP writes only drafts),
  `overenie/weft-cli/sends.sh`, `mail-drafts.sh`, `wrapper.sh`, `writes.ts` (on asus: a copy of the calendar, test
  account-data keys, sends intercepted).
- `weft selfinbox` (`server/cli/selfinbox.ts`; Karchi, 2026-12-30) makes ready what he sent to his own chat since the last
  run: every conversation of it (the one a bridge calls his own and what is merged with it; one where somebody else wrote is
  left out), each link opened (yt-dlp without a login, Instagram 5 s apart and not after three refusals; X through FxTwitter),
  every picture of a post and a video's frames read by tesseract here, speech written down on dell and e540
  (`WEFT_SPEECH_HOSTS`, faster-whisper in their `~/.local/share/weft-prepis`, set up by itself), as asus overheated. One
  JSON line an item in asus `~/matrix-spike/selfinbox/polozky.jsonl`, which is also its memory; a failed one says why and is
  tried again by a later run (5 times). Voice messages, his own videos and texts that greet somebody are listed as `skipped`
  and never read, as they may be for others. Check: `bun test server/cli/selfinbox.test.ts`.
- Under each thing of his own chat stands what his AI says to it (Karchi, 2026-12-30: whether it is worth it, by itself, after
  each one): at most three sentences with a verdict and who wrote them, or why there is none (`app/src/main/74-advice.ts`,
  never a message, nothing goes to a network). `weft selfinbox --watch` (unit `matrix-spike-selfinbox`) looks every 15 s,
  makes one thing at a time ready and asks Claude Opus once (`server/cli/advice.ts`: `claude -p` through the proxy without any tool, 40 a
  day). It is told what is known of him: his notes, skills, repos, tests and what the computers themselves answer
  (`~/matrix-spike/selfinbox/kontext/`, every 6 h); what he lacks only where that says so. Voice messages and what is private
  (rules, then the calendar judge's model here; no answer of it means no) never go out and stay silent. A thing to buy is
  also written to `~/.t3/projects/nakupy/zoznam.md`. Answers: `~/matrix-spike/selfinbox/odpovede.jsonl`, given to Weft
  by `GET /_things/advice` (owner only) once account data `sk.karchi.advice` says there is a newer one; those of 2026
  came from a finished list (`--list`). Each has a kind (Nauč sa, Pozri, Kúp, Myšlienka) and, for a public post, whether it is
  true (`server/cli/truth.ts`, below; 15 checks a day), found out before the answer is written; those of 2026 got only a kind
  (`weft selfinbox --kinds`). Checks: `bun test server/cli/advice.test.ts`, `features/odpoved-ai-v-mojom-chate`.
- „Výber“ (Labs „AI prejde feed za mňa“, off until he turns it on, owner only; Karchi, 2026-12-30: „nechcem pozerať te tipy,
  ktoré mi ukazuje Instagram … keď to bude on robiť za mňa“): once a day his AI goes through the feed instead of him and
  leaves at most five things in Feed's first tab, only inside a reading window like the rest of Feed; the other tabs stay by
  time. `weft pick --due` (`server/cli/pick.ts`, `matrix-spike-pick.timer`, every 20 minutes from six, a no-op while the
  switch is off or the day is done) has the feed service collect (`POST /_feed/pick/collect`: with the switch on this is the
  one reading of the sources outside Feed), a cheap model score everything new by his taste, the best 14 opened, a strong model
  choose, and each choice checked. Sources, each with a switch: whom he follows on Instagram and X, his YouTube channels, RSS,
  and what YouTube's start page and Instagram's home recommend. Instagram's home is read in the same one batch a day as
  Feed's (`home` in `server/feed/index.ts`), read only, nothing scrolled, liked or followed; a refusal ends the day's
  Instagram. Posts of private accounts and stories never go to the AI. The taste is made weekly from the links he sent himself
  (nothing private, no voice message) and from „Toto áno / Toto nie“. State in `feed/data/pick/` (`server/feed/pick.ts`);
  `weft pick --show --all` says what was chosen, dropped and why, and what the run cost by the price list.
  Whether it is true (`server/cli/truth.ts`): the model that reads a post has no tools and takes out one claim; the one that
  searches the web (Anthropic's own search and fetch, no login, no shell) gets only that claim, its author and date, never the post nor a
  word about Karchi; „overené“ and „fake“ stand only with a page it really opened, not the post's own site, whose quoted
  sentence our code finds in it and a second model agrees with; else „neoverené“; an idea is „názor“. Checks: `bun test
  server/feed server/cli`, `features/vyber-z-feedu`.
- Stash and snooze („Odložiť“, like T3 Code's snooze; Karchi, 2026-12-13): Ctrl+L (or the chat menu's „Odložiť…“)
  snoozes a chat, Ctrl+S with something in the box snoozes it with that draft (`app/src/stash.ts`, account data
  `sk.karchi.stash`, the same in every window and device). Both open one list (`app/src/main/53-sidebar.ts`): his T3
  presets 1–8 (Settings → Správy → Odložiť, up to 8, „after N minutes“ or „day + time“, copied from x270's T3), then
  „Vlastný čas“, last 0 „Natrvalo“; Ctrl+S again picks the marked row. The chat leaves the inbox for the section
  „Odložené“ at the bottom of the side list, under „Na chvíľu“, like T3's Working / Snoozed (each a row with its count
  and ›, closed by default, open per device in localStorage `ep_side_open`; `sideFoot`), which says when each
  comes back, and returns then with the draft chosen (item `remind`, chat state `remind`, for good = 8.64e15). Its
  row then shows what he wanted to write there, all in orange, as does the draft in the chat (`entryBack`; check
  `features/odlozeny-koncept-oranzovo`). Taking,
  sending or deleting the last draft stashed with it brings the chat back at once; so does „Vrátiť do inboxu“. Times
  follow Settings → Správy → Čas: 24 h, 12 h (AM/PM) or the system's (`sk.karchi.snooze`
  `{ presets, timeFormat }`, `app/src/snooze.ts`). In the chat its drafts are quiet rows: a click or Enter puts one in
  the box, × deletes it; the keys stay (Ctrl+Enter send now, E edit, Alt+↑/↓ move, Delete, Ctrl+Z). Ctrl+S in an empty
  box takes the only item, opens the list, or with nothing stashed snoozes the chat. Stashed is snoozed (Karchi,
  2026-12-14): a chat with a draft and no time, an agent's (`weft draft`) too, waits in „Odložené“ marked „koncept“
  until a new message brings it into the inbox, and a drafted new mail is a row there („od agenta“; a click opens the
  mail form, a right click deletes it), never a bar over the inbox. Checks: `features/bocny-panel-odlozene`,
  `features/koncept-od-agenta`, `bun test tests/snooze`.
  A new message that has no chat yet (EduPage, a mail) is a draft like any chat's (Karchi, 2026-12-17: „nefunguje to
  tým istým štýlom ako ostatné drafty“; `app/src/main/60-new-drafts.ts`): each has a key of its own (`edu:new~…`,
  `mail:new~…`, `S.eduNews`, `S.mails`, kept per device in `ep_edu_news`, `ep_mails`), an inbox row „Koncept: …“
  (`Entry` kind `new`, only from `visibleEntries`), Ctrl+S into „Odložené“ (stash rooms `edu:new`, `mail:new`) and its
  row back at that time. A draft begun in an archived, low priority or imported chat is an inbox row too (`e.begun`).
  Check: `features/nova-sprava-je-koncept`.
  Windows write only add/remove operations and apply them again until a sync shows them, so none undoes another; an
  item edited in two windows at once shows both versions. „Poslať“ (Ctrl+Enter) hands the draft to the send-later
  service as `stash-<id>`: it sends with one device and that id as the transaction id, so presses on several devices
  send it once. The window keeps its hand-over (localStorage `ep_stash_send:<user>`) and writes it again while the list
  lacks it (another window may overwrite the list); the draft shows „odosiela sa…“ and leaves only once the list says
  sent (in every window, also when the window that sent it is closed), a refused one stays with a note. The inbox row says „odložené N“. Checks: `overenie/stash/two.cjs` (two browser contexts against the
  fake homeserver `overenie/stash/fakehs.py`), `overenie/stash/send_once.py` (a throwaway Tuwunel).
- Weft has no list of drafts to approve (Karchi, 2026-12-25: „to approve nemala byť vo wefte funkcia ale iba v mojich
  skilloch“): it was built on 2026-12-22 and removed. An agent shows its text in the thread and he approves it there
  (skill `weft`); it comes to „Odložené“ when he says so.
- Old Discord messages (`bun server/archive/main.ts collect discord`, GET only: the guild in `WEFT_DISCORD_GUILD` with DMs, another with `--guild ID --no-dms`, only some of its channels with `--channel ID,ID`; test `server/archive/history.test.ts`) keep
  their attachments as rows without a file; the archive downloads one into `media/discord/` when Weft's file button
  or `weft file ID` asks, after Discord re-signs its expired link (`POST /attachments/refresh-urls`). A server's
  channels are titled „#kanál · Server“. Check: `overenie/discord-files/run.sh`. Collected Discord polls show as
  polls with Discord's counts as collected (archive `poll`, read-only); live ones come from the bridge patch
  `server/bridges/discord-polls.patch` (MSC3381 start with counts in `sk.karchi.discord.poll`, kept current
  by edits, Karchi's vote sent to Discord). `server/bridges/build-discord-weft` builds the running bridge: polls,
  `discord-weft.patch` (friends for Ctrl+N), `discord-weft-profile.patch` and `discord-weft-strangers.patch` (replies to non-friends Karchi allowed: the first message asks „Poslať aj tak?“, Settings → Účty → Discord takes it back; list in `discord/weft-strangers.json`; check `features/discord-cudzim-odpovedat`) and `discord-weft-blocked.patch` (error 40333 is Cloudflare refusing the bridge's TLS fingerprint before Discord sees the request: tried again after 5, 15 and 40 s; when it lasts, take a newer uTLS from upstream, `BASE` in the script; check `features/stav-spravy-neznamy`) and `discord-weft-seen.patch` (below), in that order, with `-tags nocrypto`, into asus
  `~/matrix-spike/bin/mautrix-discord` (the plain 0.7.7 is `mautrix-discord.bak-20261119-polls`). Check: `overenie/discord-ankety/run.sh`. Settings → Účty → Discord (its row
  opens) switches each server on or off himself: on bridges a server the bridge does not have yet (provisioning
  `POST /v1/guilds/<id>`, all channels, no channel history), off only hides it in Weft and `weft`
  (`sk.karchi.discord.servers`; the bridge keeps it). Checks: `overenie/discord-servers/` (`run.sh`, `cli.ts`).
- `server/links/` reads shared links (in weft-api, 127.0.0.1:29329 behind Caddy's `/_links/`; every person of the
  server, each with a cache and limits of their own, so friends never use up Karchi's): one normalized card for IG/YouTube/TikTok/X/web
  from public pages only (no logins), refusing inside addresses and re-checking each redirect, with cache, dedup
  and its own rate limit. Weft asks for a card when it comes into sight (`app/src/links.ts`), `weft read/search` print
  the same lines, `weft link <url>` reads one. A mail's generic links are read only on purpose (click tracking).
  Cards say plainly whether a transcript was read (TikTok subtitles) or only listed (YouTube). Check:
  `server/links/links.test.ts`.
- `server/connect/` is the connector host (TypeScript on Bun; state in asus `~/matrix-spike/connect/`, code from weft-api's
  copy by `tools/deploy-api` since 2026-12-07 (way back at its top), unit `matrix-spike-connect`, 127.0.0.1:29335 behind Caddy's `/_connect/`, appservice `appservices/connect.yaml`, ghosts
  `@cx_*`): chats made from the mails a platform already sends (Vinted: one chat per item; Packeta: one per parcel
  with box, deadline and code), read from `archive.db` read-only, so no platform is ever contacted. Rooms are
  read-only (`isConnector` in app.js, `READ_ONLY` in `weft`), with no bar under them (the platform's page is in the chat
  menu), except a chat whose mails take replies: Co-Founder Matching's person (Karchi, 2026-12-14: „nemôžem mu napísať“)
  has the message box, and the host mails each message as the answer to that person's newest message or match mail, to
  its Reply-To, in its Gmail thread (`server/connect/answer.ts`, room state `sk.karchi.connect.reply`; the Gmail bridge's
  `unsubscribe/headers` gives `reply_to`, with `trash: true` also of a mail moved to Trash, as Nechcem on YC's address does); a later mail's „Past messages“ never posts it twice. Who only invited him has no message box: the invitation's mail has
  no Reply-To and YC sends no mail when he accepts, so the chat says so and accepts („Prijať“, in his signed-in browser) or opens that invitation on the site (room
  state `sk.karchi.connect.invite`, `inviteNote`); their first message brings the box. That person's profile is
  room state `sk.karchi.connect.profile`, shown at the top of the chat, never a message (`55-connector-profile.ts`;
  a connector's `rev` rewords what it posted before). Settings → Účty → „Z mailov“ switches each. „Objednávky“
  (`connectors/orders.ts`) tracks purchases: AliExpress one chat per thing bought (its order and package mails in
  Slovak, the same news once), other shops one per order number with a status in the subject, Gmail only (the
  work Outlook's orders are customers'); a mail it does not know (AliExpress' codes and promos), trouble (not delivered, a dispute) or a pick-up
  code (also only in its text: a PIN, a locker, a pick-up point) stays in the inbox (AliExpress': its chats say Karchi is needed, the mail stays in the mailbox).
  Shipments show their state, not their mails (Karchi, 2026-12-10): each tracking mail (AliExpress order and package,
  the SPS courier by the parcel's number, Packeta, Vinted with its estimate, other shops) folds into the chat's room
  state `sk.karchi.connect.track` (`server/connect/track.ts`: stage, percent, since, due, what is next, why it waits,
  what Karchi must do), shown as a card (`app/src/main/50-shipments.ts`). Settings → Labs picks where (account data
  `sk.karchi.labs` `shipments`; Karchi, 2026-12-11: „nechcem to ako správu ale ako informáciu“): „Vo Feede“ (default)
  keeps them out of the inbox and its ringing and shows the cards on top of Feed, also without a reading window (Feed's
  button says when one needs him); „V Správach“ is the inbox row with the state and the card over the chat's lines.
  Ordinary progress comes as `m.notice` (no unread count); what needs Karchi and, once per stage, „Mešká…“ with where
  it is stuck and why come as news. A change of how mails are read bumps `TRACKS` in host.ts: the tracking connectors
  read their month again (nothing posts twice). Checks: `bun test server/connect`, `bun dry-run.ts` (each chat's state),
  `features/zasielky-stav`. A connector's „mazať maily“ (on for Objednávky, off for the others until Karchi turns it on) moves each
  mail it took to Trash once its news is in the chats, through the bridges' `POST …/trash` (Gmail IMAP MOVE with the
  cleanup's audit, Outlook Graph to Deleted Items; never expunged, archive.db keeps the copy); a mail with a file
  (tickets, invoices) or a picture of its own stays. The host asks as Karchi with its own device „Weft: konektory“ (appservice login through
  the double puppet). A new
  platform is one file in `server/connect/connectors/` plus its icon and `CONNECTORS` line (README there). Karchi's
  Android phone sends SMS (both ways, one chat per number; his own as himself) and the notifications of apps he ticks
  (one chat per app) through `android/` (Weft Telefón, Kotlin, minSdk 26 as Tailscale; `android/build.sh publish` on
  asus puts the APK where Weft offers it): Settings → Účty → Telefón gives a 10-minute code, the phone gets its own
  token (`server/connect/phone.ts`, `/_connect/phone/`) and pins Caddy's CA; „Odpojiť“ ends it. Beta (untested on a
  real phone): with „Posielať z Weftu“ on in the app, what Karchi writes in an SMS chat goes out as an SMS from the
  phone, and in an app's chat it answers one message through its notification's Reply button
  (`server/connect/outbox.ts`: the appservice hears it, the phone waits on `/_connect/phone/outbox` in a foreground
  service, each message goes at most once, what did not go is said under it). SMS codes in the corner window are not
  built yet. Design and the later steps (official APIs):
  `docs/navrhy/2026-11-konektory/`. Discord also has a way its terms allow, beside the bridge that uses Karchi's account
  (2026-12-22): his own bot (`server/connect/discord.ts`, Settings → Účty → Discord bot takes its token; network
  `discordbot`), for direct messages to the bot, mentions, and any message sent from Discord's menu Apps → „Send to my
  agent“. What he writes in such a chat goes out as the bot, and Weft says so; one sent from another chat gets
  „Kopírovať a otvoriť Discord“ instead (`app/src/main/63-discord-bot.ts`). Check: `features/discord-bot`. Checks: `bun run check` (repo root), `bun dry-run.ts`, `TUWUNEL=~/matrix-spike/bin/tuwunel bun
  tuwunel-check.ts` (the way back against a throwaway Tuwunel), `overenie/telefon/run.sh`.
- iPhone (Karchi, 2027-01-02; `docs/telefon.md`): Weft is added to the home screen from `tailscale serve`'s port 8453 on
  asus, whose certificate iOS trusts (8443's own CA it does not), and signs in by itself: `server/phonelogin/` (in
  weft-api, 127.0.0.1:29342, reached only through `tailscale serve`'s `/_phone`, never through Caddy) gives a one-time
  token to the Tailscale addresses in `PHONE_LOGIN_IPS`. The client's part is `app/src/main/75-on-the-phone.ts` (also the
  height an iOS keyboard leaves, `--app-h`) and `app/manifest.webmanifest`; coming back from another app asks for news at
  once (`05-sync.ts`). Checks: `features/iphone-na-ploche`, `tests/iphone/run.ts` on an iPhone SE simulator
  (`.github/workflows/iphone.yml`).
- `server/sendlater/` is the send-later service (in weft-api; its token and people.json stay in asus
  `~/matrix-spike/sendlater/`): it sends the messages Weft keeps in account data `sk.karchi.sendlater` when due.
  An item with `gap` (ms) goes at most one batch per `gap` per network (`net`), also after an outage. Check:
  `server/sendlater/sendlater.test.ts`.
- `server/priamo/` is Weft Priamo (design `docs/navrhy/2026-11-priamo/`): Matrix between two people's own
  homeservers over Yggdrasil, without a public IP, domain or certificate. Built so far: `tuwunel-priamo.patch` on
  Tuwunel 1.9.4 (`yggdrasil_trust_overlay`: a federation peer at an address in 200::/7 may present any certificate,
  every other address is verified, and federation then never goes through a proxy; `startup_hello`: an empty transaction to every peer after start, so it delivers what it held), built by
  `build-tuwunel-priamo` into asus `~/build/tuwunel-priamo`; `bun priamo.ts render priamo.json <dir>` makes the
  firewall (`priamo.nft`: on the Yggdrasil interface only contacts reach the port, 200::/7 neither leaves nor
  comes in through another interface) and Tuwunel's allowlist from one contact list (a contact's server name is its address as
  Yggdrasil prints it; another spelling is refused). It runs since 2026-11-28, set up by `setup.sh <dir> <unit>`:
  the firewall as the system unit `weft-priamo-firewall` (yggdrasil.service requires it), Yggdrasil from Debian
  dialling out to two public peers only, and tuwunel-priamo on the node's Yggdrasil address and 127.0.0.1:8448 (Weft's
  one service listening outside Tailscale and localhost, behind that firewall). asus `~/matrix-spike/priamo`, unit
  `matrix-spike-priamo`; dell, the first contact, `~/priamo`, unit `weft-priamo` (no Bun there: its files are
  rendered on asus). The server answers plain HTTP too (`dual_protocol`) for the bridge on 127.0.0.1. In Weft it is the
  network „Priamo“: the Matrix bridge's second login, Karchi's account `karchi` there (password in
  `~/matrix-spike/priamo/karchi.pw`), whose invitations the bridge takes (`accept_invites_on` in
  `matrix-go/config.yaml`); a chat whose `m.bridge` receiver is on a 200::/7 server is `priamo` (`isPriamo` in app.js),
  merges like the other networks, and a merged chat writes through it while that account is connected, except on a
  network Karchi picked (kept until the person writes from another one). The bridge's device encrypts it, so both Priamo servers hold ciphertext only. The board
  sends to Priamo contacts too (below). Checks: `bun run check` (repo root), the local lab `overenie/prenos-lab/run.sh
  priamo`, `tests/priamo/ui.ts` (three throwaway Tuwunels and the page), live `overenie/priamo7/check.ts` (dell's
  `overenie` with an encrypting app). Draft MSC: `docs/navrhy/2026-11-priamo/msc.md`.
- Rozoslať (beta, Settings → Správy, account data `sk.karchi.broadcast` `beta`; off shows it nowhere): one message
  to many people in four steps (Komu, Správa, Náhľad, Rozoslané; Ctrl+J or chat menu), each in their own chat with
  their own greeting (`{oslovenie}`, `{meno}`; corrected ones kept in `sk.karchi.people.names`, keys as in
  `sk.karchi.people.look`) and maybe one extra sentence. Saved lists of people, at most 30 people per network a day.
  The confirmation writes send-later items `bc-<broadcast>-<person>-<seq>` with `gap`, 25–70 s apart, so a second
  confirmation sends nothing more; step 4 shows what went, answers (held ones say only that they came) and yes/no/maybe
  (A/N/M correct it). `app/src/broadcast.ts` + the „Rozoslať (beta)“ section of app.js; design
  `docs/navrhy/2026-11-rozoslat/`. Checks: `overenie/rozoslat/run.sh`, `tests/broadcast/`.
- What a network writes about a chat itself (a new photo, a nickname, who came or left, a vote, „Reacted … to your
  message“) is never among its messages (Karchi, 2026-12-29: „dávať do infa a nie ako message“): it stands under „Zmeny v
  chate“ in the group's members list, the open chat's menu and a person's profile (`app/src/main/73-chat-changes.ts`).
  Old history is told by its words (`app/src/chat-note.ts`, also in the archive's chat list and both searches) or by the
  bridge's `admin` mark (archive.db `chat_notes`); calls stay in the chat. Checks: `bun test tests/chat-note`,
  `features/oznamy-v-infe`.
- Voice messages play from the keyboard too: Space or K on the player, ← → 5 s, Ctrl+S downloads, and Ctrl+Shift+Space
  anywhere plays or pauses the one in hand (else the open chat's first unheard; heard ones are kept per device in
  localStorage `ep_voice_heard`). The one in hand keeps playing in other chats under a bar above the inbox (pause,
  speed, download, ×) and in the system's media controls (`navigator.mediaSession`). Check: `overenie/hlasovky/run.sh`.
- The viewer (any photo or video of a chat, also from Ctrl+P): Ctrl+← → page through the files; on a video ← → move
  5 s, Space plays or pauses, and Space held plays 2× until let go (a „2×“ mark); on a picture ← → page too. A picture
  zooms like T3 Code's (`zoomStage`): a click 2× at the pointer or back to fit, Ctrl+wheel or a pinch around the pointer
  (up to 8×), Enter or Space, + - 0; zoomed, the wheel, a mouse drag and the arrows pan it inside its box, unzoomed the
  wheel pages. Checks: `overenie/prehravac/run.sh`, `features/prehliadac-zoom`.
- GIFs (`/gif`, the GIF button) come from KLIPY with one key for the whole server, asus
  `~/matrix-spike/app/gifs.json` `{"klipy": "<key>"}` (not in git; a test key allows 100 requests an hour; a
  production key, asked for on partner.klipy.com, has no limit and no published price). KLIPY's terms want the browser to call it and load its media
  directly, so there is no proxy or cache. Check: `overenie/gify/run.sh`.

## Deploying app/

Commit app/ first, then run `tools/deploy-app`: it refuses uncommitted client files and a live `build.json` whose
commit HEAD does not contain (another thread deployed meanwhile: pull --rebase), builds the commit with
`tools/build-app.ts` (an immutable, content-addressed release, pinned asset paths, stable root copies for old windows),
publishes the release whole first, moves root files the build no longer has into `~/matrix-spike/backups/app-<id>/`,
then writes `release.json`, `sw.js`, `build.json` (`{ id, commit }`) and switches index.html last. Keep old release
directories for open windows and for the differences. `tools/deploy-app --check` rebuilds the commit in the live
`build.json` from a clean `git archive` and compares the SHA-256 of every served file (OK, or each difference). The
way back is `tools/deploy-app --back <commit>`: an older commit (one the live commit contains) built from its own clean
archive and published like a deploy, so `--check` holds after it. Past the TypeScript client (a commit without
`tools/build-app.ts`), `tools/deploy-app --restore <the first TS release id>` puts back the root as it was before that
release first went live (each deploy keeps it as `backups/app-<id>/root-before-<time>.tgz`) and moves newer files
aside; there is no `build.json` then, so `--check` says so. Checks:
`overenie/calendar-vanish/run.sh` covers old/new release transition, draft protection and offline conversation/calendar.

## Rules that never bend

- Never send anything to real people: no message, reaction, read receipt or invite. Test sending against a
  fake, or intercept every non-GET request (see the test harness below).
- Test logins: `ssh asus 'bun ~/matrix-spike/api/server/homeserver/mint-login-token.ts'` gives an m.login.token;
  always log out at the end. Never print passwords or tokens.
- Karchi logs in to services himself. Never ask him for codes or QR codes; secrets only through
  `request_secret`. Never log in to Meta with a password through a bridge.
- No bans: do not change bridge backfill or rate limits and never start a mass history download without
  Karchi's explicit yes. Beeper Desktop is read-only, at most 1 request per second.
- `~/matrix-spike` has one owner thread at a time. Back up before every write there.
- Listen only on the Tailscale IP or localhost. Kill only PIDs you started. Keep the bridges' MemoryMax.
- Don't disturb the x270 desktop. Screenshots of his chats stay on his machines and get deleted.
- Decisions that need Karchi go at the end of the reply and wait in the thread, not as blocking questions.

## Testing

What Karchi uses is listed in `features/` (one file per feature, each with a browser check against the pretend
server): `tools/browser-slot bun features/run.ts` runs them, `git push` runs the ones your change touches, and a
feature is deleted or weakened only with his `Súhlas-Karchi:` trailer. What every account must do (read, open a
file, write, send a file, reply, react, edit, delete, find a person, add one to a group; Karchi, 2026-12-25) is `features/zaklad-uctov`: every
account in `LINKS` and `APPS` is tried on all of it, the exceptions are listed in its `.md`, a new one needs his yes too,
and a new network fails until it is in the check. How to prove a Weft change the way he will
see it (plan, launch, doctor, drive, evidence): `.claude/skills/verify-weft/SKILL.md`.

Real data through a tunnel, every write faked:

    ssh -N -L 18080:127.0.0.1:8080 asus &   # remember the PID and kill only it
    LOGIN_TOKEN=$(ssh asus 'bun ~/matrix-spike/api/server/homeserver/mint-login-token.ts') \
      NODE_PATH=/tmp/acc-test/node_modules tools/browser-slot node <test>.cjs

Every run that starts a browser goes through `tools/browser-slot` (`overenie/run.sh` does it by itself): one
browser per machine at a time, capped at 1.5 GB (2.5 GB with 12 GB of memory or more), so parallel threads queue instead of freezing a 3.7 GB machine.
Weft is developed on asus in `~/weft` (T3 project „Weft“ on asus), next to the server it serves, not on dell or
e540: their 3.7 GB could not hold several Weft threads with their browsers (dell froze on 2026-11-07 and again
later). Start a verifier (skill `overenie`) only with `tools/verify-on-asus <brief> [verdict]`: it runs as a
memory-capped unit in a copy of the tree, so it cannot hurt the live server. In a T3 thread run it in the
background and wait on the task. On asus `ssh asus` works too, so `tools/deploy-app` and the scripts in
`overenie/` run unchanged there.

For a mouse-driven desktop look, launch with `--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4`.

The release builder (`tools/build-app.ts`) also rewrites absolute static resource paths inside published JS/CSS
(emoji JSON, icons and font; bun's chunks such as the lazy QR code load relative to their module). Its own source
participates in the release hash so changed transformation rules never overwrite an existing immutable release.
Browser checks serve a built client: `bun tools/build-app.ts --flat <dir>` and the check's `STAGE=<dir>` (tests in
`tests/` build their own).
