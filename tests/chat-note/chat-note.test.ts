import { expect, test } from 'bun:test';
import { adminNote, chatNote } from '../../app/src/chat-note.ts';

test('lines about the chat, in English and Slovak', () => {
  for (const s of ['Jano Vzorový added Eva to the group.', 'jano.v added Eva and 3 others to the group.', 'Eva left the group.', 'Eva created the group chat.', 'eva_x named the group Výlet.',
    'Eva changed the group photo.', 'eva_x changed the theme to Ocean 🌊', 'Eva set the nickname for Jano to Janko.', 'eva_x set your nickname to 🐑.', 'Eva voted for "Áno" in the poll.', 'eva_x changed their vote to "Nie" in the poll.',
    'Eva created a poll: Kedy?', 'This poll is no longer available.', 'Eva turned on the group invite link. Anyone with the link can join.', 'Liked a message', 'Reacted 😂 to your message', 'Reacted ❤️ to your message ', 'Pinned a message',
    'Eva pridala používateľa Jano Vzorový do skupiny.', 'Pridali ste používateľa Jano do skupiny.', 'Eva vás pridala do skupiny.', 'Eva pridala účastníka.', 'Jano opustil skupinu.', 'Opustili ste skupinu.',
    'Eva odstránila zo skupiny účastníka Jano.', 'Eva pomenovala skupinu „Výlet“.', 'Pomenovali ste skupinu „Výlet“.', 'Eva zmenila fotku skupiny.', 'Zmenili ste fotku skupiny.', 'Eva zmenila motív na Oceán.',
    'V čete Výlet ste nastavili prezývku Janko.', 'Eva nastavila účastníkovi Jano prezývku Janko.', 'Eva vám nastavila prezývku Janko', 'Eva si nastavila prezývku Evka.', 'Nastavili ste si prezývku Janko.',
    'Eva zrušila pripnutie správy.', 'Eva pripla správu.', 'Eva zapla schvaľovanie členstva a bude posudzovať žiadosti o pridanie do skupiny.', 'Eva nastavila rýchlu reakciu na 👍.', 'Eva sa pridala do hlasového hovoru.', 'Pridali ste sa k hovoru.']) {
    if (!chatNote(s)) throw new Error(`a line about the chat reads as a message: ${s}`);
  }
});

test('what people write stays a message, also about groups, nicknames and photos', () => {
  for (const s of ['Pridal si ma do skupiny?', 'kto zmenil fotku?', 'Jano opustil skupinu, čo sa stalo?', 'Eva left the group, why?', 'pošli mi tú fotku skupiny', 'dáš mi prezývku?', 'I liked a message from him',
    'pridaj Eva do skupiny', 'Zajtra o 17:00 pri fontáne', 'Jano pridal používateľa\ndo skupiny.', '[Zvuková správa]', 'vote in the poll please', 'can you change the theme to dark?',
    'Hlasový hovor sa skončil.', 'Eva started an audio call', 'Video chat ended', '']) {
    if (chatNote(s)) throw new Error(`a message reads as a line about the chat: ${s}`);
  }
});

test('a line the bridge marks: every one but calls', () => {
  expect(adminNote('Niečo, čo Meta napísala po novom.')).toBe(true);
  expect(adminNote('Eva sa pridala do hlasového hovoru.')).toBe(true);
  expect(adminNote('Hlasový hovor sa skončil.')).toBe(false);
  expect(adminNote('Eva started a video chat')).toBe(false);
});
