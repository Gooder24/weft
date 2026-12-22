// The two editions as bridges, drawn from the same pixels as the cloth (cloth.ts): a stone one of the networks' own ways,
// an arch for each network, and a rope one whose planks are the networks it adds, one of them missing.
const CELL = 12, SIZE = 8, GAP = (CELL - SIZE) / 2, COLS = 50, ROWS = 14;

const rect = (x: number, y: number, w: number, h: number, fill: string) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
const svg = (kind: string, inside: string) => `<svg class="bridge ${kind}" viewBox="0 0 ${COLS * CELL} ${ROWS * CELL}" shape-rendering="crispEdges" aria-hidden="true">${inside}</svg>`;

export function stone(colors: string[]) {
  const span = COLS / colors.length, spring = 9, radius = span / 2 - 1;
  const solid = (x: number, y: number) => {
    if (x < 0 || x >= COLS || y < 3) return false;
    const dx = (x % span) - span / 2 + .5, dy = Math.min(0, y - spring);
    return dx * dx + dy * dy > radius * radius + 1; // one more: a rounder top in so few cells
  };
  let out = rect(0, 2 * CELL, COLS * CELL, SIZE, 'var(--weft)'); // the way over it
  for (let y = 3; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    if (!solid(x, y)) continue;
    // a stone is two cells long and every row starts one cell further, as a mason lays them
    const joined = (x + y) % 2 === 1 && solid(x - 1, y) && Math.floor(x / span) === Math.floor((x - 1) / span);
    const left = joined ? x * CELL - GAP : x * CELL + GAP;
    out += rect(left, y * CELL + GAP, (x + 1) * CELL - GAP - left, SIZE, colors[Math.floor(x / span)]!);
  }
  return svg('stone', out);
}

export function rope(colors: string[]) {
  const from = 2, to = COLS - 2, each = (to - from) / colors.length, missing = 32;
  /** How far the bridge hangs at a column, in steps of half a cell. */
  const sag = (x: number) => { const t = (x - (COLS - 1) / 2) / ((to - from) / 2); return Math.round((1 - t * t) * 9) * CELL / 2; };
  const line = (top: number) => Array.from({ length: to - from }, (_, i) => {
    const x = from + i, y = top + sag(x), next = x + 1 < to ? top + sag(x + 1) : y;
    return rect(x * CELL, y, CELL, 4, 'var(--weft)') + (next === y ? '' : rect((x + 1) * CELL - (next < y ? 4 : 0), Math.min(y, next), 4, Math.abs(next - y) + 4, 'var(--weft)'));
  }).join('');
  const rail = CELL, deck = 6 * CELL;
  let out = line(rail) + line(deck);
  for (let x = from; x < to; x++) {
    const y = deck + sag(x);
    if ((x - from) % 4 === 1) out += rect(x * CELL + 4, rail + sag(x), 4, deck - rail, 'var(--weft)');
    if (x !== missing) out += rect(x * CELL + GAP, y - 4, SIZE, CELL + 4, colors[Math.floor((x - from) / each)]!);
  }
  for (const x of [0, to * CELL + 4]) out += rect(x, 0, CELL + 8, ROWS * CELL, 'var(--line-strong)');
  return svg('rope', out);
}
