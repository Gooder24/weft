// Text helpers the checks in tools/ share.
import { readFileSync } from 'node:fs';

export const readText = (path: string) => readFileSync(path, 'utf8').replace(/\r\n?/gu, '\n');

/** The lines of a text, no empty one after a final break. */
export const splitLines = (text: string) => text.replace(/\r?\n$/u, '').split(/\r?\n/u);

/** By code point, so an order written into a file does not depend on the locale. */
export const byCodePoint = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b));

/** Paths part by part, so a folder's files come right after its name ("main/x" before "main.ts"). */
export const byPathParts = (a: string, b: string) => byCodePoint(a.replaceAll('/', '\0'), b.replaceAll('/', '\0'));

/** The characters of a word, for a character class of a RegExp with the u flag. */
export const WORD = '\\p{L}\\p{N}_';
