// The corpus for app/src/meet-mode.ts: how a plan in a message meets. Run: bun test tests/meet-mode
import { expect, test } from 'bun:test';
import { meetLink, meetMode } from '../../app/src/meet-mode.ts';

const CASES: [string, 'video' | 'call' | 'inperson' | null, string?][] = [
  ['zajtra o 17:00 videohovor?', 'video'],
  ['Dáme Videohovor v piatok o 18?', 'video'],
  ['môžeme sa zajtra o 10 spojiť cez kameru', 'video'],
  ['stretnutie online v pondelok o 9:00', 'video'],
  ['porada bude na Teamsoch o 14:00', 'video', 'teams'],
  ['zajtra o 3 cez Teams', 'video', 'teams'],
  ['call on zoom tomorrow at 5pm', 'video', 'zoom'],
  ['let’s do a video call on friday at 4', 'video'],
  ['tu je link https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc/0 o 15:00', 'video', 'teams'],
  ['o 9 https://meet.google.com/abc-defg-hij', 'video', 'meet'],
  ['https://us02web.zoom.us/j/123456789 zajtra o 8', 'video', 'zoom'],
  ['zavolám ti zajtra o 17:00', 'call'],
  ['Zavolaj mi v piatok poobede', 'call'],
  ['dáme hovor o 8?', 'call'],
  ['telefonicky v utorok o 10', 'call'],
  ['I’ll call you tomorrow at 6', 'call'],
  ['give me a ring at 5', 'call'],
  ['stretneme sa zajtra o 5 pri fontáne', 'inperson'],
  ['v sobotu o 19:30 oslava u Jany', 'inperson'],
  ['Prídem k vám v nedeľu o 15:00', 'inperson'],
  ['dáme kávu v kaviarni o 10?', 'inperson'],
  ['osobne v stredu o 14:00 v kancelárii', 'inperson'],
  ['meet at the station at 7pm', 'inperson'],
  ['lunch tomorrow at 12?', 'inperson'],
  // names no way: the editor stays as Karchi sets it
  ['v piatok test z mat', null],
  ['zajtra o 17:00 tréning', null],
  ['deadline 25. 11.', null],
  ['the two teams play on saturday at 6', null],
  ['pozri https://example.com/call/123 zajtra o 5', null],
  ['nevolaj mi zajtra, o 5 mám tréning', null],
];

for (const [text, mode, provider] of CASES) {
  test(`${JSON.stringify(text)} -> ${mode}`, () => {
    const got = meetMode(text);
    expect(got?.mode ?? null).toBe(mode);
    if (provider) expect(got?.provider).toBe(provider as never);
  });
}

test('the meeting link is taken whole, without the punctuation after it', () => {
  expect(meetMode('Link: https://meet.google.com/abc-defg-hij).')?.link).toBe('https://meet.google.com/abc-defg-hij');
  expect(meetLink('Miesto: https://teams.microsoft.com/l/meetup-join/x/0')?.provider).toBe('teams');
  expect(meetLink('Kaviareň Hlavná 5')).toBeNull();
});
