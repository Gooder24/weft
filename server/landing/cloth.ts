// The page's one picture of its own: cloth in plain weave, drawn from pixels. Weft is the thread that goes across; the
// threads it goes through are the networks. The same drawing makes the hero, both editions and the foot of the page.
type Bundle = { color: string; threads: number; loose?: boolean };
const PITCH = 12, THICK = 8, GAP = (PITCH - THICK) / 2;

const rect = (x: number, y: number, w: number, h: number, fill: string) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
/** How far a loose thread hangs, uneven but the same on every load. */
const hang = (i: number) => [5, 9, 7, 11, 6, 10, 8, 4][(i * 5 + (i >> 2)) % 8]! * PITCH / 2;

/** `lead` rows of bare threads, then `rows` woven ones; a loose bundle is not woven and hangs below. */
export function cloth({ bundles, lead = 0, rows, tail = 0, label }: { bundles: Bundle[]; lead?: number; rows: number; tail?: number; label?: string }) {
  const warp = bundles.flatMap((b) => Array.from({ length: b.threads }, () => b));
  const woven = (lead + rows) * PITCH;
  const width = warp.length * PITCH, height = woven + tail * PITCH;
  const threads = warp.map((b, i) => rect(i * PITCH + GAP, 0, THICK, b.loose ? Math.min(height, woven + hang(i)) : woven, b.color)).join('');
  const across = Array.from({ length: rows }, (_, r) => {
    const y = (lead + r) * PITCH + GAP;
    // over one thread, under the next; between two threads it always shows
    const over = warp.map((b, i) => (b.loose ? '' : (i + r) % 2 ? rect(i * PITCH, y, PITCH, THICK, 'var(--weft)') : rect(i * PITCH, y, GAP, THICK, 'var(--weft)') + rect((i + 1) * PITCH - GAP, y, GAP, THICK, 'var(--weft)'))).join('');
    return `<g class="row" style="--r:${r}">${over}</g>`;
  }).join('');
  return `<svg class="cloth" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges" ${label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"'}>${threads}${across}</svg>`;
}
