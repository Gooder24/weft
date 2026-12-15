# Fotku vo veľkom prehliadači priblížim a posúvam ako v T3 Code

Stav: funguje
Oblasť: app/src/main/29-photo-viewer.ts, app/src/main/30-gallery.ts, app/app.css
Robím: otvorím fotku z chatu na celú obrazovku; kliknem na ňu, posúvam ju ťahaním myšou, kolieskom a šípkami,
Ctrl+kolieskom (pinch na touchpade) ju priblížim ešte viac, 0 alebo ďalší klik ju vráti; Enter aj medzera prepínajú
priblíženie; klik vedľa fotky prehliadač zavrie.
Vidím: fotka sa zmestí do okna; klik ju priblíži 2× presne na mieste, kam som klikol, a priblížená ostáva vo svojom
rámčeku (nedá sa vytiahnuť preč z obrazovky). Ťahanie, koliesko a šípky ju posúvajú, nelistujú na ďalšiu fotku, a
po ťahaní ostane priblížená. Ctrl+koliesko zoomuje okolo kurzora, najviac 8×. Neodpriblížená fotka listuje kolieskom
a šípkami ako predtým.
