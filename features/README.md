# Zoznam funkcií Weftu

Čo Karchi vo Wefte používa, každá vec jeden súbor, aby žiadna nezmizla potichu (Ctrl+F v chate a celá offline
história na x270 zmizli pri prepisoch, lebo ich nikto nemal zapísané). Vzor je `features/` z pstack: funkcia je
napísaná z jeho strany, čo robí a čo vidí, a vedľa nej je kontrola, ktorá to overí tak, ako to uvidí on.

## Súbor funkcie: `features/<id>.md`

    # Ctrl+F v otvorenom chate nájde slovo a skočí naň
    Stav: funguje | chýba
    Oblasť: app/src/main/24-open-chat.ts, app/src/main/22-view.ts      (globy; pre-push podľa nich vyberá)
    Robím: …
    Vidím: …

Kontrola je `features/<id>.check.ts`: dostane Weft otvorený v Chromiu proti falošnému serveru z `tests/fixtures`
(`features/weft.ts`) a hodí chybu, ktorá hovorí, čo by Karchi videl namiesto toho.

## Spustenie

    tools/browser-slot bun features/run.ts              všetky
    tools/browser-slot bun features/run.ts <id>...      vybrané
    bun features/run.ts --zmenene origin/main..HEAD     tie, ktorých Oblasti sa zmena dotkla (pre-push)
    tools/browser-slot bun features/run.ts --naozaj     tie s `Naozaj: áno` na Karchiho skutočných dátach

`ok` funguje, `FAIL` pokazená fungujúca funkcia (beh skončí 1), `znova` spadla popri iných a na konci pôjde ešte raz sama, `chýba` známa diera, `FUNGUJE` diera, ktorá už
funguje: zmeň jej Stav. Screenshoty sú v `features/out/` (mimo gitu). Žiadna požiadavka neodíde mimo 127.0.0.1.

`--naozaj` spustí klienta z tohto checkoutu na skutočnom Wefte na asuse ako Karchi (vlastné zariadenie „Weft:
overenie“, na konci odhlásené). Von pustí len GET, každú inú požiadavku Chromium odpovie samo, takže sa nič neodošle,
neprečíta ani nezmení. Riadok `Naozaj: áno` dostane len kontrola, ktorá funguje aj na jeho chatoch, nie len na
vymyslených.

Riadok `Sama: áno` má kontrola, ktorá meria čas: beží pred ostatnými, sama.

## Pravidlá

- Nová funkcia, ktorú Karchi schválil (KANDIDATI.md), dostane súbor aj kontrolu; kým kód nie je, `Stav: chýba`.
- Zmazať funkciu, zmeniť `Stav: funguje` na `chýba` alebo zobrať riadok z toho, čo robí a vidí, smie len commit
  s trailerom `Súhlas-Karchi: <jeho slová>`. `features/strazca.ts` to kontroluje v CI (`features.yml`) aj pred pushom.
- Commit, ktorý mení funkciu, nesie trailer `Funkcia: <id>` (`ship --funkcia <id>`); `git log --grep "Funkcia: <id>"`
  je jej história.
- `bun install` nastaví `core.hooksPath .githooks`, takže `git push` spustí strážcu a kontroly dotknutých funkcií.
- Ako overiť zmenu Weftu celú (aj živý Weft na asuse): skill `verify-weft` v `.claude/skills/verify-weft/`.
