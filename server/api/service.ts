// One small Weft service inside weft-api: its own port (the one its Python unit had, so Caddy never changes), its
// requests and its work in the background.
//
//   export default function feed(): Service {
//     return { name: 'feed', port: envInt('FEED_PORT', 29328), fetch: (req) => ..., start: async () => { ... } };
//   }
//
// The factory reads its settings; when it throws (a setting missing), only that service stays off.

export type Service = {
  name: string;
  /** Requests, on 127.0.0.1:`port`; a service with background work only (the relay) has neither. */
  port?: number;
  fetch?: (req: Request) => Response | Promise<Response>;
  /** Work in the background. It may run forever; if it throws, weft-api logs it and starts it again after a while. */
  start?: () => Promise<void>;
  /** Ends the background work after its current wait (tests). */
  stop?: () => void;
};

/** A line in the journal that says which service wrote it. */
export const logger = (name: string) => ({
  info: (...args: unknown[]) => console.log(`[${name}]`, ...args),
  error: (...args: unknown[]) => console.error(`[${name}]`, ...args),
});
