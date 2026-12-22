# Weft

Weft is a self-hosted Beeper of one's own: every chat and mail (EduPage, Messenger, Instagram, WhatsApp, Discord,
Teams, Outlook, Gmail and Matrix) in one keyboard-first inbox next to a calendar, shown only when you choose to read.

![Weft's inbox with made-up chats from every network beside the week's calendar (from tools/demo)](docs/images/demo-inbox.png)

[weft.dvoriste.xyz](https://weft.dvoriste.xyz) says what it is without GitHub and takes sign-ups for the hosted beta.

## Try it in a minute

You need only Git, [Bun](https://bun.sh) and a browser. Nothing leaves your machine and every person in it is made up:

```sh
git clone https://github.com/Gooder24/weft && cd weft && tools/demo
```

Open the address it prints (http://127.0.0.1:8790/demo). `tools/demo` builds the real client from `app/src/` and serves it next to
a pretend homeserver, bridges, calendar and Feed in one process on 127.0.0.1; what you send stays in its memory and
the people answer with canned lines. Try Ctrl+K (search), Ctrl+N (a new chat; in a browser tab, where Ctrl+N opens a window, Ctrl+Shift+K), Ctrl+Shift+F
(Feed) and Ctrl+, (Settings).

## Install (early)

The installer sets up the homeserver and the app on one machine and updates them from this repository every day.
Chat networks (bridges) are not part of it yet, so for now it gives you an empty Weft with an account.

- **Windows 10 or 11:** download the repository (Code → Download ZIP, or `git clone`), then in its folder in
  PowerShell: `powershell -ExecutionPolicy Bypass -File install.ps1`. It installs WSL with Debian if needed (asks
  for administrator rights, then a restart of Windows; run it again after that), runs the server there and opens
  Weft in the browser on http://localhost:8790.
- **Debian or Ubuntu:** `git clone https://github.com/Gooder24/weft && cd weft && sudo ./install.sh`, then open the
  address it prints last.

The first screen picks the language (Slovenčina or English) and creates the first account. Everything listens on
that machine only. `sudo /opt/weft/src/install.sh --remove` takes it away and keeps the data in `/var/lib/weft`.

Only Linux has been used so far; [Weft on each operating system](docs/platforms.md) lists what each system has
and what still has to be tried there.

## What is different

- **Reading windows.** Messages wait until you open a reading window (1 to 8 a day, 5 to 30 minutes each, set by
  you); people you mark as work always come through. The daily Feed (RSS, YouTube, X, Instagram) shares the windows.
- **Merged chats.** One person's chats on Messenger, Instagram, WhatsApp and Discord become one row and one
  history; clear cases merge by themselves, the rest when you say so, and a pair you split never merges again.
- **Own bridges** next to the mautrix ones: EduPage (messages, notices, homework, grades and tests in the
  calendar), Teams, Outlook, Gmail (with one-time codes in a small window) and Matrix (an account on matrix.org or
  beeper.com with its own encrypted device).
- **`weft` for agents.** A command-line client (`server/cli/weft.ts`) reads, searches, drafts and sends, so an AI
  agent can work with the same inbox under its own device.
- **Import from Beeper.** `server/archive/beeper-import.ts` reads a copy of Beeper Desktop's data folder into
  Weft's archive, without duplicates.
- **A calendar beside the chats**, with repeats, reminders and .ics import and export, the school timetable mirrored
  in, and "Add to calendar" under a message that names a time.

![Feed: square tiles from RSS, YouTube and X, read in a reading window (from tools/demo)](docs/images/demo-feed.png)

## Networks

| Network | How | State |
|---|---|---|
| Messenger, Instagram | mautrix-meta, with small patches in `server/bridges/` | daily use |
| WhatsApp | mautrix-whatsapp, patched for profiles and statuses | daily use |
| Discord | mautrix-discord (legacy), patched for polls and profiles | daily use |
| EduPage | own bridge in Go, [matrix-edupage](https://github.com/Gooder24/matrix-edupage) | daily use |
| Teams | own bridge through Microsoft Graph, `server/microsoft/` | not verified yet: tested only against a fake Microsoft Graph |
| Outlook | own bridge through Microsoft Graph, `server/microsoft/` | not verified yet: tested only against a fake Microsoft Graph |
| Gmail | own bridge over IMAP and SMTP, `server/gmail/` | beta |
| Matrix | own bridge in Go, encrypted between the other homeserver and your Weft server, [matrix-matrix](https://github.com/Gooder24/matrix-matrix) | beta |

## How it is built and checked

Weft is written with AI agents (Claude Code and others), steered and used every day by its one owner. An agent's
own "done" does not count: changes are checked by tests that drive the real client in headless Chromium against
fakes, or against real data with every write intercepted, and then by two independent verifier agents (different
models) that get only the goal and the change and report what they could break. Nothing is ever sent to real
people while testing.

The client is TypeScript in `app/src/` without a framework, bundled by `bun build` (`bun run build`, `tools/build-app.ts`;
`tools/deploy-app` publishes a release and `tools/deploy-app --check` rebuilds what is served and compares it); `desktop/` is the desktop shell (Tauri in Rust on Windows; on Linux still the Electron one in the same folder, until Tauri
runs on CEF there); `server/` holds the
bridges and services that run on the owner's host (a Tuwunel homeserver, systemd user units, Caddy). `install.sh`
installs the homeserver and the app so far; `CLAUDE.md` describes how the owner's full host is laid out.

## Requirements

- To try it: Bun (`tools/demo` builds the client and serves it beside a pretend server, `tests/fixtures/homeserver.ts`).
- To run the checks: Bun and Chrome or Chromium. If it is not in `/usr/bin/chromium`,
  `/usr/bin/chromium-browser`, `/usr/bin/google-chrome` or `/usr/bin/google-chrome-stable`, set `CHROME_PATH`.
- The bridge tests (`tests/edupage/go_ui.ts`, `tests/matrix/go_ui.ts`) need a Tuwunel binary and the bridge's own build.

## Tests

Install the dependencies and run the accessibility checks:

```sh
bun install && bun tests/accessibility/axe.ts && bun tests/accessibility/keyboard.ts
```

- `bun install && bun run check` type-checks `server/`, `app/src/`, `tools/` and `tests/` (tsc strict), runs the
  server tests and the client's own (`tests/when`, `tests/broadcast`) and builds the client.
- `bun tests/accessibility/axe.ts` runs axe-core on the sign-in screens and `bun tests/accessibility/keyboard.ts` a
  keyboard-only smoke test, in headless Chromium. Requests that do not go to the local server are blocked.
- `bun tools/check-docs.ts` checks the Markdown files for heading order, image alt text and link text.
- `bun tests/demo/demo.ts` starts `tools/demo` and checks the inbox, a chat, search, Settings, Ctrl+N and Feed,
  and that no request leaves 127.0.0.1.
- `.github/workflows/accessibility.yml` runs these on every pull request; a push to `main` is checked locally.
- `TUWUNEL=<tuwunel> tools/browser-slot bun tests/matrix/go_ui.ts` checks the page against the Matrix bridge and two throwaway homeservers;
  it needs Tuwunel, so it runs by hand, not in CI.

Known problems are recorded in `.github/a11y-baseline.json`, `tests/accessibility/axe-baseline.json` and the `KNOWN`
list in `tests/accessibility/keyboard.ts`. A new problem fails the checks.

## Accessibility

See [ACCESSIBILITY.md](ACCESSIBILITY.md) for the goals, what is tested, what is not, and how to report a barrier.

## License

Copyright (C) 2026 Gooder24

Weft is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public
License, version 3 or (at your option) any later version (`AGPL-3.0-or-later`), see [LICENSE](LICENSE). Among other
things, the AGPL asks that if you change Weft and let people use it over a network, you offer all of them the source
code of your version.

Parts by others keep their own licenses:

- In the client: [pixelarticons](app/pixelarticons-LICENSE) (MIT), the npm packages qrcode-generator
  ([MIT](app/qrcode-LICENSE)) and chrono-node ([MIT](app/chrono-LICENSE)), bundled into it, the Kalendarix colour rules in
  `app/src/kalendarix-colors.ts`
  ([MIT](app/kalendarix-LICENSE)), Departure Mono ([SIL Open Font License 1.1](app/fonts/DepartureMono-LICENSE)) and
  `app/emoji.json`, built from Unicode CLDR and Unicode emoji data ([Unicode License v3](app/emoji-LICENSE)).
- The service logos in `app/` (`*.png`, `*.ico`, `*.webp`, the Matrix mark in `matrix.svg` and the Hermes Agent icon in `hermes.svg`) are trademarks
  of their owners and are not covered by this license.
- The patches in `server/archive/` and `server/bridges/` change the mautrix bridges and stay under their AGPL-3.0.
