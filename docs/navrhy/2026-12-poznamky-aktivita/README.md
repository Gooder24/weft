# Poznámky, pesničky a aktívny stav zo všetkých sietí

Návrh z 15. 12. 2026. Napísal Claude Opus 5.5, s nezávislými návrhmi Claude Fable 5.2 a Gemini 4 Neon, ktoré sú
zapracované nižšie. **Stav: návrh, nič nie je postavené.**

Karchi chce tri veci:
- poznámky („quotes“: krátke texty, ktoré si ľudia dávajú nad zoznam správ, aj s pesničkou) vo Feede, kde sa
  pesnička dá pustiť;
- aktívny stav („aktívny teraz“, „pred 5 min“);
- obe pri každej sieti, kde to ide.

„Rovnako so zdieľanou“ čítame ako **zdieľanú poznámku**: Karchi napíše jednu poznámku vo Wefte a tá ide na všetky
siete (sekcia nižšie). Je to otázka na Karchiho.

## Čo kde existuje

| ⚪ Sieť | 🔵 Poznámka / status | 🟣 Pesnička | 🟤 Aktívny stav | 🟡 Čo Weft už má |
|---|---|---|---|---|
| Discord | vlastný status s emoji | aktivita „Počúva Spotify“: skladba, interpret, album, obal, ID skladby | online / nečinný / nerušiť | stav aj aktivity v pamäti mosta (`discord-weft-profile.patch`), profil ich ukazuje |
| WhatsApp | Info („about“, od 11/2025 aj na 24 h) a statusy (24 h) | status s hudbou (`EmbeddedMusic`: názov, autor, ID, obal; bez zvuku) | online, naposledy videný | profil ukazuje about a statusy; statusy sú v status miestnosti bez potvrdení |
| Instagram | Notes (24 h, nad DM) | 30 s klip z IG hudby | zelená bodka, „aktívny pred…“ | Feed má vlastnú IG reláciu, raz denne číta `feed/reels_tray/` |
| Messenger | Notes (24 h) | áno, ako IG | „Active now“, „pred 5 min“ | nič |
| Teams | správa stavu (s platnosťou) | nie | Dostupný, Zaneprázdnený, Preč… | nič |
| Matrix, Priamo, hostia | `status_msg`, profilové polia (Matrix 1.16) | len vlastné pole | presence | Weft presence vo filtri zahadzuje |
| EduPage, Gmail, Outlook | nie | nie | nie | – |

## Hlavná prekážka: na Meta a WhatsAppe je aktívny stav vzájomný

Discord, Teams a Matrix vidia ostatných, aj keď je Karchi neviditeľný. Discord most sa už dnes prihlasuje ako
`invisible` a AFK (beeper/discordgo `droid.go`, `discord.go`, verzia, z ktorej sa stavia na asuse).

Na Meta a WhatsAppe to neplatí:
- **WhatsApp**: server pošle cudzí stav online len klientovi, ktorý je sám online. Komentár pri `SubscribePresence`
  vo whatsmeow hovorí „mark yourself as online before trying to use this function“. Most by musel ukazovať Karchiho
  ako online, a to Weft zámerne nerobí (`set_presence=offline`, statusy bez potvrdení). **Nestavať.**
- **Instagram**: kto vypne vlastný stav aktivity, nevidí ani cudzí (pomocník Instagramu). Pri Messengeri to tvrdia
  návody, Meta to výslovne nepíše.
- Most Meta nikdy nepošle `ReportAppStateTask` (FOREGROUND), takže Karchi pravdepodobne nesvieti ako aktívny.
  Treba to overiť druhým účtom, kým sa funkcia zapne.

## Ako sa k údajom dostať

### Discord: hotové v pamäti, len to vydať (S, bez rizika)
- Vlastný status aj Spotify prichádzajú v `PRESENCE_UPDATE` a `READY_SUPPLEMENTAL.merged_presences` po spojení,
  ktoré most drží. Ani jedna nová požiadavka na Discord.
- `toWeftPresence` dnes zahadzuje:
  - `sync_id`: ID skladby zo Spotify. `discordgo` ho v štruktúre `Activity` nemá, takže ho treba čítať zo surového
    JSON alebo doplniť jedno pole;
  - `assets.large_image` (`spotify:<id obalu>` → `i.scdn.co/image/<id>`);
  - `assets.large_text` (album) a `timestamps.end`.
- Pribudne `lastOnlineAt` pri prechode do offline („pred 5 min“) a hromadné `GET …/weft/now` odpovedané z pamäte.
- Discord ukazuje Spotify aktivitu aj pri neviditeľnom človeku, preto je to najlepší zdroj pesničiek.

### WhatsApp: about a hudba v statusoch (S), aktívny stav nie
- whatsmeow sám pošle `events.UserAbout`, keď kontakt zmení about. Most dnes about len dopytuje pri otvorení
  profilu (`usync`), takže stačí tie, čo prišli samé, držať a vydať hromadne. Žiadne dopytovanie všetkých kontaktov.
- Status s hudbou nesie `EmbeddedMusic` (overené v `proto/waE2E` verzie na asuse: `GetTitle`, `GetAuthor`,
  `GetSongID`, `GetMusicSongStartTimeInMS`, obal cez `GetArtworkDirectPath`). Zvuk v ňom nie je, ukážka sa hľadá
  podľa mena (nižšie). Most to pri statuse skopíruje do udalosti v status miestnosti.

### Instagram: poznámky (M), najprv zachytiť jednu požiadavku
- Návrhy sa líšia v tom, ktorá požiadavka to je: staršie mobilné `notes/get_notes/` (Neon) alebo GraphQL
  `xdt_get_inbox_tray_items` (instagrapi `mixins/note.py`, Fable). Rozhodne jeden HAR záznam instagram.com/direct
  z Karchiho vlastnej relácie. Bez neho nestavať.
- Kto: služba Feedu s vlastnou IG reláciou (nie relácia mosta), raz pri otvorení okna na čítanie, spolu
  s `reels_tray`. Požiadavka musí vyzerať presne ako tá z webu. Nikdy nevolať `notes/update_notes_last_seen_timestamp`.
  Poznámky nemajú zoznam divákov, takže prečítanie nikomu nič nehlási.
- Pesnička: IG hudobné správy majú `audio_track.web_30s_preview_download_url` (mautrix-meta
  `instameow/slidetypes/messagecontent.go`), Neon uvádza pri poznámke `music_asset_info.progressive_download_url`.
  Ktoré platí, ukáže ten istý záznam. Klip ide cez `/_feed/media`, kde je `*.fbcdn.net` už povolené.

### Messenger a Instagram: aktívny stav (S alebo M)
- `messagix` už parsuje Lightspeed tabuľku `deleteThenInsertContactPresence` (kontakt, stav,
  `lastActiveTimestampMs`, platnosť) a most ju zahodí.
- Krok 0 je zmerať, či také riadky na asuse vôbec chodia. Ak áno, ide o záplatu, ktorá ich drží v pamäti a vydá
  (S, bez rizika). Ak treba nový odber (webová appka odoberá presence stream na tom istom sockete, upstream
  `instameow/streamcontroller.go` ho nemá), je to M so stredným rizikom.
- Zapnúť to až po skúške druhým účtom, že Karchi nesvieti.

### Messenger: poznámky (L, posledné)
- `messagix` pre ne nemá tabuľku ani dopyt, je tam len príznak `is_messenger_note_block`. Neznáme, kým ich niekto
  nezachytí na webe.
- Kto má IG prepojený s FB, toho poznámku z IG Weft aj tak dostane.

### Teams: stav a správa stavu (S, oficiálne API)
- Graph `GET /users/{id}/presence` alebo hromadne `POST /communications/getPresencesByUserId` (do 650 ľudí naraz)
  vráti `availability`, `activity` a `statusMessage` s platnosťou. Čítanie Karchiho stav nemení.
- Treba delegované právo `Presence.Read.All`. Most má voľby „Čo smie Weft“, pribudne „Stav ľudí“. Či hromadné volanie
  berie delegovaný token a či treba súhlas admina, ukáže prvé prihlásenie (Fable to nevedel potvrdiť).
- Čítať raz za 1–2 min len ľudí, s ktorými má chat, a len keď je Weft otvorený.

### Matrix, Priamo, hostia (S, malý prínos)
- Weft presence zahadzuje filtrom (`05-sync.ts`). Prijímať ju sa dá aj s `set_presence=offline`, Karchiho to
  neukáže. matrix.org a beeper.com presence asi vypínajú, takže čakať treba málo.

## Pre každú sieť: „posledná známka“ (S, bez požiadavky)
Fable si všimol, že Weft už má od každého poslednú správu, potvrdenie o prečítaní, „píše…“ a reakciu. Z toho vznikne
„písal 14:02“ alebo „čítal 14:05“ na každej sieti, aj na WhatsAppe a EduPage, bez jedinej požiadavky a bez
prezradenia Karchiho. Nesmie sa to volať „aktívny“.

## Pesnička: ako sa prehrá

Malý prekladač vo weft-api (`/_feed/song`) s cache podľa skladby, ktorý dá zvuk cez seba ako `/_feed/media`. Skúša
v tomto poradí:
1. Klip od siete (IG poznámka).
2. ID skladby zo Spotify (Discord): stránka `open.spotify.com/embed/track/<id>` má bez prihlásenia
   `audioPreview.url` (30 s mp3). Fable to 15. 12. vyskúšal. Je to neoficiálne, lebo API Spotify `preview_url` novým
   aplikáciám od 11/2024 nedáva.
3. Len názov a interpret (WhatsApp, Teams, Last.fm): iTunes Search (`previewUrl`, oficiálne, bez kľúča, Fable
   vyskúšal), náhradne Deezer (`api.deezer.com/search`, pole `preview`).

Hrá v prehrávači hlasoviek (`27-voice-messages.ts`): lišta nad inboxom, mediálne klávesy, Medzerník. „Otvoriť
v Spotify“ vedie na celú skladbu.

Hudba mimo Discordu a IG: Last.fm (`user.getRecentTracks`) a ListenBrainz (`/1/user/<meno>/playing-now`, bez kľúča)
pre kamarátov, ktorí tam majú meno. Priateľská aktivita Spotify (`buddylist`, cookie `sp_dc`) je neoficiálna
a krehká, nanajvýš Labs.

## Ako to vo Wefte vyzerá

- **Prenos**: každý most odpovie jedným `GET …/weft/now` z pamäte (`notes[]`, `presence[]`). weft-api ich spojí
  s IG poznámkami Feedu a s ľuďmi zo zlúčených chatov (`sk.karchi.merges`) a appka sa pýta len jeho. Nie sú to
  Matrix udalosti: nemajú históriu a nič sa neoznačuje ako prečítané.
- **Feed**: pás „Poznámky“ navrchu (ako zásielky, `50-shipments.ts`) a filter „Poznámky“. Jedna dlaždica na
  človeka, zlúčený človek jedna s logami sietí. Pri pesničke obal, názov, interpret a ▶. Enter otvorí chat, P pustí
  pesničku. Čo je staršie ako 24 h alebo stratilo platnosť, zmizne. Je to Feed, takže sa ukazuje len v okne na čítanie.
- **Aktívny stav**: v hlavičke chatu tichý riadok „Aktívny pred 5 min · Discord“ (pri zlúčenom človeku najčerstvejšia
  sieť) a v profile. Bodka pri riadku inboxu len počas okna na čítanie, aby nič neunikalo mimo okien.
- **Nastavenia → Správy**: pri každej sieti pravdivo, čo ide a za akú cenu. Meta vypnutá, kým neprejde skúška
  druhým účtom.

## Zdieľaná poznámka: jedna od Karchiho na všetky siete

| ⚪ Sieť | 🔵 Ako tam pôjde | 🟣 Riziko |
|---|---|---|
| Discord | vlastný status (nastavenia používateľa) | malé |
| WhatsApp | `SetStatusMessage` (about, aj s platnosťou) | malé |
| Teams | `presence: setStatusMessage` | žiadne, oficiálne |
| Matrix, hostia, Priamo | profilové pole, napr. `sk.karchi.note {text, song, expires}` | žiadne |
| Instagram | `CreateInboxTrayItemRequest` | najvyššie; vynechať alebo beta na Karchiho riziko |

Zároveň je to cesta „inak“: vlastná poznámka Weftu, ktorú hostia a Priamo kontakty vidia bez Meta. Ide k skutočným
ľuďom, takže každé zverejnenie potvrdí Karchi a testy idú len proti napodobeninám.

## Poradie stavby

0. **Merania, žiadna funkcia**:
   - koľko riadkov `deleteThenInsertContactPresence` prichádza do oboch živých Meta mostov;
   - jeden HAR záznam instagram.com/direct v Karchiho relácii.

   Prihlásenie Discordu ako `invisible` je už overené.
1. **Discord**: hromadné `…/weft/now` so skladbou, prekladač pesničiek, pás Poznámky vo Feede. Na údajoch, ktoré
   už sú v pamäti, sa dokáže celé UI.
2. **WhatsApp**: about, ktoré prišli samé, a hudba v statusoch do toho istého pásu.
3. **Posledná známka** v hlavičke chatu (len appka).
4. **Teams**: stav a správa stavu.
5. **Matrix** presence pre Priamo a hostí.
6. **Meta aktívny stav**, ak krok 0 našiel riadky a skúška druhým účtom prešla.
7. **Instagram poznámky** po zázname, Messenger poznámky nakoniec.
8. **Zdieľaná poznámka**, keď Karchi povie, že ju chce.

Nestavať: aktívny stav WhatsAppu (ukázal by Karchiho online) a mapu polohy Instagramu (len mobilné API, nemá to web).

## Zdroje

- Repo: `server/bridges/discord-weft-profile.patch`, `whatsapp-weft-profile.patch`, `whatsmeow-status-stanza.patch`,
  `app/src/main/39-a-person-s-profile.ts`, `50-shipments.ts`, `27-voice-messages.ts`, `server/feed/index.ts`
- mautrix-meta: https://github.com/mautrix/meta (`pkg/messagix/table/contacts.go`, `pkg/messagix/socket/user.go`,
  `pkg/instameow/streamcontroller.go`, `pkg/instameow/slidetypes/messagecontent.go`)
- whatsmeow: https://github.com/tulir/whatsmeow (`presence.go`, `user.go`, `notification.go`, `proto/waE2E`)
- beeper/discordgo: https://github.com/beeper/discordgo; presence: https://discord-userdoccers.pages.dev/resources/presence
- instagrapi poznámky: https://github.com/subzeroid/instagrapi/blob/master/instagrapi/mixins/note.py
- Instagram, stav aktivity: https://help.instagram.com/1164377657035425
- Graph: https://learn.microsoft.com/graph/api/presence-get,
  https://learn.microsoft.com/en-us/graph/api/cloudcommunications-getpresencesbyuserid
- Matrix 1.16 (profilové polia): https://matrix.org/blog/2025/09/17/matrix-v1.16-release/
- WhatsApp hudba v statuse: https://blog.whatsapp.com/add-music-to-your-whatsapp-status; about na 24 h:
  https://techcrunch.com/2025/11/20/whatsapp-gets-its-own-instagram-notes-like-feature
- Spotify `preview_url`: https://community.spotify.com/t5/Spotify-for-Developers/Preview-URLs-Deprecated/td-p/6791368
