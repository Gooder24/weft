// How search compares text: Ctrl+K (main/35-search-new-chat-menus.ts) and the device's index of old messages
// (device-search.ts, in a worker) read words the same way.

/** A text without diacritics, in lower case. */
export const plain = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** Its words: runs of letters and digits. */
export const wordsIn = (text: string) => plain(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** A search word as messages are matched by: from four letters on a final vowel is dropped, so a Slovak word finds
 *  its other forms („omša“ finds „omši“, „omšu“). `tok` is plain. */
export const stemOf = (tok: string) => (tok.length >= 4 && /[aeiouy]$/.test(tok) ? tok.slice(0, -1) : tok);
