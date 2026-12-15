# Rezervačný odkaz ako cal.com: človek si vyberie voľný čas v mojom kalendári

Stav: funguje
Oblasť: server/calendar/booking.ts, server/calendar/book-page.ts, server/calendar/book-html.ts, server/calendar/index.ts, app/src/main/57-booking.ts, app/src/main/42-calendar.ts, app/app.css
Robím: v Nastaveniach → Kalendár → Rezervácie založím odkaz (názov, dĺžka, videohovor / hovor / osobne, dni a hodiny,
do ktorého kalendára, či potvrdzujem sám, Teams stretnutie) a skopírujem jeho adresu. Kto ju otvorí, vyberie si čas,
napíše meno a kontakt a rezervuje. Ja rezerváciu potvrdím alebo odmietnem v Nastaveniach alebo v jej detaile v kalendári.
Vidím: návštevník vidí len voľné časy (rozvrh, moje udalosti, odbery a iné rezervácie ich obsadia; celodenné a
odpadnuté hodiny nie) a po rezervácii „Čaká na potvrdenie“. U mňa čakajúca rezervácia je v kalendári prerušovane
a v Nastaveniach s Potvrdiť a Odmietnuť. Potvrdiť ju zapíše do kalendára ako udalosť „Názov: Meno“; pri videohovore s
Teams najprv vznikne Teams stretnutie a jeho odkaz je v udalosti („Pripojiť sa“). Nová rezervácia zazvoní notifikáciou.
