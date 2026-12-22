# Connectors

Chats made from the mails a platform already sends (design: `docs/navrhy/2026-11-konektory/`). The host never
talks to the platform: it reads new Gmail and Outlook mail in `archive.db` (read-only), each connector's rules turn
a mail into items, and the host posts them into one Matrix room per thread (a Vinted item, a parcel) through the
appservice `appservices/connect.yaml`. So no connector can get an account blocked. Rooms are read-only in Weft
(the platform's page in the chat menu) and in `weft send`, except where the platform's mails take replies: a connector
with `answers` marks such items `answer`, the room gets the state `sk.karchi.connect.reply`, and Karchi's messages there
go out once as a mail answering the chat's newest such mail, to its Reply-To (`answer.ts`, through the Gmail bridge).
An item's `invite` (an invitation not accepted yet: its page and the address that accepts it, never with the mail's login
token) is the room state `sk.karchi.connect.invite`: Weft opens either from the chat until a mail that takes replies comes.
An item's `profile` is the room state `sk.karchi.connect.profile` (who the chat is with), never a message. A connector's
`rev`, when bumped, reads its `back` again and edits what it posted before to its new words.

Runs on asus as `matrix-spike-connect` (Bun, code from weft-api's copy `~/matrix-spike/api/server/connect/` put there by
`tools/deploy-api`, state in `~/matrix-spike/connect/`, 127.0.0.1:29335 behind Caddy's
`/_connect/`). State: `state/connect.db` (where each connector is in the archive, rooms, ghosts, what was posted,
the switches). The first start, and a connector turned on again, looks back 30 days; items older than a day come
read. Settings → Účty → „Z mailov“ turns each one on or off (`GET`/`PUT /_connect/connectors[/<id>]`, Karchi's token).

„Mazať maily“ (`{"trash": bool}`; a connector's default is its `trash`) moves each mail a connector took (its rules
gave at least one item; an item with empty text posts nothing) to Trash once it is in the chats: the queue is the
table `trash`, which `emptyTrash` hands every minute to the Gmail bridge (`GMAIL_PROVISION`, IMAP MOVE to Trash) and
the Microsoft one (`OUTLOOK_PROVISION`, Graph to Deleted Items) as Karchi, with a token of his device „Weft:
konektory“ (an appservice login through the double puppet, kept in `kv`). A mail with a file or picture of its own stays (`done = 2`).
Turned on, the mails a connector already posted go too.

## Shipments

A connector whose mails say where a parcel is gives its items a `track` (`track.ts`) and says `tracks: true`. The
host folds each chat's shipment (`tracks`) and puts it into the room as `sk.karchi.connect.track`, which Weft shows
instead of the lines; such a line comes as `m.notice`, unless it needs Karchi. An item whose `thread` is its own
`ref` (a courier's mail, „parcel:<number>“) goes to the chats that learned that ref. A shipment past its stage's
usual time gets one „Mešká…“ line per stage. `keep` keeps a mail out of Trash. Bump `TRACKS` in host.ts when the rules
read shipments differently: the tracking connectors then read their BACK again.

## Karchi's Discord bot

`discord.ts` with the rules in `connectors/discordbot.ts` (`live: true`: no mail, items come as they happen). The way to
Discord its terms allow: an application of Karchi's own, never his account's token. Its bot hears direct messages to it,
mentions of him or of it in servers it is in, and every message he sends it from Discord's menu (Apps → „Send to my
agent“, in any chat once the app is added to his account). It cannot read his other direct messages. Settings → Účty →
„Discord bot“ takes the token (`PUT /_connect/discord-bot`; kept in `state/discord-bot.json`, mode 600, never given back)
and the bot sets up the rest of the application by itself. His message in Weft goes out as the bot, at most once
(`bot_out`), into direct chats and channels the bot is in; a message he sent from the menu is refused with the link to
the chat it is from. One gateway websocket: a restart resumes the session (`kv` `discordbot`), a session Discord forgot
reads each known direct chat from its last message (`bot_dms`).

Checks: `bun test server/connect/discord.test.ts` (against `fake-discord.ts`), `TUWUNEL=~/matrix-spike/bin/tuwunel bun
tuwunel-check.ts` (the service, a throwaway homeserver and the stand-in Discord), `features/discord-bot`.

## A new platform

1. `connectors/<id>.ts`: `export const <id>: Connector` with `mail.from(sender)` and `mail.parse(mail) → Item[]`
   (pure: no `fetch`, no files). One `thread` per chat; `from` names the person, else the connector speaks; `once`
   posts the same news from several mails once.
2. A line in `connectors/index.ts`, a test with made-up mails in `connect.test.ts`, `bun dry-run.ts` on asus to
   see what the last 30 days would give (writes nothing).
3. Its icon in `app/` and a line in `CONNECTORS` in `app/src/main/23-inbox-panels-shortcuts.ts` (and `NETWORKS`), and its id in `NETWORKS`
   and `READ_ONLY` of `server/cli/weft.ts`.

Checks: `bun install && bun run check` in the repo's root (tsc strict and `bun test`: the rules, then the host against a fake
homeserver and a throwaway archive).

## Appservice registration

`id: connect`, `url: http://127.0.0.1:29335`, `sender_localpart: connectbot`, users `^@connectbot:<server>$` and
`^@cx_.*:<server>$` exclusive, random `as_token`/`hs_token`, mode 600. The homeserver reads it at start.

Stop: `systemctl --user disable --now matrix-spike-connect`; its rooms stay in Weft and can be archived there.
