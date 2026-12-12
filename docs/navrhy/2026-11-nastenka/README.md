# Nástenka: súbory a text medzi vlastnými zariadeniami

Ako vo Wefte poslať súbor, fotku alebo text z jedného svojho zariadenia na druhé jednoduchšie ako v appke LocalSend.
Napísal ho agent 25. 11. 2026. AI v ňom nemá žiadnu úlohu.

Stav: krok 1 (LocalSend v desktopovej appke) je postavený. Krok 2, vlastný protokol cez asus, príde neskôr a pridá sa
do tej istej nástenky.

## Čo prekáža na LocalSende

- Pri každom poslaní treba nájsť cieľové zariadenie a znova vybrať súbory.
- Prenos nikde neostane. Kto ho nestihol prijať, nemá nič, a o hodinu sa už nedá dohľadať.
- Obe zariadenia musia byť zapnuté v tej istej sieti. Cez Tailscale sa zariadenia samy nenájdu, lebo LocalSend ich
  hľadá multicastom v miestnej sieti (UDP 224.0.0.167, port 53317).

## Krok 1: LocalSend v desktopovej appke (postavené)

- **Kde je:** Ctrl+B, tlačidlo „Nástenka“ v spodnej lište vedľa Feedu, Ctrl+J „nástenka“. Len v desktopovej appke:
  prehliadač nevie prijímať spojenia ani multicast. V prehliadači nástenka nie je vôbec.
- **Kto prijíma a posiela:** shell (`desktop/localsend.js`, zapojený v `desktop/main.js`) je plnohodnotné zariadenie
  LocalSend (protokol v2 cez HTTPS ako appka). Mobil alebo iný počítač potrebuje appku LocalSend, nič iné.
- **Certifikát:** LocalSend 1.19 pustí cez HTTPS len klienta, ktorý ukáže vlastný certifikát, a zariadenie pozná
  podľa SHA-256 jeho certifikátu. Nástenka si raz vyrobí svoj (RSA 2048 ako LocalSend) a drží ho vo svojom stave
  (`board.json` v profile appky, len pre vlastníka). Zariadenie, ktoré poznala podľa certifikátu, musí ukázať ten
  istý; keď na jeho adrese odpovie iný, nepošle sa mu nič, ani mená súborov. Na inú adresu alebo na HTTP bez
  šifrovania ho presunie len tvrdenie, ktoré ten certifikát dokáže; keď sa niekto iný ohlási s jeho odtlačkom,
  nástenka sa opýta novej adresy cez HTTPS a dovtedy nemení nič.
- **Zariadenie sa nevyberá:** nástenka si pamätá zariadenia, ktoré našla, a tie z Tailscale sú od začiatku
  predvolené (aj keď ho predtým poznala z miestnej siete, ak ho Karchi sám nevypol). Čo pošleš, ide do všetkých predvolených naraz. Klik na zariadenie ho pridá alebo uberie; nepredvolené
  a nedostupné sa neukazujú.
- **Hľadanie:** pri štarte, pri otvorení nástenky, tlačidlom Hľadať a každé 2 minúty sa opýta každého zariadenia
  Tailscale, ktoré je online, či na porte 53317 beží LocalSend (najprv HTTPS ako appka LocalSend, potom HTTP).
  Multicast cez Tailscale nejde, preto takto.
- **Počúva aj v miestnej sieti:** „Aj v miestnej sieti“ je zapnuté, kým ho Karchi nevypne (Karchi, 27. 11.), takže
  nástenka počúva na všetkých rozhraniach a hľadá multicastom ako appka LocalSend (doma, v škole bez Tailscale). Bez
  pýtania prijme, čo pošle zariadenie zo zoznamu `tailscale status` na adresu Tailscale tohto počítača (adresu
  z rozsahu Tailscale môže mať aj zariadenie v miestnej sieti, preto nestačí), a čo pošle zariadenie, ktoré už raz
  bolo v Tailscale, odkiaľkoľvek s tým istým certifikátom (mobil doma cez Wi-Fi). Súbory aj text od iných čakajú v rohovom okne na Prijať (Enter) alebo Odmietnuť (Esc), 60 sekúnd. Enter
  platí až sekundu po tom, čo sa okno ukáže, aby ho neprijal Enter mienený pre inbox. Kým otázka čaká, vlastné
  zariadenia z Tailscale posielajú ďalej. Vypnuté počúva len na adrese Tailscale tohto počítača.
- **Port:** nástenka počúva na 53318, lebo 53317 je port appky LocalSend: aj na tom istom počítači ju možno spustiť
  popri Wefte a prijíma (2026-12-12; predtým držala 53317 nástenka a LocalSend spustený po nej vedel len posielať).
  Zariadenia sa port nástenky dozvedia z jej ohlásenia a registrácie. Keď má 53318 iná appka, vezme ďalší voľný
  (do 53321) a povie to; zariadenie, ktoré ju nenájde samo, ju v LocalSende pridá ručne (adresa a port).
- **Poslať:** text a Enter, súbory potiahnuť na nástenku, Ctrl+V (snímka obrazovky, skopírované súbory) alebo
  „Pridať súbory“. Súbor ide z disku po svojej ceste; stránka nemôže podstrčiť inú cestu, lebo cestu berie preload zo
  samotného súboru (`webUtils.getPathForFile`). Vložený obrázok bez cesty sa uloží do `board-out` v profile appky a
  zmaže sa so svojou položkou.
- **Prijať:** súbory idú do Stiahnutých/Weft (podpriečinky zostanú, meno nikdy nevyjde von z priečinka ani cez odkaz
  na iný priečinok, rovnaké meno dostane „ (1)“, kontrolný súčet sa overí, ak ho odosielateľ pošle). Súbor sa píše pod
  vlastným dočasným menom a premenuje sa, až keď je celý, takže neprepíše nič, čo tam už je. Text príde ako text.
- **Príchod:** keď je nástenka zavretá, ukáže sa rohové okno ako pri overovacích kódoch: Enter otvorí súbor alebo
  skopíruje text, Esc ho zavrie. Keď Weft nie je v popredí, príde aj systémová notifikácia.
- **Ostane:** nástenka drží posledných 200 položiek (odoslané aj prijaté), kým ich nezmažeš. Delete maže len z
  nástenky; súbor v Stiahnutých ostane. Čo nedošlo (zariadenie nedostupné, zaneprázdnené, odmietlo), Enter pošle znova
  tým, ktorým nedošlo.
- **Kontroly:** `node tests/localsend/run.cjs` (dve nástenky proti sebe a falošný mobil s certifikátmi ako LocalSend
  1.19), `tests/localsend/cli.sh` (oficiálne LocalSend CLI 1.19 oboma smermi, v izolovanej sieti; `NODE=<electron>`
  na TLS Electronu), self-test shellu `SPRAVY_SELFTEST=board` (`desktop/selftest-board.js`, skutočný preload a
  súbory), UI s falošným shellom `overenie/nastenka/run.sh`.

## Kontaktom cez Priamo (postavené 28. 11. 2026)

Iným ľuďom nástenka posiela cez [Weft Priamo](../2026-11-priamo/README.md): riadok „Kontaktom:“ ukáže ľudí, s
ktorými má Karchi chat Priamo. Nikto nie je predvolený, klik ho pridá. Text a súbory idú do jeho chatu Priamo ako
Karchiho správy, šifrované cez Yggdrasil, a prídu do Weftu kontaktu ako správa v chate. Na nástenke ostanú v
úložisku okna (posledných 200) so stavom „odišlo cez Priamo“. Posielanie, ktoré prerušil reload alebo zatvorené
okno, ostane „prerušené, pozri chat“ (mohlo aj odísť, preto ho nástenka sama neopakuje) a dá sa zmazať. Kontrola:
`tests/priamo/ui.ts`.

## Krok 2: náš protokol cez asus (neskôr)

LocalSend nestačí, keď druhé zariadenie nie je zapnuté, nemá appku LocalSend, alebo nie je v tej istej sieti ani
na Tailscale. Vtedy pôjde položka cez asus:

- Súkromná Matrix miestnosť bez ďalších členov (id v account data `sk.karchi.board`). Funguje všade, kde ide Weft:
  doma aj mimo domu cez Tailscale, v mobile v prehliadači aj v desktopovej appke.
- Tá istá nástenka a tie isté klávesy. Zariadenie sa ani vtedy nevyberá: Weft skúsi LocalSend a čo nedôjde, pošle cez
  asus, kde si to vezme ktorékoľvek zariadenie. Položka ostane, kým ju nezmažeš.
- Každý Weft dostane meno zariadenia (desktopová appka názov stroja, inak „Android“, „iPhone“ či „Linux“), položka ho
  nesie v `sk.karchi.device`.
- Delete zmaže položku na všetkých zariadeniach. Zmazanie správy v Matrixe súbor z disku asusu neodstráni, takže ho
  Weft zmaže aj z úložiska Tuwunelu (ktorým príkazom, treba overiť pri stavbe).
- Limit 100 MiB na súbor (`max_request_size` v Tuwuneli). Väčší súbor Weft odmietne jasnou vetou.
- Z mobilu: Android cez `share_target` v manifeste a `app/sw.js`; iPhone skratkou v appke Skratky, ktorá pošle súbor na
  malú adresu na asuse s vlastným tokenom (token Weftu do skratky nedávame).
- `weft board put SÚBOR` a `weft board take [ID]` na serveroch.

## Poradie stavby

| # | Krok | Kontrola |
|---|---|---|
| 1 | LocalSend v desktopovej appke: hľadanie cez Tailscale, predvolené zariadenia, posielanie, príjem do Stiahnutých/Weft, rohové okno, „Aj v miestnej sieti“ (hotové) | `tests/localsend/run.cjs`, `tests/localsend/cli.sh`, `SPRAVY_SELFTEST=board`, `overenie/nastenka/run.sh` |
| 2 | Miestnosť nástenky na asuse, mená zariadení, záloha cez asus pre to, čo LocalSend nedoručí | na falošnom homeserveri: položka z jedného okna je v druhom; po Delete zmizne v oboch |
| 3 | `weft board` na serveroch | `put` na jednom stroji, `take` na druhom, rovnaký kontrolný súčet |
| 4 | Z mobilu: Android cez `share_target` alebo iPhone cez skratku | na emulátore Androidu je zdieľaná fotka na nástenke |

## Riziká

- „Aj v miestnej sieti“ počúva na všetkých rozhraniach a v cudzej sieti (škola) nástenku vidia všetky zariadenia s
  LocalSendom. Súbory aj text od nich čakajú na Prijať; kto to nechce, prepínač vypne. Vo Weft.exe na Windowse sa pri
  prvom spustení môže ozvať firewall, ako pri appke LocalSend.
- Starší LocalSend so šifrovaním vypnutým (HTTP) nástenka nájde a pošle mu, ale tie súbory idú v miestnej sieti
  nešifrovane (cez Tailscale ich šifruje Tailscale). Také zariadenie nemá certifikát, ktorým by dokázalo, že je to ono:
  keď ho nástenka poznala z Tailscale, z miestnej siete ho nikto nepresunie ani nepremenuje a jeho súbory odtiaľ čakajú
  na Prijať.
- Mobil bez zapnutého Tailscale nástenka cez Tailscale nenájde, len v tej istej miestnej sieti; inde pomôže krok 2.
  Zariadenie nájdené len v miestnej sieti nie je predvolené (klik ho pridá) a jeho súbory čakajú na Prijať.

## Rozhodnutia pre Karchiho

1. Ostane na nástenke všetko, kým to nezmažeš, alebo sa majú staré položky mazať samy? Dnes drží posledných 200.

## Zdroje

- [Protokol LocalSend](https://github.com/localsend/protocol)
- [PairDrop: vlastný server](https://github.com/schlagmichdoch/PairDrop/blob/master/docs/host-your-own.md),
  [FAQ](https://github.com/schlagmichdoch/pairdrop/blob/master/docs/faq.md)
