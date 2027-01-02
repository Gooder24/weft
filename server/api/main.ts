// weft-api: Weft's small services in one Bun process (plan docs/navrhy/2026-12-prepis/, R3), unit matrix-spike-weft-api.
//
//   bun server/api/main.ts                              every service on its own port
//   WEFT_API_OFF=typing bun server/api/main.ts          all but these (the unit's drop-in)
//   bun server/api/main.ts --only typing --port 39334   one service, for a test
//
// Each service answers on 127.0.0.1 only. A request that throws gets a 500 alone; background work that throws is
// logged and started again after RETRY; the process itself is restarted by systemd.
import { fail } from '../lib/http.ts';
import calendar from '../calendar/index.ts';
import bridgeauth from '../bridgeauth/index.ts';
import feed from '../feed/index.ts';
import landing from '../landing/index.ts';
import links from '../links/index.ts';
import mirror from '../mirror/index.ts';
import phonelogin from '../phonelogin/index.ts';
import relay from '../relay/index.ts';
import things from '../things/index.ts';
import typing from '../typing/index.ts';
import sendlater from '../sendlater/index.ts';
import when from '../when/index.ts';
import { logger, type Service } from './service.ts';

/** Each service by its name, the name WEFT_API_OFF and --only use. Created only when it runs. */
export const SERVICES: Record<string, () => Service> = { typing, when, sendlater, links, relay, mirror, calendar, feed, bridgeauth, landing, things, phonelogin };
const RETRY = 5_000;

function option(name: string) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function keepRunning(service: Service) {
  const log = logger(service.name);
  for (;;) {
    try {
      await service.start?.();
      return;
    } catch (e) {
      log.error('background work failed, again in', RETRY / 1000, 's:', e);
      await Bun.sleep(RETRY);
    }
  }
}

/** Answers the service's requests on 127.0.0.1:`port` and starts its background work. */
export function serve(service: Service, port = service.port) {
  const log = logger(service.name);
  if (!service.fetch) throw new Error(`${service.name} answers no requests`);
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port,
    // Some answers wait (typing waits up to 8 s for a bridge).
    idleTimeout: 60,
    fetch: service.fetch,
    error(e) {
      log.error(e);
      return fail(500, 'internal error');
    },
  });
  void keepRunning(service);
  return server;
}

if (import.meta.main) {
  process.on('unhandledRejection', (e) => console.error('[api] unhandled rejection:', e));
  const only = option('--only');
  const port = Number(option('--port')) || undefined;
  const off = new Set((process.env.WEFT_API_OFF ?? '').split(',').map((s) => s.trim()).filter(Boolean));
  let started = 0;
  for (const [name, make] of Object.entries(SERVICES)) {
    if ((only && name !== only) || off.has(name)) continue;
    let service: Service;
    try {
      service = make();
    } catch (e) {
      console.error(`[${name}] not started:`, e instanceof Error ? e.message : e);
      continue;
    }
    if (service.fetch) {
      serve(service, only ? port : service.port);
      logger(service.name).info('listening on 127.0.0.1:' + (only && port ? port : service.port));
    } else {
      void keepRunning(service);
      logger(service.name).info('running');
    }
    started++;
  }
  // With every service off it stays idle: exiting would only restart it in a loop.
  if (!started) {
    console.error('[api] no service to start, idle');
    setInterval(() => {}, 2 ** 30);
  }
}
