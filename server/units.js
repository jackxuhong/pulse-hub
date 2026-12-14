// Values are stored in metric; the unit a person used is kept beside them so it shows back as entered.
export const KG_PER_LB = 0.45359237;
export const M_PER_MILE = 1609.344;

export const toKg = (value, unit) => (unit === 'lb' ? value * KG_PER_LB : value);
export const fromKg = (kg, unit) => (unit === 'lb' ? kg / KG_PER_LB : kg);

export const isWeightUnit = (u) => u === 'kg' || u === 'lb';
export const isUnitSystem = (u) => u === 'metric' || u === 'imperial';

/** Rounds to a few decimals so stored numbers don't carry float noise. */
export function round(n, places = 3) {
  if (n === null || n === undefined || !Number.isFinite(n)) return null;
  const f = 10 ** places;
  return Math.round(n * f) / f;
}
