# Poloha ľudí: jedno miesto pre polohu zo všetkých sietí

Ako dostať do Weftu polohu, ktorú ľudia zdieľajú, z každej siete, ktorá ju má, a odkiaľ ju brať spoľahlivo a s ich
súhlasom, nie cez most, ktorý „spustí stránku a dúfa“. Napísal ho agent 15. 12. 2026.

Stav (15. 12. 2026): prvý krok je postavený (časť „Čo je postavené“). Ďalšie kroky čakajú na rozhodnutie, lebo menia
mosty alebo pridávajú novú cestu dnu (časť „Ďalšie kroky“).

## Krátko

- Poloha je citlivá vec. Weft berie len polohu, ktorú človek sám poslal alebo sám zdieľa s Karchim. Nikdy ju neťahá
  zo stránok cudzích služieb, kde by sa za človeka prihlasoval.
- Najspoľahlivejšie je to, čo ide cez Matrix. Jednorazová poloha (`m.location`) príde do chatu z každého mosta, ktorý
  ju pozná. Živá poloha je v Matrixe štandard MSC3488/MSC3489 (`m.beacon_info` a `m.beacon`), ktorý Element už vie.
- Živú polohu z WhatsAppu a Messengeru mosty dnes neprenášajú. Do Matrixu pošlú len oznam, že beží. Weft to povie
  rovno: „vidno ju len vo WhatsAppe“.
- Google Maps, Apple Find My, Snap Map, Life360 ani Bump nemajú verejné API na polohu priateľov. Každá cesta k nim je
  neoficiálna a služby ju aktívne blokujú. Weft ich preto nezapája.
- Najlepšia nová cesta s povolením je vlastný telefón: Weft Telefón alebo OwnTracks pošle polohu na vlastný Weft
  server človeka. Ten ju pošle ako Matrix beacon ľuďom, ktorých si sám vybral, na čas, ktorý si sám vybral.

## Čo je postavené

- `app/src/location.ts` urobí z každej udalosti jeden „bod“ s polohou: kto, kde, kedy, či je jednorazová alebo
  živá (do kedy), odkiaľ (miestnosť a sieť). Prečíta:
  - `m.room.message` s `msgtype: m.location` a `geo_uri`, aj s poľom `m.location` / `org.matrix.msc3488.location`
    z MSC3488. Pozná aj tvar, ktorý mautrix-meta dáva za `geo:` (`messenger://location_share?lat=…&long=…`).
  - MSC3489: stavovú udalosť `m.beacon_info` / `org.matrix.msc3672.beacon_info` pod user id zdieľajúceho
    (live, timeout, popis) a `m.beacon` / `org.matrix.msc3672.beacon`, ktoré na ňu odkazujú. Počíta len beacony
    samotného zdieľajúceho a len počas zdieľania. Pripnuté miesto (`m.pin`) nie je poloha človeka.
  - Oznam mosta WhatsApp „Started sharing live location“: živá poloha bez súradníc, ktorú vidno len v appke.
- Vo Wefte (`app/src/main/56-location.ts`):
  - poloha v chate je karta s miestom, súradnicami a „Otvoriť na mape“ (OpenStreetMap, až na klik);
  - Ctrl+J → „Poloha ľudí“ ukáže každého človeka raz (zlúčený človek je jeden) s jeho najnovšou polohou a riadkom
    odkiaľ a kedy, napríklad „živá do 18:30 · Matrix · pred 5 min“. Živé idú hore a Enter otvorí chat na tej správe;
  - profil človeka má sekciu „Poloha“;
  - Nastavenia → Správy → Poloha ľudí: vypínač a ako ďaleko dozadu (1, 7 alebo 30 dní).
- Weft polohu nikam neposiela a nič neukladá navyše. Zoznam číta chaty, ktoré Weft už má. Správa, ktorá čaká na
  okno na čítanie, sa v zozname neukáže ani polohou. Mapu Weft sám nenačíta, lebo server s mapovými dlaždicami by
  z požiadaviek videl, kde ľudia sú.
- Kontroly: `bun test tests/location`, `features/poloha-ludi` (falošný server: živá poloha cez Matrix, poloha
  z WhatsAppu, oznam o živej polohe, poloha čakajúca na okno, vypnutie).

## Siete

| ⚪ Sieť | 🔵 Jednorazová | 🟣 Živá | 🟤 Čo dnes prenesie most | 🟡 Oficiálne API | ⚫ Cesta s povolením |
|---|---|---|---|---|---|
| WhatsApp | áno | áno (15 min až 8 h) | jednorazovú ako `m.location` s `geo_uri` a náhľadom mapy; živú len ako oznam | len WhatsApp Business (Cloud API) pre firemné čísla, nie osobné | poloha z vlastného telefónu cez Weft (nižšie); úprava mosta (nižšie) |
| Messenger | áno | áno (60 min) | jednorazovú ako `m.location`; živú ako oznam (v mautrix-meta je to `TODO`) | Messenger Platform je len pre stránky firiem | ako WhatsApp |
| Instagram | áno, v DM | áno, v DM; „Instagram Map“ (od 8/2025, najprv USA) | ten istý kód mautrix-meta ako Messenger | žiadne na polohu | žiadna spoľahlivá; mapa je len v appke |
| Telegram | áno | áno (live_period, aktualizácie ako úpravy správy) | Weft most na Telegram nemá | áno: Bot API aj MTProto prenášajú živú polohu | nový most mautrix-telegram, len s Karchiho áno |
| Snapchat (Snap Map) | nie | áno | nie je most | nie; Snap Kit a Places API dávajú miesta, nie priateľov | žiadna |
| Google Maps (zdieľanie polohy) | odkaz | áno | nič | nie; len neoficiálne knižnice cez cookies Google účtu, ktoré sa lámu | nie; Časová os je od 2025 v telefóne, jej export je JSON len o minulosti |
| Apple Find My (ľudia) | nie | áno | nič | nie; Find My pre tretie strany je len na veci (AirTag) | žiadna |
| Life360 | nie | áno | nič | nie; neoficiálne API Life360 aktívne blokuje | žiadna |
| Bump | nie | áno | nič | nie | žiadna (súvisí s vláknom o Snapchate a Bumpe) |
| Discord | nie (len text či odkaz) | nie | — | — | — |
| Teams | mobil vie poslať polohu | mobil vie živú | Graph ju nevracia (neoverené) | nie | — |
| Matrix (Element a ďalší) | `m.location` (v špecifikácii) | MSC3489 beacons (Element) | náš most `matrix-matrix` (aj Priamo) prenesie `m.location` ako správu; beacony nie (prenáša len správy, nálepky, reakcie a mazanie) | je to otvorený protokol | úprava nášho mosta (nižšie) |

Poznámky ku kódu mostov (stav na asuse 15. 12. 2026):

- mautrix-whatsapp v26.10, `pkg/msgconv/wa-location.go`. `LocationMessage` zmení na `m.location` s `geo_uri`
  a náhľadom. Pri `LiveLocationMessage` pošle len `m.notice` „Started sharing live location… Use the WhatsApp app“,
  hoci správa o začiatku nesie prvú polohu (`degreesLatitude`, `degreesLongitude`, `accuracyInMeters`,
  `sequenceNumber`). Ďalšie aktualizácie živej polohy whatsmeow ako bežné správy nedostáva (neoverené).
- mautrix-meta, `pkg/msgconv/from-meta.go` `xmaLocationToMatrix`: keď chýba `NativeUrl`, je to živá poloha
  a vznikne len oznam s nadpisom. Pri jednorazovej je `geo_uri` `geo:` + `NativeUrl`, preto Weft číta aj
  `lat=`/`long=` za `geo:`.

## Poradie zdrojov

1. **Matrix od človeka samého** (MSC3489 beacon, `m.location`): spoľahlivé, šifrovateľné, s koncom zdieľania.
   Prichádza z Elementu, z Priama a v ďalšom kroku od hostí Weftu a z vlastných telefónov.
2. **Vlastný telefón s povolením**: Weft Telefón (`android/`) alebo OwnTracks. Telefón pošle polohu na vlastný
   server človeka a server z nej urobí beacon. Je to presnejšie a šetrnejšie na batériu ako čokoľvek cez stránku
   a človek to jedným prepínačom vypne.
3. **Jednorazová poloha z mostov** (WhatsApp, Messenger, Instagram): funguje dnes. Je to len bod v čase, nie
   „kde je teraz“.
4. **Oznam o živej polohe v cudzej appke**: Weft povie, že beží a kde ju vidno, nič nedomýšľa.
5. **Nie**: škrabanie stránok Google, Apple, Snapchatu, Life360 či Bumpu. Je to proti ich podmienkam, hrozí
   zablokovanie účtu a lámu sa to. Navyše by to bral Karchiho účet za druhých, nie oni sami.

## Kde sa poloha drží, ako dlho a ako ju človek vypne

Dnes (prvý krok):

- Poloha je len v chatoch, kam ju ľudia poslali: na homeserveri na asuse a v kópii histórie v zariadení
  (`app/src/main/03-offline.ts`), tak ako každá iná správa. Weft si nič navyše neukladá.
- Zoznam ukáže len posledných 1, 7 alebo 30 dní (predvolene 7). Vypína ho Nastavenia → Správy → Poloha ľudí
  (account data `sk.karchi.location`: `{ off?, days? }`). Vypnutý zoznam ani profily polohu neukazujú, karty
  v chatoch ostanú, lebo sú to správy.

Pre ďalšie kroky (vlastný telefón, hostia), keď bude Weft polohu aj prijímať od telefónov:

- Zdieľanie je vždy zapnuté človekom a vždy s koncom: 1 h, 8 h, alebo „kým nevypnem“ s najviac 7 dňami. Nikdy nie
  predvolene. V jeho Wefte je zoznam, kto ho vidí.
- Poloha ide ako MSC3489 beacon do miestnosti medzi dvoma ľuďmi na serveri toho, kto zdieľa. Ostatné služby Weftu
  ju nevidia. Server po skončení zdieľania nechá len poslednú polohu a staršie beacony po 7 dňoch odstráni
  (redact), aby sa z nich nedala poskladať trasa.
- Vypnutie: prepínač v appke telefónu alebo vo Wefte pošle `beacon_info` s `live: false` a zruší token telefónu.
  „Odpojiť“ v Nastavenia → Účty → Telefón zruší všetko naraz.
- Mapa vo Wefte by mala vlastné dlaždice z jedného súboru na asuse (napríklad Protomaps PMTiles pre Slovensko), aby
  sa poloha nedostala k mapovému serveru. Dovtedy je mapa len odkaz na OpenStreetMap, ktorý sa otvorí až na klik.

## Ďalšie kroky (čakajú na Karchiho rozhodnutie)

1. **Beacony cez náš most na Matrix a Priamo** (repo `matrix-matrix`): prenášať `m.beacon_info` a `m.beacon` oboma
   smermi. Je to náš most, nie nový, ale mení bežiacu službu.
2. **Prvá poloha živej polohy z WhatsAppu**: malá úprava mosta (patch ako `whatsapp-weft-profile.patch`). Pri
   `LiveLocationMessage` pošle `m.location` s prvou polohou a poznámkou, že ďalšie sú len v appke. Mení bežiaci
   most WhatsApp, preto len s Karchiho áno.
3. **Poloha z vlastného telefónu**: Weft Telefón dostane povolenie na polohu a prepínač „Zdieľať polohu“ s koncom.
   Na serveri pribudne `POST /_connect/phone/location` a tiež vstup v tvare OwnTracks (HTTP, `_type: location`,
   `lat`, `lon`, `tst`, `acc`), aby si hosť mohol dať namiesto našej appky OwnTracks. Server z toho urobí beacon
   do miestností, ktoré človek vybral.
4. **Hostia Weftu**: každý hosť je celý Weft, takže zdieľa tak ako v kroku 3. Karchimu jeho poloha príde ako beacon
   do ich spoločnej miestnosti na tom istom serveri a v jeho zozname sa ukáže hneď, bez akéhokoľvek mosta.
5. **Telegram**: jediná veľká sieť s otvoreným API na živú polohu. Nový most je však nový most (a ďalší účet),
   takže len s Karchiho áno.

## Zdroje

- MSC3488 (m.location), MSC3489 (živá poloha) a MSC3672 (prechodné beacony): github.com/matrix-org/matrix-spec-proposals
- OwnTracks, HTTP a JSON: owntracks.org/booklet/tech/http/, owntracks.org/booklet/tech/json/
- Instagram Map: about.fb.com/news/2025/08/new-instagram-features-help-you-connect/
- Google Maps Časová os v zariadení: support.google.com/maps/answer/14169818
- Neoficiálne zdieľanie polohy Google: pypi.org/project/locationsharinglib/
- Life360 a Home Assistant: community.home-assistant.io/t/life360-officially-supported-integration/658630
- Snap Places API (len miesta): developers.snap.com/lens-studio/features/remote-apis/snap-places-api
- Apple Find My pre tretie strany (len veci): apple.com/newsroom/2024/11/apples-find-my-enables-sharing-location-of-lost-items-with-third-parties/
- WhatsApp Business, polohy: developers.facebook.com/documentation/business-messaging/whatsapp/messages/location-request-messages
