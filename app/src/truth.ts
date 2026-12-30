// What a recommendation is and whether it is true (Karchi, 2026-12-30): the words Weft shows for both, the same in Feed's
// „Výber“ and under what they sent to their own chat. server/cli/truth.ts finds them out; this file only names them.

export const KINDS = ['learn', 'look', 'buy', 'idea'] as const;
export type Kind = (typeof KINDS)[number];
/** `verified` and `fake` always carry the page that says so; `opinion` is what nobody can check. */
export const LEVELS = ['verified', 'unverified', 'fake', 'opinion'] as const;
export type Level = (typeof LEVELS)[number];
export type Truth = { level: Level; why: string; url?: string; site?: string };

export const isKind = (v: unknown): v is Kind => (KINDS as readonly unknown[]).includes(v);
export const isLevel = (v: unknown): v is Level => (LEVELS as readonly unknown[]).includes(v);

/** Where the daily choice reads; each can be switched off alone. `…Home` is what the network itself recommends. */
export const PICK_SOURCES = ['instagram', 'instagramHome', 'x', 'youtube', 'youtubeHome', 'rss'] as const;
export type PickSource = (typeof PICK_SOURCES)[number];
export const isPickSource = (v: unknown): v is PickSource => (PICK_SOURCES as readonly unknown[]).includes(v);
export const recommended = (s: PickSource) => s === 'instagramHome' || s === 'youtubeHome';

export type Pick = {
  id: string; source: PickSource; author: string; title: string; url: string; at: number;
  kind: Kind; text: string; truth: Truth;
  mark?: 'yes' | 'no'; done?: boolean;
};
/** A post that claimed what is not so: only a line with its proof, it takes no place among the picks. */
export type PickFake = { id: string; source: PickSource; author: string; title: string; url: string; claim: string; truth: Truth };
export type PickDay = {
  day: string; at: number;
  read: Partial<Record<PickSource, number>>; // how many posts of each it went through
  picks: Pick[]; fakes: PickFake[]; errors: string[]; usd: number; tookMs: number;
};
/** The part of Feed's document only the owner gets. `days` (newest first) only while a reading window runs. */
export type PickDoc = { on: boolean; off: PickSource[]; error: string; days: PickDay[] };
