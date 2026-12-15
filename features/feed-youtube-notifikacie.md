# Vo Feede je aj nezaradený stream z notifikácií YouTube

Stav: funguje
Oblasť: app/src/feed.ts, server/feed/*.ts, desktop/google-signin.js
Robím: otvorím Feed (Ctrl+Shift+F), kategóriu YouTube a Zdroje a filtre.
Potom: v sekcii YouTube kliknem Znova prihlásiť.
Vidím: stream, o ktorom ma YouTube upozornil (aj nezaradený, ktorý kanál v RSS nemá), je v dlaždici svojho kanála
s „stream · z notifikácie“; v Zdroje a filtre je sekcia YouTube, ktorá hovorí, že notifikácie sa čítajú, s Odpojiť.
Znova prihlásiť (aj Pripojiť) otvorí prihlásenie Google v prehliadači počítača a sekcia povie, nech sa tam prihlásim a
okno zavriem, so Zrušiť; po zavretí okna Weft pošle prihlásenie Feedu.
