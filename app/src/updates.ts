// A window compares the release it actually loaded, including an offline start, with the server.
export const loadedRelease = (url: string) => new URL(url).pathname.match(/^\/releases\/([a-f0-9]{20})\//)?.[1] || '';

type Updates = {
  url: string;
  request?: typeof fetch;
  /** why the window cannot reload now, in words for Karchi ('': it can) */
  blocked: () => string;
  /** keeps the unsent files for the release that loads next (throws when it cannot); what it gives back notes the rest,
   *  called right before the reload and never without one */
  carry: () => Promise<() => void>;
  changed: (available: boolean) => void;
  reload: (release: string) => void;
};

export function createUpdates({ url, request = fetch, blocked, carry, changed, reload }: Updates) {
  const loaded = loadedRelease(url);
  let available = false, applying = false, next = '', checking: Promise<void> | null = null;
  function check() {
    if (checking) return checking;
    checking = (async () => {
      try {
        const response = await request('/release.json', { cache: 'no-store', signal: AbortSignal.timeout(10000) });
        if (!response.ok) return;
        const doc = (await response.json()) as { id: string };
        next = /^[a-f0-9]{20}$/.test(doc.id) ? doc.id : '';
        available = !!next && next !== loaded;
        changed(available);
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
