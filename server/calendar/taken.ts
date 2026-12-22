// When the owner is busy in Outlook and Teams, for the booking links: the Microsoft bridge's GET /busy (only times,
// never what fills them), with the token it shares with Weft's own services. Asked in windows of a fortnight, each kept
// a minute, as a visitor pages through weeks. A failed read keeps the last answer: a link would rather offer a time
// taken since than none at all, and Karchi says yes to each booking anyway.
import { readFileSync } from 'node:fs';
import { logger } from '../api/service.ts';
import { isRecord } from '../lib/py.ts';

export type Span = [number, number];
const WINDOW = 14 * 864e5;
const KEEP_MS = 60_000;
const NO_CONSENT = 'SK.KARCHI.NEEDS_CONSENT'; // the company's admin has not let Weft read it: nothing to know, no error

/** A moment, or for whole days off (YYYY-MM-DD) midnight of this machine's (Karchi's) zone. */
const moment = (v: unknown) => {
  const s = typeof v === 'string' ? v : '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : Date.parse(s);
};

export function takenBy(opts: { url: string; tokenFile: string }, now = () => Date.now()) {
  const log = logger('calendar');
  const kept = new Map<number, { at: number; spans: Span[] }>();
  const asking = new Map<number, Promise<Span[]>>();
  let said = '';
  const say = (what: string) => {
    if (what !== said) log.info(what ? `booking: Outlook and Teams not read (${what})` : 'booking: Outlook and Teams read again');
    said = what;
  };

  async function read(n: number): Promise<Span[]> {
    const old = kept.get(n);
    try {
      const iso = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z');
      const res = await fetch(`${opts.url}/busy?from=${iso(n * WINDOW)}&to=${iso((n + 1) * WINDOW)}`, {
        headers: { Authorization: `Bearer ${readFileSync(opts.tokenFile, 'utf8').trim()}` }, signal: AbortSignal.timeout(12_000),
      });
      const body: unknown = res.ok ? await res.json() : null;
      if (!isRecord(body) || !Array.isArray(body.busy)) throw new Error(`HTTP ${res.status}`);
      const failed = (Array.isArray(body.failed) ? body.failed : []).filter((c) => c !== NO_CONSENT);
      const spans = body.busy.map((x): Span => (Array.isArray(x) ? [moment(x[0]), moment(x[1])] : [NaN, NaN])).filter(([a, b]) => b > a);
      say(failed.join(', '));
      // One account of several did not answer: what it had a minute ago still counts.
      return failed.length && old ? [...spans, ...old.spans] : spans;
    } catch (e) {
      say(e instanceof Error ? e.message : String(e));
      return old?.spans ?? [];
    }
  }

  /** Busy times touching [from, to). */
  return async (from: number, to: number): Promise<Span[]> => {
    const windows: number[] = [];
    for (let n = Math.floor(from / WINDOW); n * WINDOW < to; n++) windows.push(n);
    const got = await Promise.all(windows.map(async (n) => {
      const have = kept.get(n);
      if (have && now() - have.at < KEEP_MS) return have.spans;
      let ask = asking.get(n);
      if (!ask) {
        ask = read(n).then((spans) => {
          kept.set(n, { at: now(), spans });
          for (const [k, v] of kept) if (now() - v.at > 864e5) kept.delete(k);
          return spans;
        }).finally(() => asking.delete(n));
        asking.set(n, ask);
      }
      return ask;
    }));
    const once = new Map(got.flat().map((x) => [x.join(), x])); // an event over the seam of two windows is in both
    return [...once.values()].filter(([a, b]) => a < to && b > from);
  };
}
