// What a redraw asks many times is worked out once. render() draws the whole window from the data, and while it draws
// (startDraw … endDraw, one synchronous pass) nothing it reads changes, so an answer asked again is the same one.

let drawing = false;
const answers = new Map<string, unknown>();
export function startDraw() { drawing = true; answers.clear(); }
export const isDrawing = () => drawing;
export function endDraw() { drawing = false; answers.clear(); }
/** `make()`, once per redraw under this `key`; outside a redraw always made anew. */
export function perDraw<T>(key: string, make: () => T): T {
  if (!drawing) return make();
  if (answers.has(key)) return answers.get(key) as T;
  const v = make();
  answers.set(key, v);
  return v;
}
/** Puts an answer in by hand: the redraw worked it out on its way (null forgets it). */
export function keepDraw(key: string, v: unknown) { if (drawing) { if (v == null) answers.delete(key); else answers.set(key, v); } }

/** A Map that counts its changes, so what is worked out from it is kept until the next one. */
export class CountedMap<K, V> extends Map<K, V> {
  ver = 0;
  override set(k: K, v: V) { this.ver = (this.ver || 0) + 1; return super.set(k, v); }
  override delete(k: K) { this.ver++; return super.delete(k); }
  override clear() { this.ver++; super.clear(); }
}
/** The last answer, kept while every one of `deps` stays the same (===). */
export function keptFor<T>() {
  let was: unknown[] | null = null;
  let answer: T;
  return (deps: unknown[], make: () => T): T => {
    if (!was || was.length !== deps.length || deps.some((x, i) => x !== was![i])) { answer = make(); was = deps; }
    return answer;
  };
}
/** Whether two pieces of JSON say the same (the order of an object's keys does not matter). */
export function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>, keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((k) => k in y && sameData(x[k], y[k]));
}
