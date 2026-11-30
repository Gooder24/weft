// Small pieces every Weft service on Bun.serve shares: the caller's token, JSON answers and one error shape.

/** The Matrix token of a request: `Authorization: Bearer …`, else the `access_token` query like Matrix allows. */
export function bearer(req: Request) {
  const header = req.headers.get('authorization') ?? '';
  const m = /^Bearer\s+(\S+)$/i.exec(header);
  return m?.[1] ?? new URL(req.url).searchParams.get('access_token') ?? '';
}

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });

/** An error answer in the shape the Python services give: {"error": "..."}. */
export const fail = (status: number, error: string) => json({ error }, status);

/** The body as JSON when it is an object, else null (a bad body is the caller's 400, never a crash). */
export async function body(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const data: unknown = await req.json();
    return typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
