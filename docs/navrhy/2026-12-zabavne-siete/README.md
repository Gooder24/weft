# Zábavné siete vo Wefte: Snapchat, Bump, BeReal a ďalšie

Prieskum z 15. 12. 2026 (Claude Opus 5.5): ktoré „zábavné“ siete mladých ľudí sa dajú dostať do Weftu, čo majú
iné ako bežný chat, čo z toho má Weft ukázať a aké je riziko banu. Poloha (Snap Map, mapa a batéria v Bumpe)
patrí do návrhu zdieľania polohy, tu nie je. Stupne rizika T0–T4 sú tie z `../2026-11-konektory/`.

## Čo sa používa

Podľa archívu (len súčty, bez mien): Snapchat sa v Karchiho okruhu spomína v desiatkach správ v takmer dvoch
desiatkach chatov („pošli snap“, „mal som to na snape“), a do Gmailu chodia maily od Snapchatu aj TikToku, takže
oba účty má. TikTok sa zdieľa hlavne ako odkazy (desiatky chatov). Threads a Telegram sa spomínajú len
výnimočne, „bump“ a „streak“ v archíve znamenajú Discord (bump servera, bot hry), nie appku Bump ani Snapchat.
BeReal, Locket a Yubo sa nespomínajú vôbec. Snapchat je preto jediná zábavná sieť, na ktorej naozaj záleží;
ostatné stačí podporiť tak lacno, ako to ide.

## Siete

| ⚪ Sieť | 🔵 Most | 🟣 Oficiálne API | 🟤 Svoje veci | 🟡 Riziko |
|---|---|---|---|---|
| Snapchat | žiadny udržiavaný na vlastný server; Beeper Cloud má uzavretý bridgev2 konektor (od 11/2026: 8 reakcií Snapchatu, prečítanie, snapy ako fotky, bez histórie a nových chatov); komunitné RE pokusy (bridgev2 len text, ďalší cez prehliadač, oba rozrobené) | Snap Kit len na prihlásenie, zdieľanie a Bitmoji, **žiadne správy** | snapy, ktoré zmiznú, streaky, Bitmoji, Snap Map (poloha), príbehy | Snap zamyká účty za cudzích klientov a mody → **T4 nikdy**; T0 telefón áno |
| TikTok | žiadny | DM API len pre firemné účty a nie v EÚ | správy sú hlavne zdieľané videá | T0 telefón; odkazy už číta `server/links/` |
| Threads | žiadny (správy od 7/2025, nešifrované) | Threads API bez správ | správy len medzi sledujúcimi | T0 telefón; Meta → nikdy heslo cez most |
| Bump (Amo) | žiadny | žiadne | mapa, batéria, rýchlosť, čas na mieste, hudba, „bump“ zatrasením, režim duch | skoro všetko je poloha → návrh polohy; T0 telefón pre správy |
| BeReal | žiadny; neoficiálne API existuje, projekt na GitHube dostal takedown | žiadne | dvojitá fotka raz denne, RealMoji, oneskorené uverejnenie | podmienky zakazujú boty → len T0 |
| Locket | žiadny | žiadne | fotka priamo vo widgete na ploche priateľov | len T0 |
| Telegram | **mautrix-telegram (Go, bridgev2) udržiavaný**, na asuse už pripravený | MTProto s vlastným `api_id`/`api_hash` | tajné chaty, kanály, nálepky | T2 nízke; kľúče len z my.telegram.org |
| Yubo | žiadny | žiadne | živé prenosy, „swipe“ na nových ľudí | v okruhu nikto, vynechané |

## Čo je postavené (T0 cez telefón)

Weft Telefón (`android/`) už posielal notifikácie zaškrtnutých appiek, ale jeden chat na appku. Teraz:

- Snapchat, TikTok, Threads, Bump, BeReal a Locket sú **vlastné siete** s ikonou: notifikácie idú **jeden chat na
  človeka** a jeden na skupinu (meno z MessagingStyle notifikácie, inak z jej nadpisu), takže sa človek spojí s jeho
  chatmi z Instagramu, Messengeru či WhatsAppu ako ostatné siete (`MERGE_APPS`). Človeka berie len z notifikácie
  správy (MessagingStyle, alebo kategória Androidu „msg“ s menom v nadpise); vlastné oznámenia appky („Time to
  BeReal“, „LIVE now“) ostávajú v chate appky, „X píše…“ sa zahodí. Ak Snapchat svoje správy takto neoznačuje,
  pôjdu do chatu appky, nie k človeku: to ukáže až skutočný telefón.
- **Profil:** obrázok človeka z notifikácie (pri Snapchate jeho Bitmoji, 96 px PNG) sa stane obrázkom jeho ducha
  v Matrixe, takže profil ukáže aj tento obrázok so značkou siete. Telefón ho posiela len keď sa zmenil, server ho
  nahrá len keď sa zmenil jeho hash. Iné údaje profilu (bio, streak) notifikácia nedáva a API na ne nie je.
- **Odpoveď (beta):** v chate človeka sa píše bez vyberania správy; ide cez tlačidlo Odpovedať jeho najnovšej
  notifikácie, kým v telefóne ešte je (`server/connect/outbox.ts`). Keď tam nie je, Weft to pod správou povie.
- Čo z ich vlastných vecí Weft ukáže: snap prichádza ako text notifikácie („poslal ti Snap“), nie samotná fotka
  (tú notifikácia nemá a otvoriť ju vie len appka; otvorenie by snap „spotrebovalo“). Streak, dvojitá fotka
  BeRealu a widget Locketu sa ukážu len tak, ako ich napíše notifikácia. Nič z toho sa nepýta siete, takže ban je
  nemožný.

Kontroly: `bun test server/connect`, `features/zabavne-siete-z-telefonu`.

## Ďalšie kroky

1. **Telegram** je pripravený okrem kľúčov: binárka `mautrix-telegram` a konfigurácia na asuse sú z 31. 10.,
   registrácia je vypnutá. Treba `api_id` a `api_hash`, ktoré si Karchi vytvorí na my.telegram.org/apps (nikdy
   uniknuté kľúče oficiálnych appiek). Potom unit `matrix-spike-telegram` s MemoryMax ako ostatné, appservice,
   bez backfillu, a prihlásenie QR kódom, ktoré spraví sám. Kým sa Telegram v okruhu takmer nepoužíva, nestojí to
   za ďalšiu službu.
2. **Snapchat naplno** by šiel len cez Beeper Cloud (jeho konektor) a Weftov most matrix-matrix na beeper.com.
   Riziko banu potom nesie Beeper a Beeper vidí správy. Rozhodnutie je na Karchim; bez neho ostáva T0.
3. **Poloha** (Snap Map, Bump) patrí do návrhu zdieľania polohy.
4. Keď sa ukáže, ako presne Snapchat píše notifikácie v slovenčine (skupiny, „píše…“, snapy), doladiť
   `server/connect/connectors/phone.ts`; zatiaľ to nikto nevidel na skutočnom telefóne.

## Zdroje

- Beeper: Snapchat bridge v support-matrix (github.com/beeper/support-matrix, PR #8, 6. 11. 2026)
- Snap: Community Guidelines a Terms of Service (zákaz neoficiálnych appiek a modov), developers.snap.com (Snap Kit)
- TikTok for Developers: Business Messaging API (len firemné účty, nie EEA/CH/UK)
- Meta: Threads API docs (developers.facebook.com/docs/threads), správy v Threads (7/2025)
- BeReal: Terms of Service (automatizácia zakázaná)
- mautrix-telegram (github.com/mautrix/telegram), my.telegram.org/apps
- Amo Bump: popis v Google Play (co.amo.android.location)
- Android: NotificationCompat.MessagingStyle a Person (developer.android.com)
