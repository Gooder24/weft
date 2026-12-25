# Weft na telefóne: čo chýba, aby bol ako bežná appka

Karchi, 25. 12. 2026: aké štandardy spĺňajú iné appky na Androide a iPhone a čo z toho Weftu chýba. Je to štúdia:
v kóde sa nič nezmenilo. Prešli sme zdrojový kód 24 otvorených appiek, pravidlá Applu a Googlu a samotný Weft
s vymyslenými chatmi.

## 1. Jednou vetou

Weft na telefóne má byť appka s ikonou na ploche, v ktorej Späť vždy zavrie to, čo je navrchu, všetko sa dá trafiť
palcom, klávesnica nič neschová a dôležitá správa zazvoní.

## 2. Štandardy: čo robia iní a čo Weft

Skúšané 25. 12. 2026 v Chromiu s dotykom v rozmeroch 390 × 844 a 320 × 568 a v Chrome 124 na Androide 15
(emulátor). Čísla v zátvorke vedú na zoznam v časti 3.

![Weft v Chrome na Androide: pri klávesnici zmizla hlavička chatu, ponuka chatu ostala visieť nad zoznamom, podržanie správy označí slovo a otvorí hľadanie Googlu, na plochu sa dá pridať len odkaz](android.png)

### Ovládanie

| ⚪ Štandard | 🔵 Ako to majú iní | 🟣 Weft dnes | 🟤 Chýba? |
|---|---|---|---|
| Späť zavrie to, čo je navrchu | Android to žiada ([pravidlá kvality][acq], `Back_Gesture_Nav`). Telegram Web A robí z každého okna [krok histórie][wa-back], Web K má [zásobník okien][wk-nav]. Phanpy mal [tú istú chybu s fotkou][ph-45]. | Z chatu na zoznam ide. Z Nastavení, hľadania, novej správy, Mailov, Feedu a karty Kalendár **odíde z Weftu**. S otvorenou ponukou, emoji alebo fotkou zavrie chat a okno **ostane visieť** nad zoznamom. | **Áno (1)** |
| Klávesnica nič neschová | Od Chrome 108 klávesnica stránku nezmenší, [len ju posunie][vp]; iPhone robí to isté. Web A preto [počíta výšku sám][wa-kb]. | Pole na písanie vidno, ale hlavička chatu (meno, šípka späť) odíde mimo displeja. | **Áno (2)** |
| Text v poli aspoň 16 px | Pod 16 px iPhone pri ťuknutí priblíži celú stránku; Web K to [rieši výslovne][wk-16]. | 14 px. | **Áno (2)** |
| Dá sa trafiť palcom | Apple [44 × 44, najmenej 28 × 28][hig]; Android [48 dp][acq]; Zulip má [44][zu-44]. | V chate je pod 44 px 14 z 15 tlačidiel (väčšinou 36), v kalendári sú niektoré vysoké 19 px. Riadky chatov sú v poriadku (56). | **Áno (3)** |
| Čitateľné písmo | Apple: [bežne 17, najmenej 11][hig]. | Bežne 14. Kalendár 9, v týždni 8 a názvy sú odseknuté. | **Áno (3, 6)** |
| Podržanie správy otvorí ponuku | Element X [zavibruje a ukáže ponuku][ex-menu]; Phanpy pri podržaní [vypína ponuku systému][ph-callout]. | Ponuka sa otvorí, ale zároveň sa označí slovo a zospodu vyskočí hľadanie Googlu. V ponuke nie je Odpovedať, to je len po ťuknutí. | **Áno (3)** |
| Potiahnutie správy = odpoveď | Signal ([64 dp][si-swipe]), Element X ([50 bodov a zavibrovanie][ex-swipe]), FluffyChat ([64][fl-swipe]), [Telegram Web A][wa-swipe]. | Nič. | **Áno (4)** |
| Potiahnutie chatu = archív | [Signal na iPhone][si-list], [Signal na Androide][si-arch]. Thunderbird k tomu dáva [náhradu pre čítačku][tb-a11y]. | Nič; dá sa cez podržanie riadku. | **Áno (4)** |
| Fotka sa listuje a zatvára ťahom | [Telegram Web A][wa-media]. | Listuje len šípka. Meno a dátum v hlavičke sa lámu do štyroch riadkov. | **Áno (4)** |
| Prechod medzi obrazovkami | Web A [ťahá obrazovku za prstom][wa-swctl]; kto má vypnutý pohyb, ten ho nevidí ([Element X][ex-motion]). | Obrazovky sa len prepnú. | Áno (9) |
| Vibrovanie | [Web A][wa-vib], [Phanpy][ph-hap]. Na iPhone webová vibrácia [nie je][bcd-nav]. | Takmer nikde. | Drobnosť (9) |

### Appka v telefóne

| ⚪ Štandard | 🔵 Ako to majú iní | 🟣 Weft dnes | 🟤 Chýba? |
|---|---|---|---|
| Ikona na ploche, bez lišty prehliadača | [Web A][wa-man], [Web K][wk-man], [Elk][elk-man]. | Chrome ponúkne len „Create shortcut“, teda odkaz. iPhone od verzie 26 otvorí ako appku [každú stránku pridanú na plochu][ios26]. | **Áno (2)** |
| Výrez a spodná čiara displeja | [Web A][wa-safe], [Phanpy][ph-safe]. | Miesto pre ne nie je zapnuté. | **Áno (2)** |
| Prehliadač nenúka preklad | [Web A][wa-notr] ho vypína. | V anglickom telefóne „Translate page?“ zakryje hlavičku. | **Áno (2)** |
| Upozornenie na správu | Všetky natívne; na webe [Web A][wa-push] a [Web K][wk-push]. Na iPhone [od 16.4 a len z plochy][wk-ios]. | Pri zatvorenom Wefte len jednorazové kódy. Správa neupozorní nikdy. | **Áno (5)** |
| Odpoveď priamo z upozornenia | Android ju od správ [žiada][acq] (`Conversation_Quality`): [Element X Android][ex-reply], [iOS][ex-reply-ios]. Na webe má tlačidlá v upozornení Android, [iPhone nie][bcd-notif]. | Nie. | Áno, na iPhone len s natívnou appkou |
| Číslo na ikone | [Web A][wa-badge]. Web to vie na iPhone z plochy, [v Chrome na Androide nie][bcd-nav]. | Nie. | Áno (5) |
| Zdieľanie do appky | [Web A][wa-share], [Elk][elk-share], [Element X][ex-share], [Signal][si-share]. Webová appka to vie na Androide, [na iPhone nie][bcd-share]. | Nie. | Áno (7) |
| Hlasovky | Web A si zvuk [kóduje sám][wa-voice]; Signal ruší nahrávanie [potiahnutím][si-voice]. | Nahráva. iPhone vie ten formát až [od 18.4][wk-184]; starší zrejme nenahrá. | Čiastočne (8) |
| Funguje bez siete | Natívne držia správy v telefóne. | Áno, celá história. | Nie |
| Aktualizácia | Obchod; Signal aj [mimo obchodu][si-apk]. | Sama, sťahuje len rozdiel. | Nie, lepšie než iní |

### Rýchlosť, prístupnosť, batéria

| ⚪ Štandard | 🔵 Ako to majú iní | 🟣 Weft dnes | 🟤 Chýba? |
|---|---|---|---|
| Štart | Google berie za zlé: [studený 5 s, teplý 2 s, horúci 1,5 s][vit]. Nad 2 s má appka [ukázať, že sa načítava][acq]. | 1,1 s na 4× spomalenom počítači ([merania](../../rychlost-2026-12.md)). Na telefóne nemerané. | Zmerať (10) |
| Plynulosť | Obrázok do [16 ms, nikdy nad 700 ms][jank]; web má odpovedať [do 200 ms][inp]. | Písmeno 35 ms, otvorenie chatu 80 ms na 4× spomalenom počítači. | Nie, len zmerať na telefóne (10) |
| Ako merajú | Signal [štart][si-bench] a otvorenie chatu, Wire „[nie na emulátore][wi-bench]“. Pevný limit, ktorý by zhodil test, sme nenašli u nikoho. | Limity máme a stráži ich kontrola, ale len v počítači. | Weft je tu prísnejší |
| Čítačka obrazovky | Element X [kontroluje každú obrazovku strojom][ex-a11y]. | Tlačidlá majú mená, ale s klávesmi: „Odoslať (Enter). Pravým klikom neskôr (Ctrl+Shift+Enter)“. Skratky Ctrl vidno aj v ponukách. | Áno (3) |
| Väčšie písmo zo systému | [Zulip][zu-text]; Apple chce [aspoň 200 %][hig]. | Veľkosti sú pevné. | Áno (10) |
| Batéria a pamäť | Natívne sa budia len upozornením ([Element X][ex-bg]). | Zatvorený Weft nerobí nič. Pri plnej pamäti systém stránku zahodí a znova ju načíta. | Zmerať (10) |

![Weft v rozmere 390 × 844: ponuka so skratkami Ctrl, týždeň v kalendári s nečitateľnými názvami, fotka so zalomenou hlavičkou](dnes-390.png)

## 3. Čo chýba, od najvýhodnejšieho

Hore je to, čo dá najviac za najmenej práce. Všetko ide vo webovej verzii, bez obchodu a bez platenia.

| ⚪ Číslo | 🔵 Čo spraviť | 🟣 Čo Karchi získa | 🟤 Práca |
|---|---|---|---|
| **1** | Späť zavrie, čo je navrchu: ponuku, fotku, emoji, Nastavenia, hľadanie, Maily, Feed, kalendár | Weft sa prestane sám zatvárať | malá |
| **2** | Ikona na ploche bez lišty prehliadača, hlavička chatu ostane aj pri klávesnici, iPhone nepriblíži stránku, prehliadač nenúka preklad | Vyzerá ako appka; bez toho nejdú upozornenia na iPhone | malá |
| **3** | Na dotyku tlačidlá 44 až 48 px a väčšie písmo, žiadne skratky Ctrl, podržanie správy otvorí len ponuku, aj s Odpovedať | Menej preklepov palcom | malá až stredná |
| **4** | Potiahnutie správy = odpoveď, chatu = archív alebo odložiť, fotky = ďalšia alebo zavrieť | Ovládanie, na ktoré je zvyknutý | stredná |
| **5** | Upozornenia do telefónu, len pre Prácu, Na chvíľu a kódy; na iPhone aj číslo na ikone | Dôležité zazvoní, zvyšok ďalej čaká na okno | stredná |
| **6** | Kalendár pre telefón: deň alebo tri dni, čitateľné písmo | Dá sa čítať aj týždeň, nie len zoznam | stredná |
| **7** | Zdieľať fotku či odkaz z inej appky do Weftu (len Android) | Netreba nič kopírovať | stredná |
| **8** | Hlasovky aj na staršom iPhone, zrušenie potiahnutím | Hlasovka nezlyhá | stredná |
| **9** | Prechody medzi obrazovkami a jemné vibrovanie | Pocit, nie funkcia | stredná |
| **10** | Zmerať štart, batériu a pamäť na skutočnom telefóne, písmo podľa systému | Limity ako na počítači | stredná, treba telefón |

**Odporúčanie: najprv 1 + 2 + 3 naraz, potom 4 a 5.** Predpoklad v bode 5: okná na čítanie platia aj v telefóne,
takže bežná správa nezazvoní.

Na čo si dať pozor podľa chýb iných: Elk sa na iPhone po uspaní [neobnovil sám][elk-750], Phanpy pri ťahaní nadol
[načítal celú appku][ph-207], potiahnutie Späť sa bilo [s ponukou po podržaní][ph-113] a Telegramu na iPhone
[skáče zoznam správ][wa-117].

## 4. Ktorou cestou

| ⚪ Cesta | 🔵 Cena | 🟣 Čo získa navyše | 🟤 Čo nebude vedieť nikdy |
|---|---|---|---|
| **A. Webová appka na ploche** | 0 € | Všetko z časti 3; jeden kód pre všetko, nová verzia hneď | iPhone: odpoveď z upozornenia, zdieľanie do Weftu, vibrácia. Android: číslo na ikone. Nikde: widget, práca na pozadí. |
| **B. Obal okolo webu** (Tauri) | Android mimo obchodu 0 €. Google Play [25 $ raz][play-fee]. Apple [99 $ ročne][apl-fee]. | Odpoveď z upozornenia a zdieľanie aj na iPhone, oboje s kúskom natívneho kódu | Bude to stále web: rovnaké plynulé ťahanie ako natívna appka nezaručí |
| **C. Natívna appka** | Poplatky ako B a dva ďalšie celé Wefty na údržbu | Najlepší pocit, widgety | Žiadna technická hranica, ale každú novinku treba robiť trikrát |

**Odporúčanie: A teraz.** B pre Android, až keď bude po bode 5 chýbať odpoveď z upozornenia. C nie.

Prečo nie hneď obchod:

- **Apple.** Pravidlo 4.2 odmieta „[prebalenú webstránku][apl-rev]“ a 5.2.2 chce povolenie od služieb, ktoré appka
  ukazuje. Weft ho od Messengera, Instagramu ani WhatsAppu nemá. Bez platenia vydrží appka v telefóne
  [7 dní][apl-free] a musí sa inštalovať znova.
- **Google Play.** Nový osobný účet musí mať najprv [12 testerov 14 dní po sebe][play-test].
- **Android mimo obchodu** ide aj dnes (tak sa inštaluje Weft Telefón). Google však zavádza
  [overovanie vývojárov][adv]: v prvých štyroch krajinách od 30. 9. 2026, inde postupne od roku 2027. Potom bude
  treba bezplatný účet alebo zložitejšia inštalácia.
- **Tauri** (Electron nie) vie na telefóne [odpoveď z upozornenia][tauri-n], ale upozornenia zo servera len cez
  [doplnky iných ľudí][tauri-p].

## 5. Čo nie je overené

1. **Skutočný iPhone ani Safari sme nemali.** Priblíženie pri 14 px, hlasovky, výrez a upozornenia na iPhone sú
   podľa dokumentácie a kódu iných.
2. **Skutočný Android tiež nie**, len emulátor so starším Chrome 124. Rýchlosť, batéria a pamäť na telefóne nie sú
   merané.
3. Fotku, Maily, Feed, kalendár a emoji s tlačidlom Späť sme skúšali v Chromiu s dotykom; na Androide Nastavenia a
   ponuku chatu.
4. Upozornenia na telefóne chcú adresu s platným certifikátom. Či stačí súkromná adresa Weftu, treba skúsiť pred
   bodom 5.
5. Či sa dá na Androide písať odpoveď priamo do webového upozornenia, sme nenašli potvrdené.
6. TalkBack a VoiceOver nikto nepočúval, čítali sme len mená prvkov, ktoré dostanú.
7. Kód iných appiek sme čítali, nespúšťali. Pri chýbajúcom limite rýchlosti to znamená „nenašli sme“, nie „nemajú“.

Prečítané: Signal, Telegram, Element X, Delta Chat, Wire a Nextcloud Talk (Android aj iOS), FluffyChat,
Conversations, Zulip, Mattermost, SimpleX, Thunderbird, Telegram Web A a K, Element Web, Cinny, Elk, Phanpy.

[acq]: https://developer.android.com/docs/quality-guidelines/core-app-quality
[hig]: https://developer.apple.com/design/human-interface-guidelines/accessibility
[vp]: https://developer.chrome.com/blog/viewport-resize-behavior
[vit]: https://developer.android.com/google/play/vitals/launch-time
[jank]: https://developer.android.com/topic/performance/vitals/render
[inp]: https://web.dev/articles/inp
[wk-ios]: https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/
[ios26]: https://webkit.org/blog/16993/news-from-wwdc25-web-technology-coming-this-fall-in-safari-26-beta/
[wk-184]: https://webkit.org/blog/16574/webkit-features-in-safari-18-4/
[bcd-nav]: https://github.com/mdn/browser-compat-data/blob/main/api/Navigator.json
[bcd-notif]: https://github.com/mdn/browser-compat-data/blob/main/api/Notification.json
[bcd-share]: https://github.com/mdn/browser-compat-data/blob/main/manifests/webapp/share_target.json
[play-fee]: https://support.google.com/googleplay/android-developer/answer/6112435?hl=en
[play-test]: https://support.google.com/googleplay/android-developer/answer/14151465?hl=en
[apl-fee]: https://developer.apple.com/programs/whats-included/
[apl-free]: https://developer.apple.com/support/compare-memberships/
[apl-rev]: https://developer.apple.com/app-store/review/guidelines/
[adv]: https://android-developers.googleblog.com/2026/03/android-developer-verification-rolling-out-to-all-developers.html
[tauri-n]: https://v2.tauri.app/plugin/notification/
[tauri-p]: https://github.com/Choochmeque/tauri-plugin-notifications
[ph-45]: https://github.com/cheeaun/phanpy/issues/45
[ph-207]: https://github.com/cheeaun/phanpy/issues/207
[ph-113]: https://github.com/cheeaun/phanpy/issues/113
[elk-750]: https://github.com/elk-zone/elk/issues/750
[wa-117]: https://github.com/Ajaxy/telegram-tt/issues/117
[wa-back]: https://github.com/Ajaxy/telegram-tt/blob/ebbfd41d2f0836ab7667e011b20dcf4677ccf523/src/hooks/useHistoryBack.ts#L167
[wa-kb]: https://github.com/Ajaxy/telegram-tt/blob/ebbfd41d2f0836ab7667e011b20dcf4677ccf523/src/util/windowSize.ts#L48
[wa-swipe]: https://github.com/Ajaxy/telegram-tt/blob/ebbfd41d2f0836ab7667e011b20dcf4677ccf523/src/components/middle/message/hooks/useOuterHandlers.ts#L172
[wa-swctl]: https://github.com/Ajaxy/telegram-tt/blob/ebbfd41d2f0836ab7667e011b20dcf4677ccf523/src/util/swipeController.ts#L19
[wa-media]: https://github.com/Ajaxy/telegram-tt/blob/ebbfd41d2f0836ab7667e011b20dcf4677ccf523/src/components/mediaViewer/MediaViewerSlides.tsx#L375
[wa-man]: https://github.com/Ajaxy/telegram-tt/blob/ebbfd41d2f0836ab7667e011b20dcf4677ccf523/plugins/webManifest.ts#L71
[wa-share]: https://github.com/Ajaxy/telegram-tt/blob/ebbfd41d2f0836ab7667e011b20dcf4677ccf523/plugins/webManifest.ts#L58
[wa-safe]: https://github.com/Ajaxy/telegram-tt/blob/ebbfd41d2f0836ab7667e011b20dcf4677ccf523/src/styles/_variables.scss#L405
[wa-notr]: https://github.com/Ajaxy/telegram-tt/blob/ebbfd41d2f0836ab7667e011b20dcf4677ccf523/index.html#L17
[wa-push]: https://github.com/Ajaxy/telegram-tt/blob/ebbfd41d2f0836ab7667e011b20dcf4677ccf523/src/util/pushNotifications.ts#L148
[wa-badge]: https://github.com/Ajaxy/telegram-tt/blob/ebbfd41d2f0836ab7667e011b20dcf4677ccf523/src/util/appBadge.ts
[wa-vib]: https://github.com/Ajaxy/telegram-tt/blob/ebbfd41d2f0836ab7667e011b20dcf4677ccf523/src/util/vibrate.ts
[wa-voice]: https://github.com/Ajaxy/telegram-tt/blob/ebbfd41d2f0836ab7667e011b20dcf4677ccf523/src/util/voiceRecording/oggOpusWriter.ts
[wk-nav]: https://github.com/morethanwords/tweb/blob/d738cc3564703c9073ecb2dbba82802530e76e35/src/components/appNavigationController.ts#L52
[wk-16]: https://github.com/morethanwords/tweb/blob/d738cc3564703c9073ecb2dbba82802530e76e35/src/scss/partials/_chat.scss#L1254
[wk-man]: https://github.com/morethanwords/tweb/blob/d738cc3564703c9073ecb2dbba82802530e76e35/public/site.webmanifest
[wk-push]: https://github.com/morethanwords/tweb/blob/d738cc3564703c9073ecb2dbba82802530e76e35/src/lib/serviceWorker/push.ts#L477
[elk-man]: https://github.com/elk-zone/elk/blob/8b6ffc779891afa4282fd50545e90719a5e575b7/modules/pwa/i18n.ts#L23
[elk-share]: https://github.com/elk-zone/elk/blob/8b6ffc779891afa4282fd50545e90719a5e575b7/modules/pwa/i18n.ts#L118
[ph-safe]: https://github.com/cheeaun/phanpy/blob/288e044e10dfb555f9ae457cd11e5915fea1a1c2/src/index.css#L7
[ph-hap]: https://github.com/cheeaun/phanpy/blob/288e044e10dfb555f9ae457cd11e5915fea1a1c2/src/utils/haptics.js
[ph-callout]: https://github.com/cheeaun/phanpy/blob/288e044e10dfb555f9ae457cd11e5915fea1a1c2/src/app.css#L1083
[si-swipe]: https://github.com/signalapp/Signal-Android/blob/c05596c69b6af86bd7383ff32c30090f6d80d0d2/app/src/main/java/org/thoughtcrime/securesms/conversation/ConversationSwipeAnimationHelper.java#L18
[si-arch]: https://github.com/signalapp/Signal-Android/blob/c05596c69b6af86bd7383ff32c30090f6d80d0d2/app/src/main/java/org/thoughtcrime/securesms/conversationlist/ConversationListFragment.java#L1806
[si-list]: https://github.com/signalapp/Signal-iOS/blob/8bbac7867195482f5f91d51aa5f2d93d323adeda/Signal/src/ViewControllers/HomeView/Chat%20List/ThreadContextualActionProvider.swift#L32
[si-share]: https://github.com/signalapp/Signal-iOS/blob/8bbac7867195482f5f91d51aa5f2d93d323adeda/SignalShareExtension/ShareViewController.swift
[si-voice]: https://github.com/signalapp/Signal-Android/blob/c05596c69b6af86bd7383ff32c30090f6d80d0d2/app/src/main/java/org/thoughtcrime/securesms/components/InputPanel.java#L113
[si-apk]: https://github.com/signalapp/Signal-Android/blob/c05596c69b6af86bd7383ff32c30090f6d80d0d2/app/src/main/java/org/thoughtcrime/securesms/apkupdate/ApkUpdateInstaller.kt
[si-bench]: https://github.com/signalapp/Signal-Android/blob/c05596c69b6af86bd7383ff32c30090f6d80d0d2/benchmark/src/main/java/org/thoughtcrime/benchmark/StartupBenchmarks.kt
[ex-swipe]: https://github.com/element-hq/element-x-ios/blob/de931f543aa1b80bf00e5e6ff780af7939d247a0/ElementX/Sources/Screens/RoomScreen/View/SwipeRightAction.swift#L12
[ex-motion]: https://github.com/element-hq/element-x-ios/blob/de931f543aa1b80bf00e5e6ff780af7939d247a0/ElementX/Sources/Screens/Timeline/TimelineViewModel.swift#L1259
[ex-menu]: https://github.com/element-hq/element-x-ios/blob/de931f543aa1b80bf00e5e6ff780af7939d247a0/ElementX/Sources/Screens/Timeline/View/Style/LongPressWithFeedback.swift#L17
[ex-reply-ios]: https://github.com/element-hq/element-x-ios/blob/de931f543aa1b80bf00e5e6ff780af7939d247a0/ElementX/Sources/Services/Notification/Manager/NotificationManager.swift#L55
[ex-bg]: https://github.com/element-hq/element-x-ios/blob/de931f543aa1b80bf00e5e6ff780af7939d247a0/ElementX/Sources/Application/AppCoordinator.swift#L953
[ex-a11y]: https://github.com/element-hq/element-x-ios/blob/de931f543aa1b80bf00e5e6ff780af7939d247a0/AccessibilityTests/Sources/GeneratedAccessibilityTests.swift#L11
[ex-reply]: https://github.com/element-hq/element-x-android/blob/1ebe7245889333f1d26cffc7458fe8624fdbe4ac/libraries/push/impl/src/main/kotlin/io/element/android/libraries/push/impl/notifications/factories/action/QuickReplyActionFactory.kt#L45
[ex-share]: https://github.com/element-hq/element-x-android/blob/1ebe7245889333f1d26cffc7458fe8624fdbe4ac/app/src/main/res/xml/shortcuts.xml#L14
[fl-swipe]: https://github.com/krille-chan/fluffychat/blob/f4ba05bf7330f6c08cf1d38f9a2dd8e3ae69929c/lib/pages/chat/events/swipe_to_reply.dart#L54
[tb-a11y]: https://github.com/thunderbird/thunderbird-android/blob/fb74f0127de26d34b8ce0ea5897ed500ec32c389/components/ui/bolt/src/commonMain/kotlin/net/thunderbird/components/ui/bolt/molecule/swipe/SwipeDirectionAccessibilityAction.kt
[zu-44]: https://github.com/zulip/zulip-flutter/blob/e822dcfcf15d6ec4b1cc5aa53a0e42aa439cd31f/lib/widgets/compose_box.dart#L90
[zu-text]: https://github.com/zulip/zulip-flutter/blob/e822dcfcf15d6ec4b1cc5aa53a0e42aa439cd31f/lib/widgets/text.dart#L389
[wi-bench]: https://github.com/wireapp/wire-android/blob/79e2d1ea90c800aff4d89b90e7848f614eb06010/benchmark/README.md#L7
