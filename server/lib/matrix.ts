// The Matrix client API as Weft's services and CLI use it: one typed call, the errors Matrix gives, and the few
// requests every service needs. An appservice token acts as someone with `user` (the `user_id` query).

export class MatrixError extends Error {
  constructor(readonly status: number, readonly errcode: string, message: string) {
    super(`${status} ${errcode} ${message}`);
  }
}

type Query = Record<string, string | number>;

export class Matrix {
  constructor(readonly homeserver: string, readonly token: string) {}

  async call<T = Record<string, unknown>>(
    method: string,
    path: string,
    body?: unknown,
    opts: { user?: string; query?: Query; timeoutMs?: number } = {},
  ): Promise<T> {
    const entries = Object.entries({ ...(opts.user ? { user_id: opts.user } : {}), ...opts.query });
    const params = new URLSearchParams(entries.map(([k, v]) => [k, String(v)]));
    const res = await fetch(`${this.homeserver}/_matrix/client/v3${path}${params.size ? `?${params}` : ''}`, {
      method,
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
    });
    const data: Record<string, unknown> = await res.json().catch(() => ({}));
    if (!res.ok) throw new MatrixError(res.status, String(data.errcode ?? ''), String(data.error ?? ''));
    return data as T;
  }

  async whoami(user?: string) {
    const data = await this.call<{ user_id?: unknown }>('GET', '/account/whoami', undefined, { user, timeoutMs: 10_000 });
    if (typeof data.user_id !== 'string') throw new MatrixError(500, 'M_UNKNOWN', 'whoami without user_id');
    return data.user_id;
  }

  /** A user's account data of one type, or null when there is none. */
  async accountData<T = Record<string, unknown>>(user: string, type: string, as?: string): Promise<T | null> {
    try {
      return await this.call<T>('GET', `/user/${encodeURIComponent(user)}/account_data/${encodeURIComponent(type)}`, undefined, { user: as });
    } catch (e) {
      if (e instanceof MatrixError && e.status === 404) return null;
      throw e;
    }
  }

  setAccountData(user: string, type: string, content: unknown, as?: string) {
    return this.call('PUT', `/user/${encodeURIComponent(user)}/account_data/${encodeURIComponent(type)}`, content, { user: as });
  }

  /** Send once: the same txn id never sends twice, also after a restart. */
  async send(room: string, type: string, content: unknown, txn: string, as?: string) {
    const path = `/rooms/${encodeURIComponent(room)}/send/${encodeURIComponent(type)}/${encodeURIComponent(txn)}`;
    const data = await this.call<{ event_id?: unknown }>('PUT', path, content, { user: as });
    return typeof data.event_id === 'string' ? data.event_id : '';
  }
}
