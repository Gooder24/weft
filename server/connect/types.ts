// A connector turns what a platform already sends Karchi (its mails, his phone's SMS and notifications) into chats in
// Weft. It never talks to the platform: rules are pure functions over text, so a connector cannot get an account banned.
import type { Track } from './track.ts';

/** One mail from the archive (Gmail or Outlook), its HTML already flattened to text. */
export type Mail = { id: string; from: string; subject: string; text: string; ts: number };

/** One message for Weft. `thread` picks the chat (one per Vinted item, one per parcel); `from` is the person in it,
 *  the connector itself when left out. */
export type Item = {
  thread: string; title: string; from?: string; text: string;
  mine?: boolean; // Karchi wrote it
  once?: string; // a key of its own instead of the mail's, so the same news from several mails posts once
  track?: Track; // what it says about the chat's shipment (track.ts); the line then comes quiet, unless Karchi is needed
  ref?: string; // a parcel's or order's key („parcel:<number>“): a thread that names it learns it, and an item whose
  // thread is that key itself goes to the chats that learned it instead (a courier's mail names only the number)
  keep?: boolean; // the mail stays in the mailbox even when its connector trashes mail (it carries a problem)
  profile?: Profile; // who the chat is with: the room's PROFILE state, shown at the top of the chat, never a message
  answer?: boolean; // the mail takes replies (its Reply-To reaches the person): Karchi's messages in the chat answer it
  invite?: Invite; // the person's invitation waits for Karchi's yes: until a mail that takes replies comes, their chat
  // says so and offers it (the room's INVITE state)
  avatar?: string; // the person's picture as the phone saw it (base64 PNG): their ghost's avatar
  who?: string; // the person's own id on the platform, so two of one name are two people (else the name tells them apart)
  dm?: boolean; // the chat is one person's, not a group or a topic: its room says so as the bridges' do
  names?: boolean; // it mentions Karchi: `weft waiting` counts it in a group
  file?: { url: string; name: string; type: string; size: number; w?: number; h?: number }; // posted as that file; `text` when it cannot be had
};

/** An invitation on the platform: its page, and the address that accepts it when opened where Karchi is signed in. */
export type Invite = { link: string; accept: string };

/** A person's profile as the platform's mail shows it; `facts` are short „label: value“ lines, `sections` longer texts,
 *  both under the platform's own (English) labels, which Weft words in Slovak. */
export type Profile = { location?: string; about?: string; facts?: [string, string][]; sections?: [string, string][] };
// An item with empty text posts nothing: the mail was the connector's, but its news is already in the chats (host.ts).
// Its `track` still counts.

export type Connector = {
  id: string; // also the m.bridge protocol id Weft reads, and the ghosts' prefix
  name: string;
  link?: string; // the platform's own page, for „Otvoriť vo …“
  mail?: { from: (sender: string) => boolean; parse: (mail: Mail) => Item[] };
  back?: number; // ms its first start (and on again) reads back, BACK when left out
  trash?: boolean; // its mails go to Trash once in its chats unless Karchi turns it off (others: until he turns it on)
  tracks?: boolean; // its items say where a shipment is (`track`): read again from scratch when host.ts' TRACKS changes
  live?: boolean; // it hears things as they happen, so nothing it brings is old history to be posted read
  answers?: boolean; // Karchi's messages in a chat whose mail takes replies (`answer`) go out as that mail's answer (answer.ts)
  rev?: string; // bumped when its rules word items differently: its `back` is read again, what was posted already is
  // edited to the new words (only where they differ) and profiles are put again (host.ts)
};

/** What Karchi's phone (android/, Weft Telefón) sends: an SMS or a notification of an app he picked there. `id` is the
 *  phone's own and unique on it, so a resend never posts twice. */
export type PhoneItem = {
  id: string; kind: 'sms' | 'notification'; ts: number; text: string;
  address?: string; name?: string; out?: boolean; // sms: the number, its contact's name on the phone, sent by Karchi
  app?: string; appName?: string; title?: string; // notification: package, its label, the notification's title
  category?: string; // the notification's Android category: "msg" when a person wrote it, else the app's own notice
  sender?: string; conversation?: string; // a chat notification's (MessagingStyle) writer and its group's name
  avatar?: string; // the writer's picture the notification shows (a Bitmoji), base64 PNG, at most 96 px
};
