# Kým sieť správu neprijme, hovorí to len znak „posiela sa“; kde sa nedá zistiť doručenie ani videnie, má znak ✓?

Stav: funguje
Oblasť: app/src/main/06-bridged-chats.ts, app/src/main/30-gallery.ts, app/src/main/00-head.ts, app/src/icons.ts, app/app.css, server/bridges/discord-weft-blocked.patch
Robím: v súkromnom chate na Discorde napíšem správu a Enter; potom to isté na Instagrame.
Vidím: správa nie je nikdy šedá; kým ju sieť neprijme, má vedľa času lietadielko v krúžku a keď ju prijme, na Discorde má vedľa času znak ✓? a myš na ňom
povie „Odišla. Či prišla a či ju niekto videl, sa tu nedá zistiť“, na Instagrame ✓, lebo ten povie, keď ju niekto videl.
Správa, ktorú Discord odmietol, je „neodoslané“ s dôvodom.
Vidím: keď Discord správu odmietne, je pod ňou po slovensky prečo a „Znova odoslať“ ju pošle aj s citátom. Dočasné odmietnutie skúsi most sám znova po 5, 15 a 40 sekundách.
