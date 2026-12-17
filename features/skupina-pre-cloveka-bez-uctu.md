# Do skupiny pridám človeka, ktorý na tej sieti nemá účet

Stav: funguje
Oblasť: app/src/main/58-mirror.ts, app/src/mirror-text.ts, server/mirror/*.ts, app/src/main/07-batches.ts, app/src/main/20-merged-chats.ts
Robím: v skupine na Messengeri otvorím menu chatu → „Pridať niekoho bez účtu…“, vyberiem Mareka z WhatsAppu, zapnem
„Môže písať do skupiny“ a potvrdím. Potom v skupine napíše Peter a Marek mu z WhatsAppu odpovie. Nakoniec mu písanie
vypnem, prenos pozastavím a skončím.
Pred potvrdením zapnem aj „Poslať celú históriu“.
Vidím: na WhatsAppe vznikne skupina s rovnakým menom a fotkou: ja a Marek. Prvá správa mu povie, čo to je, a Petrova správa tam
príde s jeho menom, raz. Marekova odpoveď príde do pôvodnej skupiny odo mňa s jeho menom a s popisom „Marek cez teba“;
s vypnutým písaním do nej nepríde. Pod menom skupiny stojí „Posiela sa na WhatsApp: Marek Bielik“ a odtiaľ sa to dá upraviť,
pozastaviť aj skončiť. Kópia neskáče v inboxe hore pri každej správe a Petrova správa ostáva v skupine neprečítaná,
aj keď po nej Marek píše cezo mňa.
So zapnutou históriou prídu na WhatsApp aj všetky staré správy od najstaršej, po dňoch, pri každej jej čas a meno.
Mimo okna na čítanie chodia správy Marekovi ďalej, ale mne čakajú v skupine aj v kópii.
