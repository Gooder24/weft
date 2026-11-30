// Whether a network took Karchi's „píše…“: Weft asks, the bridges' own logs answer.
//
//   GET /_typing/wait?room=<room id>   waits up to 8 s for the bridge to report the caller's typing in that chat
//                                      {"state": "shown" | "failed" | "unknown", "net": "...", "error": "..."}
//
// The bridgev2 bridges (Messenger and Instagram on mautrix-meta, WhatsApp) log „Sent typing event“ after the network
// accepted it and „Failed to bridge Matrix typing event“ when it refused; this service follows their journal
// (`journalctl --user -f`) and keeps the latest line per chat in memory. Legacy Discord logs success only at debug
// level, so its chats stay „unknown“. Every person of this server asks about their own typing only (whoami against
// the homeserver, cached 5 minutes): the owner's bridges and the invited people's (*-guests) are followed alike, and
// each line counts only for the person it names.
import type { Service } from '../api/service.ts';
import { logger } from '../api/service.ts';
import { env, envInt } from '../lib/config.ts';
import { bearer, fail, json } from '../lib/http.ts';
import { Users } from '../lib/users.ts';

export const UNITS: Record<string, string> = {
  'matrix-spike-messenger': 'messenger', 'matrix-spike-instagram': 'instagram', 'matrix-spike-whatsapp': 'whatsapp',
  'matrix-spike-messenger-guests': 'messenger', 'matrix-spike-instagram-guests': 'instagram',
  'matrix-spike-whatsapp-guests': 'whatsapp',
};
const WAIT = 8_000; // ms a request waits for the bridge
const FRESH = 2_000; // Weft asks as it starts typing, so an answer older than this belongs to an earlier start
const ANSI = /\x1b\[[0-9;]*m/g;
const FIELD = /(\w+)=("(?:[^"\\]|\\.)*"|\S*)/g;

/** A bridge log line about someone's typing; typing is null on a failure. */
export function parse(line: string) {
  line = line.replace(ANSI, '');
  const sent = line.includes('Sent typing event');
  if (!sent && !line.includes('Failed to bridge Matrix typing event')) return null;
  const f = new Map<string, string>();
  for (const [, k = '', v = ''] of line.matchAll(FIELD)) f.set(k, v.startsWith('"') ? v.slice(1, -1).replaceAll('\\"', '"') : v);
  const room = f.get('portal_mxid') ?? '';
  const user = f.get('user_id') ?? '';
  if (!room.startsWith('!') || !user.startsWith('@')) return null;
  if (sent) return { user, room, typing: f.get('typing') === 'true', error: null };
  return { user, room, typing: null, error: f.get('error') || 'failed' };
}

type Report = { at: number; typing: boolean | null; error: string | null; net: string };

export class Reports {
  readonly last = new Map<string, Report>();
  private waiters = new Set<() => void>();

  constructor(readonly waitMs = WAIT) {}

  add(user: string, room: string, typing: boolean | null, error: string | null, net: string, at = performance.now()) {
    this.last.set(`${user}\n${room}`, { at, typing, error, net });
    if (this.last.size > 2000) {
      const oldest = [...this.last].sort((a, b) => a[1].at - b[1].at).slice(0, 1000);
      for (const [key] of oldest) this.last.delete(key);
    }
    for (const wake of this.waiters) wake();
  }

  private answer(user: string, room: string, started: number) {
    const x = this.last.get(`${user}\n${room}`);
    // A failure before this request was an earlier stop's; Weft asks before it sends the start.
    if (x && ((x.typing && x.at >= started - FRESH) || (x.error && x.at >= started))) return x;
    return null;
  }

  /** The bridge's answer to user's typing that started at `started` (performance.now()), or null after waitMs. */
  wait(user: string, room: string, started: number) {
    const now = this.answer(user, room, started);
    if (now) return Promise.resolve(now);
    return new Promise<Report | null>((resolve) => {
      const done = (x: Report | null) => {
        clearTimeout(timer);
        this.waiters.delete(check);
        resolve(x);
      };
      const check = () => {
        const x = this.answer(user, room, started);
        if (x) done(x);
      };
      const timer = setTimeout(() => done(this.answer(user, room, started)), this.waitMs);
      this.waiters.add(check);
    });
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** One line of `journalctl -o json` into reports. */
export function record(raw: string, reports: Reports) {
  let rec: unknown;
  try {
    rec = JSON.parse(raw);
  } catch {
    return;
  }
  if (!isRecord(rec)) return;
  let msg = rec.MESSAGE;
  // journald keeps a line with colour codes as bytes, as the bridges' lines are.
  if (Array.isArray(msg)) msg = new TextDecoder().decode(Uint8Array.from(msg.filter(Number.isInteger).map((b: number) => b & 0xff)));
  if (typeof msg !== 'string') return;
  const got = parse(msg);
  if (!got) return;
  const unit = String(rec._SYSTEMD_USER_UNIT || rec.USER_UNIT || '').replace(/\.service$/, '');
  reports.add(got.user, got.room, got.typing, got.error, UNITS[unit] ?? '');
}

async function* lines(stream: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder();
  let rest = '';
  for await (const chunk of stream) {
    rest += decoder.decode(chunk, { stream: true });
    const parts = rest.split('\n');
    rest = parts.pop() ?? '';
    yield* parts;
  }
  if (rest) yield rest;
}

const clip = (s: string, n: number) => [...s].slice(0, n).join('');

export function typingService(opts: { hs: string; owner: string; port: number; reports?: Reports; follow?: boolean }): Service {
  const reports = opts.reports ?? new Reports();
  const users = new Users({ hs: opts.hs, owner: opts.owner, ttl: 300 });
  const log = logger('typing');
  return {
    name: 'typing',
    port: opts.port,
    async fetch(req) {
      const started = performance.now();
      const url = new URL(req.url);
      if (req.method !== 'GET' || url.pathname !== '/_typing/wait') return fail(404, 'not found');
      const room = url.searchParams.get('room') ?? '';
      const user = await users.who(bearer(req));
      if (!user) return fail(401, "a token of this server's people only");
      if (!room.startsWith('!') || [...room].length > 255) return fail(400, 'room missing');
      const x = await reports.wait(user, room, started);
      if (!x) return json({ state: 'unknown' });
      if (x.error) return json({ state: 'failed', net: x.net, error: clip(x.error, 300) });
      return json({ state: 'shown', net: x.net });
    },
    start: opts.follow === false ? undefined : async () => {
      const args = ['journalctl', '--user', '-f', '-n', '0', '-o', 'json', ...Object.keys(UNITS).flatMap((u) => ['-u', u])];
      for (;;) {
        const p = Bun.spawn(args, { stdout: 'pipe', stderr: 'inherit' });
        for await (const raw of lines(p.stdout)) record(raw, reports);
        log.error('journalctl ended with', await p.exited, '- again in 2 s');
        await Bun.sleep(2_000);
      }
    },
  };
}

export default function typing() {
  return typingService({
    hs: env('TYPING_HS', 'http://127.0.0.1:8008'),
    owner: process.env.TYPING_OWNER || env('OWNER'), // Karchi's Matrix ID, ~/.config/weft/weft.env
    port: envInt('TYPING_PORT', 29334),
  });
}
