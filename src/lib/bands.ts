import type { BandId } from '../data/types.ts';
import bandData from '../../server/src/shared/bands.json' with { type: 'json' };

export interface Band {
  id: BandId;
  /** "20 m" */
  label: string;
  metres: number;
  lo: number; hi: number;
  /** representative kHz for forecasts */
  khz: number;
  /** the F2 layer carries it, so a forecast makes sense */
  f2: boolean;
  group: 'low' | 'mid' | 'high';
  /** where activity gathers, kHz */
  cw: number | null; ssb: number | null; ft8: number | null;
}

export const BANDS: Band[] = bandData.bands.map((b) => ({
  id: b.id as BandId, label: `${b.m} m`, metres: b.m, lo: b.lo, hi: b.hi, khz: b.khz,
  f2: b.f2, group: b.group as Band['group'], cw: b.cw, ssb: b.ssb, ft8: b.ft8,
}));
/** 160 m to 10 m: the bands the forecast covers */
export const HF_BANDS: Band[] = BANDS.filter((b) => b.f2);

const BY_ID = new Map(BANDS.map((b) => [b.id, b]));
export const band = (id: BandId): Band => BY_ID.get(id)!;
export const bandOf = (khz: number): BandId | null => BANDS.find((b) => khz >= b.lo && khz <= b.hi)?.id ?? null;
