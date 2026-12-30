// The daily choice from the feed: what it goes through, what it keeps to itself, its limits and what a day looks like.
// The feed and the models' answers are made up; nothing is read from the internet.
import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Answer } from './advice.ts';
import { candidates, CAPS, captionsUrl, captionWords, dayLines, kindsFor, listedLinks, markLines, narrow, open, pickDue, pickRun, PICKS, sentLinks, type Candidate, type Run } from './pick.ts';
import type { Io, Item } from './selfinbox.ts';
import { Cost, type Ask, type Asker } from './truth.ts';

const NOW = new Date('2026-12-30T12:00:00+01:00').getTime(), TODAY = new Date(NOW).toLocaleDateString('sv-SE'), HOUR = 3600_000;
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const post = (id: string, more = {}) => ({ id, source: 's1', kind: 'rss', author: 'Dielňa', title: `Nadpis ${id}`, text: 'text', url: `https://example.org/${id}`, at: NOW - HOUR, ...more });
/** A feed's folder as the service leaves it. */
function feed(items: unknown[], more: { on?: boolean; off?: string[]; home?: unknown } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'weft-pick-test-'));
  dirs.push(d);
  mkdirSync(join(d, 'pick', 'days'), { recursive: true });
  const put = (name: string, v: unknown) => writeFileSync(join(d, name), JSON.stringify(v));
  put('feed.json', { items, errors: [] });
  put('settings.json', { sources: [{ id: 's1', kind: 'rss' }, { id: 'yt', kind: 'youtube' }, { id: 'xx', kind: 'x' }] });
  put('pick/settings.json', { on: more.on ?? true, off: more.off ?? [] });
  put('pick/home.json', more.home ?? {});
  return d;
}
const io = { get: async () => { throw new Error('nič'); } } as unknown as Io;

describe('what it goes through', () => {
  test('only new posts of the sources switched on: no stories, no private accounts, none he sent to himself, each once', () => {
    const d = feed([post('a'), post('a2', { url: 'https://example.org/a' }), post('b', { kind: 'story' }), post('c', { private: true }), post('d', { at: NOW - 5 * 86400_000 }), post('e', { source: 'xx', kind: 'x' }), post('f'), post('g')],
      { home: { instagramDay: TODAY, instagram: [post('h', { source: 'instagram', kind: 'post', home: true, url: 'https://www.instagram.com/p/Aa1/' })], youtubeDay: '2026-12-01', youtube: [post('old')] } });
    expect(candidates(d, ['x'], { f: NOW }, new Set(['https://example.org/g']), NOW, TODAY).map((c) => c.id).filter((id) => id !== 'g').sort()).toEqual(['a', 'h']);
  });
  test('a source never gives more than its limit', () => {
    const d = feed(Array.from({ length: 200 }, (_, i) => post(`p${i}`)));
    expect(candidates(d, [], {}, new Set(), NOW, TODAY)).toHaveLength(CAPS.rss);
  });
  test('the narrow choice drops the weak and lets no source fill it', () => {
    const c = (id: string, source: Candidate['source'], score: number) => ({ id, source, score, why: 'x', author: '', title: id, text: '', url: '', at: 0, media: [] });
    const { best, rest } = narrow([...Array.from({ length: 9 }, (_, i) => c(`r${i}`, 'rss', 9)), c('x', 'x', 6), c('w', 'x', 5)]);
    expect([best.length, best.at(-1)!.id, rest.length, rest.find((r) => r.id === 'w')!.stage]).toEqual([6, 'x', 5, 'triedenie']);
  });
});

describe('the taste', () => {
  test('takes links only, never what is private, a voice message or his own words', () => {
    expect(listedLinks('## Skúsiť\n- **1.** (2026-05-01, [odkaz](https://example.org/a)) Nástroj na noty\n- **2.** (2026-05-01) Môj nápad\n- **3.** (2026-05-02, [odkaz](https://example.org/b)) heslo do školy: modra')).toEqual(['[Skúsiť] Nástroj na noty']);
    const item = (id: string, more: Partial<Item>) => ({ id, state: 'ok', kind: 'instagram', link: `https://www.instagram.com/p/${id}/`, author: 'a', text: 'príspevok', speech: '', note: '', images: '', ...more } as Item);
    const said = (id: string) => ({ id, verdict: 'worth', text: 'Hodí sa.' } as Answer);
    const items = [item('ok', {}), item('hlas', { state: 'skipped', link: '' }), item('sukromne', { note: 'lekár v utorok' }), item('napad', { kind: 'note', link: '', note: 'nápad' })];
    expect(sentLinks(items, new Map(items.map((i) => [i.id, said(i.id)])))).toEqual(['[worth] a: príspevok → Hodí sa.']);
  });
  test('„Toto áno“ and „Toto nie“ reach it', () => {
    const m = (mark: 'yes' | 'no', at: number) => ({ mark, at, author: 'a', title: `t${at}`, text: 'x', source: 'x', kind: 'learn' }) as never;
    expect(markLines({ a: m('yes', 1), b: m('no', 2) }).split('\n').map((l) => l.slice(0, 7))).toEqual(['NIE: a:', 'ÁNO: a:']);
  });
});

/** Models of a day: every post scores 9, all are chosen, the second is a fake, the rest are verified. */
function models(asked: Ask[] = []): Asker {
  return async (a) => {
    asked.push(a);
    const props = Object.keys((a.schema.properties ?? {}) as object), page = 'https://zdroj.example/a', quote = 'The source says exactly this about the thing.';
    const answer = (data: Record<string, unknown>) => ({ data, pages: new Map([[page, quote]]) });
    if (props.includes('profil')) return answer({ profil: 'Má rád nástroje.' });
    if (props.includes('prispevky')) return answer({ prispevky: [...a.content.matchAll(/^\[(\d+)\]/gm)].map((m) => ({ n: Number(m[1]), skore: 9, preco: 'sedí' })) });
    if (props.includes('vyber')) return answer({ vyber: [...a.content.matchAll(/<prispevok n="(\d+)"/g)].map((m) => ({ n: Number(m[1]), druh: 'nauc', text: 'Prvá veta. Druhá veta. Tretia. Štvrtá navyše.' })), zahodene: [] });
    if (props.includes('claim')) return answer({ claim: /Nadpis p1\n/.test(a.content) ? 'FAKE claim' : 'claim' });
    if (props.includes('verdict')) return answer({ verdict: a.content.includes('FAKE') ? 'refuted' : 'supported', url: page, quote, why: 'Píše to zdroj.' });
    return answer({ relation: a.content.includes('FAKE') ? 'contradicts' : 'supports' });
  };
}
const run = (d: string, more: Partial<Run> = {}): Run => ({ feed: d, collect: async () => {}, ask: models(), cost: new Cost(), io: () => io, listeners: async () => ({ up: 0, no: [] }), known: async () => 'Má lampu.', tasteLines: () => ['x'], own: () => new Set(), temp: join(d, 'temp'), note: () => {}, now: () => NOW, ...more });
const many = () => [...Array.from({ length: 5 }, (_, i) => post(`p${i}`)), ...Array.from({ length: 5 }, (_, i) => post(`x${i}`, { source: 'xx', kind: 'x' }))];

describe('a day', () => {
  test('leaves five at most; a fake takes no place and has its proof; the rest is written down as dropped', async () => {
    const d = feed(many()), day = await pickRun(run(d));
    expect([day.picks.length, day.fakes.length, day.dropped.length]).toEqual([PICKS, 1, 4]);
    expect(day.picks[0]).toMatchObject({ kind: 'learn', text: 'Prvá veta. Druhá veta. Tretia.', truth: { level: 'verified', site: 'zdroj.example' } });
    expect(day.fakes[0]!.truth).toMatchObject({ level: 'fake', url: 'https://zdroj.example/a' });
    expect(dayLines(day, true).join('\n')).toContain('zahodené: 4');
    expect(existsSync(join(d, 'temp'))).toBe(false);
    // the next run of the day has nothing new
    expect((await pickRun(run(d))).picks).toHaveLength(0);
  });
  test('the model with the web never hears of Karchi, and no model that reads posts has a tool', async () => {
    const asked: Ask[] = [];
    await pickRun(run(feed(many()), { ask: models(asked) }));
    const web = asked.filter((a) => a.web);
    expect(web.length).toBeGreaterThan(0);
    expect(web.every((a) => !/lampu|Karchi|Nadpis/.test(a.content + a.system))).toBe(true);
    expect(asked.filter((a) => /<prispev|<post/.test(a.content)).every((a) => !a.web)).toBe(true);
  });
  test('with nothing new no model is asked and the day says so', async () => {
    const asked: Ask[] = [], day = await pickRun(run(feed([]), { ask: models(asked) }));
    expect([day.picks.length, asked.length, Object.values(day.read).reduce((a, b) => a + b, 0)]).toEqual([0, 0, 0]);
  });
  test('is made once, only when switched on, and a failure is tried three times an hour apart', async () => {
    expect(pickDue(feed([], { on: false }), NOW)).toBe(false);
    const d = feed(many());
    expect(pickDue(d, NOW)).toBe(true);
    const broken = run(d, { ask: async () => { throw new Error('proxy neodpovedá'); } });
    for (let i = 0; i < 3; i++) {
      const at = NOW + i * 2 * HOUR;
      expect(pickDue(d, at)).toBe(true);
      await expect(pickRun({ ...broken, now: () => at })).rejects.toThrow();
      expect(pickDue(d, at + HOUR / 2)).toBe(false);
    }
    expect(pickDue(d, NOW + 7 * HOUR)).toBe(false);
    expect(JSON.parse(readFileSync(join(d, 'pick/state.json'), 'utf8')).error).toContain('nepodaril');
    expect(pickDue(d, NOW + 24 * HOUR)).toBe(true);
    const ok = feed(many());
    await pickRun(run(ok));
    expect(pickDue(ok, NOW + 5 * HOUR)).toBe(false);
  });
});

describe('opening', () => {
  test('Instagram itself is never asked: only the listed pictures, and a failure leaves the caption', async () => {
    const urls: string[] = [];
    const c = { id: 'i', source: 'instagramHome' as const, author: 'a', title: 't', text: 'popis', url: 'https://www.instagram.com/p/Aa1/', at: 0, media: [{ url: 'https://cdn.example/1.jpg', type: 'image' }], score: 9, why: '' };
    const got = await open(c, { get: async (u: string) => { urls.push(u); throw new Error('403'); } } as unknown as Io, { speech: 60 });
    expect(urls).toEqual(['https://cdn.example/1.jpg']);
    expect(got.more).toContain('sa nepodarilo prečítať');
  });
  test('captions: the author’s own before the machine’s', () => {
    const t = (url: string) => [{ ext: 'vtt', url: 'x' }, { ext: 'json3', url }];
    expect(captionsUrl({ subtitles: { live_chat: t('chat'), sk: t('own') }, automatic_captions: { 'en-orig': t('auto') } })).toBe('own');
    expect(captionsUrl({ subtitles: {}, automatic_captions: { en: t('translated'), 'cs-orig': t('auto') } })).toBe('auto');
    expect(captionWords('{"events":[{"segs":[{"utf8":"ahoj "},{"utf8":"svet"}]},{}]}')).toBe('ahoj svet');
  });
});

test('older answers get a kind and nothing else', async () => {
  const a = { id: '$1', at: 5, verdict: 'worth', text: 'Nauč sa to.' } as Answer;
  expect(await kindsFor([a], async () => ({ data: { druhy: [{ n: 1, druh: 'nauc' }, { n: 9, druh: 'kup' }] }, pages: new Map() }), 77)).toEqual([{ ...a, kind: 'learn', upd: 77 }]);
});
