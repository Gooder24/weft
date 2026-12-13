// The board's page side (app/src/board.ts) without a shell: which files show as media, one contact a person.
// Run: bun test tests/board
import { expect, test } from 'bun:test';
import { mediaKind, onePerPerson } from '../../app/src/board.ts';

test('a file shows by its name, else by its type', () => {
  expect(mediaKind({ name: 'IMG_0001.JPG' })).toBe('image');
  expect(mediaKind({ name: 'klip.mp4', type: 'application/octet-stream' })).toBe('video');
  expect(mediaKind({ name: 'pesnička.mp3' })).toBe('audio');
  expect(mediaKind({ name: 'fotka.heic', type: 'image/heic' })).toBeNull(); // a picture the page cannot draw stays a file
  expect(mediaKind({ name: 'zmluva.pdf', type: 'application/pdf' })).toBeNull();
  expect(mediaKind({ name: 'obrazok', type: 'image/png' })).toBe('image');
});

test('a person with several Priamo chats is one contact: the chat with the newest message', () => {
  const chats = [
    { id: 'a1', who: '@ema', at: 10 }, { id: 'a2', who: '@ema', at: 30 }, { id: 'a3', who: '@ema', at: 20 },
    { id: 'b', who: '@jan', at: 5 }, { id: 'group', who: null, at: 99 },
  ];
  expect(onePerPerson(chats, (c) => c.who, (c) => c.at).map((c) => c.id).sort()).toEqual(['a2', 'b']);
});
