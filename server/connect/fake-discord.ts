// A stand-in for Discord, as far as the bot uses it (discord.test.ts, tuwunel-check.ts): its REST calls remembered, and
// a gateway that hands out what `dispatch` is given, again after a resume. Nothing here reaches Discord.
import type { ServerWebSocket } from 'bun';

export const TOKEN = 'made-up-bot-token.for-tests-only.0123456789012345678901234567890';
export const OWNER = { id: '100', username: 'owner' };
export const BOT = { id: '900', username: 'agentbot', bot: true };
export type Call = { method: string; path: string; body: Record<string, any> };

export function fakeDiscord() {
  const calls: Call[] = [];
  const sent: { s: number; t: string; d: unknown }[] = []; // every event of the session
  const stored = new Map<string, { id: string }[]>(); // channel → its messages, for GET …/messages?after=
  const answers: { status: number; body: unknown }[] = []; // what the next POSTs of a message get instead of 200
  const state = { forget: false, flags: 0, ops: [] as number[], session: 0 };
  let ws: ServerWebSocket<unknown> | null = null;
  let app: Record<string, unknown> = { id: '800', name: 'Agent', owner: OWNER, bot: BOT };
  const push = (op: number, d: unknown, extra = {}) => ws?.send(JSON.stringify({ op, d, s: null, t: null, ...extra }));
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(req, srv) {
      const url = new URL(req.url);
      if (url.pathname === '/gw/') return srv.upgrade(req, { data: undefined }) ? undefined : new Response('no', { status: 400 });
      if (url.pathname.startsWith('/cdn/avatars/')) return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]));
      const path = url.pathname.replace('/api', '');
      const body = req.method === 'GET' ? {} : ((await req.json().catch(() => ({}))) as Record<string, any>);
      if (req.headers.get('Authorization') !== `Bot ${TOKEN}`) return Response.json({ message: '401: Unauthorized', code: 0 }, { status: 401 });
      calls.push({ method: req.method, path, body });
      if (path === '/applications/@me') return Response.json((app = { ...app, ...body, flags: state.flags }));
      if (path === '/gateway/bot') return Response.json({ url: `ws://127.0.0.1:${srv.port}/gw` });
      const list = path.match(/^\/channels\/(\d+)\/messages$/)?.[1];
      if (list && req.method === 'GET') return Response.json((stored.get(list) ?? []).filter((m) => Number(m.id) > Number(url.searchParams.get('after'))).toReversed());
      if (list) {
        const other = answers.shift();
        return other ? Response.json(other.body, { status: other.status }) : Response.json({ id: String(5000 + calls.length) });
      }
      if (path.startsWith('/channels/')) return Response.json({ id: path.split('/')[2], name: 'general' });
      if (path.startsWith('/guilds/')) return Response.json({ id: path.split('/')[2], name: 'Dev server' });
      return Response.json({ id: '1' });
    },
    websocket: {
      open(sock) {
        ws = sock;
        push(10, { heartbeat_interval: 45_000 });
      },
      message(_, text) {
        const { op, d } = JSON.parse(String(text)) as { op: number; d: any };
        state.ops.push(op);
        if (op === 1) push(11, null);
        else if (op === 6 && !state.forget) {
          for (const e of sent.filter((x) => x.s > d.seq)) push(0, e.d, { s: e.s, t: e.t });
          dispatch('RESUMED', {});
        } else if (op === 6) push(9, false);
        else if (op === 2) {
          state.forget = false;
          sent.length = 0;
          dispatch('READY', { session_id: `session${++state.session}`, resume_gateway_url: `ws://127.0.0.1:${server.port}/gw` });
        }
      },
    },
  });
  const dispatch = (t: string, d: unknown) => {
    const e = { s: (sent.at(-1)?.s ?? 0) + 1, t, d };
    sent.push(e);
    push(0, d, { s: e.s, t });
  };
  const base = `http://127.0.0.1:${server.port}`;
  return { calls, stored, answers, state, dispatch, drop: (code: number) => ws?.close(code), api: `${base}/api`, cdn: `${base}/cdn`, stop: () => server.stop(true) };
}
