# Odkaz na Discord kanál v správe otvorí ten kanál vo Wefte

Stav: funguje
Oblasť: app/src/main/22-view.ts, app/src/main/12-mentions.ts, app/src/main/25-shared-links.ts, app/src/main/09-ringing.ts
Robím: niekto mi na Discorde napíše správu, ktorá spomína kanál („pozri #announcements“); otvorím ten chat vo Wefte a kliknem na názov kanála alebo naň prejdem klávesnicou a stlačím Enter.
Vidím: v správe len „#announcements“ ako odkaz, bez adresy https://matrix.to/… a bez karty „Matrix – Decentralised and secure communication“ pod správou; klik či Enter otvorí ten kanál vo Wefte. Kanál, ktorý vo Wefte nemám, je len jeho názov bez odkazu.
Vidím: Ctrl+F nájde a zvýrazní aj názov kanála v odkaze.
