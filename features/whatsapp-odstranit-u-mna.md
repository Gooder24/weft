# Na WhatsAppe odstránim ktorúkoľvek správu u seba, aj starú a aj cudziu

Stav: funguje
Oblasť: app/src/main/31-editing-and-deleting-own.ts, app/src/main/30-gallery.ts, server/bridges/whatsapp-weft-delete.patch
Robím: vo WhatsApp chate dám pravý klik na svoju tri dni starú správu a na cudziu správu → „Odstrániť u mňa“. Potom to
isté na X.
Vidím: potvrdenie povie, že ostatní správu uvidia ďalej, a pri starej mojej aj to, že pre všetkých to WhatsApp dovolí
len 2 dni. Správa hneď zmizne z chatu a cez most aj z telefónu; pre ostatných sa nič nemaže. Keď to WhatsApp
nespraví, správa sa vráti a Weft povie prečo.
