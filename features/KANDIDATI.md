# Kandidáti funkcií Weftu na odškrtnutie

Funkcie Weftu, ktoré vidíš a používaš, vytiahnuté 7. 12. 2026 z celej histórie gitu (aj `weft-archive`), cieľov
`GOAL-*.md`, starých kontrol v `overenie/` na troch strojoch a z tvojich správ vo Weft vlákňach (222 funkcií; „žiadal“
je približný počet zmienok). Odškrtáva sa klikaním v https://github.com/Gooder24/weft/issues/11 (nezaškrtnuté = netreba);
výsledok sa prepíše sem. Pri každej je **používam** alebo **netreba**. Z každej „používam“ agent spraví
súbor v `features/` s kontrolou a spustí ju; ktorá nefunguje, ostane so `Stav: chýba`, kým ju niekto neopraví.
„netreba“ do zoznamu nepôjde. Začni sekciou Možno stratené: tie podľa kódu už vo Wefte asi nie sú.

V zozname už sú (s kontrolou): `ctrl-k-najde-chat-a-spravy`, `chat-otvori-a-posle`, `feed-ctrl-shift-f`,
`kalendar-vedla-inboxu`, a ako chýbajúce `ctrl-f-v-chate` a `offline-cela-historia` (bez spojenia 80 správ z 200).

## Možno stratené

- [ ] používam · [ ] netreba — **Súbory .md v chate vyzerajú správne.** (md-subory; nejasné; žiadal 3×) — zdroje sa len pýtajú, zobrazenie .md v kóde nepotvrdené
- [ ] používam · [ ] netreba — **Pozadie každej konverzácie.** (pozadie-chatu; nejasné; žiadal 2×) — Karchi napísal „zatiaľ to nerobiť“; v kóde nepotvrdené
- [ ] používam · [ ] netreba — **V hlavičke chatu vidím, s kým a z ktorej siete chat je; hlavička je plávajúca.** (hlavicka-chatu; nejasné; žiadal 3×) — v kóde nepotvrdené; plávajúca hlavička je len nápad z vlákna
- [ ] používam · [ ] netreba — **Ctrl+Shift+E archivovalo všetky prečítané chaty naraz.** (ctrl-shift-e-vsetky-citane; odstránené; žiadal 4×) — skratka nie je v kóde; hromadná archivácia je odstránená
- [ ] používam · [ ] netreba — **Pohľad Čakám na mňa a Čakám na odpoveď, s pripomenutím alebo neskôr.** (cakam-na-mna; nejasné; žiadal 2×) — nápad z vlákna; pohľad v kóde nepotvrdený
- [ ] používam · [ ] netreba — **Ctrl+K ukáže najskôr človeka, s ktorým mám chat 1:1, až potom skupiny a správy.** (ctrl-k-osoba-prva; nejasné; žiadal 4×) — zdroje sa nezhodujú a kód to nerozhodol
- [ ] používam · [ ] netreba — **Filtre Typ správy, Obdobie, Účty a Médiá zúžia výsledky hľadania.** (ctrl-k-filtre; odstránené; žiadal 2×) — filtre v kóde nie sú; lišta je odstránená
- [ ] používam · [ ] netreba — **Ctrl+F v otvorenom chate nájde slovo a skočí naň.** (ctrl-f-v-chate; odstránené; žiadal 8×) — hľadanie v chate v kóde nie je; Ctrl+F je len v Automatizáciách a v Ctrl+K
- [ ] používam · [ ] netreba — **Instagram v Feede s vlastným prihlásením a upozornením, keď vypadne, aj feed a stories.** (feed-instagram-prihlasenie; nejasné; žiadal 3×) — nepotvrdené v kóde
- [ ] používam · [ ] netreba — **Feed sa obnoví a nezobrazuje staré príbehy.** (feed-obnova; nejasné; žiadal 2×) — nepotvrdené v kóde
- [ ] používam · [ ] netreba — **Po otvorení Weftu je nad feedom týždenný kalendár a pod ním feed.** (feed-kalendar-nad; nejasné; žiadal 1×) — odstránenie kalendára nad feedom nie je potvrdené; kód hovorí o kalendári pod feedom
- [ ] používam · [ ] netreba — **Zatvorenie okna Weftu ho skryje a Weft zostane otvorený s upozorneniami.** (desktop-zatvorenie-skryje; odstránené; žiadal 3×) — okno zatvorené ukončí Weft (desktop/src/main.rs:281); skrytie je odstránené
- [ ] používam · [ ] netreba — **Super+A otvorí Weft s pôvodným profilom bez glitchu plochy; Super+W zatvorí Weft.** (desktop-super-klavesy; nejasné; žiadal 4×) — Super+W zatvorí Weft; Super+A a glitch nie sú potvrdené
- [ ] používam · [ ] netreba — **Weft na x270 sa spustí a ukáže správy.** (desktop-x270-start; nejasné; žiadal 1×) — nepotvrdené v kóde
- [ ] používam · [ ] netreba — **Celú históriu chatov mám aj offline.** (offline-cela-historia; nejasné; žiadal 3×) — celá história offline nie je potvrdená; kópia ukladá len poslednú
- [ ] používam · [ ] netreba — **Zoznam chatov obsahuje aj staršie chaty z archívu, nie len posledné.** (archiv-zoznam-chatov; nejasné; žiadal 2×) — zdroje sa rozchádzajú: staršie chaty v zozname alebo len v Ctrl+K
- [ ] používam · [ ] netreba — **Počas prenosu Beeperu sa archív už nezastavuje.** (beeper-archiv-pauza; odstránené; žiadal 1×) — v kóde nie je pauza archívu počas prenosu
- [ ] používam · [ ] netreba — **Režim Hneď, aby všetko prišlo okamžite.** (rezim-hned; odstránené; žiadal 2×) — Hneď je odstránené úmyselne (07-batches.ts, 16. 11.)
- [ ] používam · [ ] netreba — **Opraviť písanie správ na Instagrame a zistiť príčinu.** (instagram-pisanie; nejasné; žiadal 2×) — nápad na opravu z vlákna; oprava nie je potvrdená
- [ ] používam · [ ] netreba — **Kanály Discord servera niesli meno servera.** (discord-nazvy-kanalov; nejasné; žiadal 1×) — nepotvrdené v kóde
- [ ] používam · [ ] netreba — **Priama Matrix konverzácia medzi dvoma domácimi servermi bez verejnej IP.** (matrix-priamy-chat; nejasné; žiadal 2×) — plán z vlákna; nepotvrdené v kóde
- [ ] používam · [ ] netreba — **Pridať ľubovoľný účet cez konektor, napr. Vinted, SMS, Wi-Fi SMS, bot alebo AI.** (konektor-lubovolny-ucet; nejasné; žiadal 4×) — len nápad z vlákna; univerzálny konektor nie je potvrdený
- [ ] používam · [ ] netreba — **Účet, ktorému Google zrušil heslo, ukáže dôvod a hore lištu Gmail je odpojený.** (gmail-odpojeny-ucet; nejasné; žiadal 1×) — nepotvrdené v kóde
- [ ] používam · [ ] netreba — **Maily v inboxe podľa Inbox Zero: surová schránka pre Gmail s typmi, odhlásiť odber, odhlásená pošta do koša.** (inbox-zero-gmail; nejasné; žiadal 3×) — len zadanie; v kóde nepotvrdené
- [ ] používam · [ ] netreba — **Mazať maily z Weftu.** (mazanie-mailov; nejasné; žiadal 2×) — nepotvrdené v kóde
- [ ] používam · [ ] netreba — **Staré aj nové Gmail správy oboch účtov sú vo Weftu viditeľné a vyhľadateľné; prílohy sa uložia pri správnej správe.** (gmail-historia-prilohy; nejasné; žiadal 2×) — nepotvrdené v kóde
- [ ] používam · [ ] netreba — **Oznámenie o súťaži má tlačidlo Ohlásiť účasť, ktoré otvorí EduPage formulár.** (edupage-sutaz; nejasné; žiadal 1×) — nepotvrdené v kóde
- [ ] používam · [ ] netreba — **Po chybnom prihlásení ostane fokus v hesle a čítačka povie chybu.** (accessibility-login-focus; nejasné; žiadal 1×) — nepotvrdené v kóde
- [ ] používam · [ ] netreba — **Menu pod hlavičkou má limit výšky a rolovanie.** (menu-vyska; nejasné; žiadal 2×) — nepotvrdené v kóde
- [ ] používam · [ ] netreba — **Horný pruh s lištou Weft a tlačidlom Nastavenia je preč; obsah začína hore.** (horny-pruh; odstránené; žiadal 1×) — pruh je odstránený; Nastavenia sú cez Ctrl+,
- [ ] používam · [ ] netreba — **Nastavenie vstavaného prehliadača v aplikácii.** (in-app-prehliadac; nejasné; žiadal 2×) — v kóde som nenašiel toto nastavenie

## Chat

- [ ] používam · [ ] netreba — **Fotky a videá na celú obrazovku, listovanie, priblíženie a stiahnutie.** (chat-foto-prehliadac; je; žiadal 5×)
- [ ] používam · [ ] netreba — **Prehliadač fotiek a videí ovládam šípkami a klávesnicou, video posúvam o 5 sekúnd.** (prehliadac-klavesnica; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Ctrl+P ukáže všetky fotky a videá z chatu, aj archivované.** (galeria-ctrl-p; je; žiadal 5×)
- [ ] používam · [ ] netreba — **Hlasové správy prehrám v jednom prehrávači, posúvam ich a meníš rýchlosť 1x, 1.5x, 2x.** (hlasove-prehravanie; je; žiadal 7×)
- [ ] používam · [ ] netreba — **Hlasovú správu nahrám skratkou Ctrl+Shift+A.** (hlasove-nahravanie; je; žiadal 5×)
- [ ] používam · [ ] netreba — **Hlasovku ovládam klávesnicou: Tab, Space, šípky, Home, End a Ctrl+Shift+Space.** (hlasove-klavesnica; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Hlasovku stiahnem cez Ctrl+S, pravý klik alebo tlačidlo.** (hlasove-stiahnutie; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Pruh hrajúcej hlasovky nad inboxom a automatické spustenie ďalšej.** (hlasove-spojene; je; žiadal 2×)
- [ ] používam · [ ] netreba — **GIFy hrajú priamo v správe, potichu a len keď sú na obrazovke.** (gif-prehravanie; je; žiadal 1×)
- [ ] používam · [ ] netreba — **GIFy hľadám tlačidlom GIF alebo /gif bez vlastného kľúča.** (gif-hladanie; je; žiadal 6×)
- [ ] používam · [ ] netreba — **Emoji z pickera, návrhy pri :meno: a ľubovoľná reakcia na správu.** (emoji-reakcie; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Nálepky sa zobrazia ako nálepky, nie v bubline textu.** (nalepky; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Súbory .md v chate vyzerajú správne.** (md-subory; nejasné; žiadal 3×)
- [ ] používam · [ ] netreba — **Všetky fotky a videá zdieľaného Instagram príspevku, nie len prvú.** (instagram-karusel; je; žiadal 5×)
- [ ] používam · [ ] netreba — **Instagram reel sa prehrá ako video, adresa sa preposiela čistá.** (instagram-reel; je; žiadal 7×)
- [ ] používam · [ ] netreba — **Odkaz v správe vidím ako kartu s náhľadom, kam vedie.** (odkaz-karta; je; žiadal 5×)
- [ ] používam · [ ] netreba — **@meno označí človeka aj v skupine na Messengeri, Instagrame, WhatsAppe, Discorde a Matrixe.** (zmienky; je; žiadal 9×)
- [ ] používam · [ ] netreba — **Ankety s odpoveďami a hlasovaním, aj z WhatsAppu, Messengeru a Discordu.** (ankety; je; žiadal 9×)
- [ ] používam · [ ] netreba — **Chat sa otvorí tam, kde som skončil, a neskočí na koniec.** (chat-pamata-miesto; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Ctrl+↓ alebo plávajúca šípka ma pošle na najnovšie správy.** (chat-ctrl-dole; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Chat s neprečítanými sa otvorí na čiare Nové správy pred prvou novou správou.** (nove-spravy-ciara; je; žiadal 4×)
- [ ] používam · [ ] netreba — **V chate vidím čas, keď sa dlho nič nepísalo.** (pauza-medzi-spravami; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Dni v chate ukazujú Dnes, Včera, Zajtra a inak s dátumom.** (dni-dnes-vcera; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Vedľa chatu lištu dní, po ktorej sa viem pohybovať.** (lista-dni; je; žiadal 1×)
- [ ] používam · [ ] netreba — **Alt+← a Alt+→ ma vrátia na chat, ktorý som pred tým otvoril.** (alt-sipky-historia; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Ctrl+Tab a Ctrl+1 až 9 prepínajú chaty; prepínanie ide bez čakania aj pri veľa otvorených.** (ctrl-tab-cisla; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Každý človek má vlastnú farbu a tvar bubliny, aby sa dal odlíšiť.** (farba-bublin; je; žiadal 6×)
- [ ] používam · [ ] netreba — **Pozadie každej konverzácie.** (pozadie-chatu; nejasné; žiadal 2×)
- [ ] používam · [ ] netreba — **V hlavičke chatu vidím, s kým a z ktorej siete chat je; hlavička je plávajúca.** (hlavicka-chatu; nejasné; žiadal 3×)
- [ ] používam · [ ] netreba — **Názov okna ukazuje otvorený chat a počet neprečítaných, napr. (2) Meno · Weft.** (nazov-okna; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Správy vyberám klávesnicou šípkami, Ctrl+šípkou cez medzery dní a Tab cez akcie.** (vyber-spravu-klavesnica; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Klávesy pre vybranú správu: R odpovedať, F preposlať, E upraviť, Ctrl+C kopírovať.** (klavesy-na-spravy; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Odpovedám na správu v chate, Ctrl+R alebo R, a citát má stálu šírku s klikom na pôvodnú správu.** (odpovedat-na-spravu; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Pravý klik na správu ponúkne akcie podľa toho, či je moja.** (pravy-klik-spravy; je; žiadal 1×)
- [ ] používam · [ ] netreba — **Pri správe ponuka akcií, ktorá zostane pri myši a v viditeľnej časti chatu.** (lista-akcii-nad-spravou; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Ľubovoľnú správu skopírujem: text, fotku alebo súbor, aj do poznámky.** (kopirovanie-sprav; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Správu preposielam do iného chatu ako moju vlastnú alebo ako kópiu.** (preposlat-spravu; je; žiadal 6×)
- [ ] používam · [ ] netreba — **Upravím alebo zmažem svoju správu, ako v Beeperi.** (upravit-zmazat-spravu; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Ctrl+Z upraví moju poslednú správu v prázdnom poli.** (ctrl-z-uprava; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Správa, ktorú sieť odmietla, je označená ako neodoslaná a dá sa poslať znova alebo zahodiť.** (neodoslana-sprava; je; žiadal 7×)
- [ ] používam · [ ] netreba — **Pri mojej správe ikona hovorí, kde je: na serveri Weftu, v sieti, doručená alebo videná.** (stav-odoslania; je; žiadal 6×)
- [ ] používam · [ ] netreba — **Pod správou vidím, kto ju videl a kedy, aj v hover pri starších správach.** (videne; je; žiadal 10×)
- [ ] používam · [ ] netreba — **Potvrdenie o prečítaní odíde len vtedy, keď správu naozaj uvidím, aj v Teams.** (potvrdenia-precitania; je; žiadal 5×)
- [ ] používam · [ ] netreba — **Druhá strana vidí, že píšem, a ja vidím, že píše ona; bodky v bublinke skákajú.** (pise-indikator; je; žiadal 9×)
- [ ] používam · [ ] netreba — **Hovory v chate ako riadok a otvorenie chatu na sieti, kde hovor bol.** (hovor-v-chate; je; žiadal 1×)
- [ ] používam · [ ] netreba — **Hovor z okna Weftu na desktope: Messenger najskôr, potom Instagram a Discord beta.** (hovor-okno; je; žiadal 5×)

## Písanie

- [ ] používam · [ ] netreba — **Ctrl+Enter mi pošle správu a chat hneď archivuje.** (ctrl-enter-odoslat-archivovat; je; žiadal 1×)
- [ ] používam · [ ] netreba — **Enter v poli správy pošle, Shift+Enter dá nový riadok, Enter uloží úpravu.** (enter-posle-spravu; je; žiadal 1×)
- [ ] používam · [ ] netreba — **Fotky a súbory prikladám cez Ctrl+V, pretiahnutie alebo +; každý ide ako samostatná správa, aj do mailu a EduPage.** (prilohy-vkladanie; je; žiadal 5×)
- [ ] používam · [ ] netreba — **Správu naplánujem na neskôr: Ctrl+Shift+Enter, pravý klik na Odoslať, /sendlater, vlastný čas, aj v EduPage.** (send-later; je; žiadal 9×)
- [ ] používam · [ ] netreba — **Rozpísanú správu odložím Ctrl+S a vrátim sa k nej neskôr, aj s pripomienkou; odložený koncept pošlem z Odložených.** (odlozene-ctrl-s; je; žiadal 5×)
- [ ] používam · [ ] netreba — **Koncept je uložený pre každý chat, zostane po obnovení stránky a sync medzi oknami a zariadeniami.** (koncept-per-chat; je; žiadal 5×)
- [ ] používam · [ ] netreba — **Koncept od agenta sa objaví v poli správy toho chatu.** (koncept-agent; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Keď odpíše, Weft pripraví screenshot odpovede ako koncept pre ďalšieho.** (relay-odpoved; je; žiadal 6×)
- [ ] používam · [ ] netreba — **Ctrl+N založí novú správu na ľubovoľnej sieti: číslo na WhatsApp, Matrix, Discord priatelia, EduPage.** (ctrl-n-novy-chat; je; žiadal 8×)
- [ ] používam · [ ] netreba — **Keď otvorím chat, kurzor je hneď v písacom poli a Esc ma vráti von.** (kurzor-v-poli; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Jednu správu pošlem viacerým ľuďom, každému osobne (beta).** (rozoslat-viacerym; je; žiadal 7×)

## Hľadanie

- [ ] používam · [ ] netreba — **Ctrl+K nájde chat, správu, človeka alebo mail a Enter ho otvorí; výsledky sa rozbalia o ďalších 20.** (ctrl-k-hladanie; je; žiadal 8×)
- [ ] používam · [ ] netreba — **Ctrl+K ukáže najskôr človeka, s ktorým mám chat 1:1, až potom skupiny a správy.** (ctrl-k-osoba-prva; nejasné; žiadal 4×)
- [ ] používam · [ ] netreba — **Ctrl+K ukáže najskôr chaty, ktoré som otvoril naposledy.** (ctrl-k-naposledy; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Hľadanie mena toleruje preklep a diakritiku; mená len cez preklep sú na konci.** (ctrl-k-preklep; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Ctrl+K nájde správu zo starého archívu; klik alebo Enter otvorí chat presne na nej.** (ctrl-k-archiv-sprava; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Filtre Typ správy, Obdobie, Účty a Médiá zúžia výsledky hľadania.** (ctrl-k-filtre; odstránené; žiadal 2×)
- [ ] používam · [ ] netreba — **Ctrl+J otvorí zoznam akcií a príkazov, ktorý sa filtruje písaním.** (ctrl-j-prikazy; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Ctrl+F v otvorenom chate nájde slovo a skočí naň.** (ctrl-f-v-chate; odstránené; žiadal 8×)

## Inbox

- [ ] používam · [ ] netreba — **Jedna schránka so všetkými chatmi: EduPage, Messenger, Instagram, WhatsApp, Discord aj maily.** (inbox-jeden-zoznam; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Riadok chatu ukazuje sieť, náhľad poslednej správy, počet neprečítaných a značku Práca, odložený alebo oznamy.** (inbox-riadok-chatu; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Chat s rozpísaným konceptom je v inboxe oranžový.** (inbox-koncept-oranzovy; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Človeka, skupinu, celý účet alebo mail označím ako Prácu, aby nové správy prišli hneď.** (praca-oznacenie; je; žiadal 7×)
- [ ] používam · [ ] netreba — **Filtre sietí v menu lišty inboxu ukazujú len siete, kde mám chat.** (inbox-filter-siete; zmenené; žiadal 2×)
- [ ] používam · [ ] netreba — **Pohľady inboxu: Maily, Archív, Pripomienky, Nízka priorita a Neprečítané cez Ctrl+J.** (inbox-pohlady; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Ctrl+E archivuje vybraný chat, a po archivovaní sa otvorí ďalší chat zo zoznamu.** (ctrl-e-archiv; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Ctrl+Shift+E archivovalo všetky prečítané chaty naraz.** (ctrl-shift-e-vsetky-citane; odstránené; žiadal 4×)
- [ ] používam · [ ] netreba — **Ctrl+U otvorí ďalší chat s neprečítanými správami na prvej novej správe.** (ctrl-u-dalsi-neprecitany; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Ctrl+Shift+S prepína zoznam na neprečítané alebo všetky chaty, aj prečítané.** (ctrl-shift-s-neprecitane; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Ctrl+Shift+U prepne chat na neprečítaný a späť; archívny mail sa neoznačí.** (ctrl-shift-u-oznacit; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Ctrl+L pripomenie chat neskôr: zmizne a vráti sa v zvolený čas.** (pripomenut-chat; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Pravý klik na riadok chatu ponúkne Pripomenúť, Nízka priorita, Archivovať, Galéria, Farba chatu a Spojiť.** (chat-pravy-klik; je; žiadal 1×)
- [ ] používam · [ ] netreba — **Chat označím ako nízku prioritu a dá sa to zrušiť.** (nizka-priorita; je; žiadal 1×)
- [ ] používam · [ ] netreba — **Stlmené chaty počítajú neprečítané správy a nie sú v nízkej priorite.** (stlmene-chaty; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Pohľad Čakám na mňa a Čakám na odpoveď, s pripomenutím alebo neskôr.** (cakam-na-mna; nejasné; žiadal 2×)

## Kontakty a ľudia

- [ ] používam · [ ] netreba — **Ctrl+M ukáže mapu ľudí, koho odkiaľ poznám, s priblížením kolieskom a touchpadom.** (mapa-ludi; je; žiadal 7×)
- [ ] používam · [ ] netreba — **Na mape napíšem názov družiny alebo meno a členovia sa zvýraznia.** (mapa-hladanie; je; žiadal 1×)
- [ ] používam · [ ] netreba — **Karta človeka na mape ukáže súrodencov prerušovanou čiarou.** (mapa-karta-suroudenci; je; žiadal 1×)
- [ ] používam · [ ] netreba — **Vetvy mapy majú farby ako kalendár; kliknutím na vetvu opravím zaradenie človeka.** (mapa-vetvy; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Učitelia zo školy a z minulých rokov sú na mape s predmetmi; triedna je označená.** (mapa-ucitelia; je; žiadal 1×)
- [ ] používam · [ ] netreba — **Klik na avatar človeka otvorí kartu s počtom správ, sériou dní, grafom po mesiacoch a hover kartou člena skupiny.** (karta-cloveka; je; žiadal 9×)
- [ ] používam · [ ] netreba — **Celý profil človeka s textom, statusmi WhatsAppu, Discord bio a účtami z každej siete.** (profil-cely; je; žiadal 9×)
- [ ] používam · [ ] netreba — **Prezývky ľudí, aby som ich vo Wefte volal inak ako v sieti.** (prezyvky; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Nepomenovaný kontakt sa ukáže ako @username alebo Bez mena, nie ako interné ID.** (nepomenovany-kontakt; zmenené; žiadal 1×)
- [ ] používam · [ ] netreba — **Názov (WA) za menom sa na WhatsApp správach a v skupinách už nezobrazuje.** (wa-nazov-skryt; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Človeka mimo kontaktov nájdem na jednej sieti cez Ctrl+N alebo Ctrl+K a napíšem mu aj jedným krokom.** (ludia-mimo-kontaktov; je; žiadal 7×)
- [ ] používam · [ ] netreba — **Chaty jedného človeka zo všetkých sietí sa spoja do jedného riadku, automaticky pri jasných menách, ručne cez Spojiť.** (spojene-chaty; je; žiadal 9×)
- [ ] používam · [ ] netreba — **V spojenom chate prepínam sieť, cez ktorú píšem.** (spojeny-chat-siet; je; žiadal 1×)
- [ ] používam · [ ] netreba — **Vidím, kto sa pridal alebo odišiel zo skupiny, a otvorím člena cez jeho meno.** (clenovia-skupiny; je; žiadal 4×)

## Kalendár

- [ ] používam · [ ] netreba — **Kalendáre z Kalendarixu s ich farbami, jedna udalosť namiesto kópií, a import a export .ics.** (kalendar-kalendarix; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Ctrl+D otvorí kalendár, týždenné zobrazenie bez spacích hodín.** (ctrl-d-kalendar; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Kalendár má pohľady deň, týždeň, mesiac, rok a zoznam; začína dneškom, hodiny 05 až 21, a predvolené zobrazenie sa dá zmeniť.** (kalendar-pohlady; je; žiadal 10×)
- [ ] používam · [ ] netreba — **Plný editor udalostí: uložiť cez Ctrl+Enter z ľubovoľného poľa; nová udalosť ide do naposledy použitého kalendára.** (kalendar-editor; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Opakované udalosti denne, týždenne, mesačne, pracovné dni; pri zmene zvolím Túto a ďalšie alebo Celú sériu.** (kalendar-opakovanie; je; žiadal 5×)
- [ ] používam · [ ] netreba — **Udalosť dostane kategóriu, farbu a druhú farbu ako v Kalendarixe; kategória Práca s farbou eSYST.** (kalendar-farby; je; žiadal 5×)
- [ ] používam · [ ] netreba — **V Nastaveniach pridávam a mažem kalendáre, vypínam predmety rozvrhu a skrývam kalendár len vo Wefte.** (kalendar-skryt-zdroje; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Pripomienka udalosti zvoní v ich čas, aj keď je okno zavreté; klik otvorí udalosť.** (kalendar-pripomienka; je; žiadal 5×)
- [ ] používam · [ ] netreba — **Správa s časom ponúkne Pridať do kalendára, s pravým názvom a koncom udalosti, ak je jasný.** (kalendar-z-sprav; je; žiadal 8×)
- [ ] používam · [ ] netreba — **Fotku v poznámke udalosti (napr. lístok, cestovný spoj) vidím pri udalosti.** (kalendar-foto; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Čas a miesto vidím pri názve udalosti.** (kalendar-cas-miesto; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Čas píšem 24-hodinovo všade a dátum ako 25.11.2026, nie mm/dd/yyyy.** (kalendar-format; zmenené; žiadal 4×)
- [ ] používam · [ ] netreba — **Rozvrh z EduPage v kalendári sám, so zastúpeniami a odpadnutými hodinami; len na čítanie.** (kalendar-rozvrh; je; žiadal 6×)
- [ ] používam · [ ] netreba — **Blížiace sa testy a skúšky z EduPage sa zapíšu do kalendára Testy sami.** (kalendar-skusky; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Kalendár Kalendarixu na x270 sa synchronizuje so zoznamom Weftu.** (kalendarix-sync-x270; zmenené; žiadal 2×)
- [ ] používam · [ ] netreba — **Kalendár je vedľa správ v jednej ploche; Ctrl+D presunie kurzor do kalendára a rozpísaný text ostane.** (kalendar-vedla-sprav; zmenené; žiadal 6×)
- [ ] používam · [ ] netreba — **Udalosť presuniem myšou na iný deň alebo čas a do iného kalendára; celodenná ostane celý deň aj po zmene letného času.** (kalendar-presun; zmenené; žiadal 3×)

## Feed

- [ ] používam · [ ] netreba — **Denný feed Ctrl+Shift+F je mriežka štvorcov z RSS, YouTube, X a Instagramu, najnovšie hore, s odznakom siete a tlačidlom Zobraziť ďalšie.** (feed-denny-prehlad; je; žiadal 7×)
- [ ] používam · [ ] netreba — **Feed sa otvorí vedľa otvoreného chatu; chat aj rozpísaný text ostanú, Esc feed zavrie.** (feed-vedla-chatu; je; žiadal 1×)
- [ ] používam · [ ] netreba — **Klik na dlaždicu feedu otvorí text položky; YouTube bez náhľadu, presný čas publikácie.** (feed-citacka; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Zdroje feedu rozdelím do kategórií s kartami; klávesy 1 až 6 presúvajú zdroj.** (feed-kategorie; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Pridávam zdroje RSS, Atom, kanály YouTube, X profily a OPML v Nastaveniach.** (feed-pridat-zdroj; je; žiadal 5×)
- [ ] používam · [ ] netreba — **YouTube vo feede ako zoznam názvov s časom a zhliadnutiami; celý zoznam odberov sa dá importovať z Takeoutu.** (feed-youtube; je; žiadal 5×)
- [ ] používam · [ ] netreba — **Vo feede len ľudia, ktorých sledujem, na X aj Instagrame, nie reposty.** (feed-len-sledovani; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Instagram v Feede s vlastným prihlásením a upozornením, keď vypadne, aj feed a stories.** (feed-instagram-prihlasenie; nejasné; žiadal 3×)
- [ ] používam · [ ] netreba — **Stories konkrétneho Instagram účtu sa dajú skryť a skrytie ostane aj offline; zmiznú, keď uplynie ich čas.** (feed-instagram-stories; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Sledovať alebo zrušiť sledovanie Instagram profilu z Weftu, aj pridať priateľa na Facebooku v malom okne.** (feed-instagram-sledovanie; je; žiadal 5×)
- [ ] používam · [ ] netreba — **Profil vo feede je jedna dlaždica s jeho príspevkami pod ňou.** (feed-profil-dlazdica; je; žiadal 1×)
- [ ] používam · [ ] netreba — **Feed sa obnoví a nezobrazuje staré príbehy.** (feed-obnova; nejasné; žiadal 2×)
- [ ] používam · [ ] netreba — **Po otvorení Weftu je nad feedom týždenný kalendár a pod ním feed.** (feed-kalendar-nad; nejasné; žiadal 1×)
- [ ] používam · [ ] netreba — **Vybrať, či sa aj správy zobrazujú, aj keď chcem zobraziť iba feed.** (feed-len-feed; je; žiadal 2×)

## Siete a prihlásenie

- [ ] používam · [ ] netreba — **WhatsApp pripojím cez QR kód alebo párovacie číslo.** (whatsapp-pripojenie; je; žiadal 3×)
- [ ] používam · [ ] netreba — **WhatsApp skupiny vidím vo Wefte a založím novú skupinu z Ctrl+N: vyberiem ľudí, meno a potvrdím.** (whatsapp-skupiny; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Prihlasovacie okno Instagramu ide cez asus tunel, aj pri blokovanom facebook.com, a každé okno zastaví len svoj tunel.** (instagram-prihlasenie-okno; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Odpojený účet (Instagram, Messenger, Gmail) sa dá znova prihlásiť bez odstránenia; každý odhlásený most ponúkne Znova prihlásiť.** (prihlasenie-znova; je; žiadal 7×)
- [ ] používam · [ ] netreba — **Keď Instagram chce overenie, okno povie slovensky, čo treba, a kód z Instagramu sa zobrazí.** (instagram-overenie; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Opraviť písanie správ na Instagrame a zistiť príčinu.** (instagram-pisanie; nejasné; žiadal 2×)
- [ ] používam · [ ] netreba — **Discord v inboxe aj staré kanály cez most.** (discord-most; je; žiadal 1×)
- [ ] používam · [ ] netreba — **Most neposiela odpoveď, ktorá by založila nebezpečné vlákno na Discorde.** (discord-odpoved-bez-vlakna; je; žiadal 1×)
- [ ] používam · [ ] netreba — **Discord servery zapnem a vypnem jednotlivo v Nastaveniach; vidím logo servera a ktoré sa môžu zobraziť.** (discord-servery; je; žiadal 7×)
- [ ] používam · [ ] netreba — **Kanály Discord servera niesli meno servera.** (discord-nazvy-kanalov; nejasné; žiadal 1×)
- [ ] používam · [ ] netreba — **Zoznam priateľov z Discordu len na čítanie; Discord priateľom píšem z Ctrl+N; DM bez kliku za mňa (beta).** (discord-priatelia-dm; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Staré Discord DM, oznamy, prílohy, zápisnice PDF a staré správy v kanáloch sa otvoria vo Weftu aj cez weft; DM sa otvoria bez limitu 5.** (discord-stare-spravy; je; žiadal 7×)
- [ ] používam · [ ] netreba — **Matrix ako sieť v beta verzii: účet na inom homeserveri, šifrovanie, pripojenie heslom alebo tokenom.** (matrix-siet; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Priama Matrix konverzácia medzi dvoma domácimi servermi bez verejnej IP.** (matrix-priamy-chat; nejasné; žiadal 2×)
- [ ] používam · [ ] netreba — **Správy, reakcie, úpravy a mazanie na Matrixe sa prenesú; súbory a obrázky sa otvoria a moje ide zašifrované; čítanie a písanie sa ukáže priateľovi.** (matrix-spravy; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Správa, ktorú Matrix neprijme alebo Weft nevie dešifrovať, dostane poznámku vo Weft.** (matrix-chyby; je; žiadal 1×)
- [ ] používam · [ ] netreba — **Telefón spojím s Weftom: SMS a notifikácie vybraných appiek, písanie z Weftu cez telefón (beta).** (telefon; je; žiadal 7×)
- [ ] používam · [ ] netreba — **V Nastaveniach má každá sieť jeden riadok; Účty pripojím a odpojím na jednom mieste, skryjem účty, ktoré fungujú.** (ucty-jeden-riadok; je; žiadal 6×)
- [ ] používam · [ ] netreba — **Pozvaný hosť má na Karchiho serveri vlastný Weft s vlastnými sieťami a dátami, nevidí Známky, Kalendár, Automatizácie ani mapu ľudí.** (hostia; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Prvá obrazovka: Mám pozvánku, Mám už účet, jazyk; zlý kód má vlastnú hlášku; pri prvom spustení výber histórie.** (onboarding; je; žiadal 7×)
- [ ] používam · [ ] netreba — **Pridať ľubovoľný účet cez konektor, napr. Vinted, SMS, Wi-Fi SMS, bot alebo AI.** (konektor-lubovolny-ucet; nejasné; žiadal 4×)
- [ ] používam · [ ] netreba — **Outlook a Teams pripojím cez Microsoft, povolím všetko naraz alebo po jednej funkcii; stránka /consent ukáže chýbajúce oprávnenia; viac Microsoft účtov.** (microsoft-povolenia; je; žiadal 11×)
- [ ] používam · [ ] netreba — **Teams chaty, skupiny a stretnutia v jednom mieste so správami a hovormi; každý chat s miestnosťou a históriou v archíve; stretnutie v kalendári.** (teams-chaty; je; žiadal 5×)
- [ ] používam · [ ] netreba — **Hovor v Teams sa ukáže ako hovor a tlačidlo hovoru otvorí chat v Teams.** (teams-hovor; je; žiadal 3×)

## EduPage

- [ ] používam · [ ] netreba — **Novú správu na EduPage pošlem triede, skupine, predmetu, spolužiakom alebo učiteľovi, aj s prílohou.** (edupage-nova-sprava; je; žiadal 7×)
- [ ] používam · [ ] netreba — **Pri odpovedi na EduPage vyberiem, či ide len autorovi, alebo všetkým.** (edupage-odpoved; je; žiadal 5×)
- [ ] používam · [ ] netreba — **Prílohy z EduPage: obrázok na mieste, súbor na stiahnutie pod pôvodným menom, nad 25 MB odkaz na EduPage.** (edupage-prilohy; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Keď EduPage odpoveď neodíde, vidím ju ako neodišlú a viem ju vziať späť.** (edupage-neodisla; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Školské oznamy sú vlákna so zvončekom s názvom podľa udalosti; správy, oznamy, známky a potvrdenia sú v jednej miestnosti; odosielateľ EduPage.** (edupage-oznamy; je; žiadal 5×)
- [ ] používam · [ ] netreba — **Domáce úlohy z EduPage s názvom, termínom a súbormi zo zadania sú v inboxe a v kalendári.** (edupage-ulohy; je; žiadal 5×)
- [ ] používam · [ ] netreba — **Ctrl+G otvorí známky z EduPage v paneli so skutočnými predmetmi a farbami; nová známka sa objaví hneď.** (edupage-znamky; je; žiadal 6×)
- [ ] používam · [ ] netreba — **Prihlásenie na EduPage vo Wefte po slovensky krok po kroku, s chybami v appke.** (edupage-prihlasenie; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Nastavím, ktoré oznamy idú do inboxu, na tichu sa skryjú, a vidím svoje predmety.** (edupage-pravidla; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Príchody a obedy z EduPage prídu do Weftu, ak ich zapnem, a len za posledných 24 hodín.** (edupage-prichody-obedy; je; žiadal 1×)
- [ ] používam · [ ] netreba — **Oznámenie o súťaži má tlačidlo Ohlásiť účasť, ktoré otvorí EduPage formulár.** (edupage-sutaz; nejasné; žiadal 1×)

## Mail

- [ ] používam · [ ] netreba — **Pripojím ľubovoľný počet Gmail účtov cez Google alebo heslo aplikácie; účet označený beta a jasná chyba, keď Google odmietne.** (gmail-pripojenie; je; žiadal 10×)
- [ ] používam · [ ] netreba — **Účet, ktorému Google zrušil heslo, ukáže dôvod a hore lištu Gmail je odpojený.** (gmail-odpojeny-ucet; nejasné; žiadal 1×)
- [ ] používam · [ ] netreba — **Prihlasovacie a jednorazové kódy z mailov, aj Gmail kód cez Web Push a kód na vyzdvihnutie zásielky, v jednom malom okne.** (kody-prihlasovacie; je; žiadal 12×)
- [ ] používam · [ ] netreba — **Prihlasovacie odkazy z mailu (napr. Claude, Wolt) sa otvoria v prehliadači v tom istom okne a odkaz v mailu je klikateľný.** (prihlasovacie-odkazy; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Promo a sociálna pošta vybraných Gmail účtov ide do koša; mail, ktorý už má chat, ide do koša cez konektor.** (mail-cistenie; je; žiadal 5×)
- [ ] používam · [ ] netreba — **Maily v inboxe podľa Inbox Zero: surová schránka pre Gmail s typmi, odhlásiť odber, odhlásená pošta do koša.** (inbox-zero-gmail; nejasné; žiadal 3×)
- [ ] používam · [ ] netreba — **Mazať maily z Weftu.** (mazanie-mailov; nejasné; žiadal 2×)
- [ ] používam · [ ] netreba — **Nový mail z Gmailu alebo Outlooku z Weftu aj s prílohami; odosielajúci účet je vidno.** (mail-novy; je; žiadal 5×)
- [ ] používam · [ ] netreba — **Odpoveď na mail pošlem do toho istého vlákna; pri rozpísanej odpovedi na tú istú adresu sa pýta.** (mail-odpoved-vo-vlakne; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Mailový koncept ide do odložených s označením Do mailu; odoslanie ho ohlási zmiznutie; koncept od agenta sa ukáže vo Wefte.** (mail-koncept; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Maily ukazujú celú poštu z Gmailu a Outlooku, najnovšie hore, obnovia sa každých 20 sekúnd.** (mail-zoznam; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Staré aj nové Gmail správy oboch účtov sú vo Weftu viditeľné a vyhľadateľné; prílohy sa uložia pri správnej správe.** (gmail-historia-prilohy; nejasné; žiadal 2×)
- [ ] používam · [ ] netreba — **Objednávky a balíky z mailov (Vinted, Packeta, Gmail, AliExpress) sa sledujú v chate na čítanie, aby sa nemiešali s inboxom.** (objednavky-z-mailov; je; žiadal 6×)
- [ ] používam · [ ] netreba — **Celá Outlook pošta je vo Weftu v archíve, odpoveď mailom priamo z Weftu; neotvorený riadok ukáže Zisťujem a pri chybe Most Microsoftu neodpovedá.** (outlook-mail; je; žiadal 5×)

## Upozornenia

- [ ] používam · [ ] netreba — **Správy chcem vidieť len v určitých časoch, napr. 2x alebo 1x denne, 3x denne, 1 až 8 okien, časy 9 a 18; EduPage naživo alebo v tých istých časoch.** (citacie-okna; je; žiadal 16×)
- [ ] používam · [ ] netreba — **Oko Ukázať pustí zadržané správy do okna, ktoré práve beží, a ukáže, dokedy; Ukázať teraz ich zobrazí hneď.** (oko-ukazat; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Režim Hneď, aby všetko prišlo okamžite.** (rezim-hned; odstránené; žiadal 2×)
- [ ] používam · [ ] netreba — **Prichádzajúci hovor zvoní, a Nezvoniť na inom zariadení stíši zvonenie aj tu.** (zvonenie-hovoru; je; žiadal 3×)

## Desktop a x270

- [ ] používam · [ ] netreba — **Desktopová appka na Windows v Tauri, nie v Electrone.** (desktop-tauri-windows; zmenené; žiadal 2×)
- [ ] používam · [ ] netreba — **Weft.exe ako inštalátor pre Windows, ktorý otvorí Weft server a odinštaluje sa čisto.** (desktop-weft-exe; zmenené; žiadal 2×)
- [ ] používam · [ ] netreba — **Weft nainštalujem na jeden stroj jedným skriptom.** (install-skript; je; žiadal 1×)
- [ ] používam · [ ] netreba — **Zatvorenie okna Weftu a Ctrl+Q ukončia Weft aj so všetkými oknami.** (desktop-zatvorenie-ukonci; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Zatvorenie okna Weftu ho skryje a Weft zostane otvorený s upozorneniami.** (desktop-zatvorenie-skryje; odstránené; žiadal 3×)
- [ ] používam · [ ] netreba — **Weft beží len raz na desktope; desktop otvorí len http(s) adresu servera a povie, čo je zle.** (desktop-jedna-instancia; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Super+A otvorí Weft s pôvodným profilom bez glitchu plochy; Super+W zatvorí Weft.** (desktop-super-klavesy; nejasné; žiadal 4×)
- [ ] používam · [ ] netreba — **Nástenku otvorím cez Ctrl+B a položky ostanú aj po zatvorení appky (najviac 200).** (nastenka; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Súbor alebo text pošlem na nástenke bez vyberania zariadenia cez LocalSend; prijatý ide do Stiahnuté a opakuje sa len na chýbajúce.** (nastenka-posielanie; je; žiadal 6×)
- [ ] používam · [ ] netreba — **Weft na x270 sa spustí a ukáže správy.** (desktop-x270-start; nejasné; žiadal 1×)
- [ ] používam · [ ] netreba — **Dám vedieť, že vyšla nová verzia, bez straty konceptov a rozpracovaných okien.** (desktop-verzia-upozornenie; je; žiadal 1×)

## Offline a história

- [ ] používam · [ ] netreba — **Otváram a píšem aj bez siete z kópie na tomto počítači; bez siete inbox a časy videnia z uloženej kópie, a od kedy je offline.** (offline-kopia; je; žiadal 8×)
- [ ] používam · [ ] netreba — **Text napísaný bez siete čaká a odíde sám, keď sa pripojím.** (offline-text-caka; je; žiadal 1×)
- [ ] používam · [ ] netreba — **Celú históriu chatov mám aj offline.** (offline-cela-historia; nejasné; žiadal 3×)
- [ ] používam · [ ] netreba — **Starý obsah chatov je v archíve a načíta sa na požiadanie; chaty siahajúce ďalej než mostík sú z archívu na Karchiho serveri.** (archiv-stare-spravy; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Zoznam chatov obsahuje aj staršie chaty z archívu, nie len posledné.** (archiv-zoznam-chatov; nejasné; žiadal 2×)
- [ ] používam · [ ] netreba — **Staršie rozhovory z archívu sú len na čítanie, bez reakcií, odpovede a menu; staré Discord DM sa otvoria až po novej správe.** (archiv-iba-citanie; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Keď posuniem chat nahor, načítajú sa staršie správy z mostíka a archívu po stránkach; pri diere v histórii riadok Tu chýbajú správy.** (archiv-stranky; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Fotky a videá zo starých stránok zostanú v archíve a ukážu sa ako obrázok alebo video, nie ako súbor.** (archiv-prilohy; je; žiadal 7×)
- [ ] používam · [ ] netreba — **Človeku zo starého archívneho chatu napíšem jedným klikom alebo otvorím starý Instagram chat ako živý; archivované chaty chcem písať.** (archiv-napisat; je; žiadal 6×)
- [ ] používam · [ ] netreba — **Na x270 je každú hodinu kópia celej histórie ako textové súbory a archive.db.** (archiv-kopia-x270; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Importujem exporty Messengeru a WhatsAppu, zachovám nedostupné správy, prílohy zo starého exportu a správu s 32 prílohami.** (archiv-import; je; žiadal 7×)
- [ ] používam · [ ] netreba — **Históriu z Beeper Desktopu prenesiem do Weftu: plán sietí, Preniesť a Zrušiť, percentá, Hotovo; opakovaný prenos nič nezdvojí.** (beeper-prenos; je; žiadal 10×)
- [ ] používam · [ ] netreba — **Počas prenosu Beeperu sa archív už nezastavuje.** (beeper-archiv-pauza; odstránené; žiadal 1×)

## Nastavenia

- [ ] používam · [ ] netreba — **Nastavenia majú karty Správy, EduPage, Kalendár, Feed, Účty, Prístupnosť a Jazyk; otvorím ich cez Ctrl+,.** (nastavenia-karty; je; žiadal 4×)
- [ ] používam · [ ] netreba — **Nastavenia a zoznam príkazov sa nevracajú na začiatok pri kliku.** (nastavenia-scroll; je; žiadal 5×)
- [ ] používam · [ ] netreba — **Weft po slovensky alebo anglicky, prepínam v Nastaveniach → Správy → Jazyk, voľba platí pre zariadenie.** (jazyk-ui; je; žiadal 5×)
- [ ] používam · [ ] netreba — **Weft vyzerá ako moja plocha s tmavým pozadím, aj kalendár v tmavej téme.** (tmava-tema; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Odhlásiť sa z Weftu v Nastaveniach → Účty.** (odhlasenie-weft; je; žiadal 1×)

## Prístupnosť

- [ ] používam · [ ] netreba — **Sekcia Prístupnosť v Nastaveniach s voľbou pre toto zariadenie.** (nastavenia-pristupnost; je; žiadal 1×)
- [ ] používam · [ ] netreba — **Čítačka povie, či je médium obrázok, video, GIF alebo nálepka.** (accessibility-media-labels; je; žiadal 1×)
- [ ] používam · [ ] netreba — **Po chybnom prihlásení ostane fokus v hesle a čítačka povie chybu.** (accessibility-login-focus; nejasné; žiadal 1×)

## Iné

- [ ] používam · [ ] netreba — **Ctrl+/ ukáže kartu so všetkými skratkami.** (ctrl-slash-skratky; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Príkaz weft v termináli: chaty, neprečítané, hľadanie, písanie, plánovanie kalendára a posielanie súborov.** (weft-cli; je; žiadal 5×)
- [ ] používam · [ ] netreba — **Chat s Hermesom, mojím asistentom, v inboxe.** (hermes-chat; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Pixelové ikony v celom Weftu a menu s ikonami, s oddeľovačmi a farbami siete.** (pixel-ikony; je; žiadal 5×)
- [ ] používam · [ ] netreba — **Menu pod hlavičkou má limit výšky a rolovanie.** (menu-vyska; nejasné; žiadal 2×)
- [ ] používam · [ ] netreba — **Horný pruh s lištou Weft a tlačidlom Nastavenia je preč; obsah začína hore.** (horny-pruh; odstránené; žiadal 1×)
- [ ] používam · [ ] netreba — **Automatizácie: procesy zo všetkých strojov ako karty, chyby navrchu, súhrn procesov na strojoch.** (automatizacie-zoznam; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Dlaždice strojov s živými číslami: CPU, RAM, teplota, batéria a odber vo wattoch.** (automatizacie-stroje; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Detail procesu: skopírujem príkaz tlačidlom, čas spustenia po ľudsky, zmazanie až po potvrdení.** (automatizacie-detail; je; žiadal 3×)
- [ ] používam · [ ] netreba — **Ctrl+F na stránke Automatizácie nájde technický názov procesu.** (automatizacie-hladanie; je; žiadal 2×)
- [ ] používam · [ ] netreba — **Nastavenie vstavaného prehliadača v aplikácii.** (in-app-prehliadac; nejasné; žiadal 2×)
