// Lines a network writes into a chat about the chat itself (a new photo, a nickname, who came or left, a vote, „Reacted …
// to your message“): Weft shows them in the chat's info, never among its messages (Karchi, 2026-12-29). The live bridges
// leave them out by themselves; old history (exports, the bridges' older pages) has them as ordinary text, and often
// says nothing more of them, so they are known by their words. The archive (server/archive) reads the same rule.

/** A name before the words, or nothing („Zmenili ste fotku skupiny.“). */
const WHO = '(?:.{1,90}? )?';
/** A Slovak past tense in any person: „zmenil“, „zmenila“, „zmenili“, „zmenili ste“. */
const past = (...stems: string[]) => `(?:${stems.join('|')})(?:l|la|li|lo)(?: ste)?`;
const LINES = [
  // English, as Meta writes them
  '.{1,90} (?:added|removed) .{1,300} (?:to|from) the group\\.',
  '.{1,90} (?:left|joined) the group(?: .{1,60})?\\.',
  '.{1,90} (?:created the group(?: chat)?|named the group .{1,200}|made .{1,90} an admin|removed .{1,90} as an admin)\\.?',
  '.{1,90} changed the (?:group photo|chat photo|(?:chat )?theme(?: to .{1,120})?|(?:quick reaction|emoji)(?: to .{1,20})?)\\.?',
  '.{1,90} (?:set|cleared|removed|changed) (?:the|your|their|his|her|my)(?: own)? nickname(?: .{1,200})?',
  '.{1,90} (?:voted for|changed (?:their|your) vote to|removed (?:their|your) vote for) .{1,300} in the poll\\.',
  '.{1,90} created a poll: .{1,300}', 'This poll is no longer available\\.',
  '.{1,90} turned (?:on|off) (?:the group invite link|member approval|disappearing messages).{0,200}',
  'Liked a message', 'Reacted .{1,24} to (?:your|their|his|her|a) message', '(?:.{1,90} )?(?:un)?pinned a message\\.?',
  // Slovak
  `${WHO}(?:vás )?${past('prida')} (?:používateľ|účastník).{0,300}\\.`, `${WHO}vás ${past('prida')} do skupiny\\.`,
  `${WHO}(?:sa )?${past('prida')} (?:sa )?(?:do skupiny|do hlasového hovoru|do videohovoru|k hovoru|k videohovoru)\\.`,
  `${WHO}${past('opusti')} skupinu\\.`, `${WHO}(?:vás )?${past('odstráni', 'odobra')} (?:zo skupiny|používateľ|účastník).{0,300}\\.`,
  `${WHO}${past('pomenova', 'vytvori')} (?:túto )?skupinu(?: .{1,200})?\\.?`,
  `${WHO}${past('zmeni', 'nastavi', 'odstráni')} (?:fotku skupiny|motív|rýchlu reakciu|názov skupiny).{0,200}`,
  `${WHO}${past('zmeni', 'nastavi', 'zruši', 'odstráni', 'vymaza')} (?:si |účastníkovi .{1,90} |používateľovi .{1,90} )?prezývku(?: .{1,200})?`,
  `${WHO}${past('zruši')} pripnutie správy\\.`, `${WHO}(?:pripol|pripla|pripli)(?: ste)? správu\\.`,
  `${WHO}(?:vypol|vypla|vypli|zapol|zapla|zapli)(?: ste)? schvaľovanie členstva.{0,200}`,
];
const NOTE = new RegExp(`^(?:${LINES.join('|')})$`, 'iu');
/** Cheap first look: nearly every message ends here, and a chat has thousands. */
const HINT = /group|nickname|poll|theme|disappearing messages|a message|to (?:your|their|his|her|a) message|photo|reaction|emoji|skupin|používateľ|účastník|prezývk|hovoru|motív|reakciu|správu|správy|schvaľovanie/i;

/** Whether an old message's whole text is such a line. */
export const chatNote = (body: string) => body.length <= 500 && HINT.test(body) && !body.includes('\n') && NOTE.test(body.trim());

/** The same for a line the bridge marks as the network's own: every one of them but calls, which stay in the chat. */
export const adminNote = (body: string) => chatNote(body) || !/hovor|\bcall(?:ed)?\b|video chat/i.test(body);
