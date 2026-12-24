// A window compares the release it actually loaded, including an offline start, with the server.
export const loadedRelease = (url: string) => new URL(url).pathname.match(/^\/releases\/([a-f0-9]{20})\//)?.[1] || '';

/** A click waits so long for the files, then the reload downloads them itself. */
const READY_WAIT = 4000;

type Updates = {
  url: string;
  /** why the window cannot reload now, in words for Karchi ('': it can) */
  blocked: () => string;
  /** keeps the unsent files for the release that loads next (throws when it cannot); what it gives back notes the rest,
   *  called right before the reload and never without one */
  carry: () => Promise<() => void>;
  changed: (available: boolean) => void;
  /** Gets the release's files here ahead of the reload, which then loads nothing from the server (main/47 prepare). */
  prepare: (release: string) => Promise<void>;
  reload: (release: string) => void;
};

export function createUpdates({ url, blocked, carry, changed, prepare, reload }: Updates) {
  const loaded = loadedRelease(url);
  let available = false, applying = false, next = '', checking: Promise<void> | null = null;
  let ready: Promise<unknown> = Promise.resolve(), readyFor = '';
  function check() {
    if (checking) return checking;
    checking = (async () => {
      try {
        const response = await fetch('/release.json', { cache: 'no-store', signal: AbortSignal.timeout(10000) });
        if (!response.ok) return;
        const doc = (await response.json()) as { id: string };
        next = /^[a-f0-9]{20}$/.test(doc.id) ? doc.id : '';
        available = !!next && next !== loaded;
        changed(available);
        if (available && readyFor !== next) { readyFor = next; ready = prepare(next).catch(() => { readyFor = ''; }); }
      } catch { /* Offline keeps the loaded release and any known update. */ }
      finally { checking = null; }
    })();
    return checking;
  }
  /** Reloads on the new release with everything unsent; otherwise says why not. */
  async function apply(): Promise<string> {
    if (!available || applying) return '';
    applying = true;
    try {
      const why = blocked();
      if (why) return why;
      await Promise.race([ready, new Promise((done) => setTimeout(done, READY_WAIT))]);
      const note = await carry();
      const since = blocked(); // writing down big files takes a while
      if (since) return since;
      note();
      reload(next);
      return '';
    } finally { applying = false; }
  }
  return { check, apply };
}
