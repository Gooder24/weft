# Chat z hociktorého mailu, na ktorý sa dá odpovedať

Karchi, 23. 12. 2026: „support hocijakých stránok… nájsť metódu ako to môžeme automaticky ľahko dať do našej
platformy“. Prieskum všetkých platforiem (`tools/prehlad/metody-data.json`, stránka Prehľad sietí → Metódy) ukázal,
že najviac ich otvorí jedna vec: konektor, ktorý nepozná platformu, len mail. Zatiaľ návrh, nič z toho nebeží.

## Čo už je

Odpoveď mailom z chatu existuje (`server/connect/answer.ts`): ide na Reply-To najnovšieho mailu, z účtu, na ktorý
prišiel, do jeho vlákna. Používa ju jediný konektor, YC Co-Founder. Chýba všeobecné rozpoznanie.

## Kedy je mail správa

Podpora na weboch (Intercom, Zendesk, Freshdesk, Crisp, Chatwoot…), bazáre (Craigslist, Gumtree, Marktplaats),
ubytovanie (Booking.com, Airbnb) aj GitHub píšu mailom a prijmú naň odpoveď. Spoznať sa dajú podľa znakov, nie podľa
mena platformy. Stačí jeden silný; samotné číslo v predmete nestačí.

| Znak | Príklady |
|---|---|
| Hlavičky | `X-Mailer: osTicket Mailer`, `X-Mailer: Zammad Mail Service`, `X-Powered-By: Znuny`, `X-RT-Ticket`, `X-Redmine-*` |
| Reply-To s kódom | `reply+<uuid>@…` (Chatwoot), `support+id…@firma.zendesk.com`, `…@reply.airbnb.com`, `…@property.booking.com` |
| Doména odosielateľa | `intercom-mail.com`, `trengomail.com`, `messaging.shopifyemail.com` |
| Message-ID | `conversation/{uuid}/messages/{id}` (Chatwoot), `FS_reply` (FreeScout), `rt-`, `redmine.` |
| Kód v tele | `[XXXXXX-XXXX]` (Zendesk), `Ref-Mid` (osTicket) |
| Čiara nad citáciou | „type your reply above this line“, „Please reply above this line“ |

Slabé znaky, ktoré len spájajú vlákno: `[#123]` a `[Ticket#123]` v predmete.

## Pravidlo

1. Mail s aspoň jedným silným znakom a Reply-To, ktoré nie je `no-reply`, sa stane chatom.
2. Jeden chat je jedno vlákno: podľa `References` a `In-Reply-To`, potom podľa kódu a domény.
3. Ukáže sa len text nad čiarou, bez citácie a podpisu.
4. Odpoveď ide na Reply-To z tej istej adresy, s rovnakým predmetom, `In-Reply-To` a `References`.
5. Kde odpoveď platforma zahodí (Canny) alebo pošle len odkaz (Lime Connect, Sbazar), je v chate len „Otvoriť“.

Keď človek v okienku na stránke mail nenechal, správa žije len tam: Weft ju nedostane. Pomôže len rada nechať
v chate mail.

## Čo overiť skôr, než sa začne

Znaky sú z dokumentácie a zdrojových kódov, nie zo skutočných mailov. Prvý krok je prejsť archív a spočítať, koľko
mailov ktorý znak má a či nechytí obyčajné maily ľudí. Znaky, ktoré archív neuloží (hlavičky), dá most cez
`unsubscribe/headers`.
