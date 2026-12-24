import { T } from '../i18n.ts';
import type { Inbox, InboxEntry } from '../types.ts';
import { noteAccount, INBOX, S, preview, putAccount, render } from './all.ts';
// ------------------------------------------------------------------ inbox

const NONE: Inbox = {}; // the same one each time: lists made from it are kept until it changes
export const inboxState = () => (S.account[INBOX] || NONE) as Inbox;
export let inboxTimer: ReturnType<typeof setTimeout> | undefined;
/** A change of one chat's inbox state: a field set, or null or false to clear it. */
export type InboxPatch = { [K in keyof InboxEntry]?: InboxEntry[K] | null };
/** Changes the server has not confirmed yet, in order: a window closed meanwhile leaves them for the next start (03-offline.ts). */
export const inboxLate: [string, InboxPatch][] = [];
/** Changes a chat's inbox state (null clears a field) and saves it a moment later; `draw` false: the caller draws it. */
export function setChatState(key: string, patch: InboxPatch, draw = true) {
  if (preview()) (S.previewPatches ||= []).push([key, patch]); // laid over the server's inbox state after the first sync
  inboxLate.push([key, patch]);
  S.account[INBOX] = patchInbox({ ...inboxState() }, key, patch);
  noteAccount(INBOX);
  saveInboxSoon();
  if (draw) render();
}
/** `all` (a copy of the inbox state) with one chat's fields changed; null or false clears a field. */
export function patchInbox(all: Inbox, key: string, patch: InboxPatch) {
  const next = { ...all[key], ...patch } as Record<string, unknown>;
  for (const k of Object.keys(next)) if (next[k] == null || next[k] === false) delete next[k];
  if (Object.keys(next).length) all[key] = next as InboxEntry;
  else delete all[key];
  return all;
}
/** Account data changed here and not sent yet (a debounce runs): sync's copy, older than it, must not undo it. */
export const accountPending = new Set<string>();
export function saveInboxSoon() {
  clearTimeout(inboxTimer);
  accountPending.add(INBOX);
  inboxTimer = setTimeout(() => {
    accountPending.delete(INBOX);
    putAccount(INBOX, S.account[INBOX]).catch(() => alert(T('Zmena sa neuložila.')));
  }, 300);
}
