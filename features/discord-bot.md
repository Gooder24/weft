# Vlastný bot na Discorde: čo mu napíšu a čo mu pošlem z menu správy, je chat vo Wefte

Stav: funguje
Oblasť: server/connect/discord.ts, server/connect/connectors/discordbot.ts, server/connect/host.ts, app/src/main/63-discord-bot.ts, app/src/main/32-blocks-the-rail-beside.ts, app/src/main/23-inbox-panels-shortcuts.ts
Robím: v Nastaveniach → Účty → Discord bot vložím token bota; potom otvorím chat človeka, ktorý botovi napísal.
Vidím: zlý token Weft odmietne slovami Discordu, s dobrým je bot pripojený a dá sa pridať do Discordu. V chate je, čo mi
napísal, a nad políčkom, že odpoveď odíde od bota. Pri správe, ktorú som si poslal z iného chatu (Aplikácie → Send to my
agent), bot písať nesmie: tlačidlo skopíruje môj text a otvorí to miesto v Discorde. Odpovedať na konkrétnu správu, ktorú
napísal botovi, sa dá aj vtedy.
Odmietnutý token políčko vyprázdni, aby sa ďalší nevložil zaň.
