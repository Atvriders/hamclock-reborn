/**
 * Places for labels along a strip: each where it belongs, but between lo and hi, and
 * pushed apart to at least `gap` where two would cover each other. Given left to right.
 */
export function spread(at: number[], gap: number, lo: number, hi: number): number[] {
  const x = at.map((v) => Math.max(lo, Math.min(v, hi)));
  for (let i = 1; i < x.length; i++) x[i] = Math.max(x[i], x[i - 1] + gap);
  for (let i = x.length - 1, max = hi; i >= 0; i--, max -= gap) x[i] = Math.min(x[i], max);
  return x;
}
