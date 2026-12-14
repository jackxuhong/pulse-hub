import { HttpError } from './errors.js';
import { toKg, isWeightUnit, isUnitSystem, round } from './units.js';

export const FORMAT = 'pulse.workout/1';
const CARDIO = new Set(['treadmill', 'run', 'walk', 'bike', 'ride', 'cycling', 'row', 'rowing', 'elliptical', 'cardio', 'hiit', 'jump rope']);
const STRENGTH = new Set(['strength', 'weights', 'lifting', 'circuit']);
const KINDS = new Set(['cardio', 'strength', 'other']);
const MAX_SAMPLES = 200_000;
const MAX_SETS = 2_000;

// Known sample columns and the column each one goes to. Anything else is kept in "extra".
const SAMPLE_COLUMNS = {
  hr: 'hr', heart_rate: 'hr', bpm: 'hr',
  speed_kmh: 'speed_kmh',
  incline_pct: 'incline_pct', grade_pct: 'incline_pct',
  power_w: 'power_w', watts: 'power_w',
  cadence_rpm: 'cadence_rpm', cadence: 'cadence_rpm',
  resistance: 'resistance',
  distance_m: 'distance_m',
  elevation_m: 'elevation_m',
};

class Problems {
  constructor() { this.list = []; }
  add(path, msg) { this.list.push({ path, message: msg }); }
  throwIfAny() {
    if (this.list.length) throw new HttpError(422, 'The workout record has problems.', this.list.slice(0, 20));
  }
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const int = (v) => (num(v) === null ? null : Math.round(v));
const str = (v, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

export function kindOf(record) {
  if (KINDS.has(record.kind)) return record.kind;
  const a = String(record.activity || '').toLowerCase();
  if (CARDIO.has(a)) return 'cardio';
  if (STRENGTH.has(a) || isObj(record.strength)) return 'strength';
  return 'other';
}

/**
 * Checks one pulse.workout/1 record and splits it into the shared core, cardio samples and strength sets.
 * `nowMs` is the hub's clock, used to correct a device clock that is off by more than `toleranceMs`.
 * Throws 422 listing the problems when the record can't be stored.
 */
export function normalizeRecord(record, { nowMs = Date.now(), toleranceMs = 120_000 } = {}) {
  const p = new Problems();
  if (!isObj(record)) throw new HttpError(422, 'A workout record must be a JSON object.');
  if (record.format !== FORMAT) p.add('format', `must be "${FORMAT}"`);

  const id = typeof record.id === 'string' ? record.id.trim() : '';
  if (!/^[A-Za-z0-9._:@-]{1,200}$/.test(id)) p.add('id', 'must be 1-200 letters, digits or . _ : @ -');

  const activity = str(record.activity, 60);
  if (!activity) p.add('activity', 'is required');

  const startedMs = num(record.started_at_ms);
  if (startedMs === null || startedMs < Date.UTC(2000, 0, 1) || startedMs > Date.UTC(2100, 0, 1)) {
    p.add('started_at_ms', 'must be a time in milliseconds since 1970');
  }
  const duration = num(record.duration_s);
  if (duration === null || duration < 0 || duration > 7 * 86400) p.add('duration_s', 'must be 0 or more seconds');

  const units = record.units ?? 'metric';
  if (!isUnitSystem(units)) p.add('units', 'must be "metric" or "imperial"');

  const person = isObj(record.person) ? record.person : null;
  const personId = person && person.id !== undefined && person.id !== null ? String(person.id) : null;
  if (personId !== null && !/^\d{1,15}$/.test(personId)) p.add('person.id', 'must be a hub profile id');

  let hr = null;
  if (record.hr !== undefined && record.hr !== null) {
    if (!isObj(record.hr)) p.add('hr', 'must be an object or null');
    else {
      hr = { avg: int(record.hr.avg), max: int(record.hr.max), zone_s: null };
      if (Array.isArray(record.hr.zone_s)) hr.zone_s = record.hr.zone_s.map((z) => int(z) ?? 0).slice(0, 10);
    }
  }

  const samples = parseSamples(record.samples, p);
  const sets = parseSets(record.strength, p);
  p.throwIfAny();

  // Clock correction: shift the start by how far the device's clock was off when it sent the record.
  const deviceTime = num(record.device_time_ms);
  let offset = 0;
  if (deviceTime !== null) {
    const diff = nowMs - deviceTime;
    if (Math.abs(diff) > toleranceMs) offset = Math.round(diff);
  }
  const startedAt = startedMs + offset;

  const kind = kindOf(record);
  const detailsKey = activity && isObj(record[activity]) ? activity : null;
  const details = isObj(record.details) ? record.details : detailsKey ? record[detailsKey] : null;

  return {
    workout: {
      id,
      format: FORMAT,
      kind,
      activity,
      person_id: personId,
      person_name: person ? str(person.name, 80) : null,
      app: str(record.app, 60),
      app_version: str(record.app_version, 40),
      device: str(record.device, 80),
      simulated: record.simulated === true,
      program: isObj(record.program) ? record.program : null,
      started_at: new Date(startedAt),
      started_at_device: new Date(startedMs),
      clock_offset_ms: offset,
      duration_s: Math.round(duration),
      moving_s: int(record.moving_s),
      ended: str(record.ended, 40),
      distance_m: round(num(record.distance_m), 1),
      calories_kcal: round(num(record.calories_kcal), 1),
      climb_m: round(num(record.climb_m), 1),
      hr_avg: hr?.avg ?? null,
      hr_max: hr?.max ?? null,
      hr_zone_s: hr?.zone_s ?? null,
      units,
      details,
      notes: str(record.notes, 2000),
      raw: record,
    },
    samples: samples.map((s) => ({ ...s, at: new Date(startedAt + s.t_ms) })),
    sets,
  };
}

function parseSamples(samples, p) {
  if (samples === undefined || samples === null) return [];
  if (!isObj(samples) || !Array.isArray(samples.fields) || !Array.isArray(samples.rows)) {
    p.add('samples', 'must be {"fields": [...], "rows": [[...]]}');
    return [];
  }
  if (samples.rows.length > MAX_SAMPLES) {
    p.add('samples.rows', `has more than ${MAX_SAMPLES} rows`);
    return [];
  }
  const fields = samples.fields.map(String);
  const tIndex = fields.indexOf('t_ms') >= 0 ? fields.indexOf('t_ms') : fields.indexOf('t');
  if (tIndex < 0) {
    p.add('samples.fields', 'needs a "t" (seconds from the start) or "t_ms" column');
    return [];
  }
  const tScale = fields[tIndex] === 't_ms' ? 1 : 1000;
  const phases = Array.isArray(samples.phases) ? samples.phases.map(String) : null;
  const phaseIndex = fields.indexOf('phase');
  const out = new Map();
  samples.rows.forEach((row, i) => {
    if (!Array.isArray(row)) {
      p.add(`samples.rows[${i}]`, 'must be an array');
      return;
    }
    const t = num(row[tIndex]);
    if (t === null || t < 0) {
      p.add(`samples.rows[${i}]`, 'has no time');
      return;
    }
    const s = { t_ms: Math.round(t * tScale), phase: null, hr: null, speed_kmh: null, incline_pct: null, power_w: null,
      cadence_rpm: null, resistance: null, distance_m: null, elevation_m: null, extra: null };
    fields.forEach((f, j) => {
      if (j === tIndex) return;
      const v = row[j];
      if (j === phaseIndex) {
        s.phase = phases && Number.isInteger(v) ? phases[v] ?? String(v) : v === null || v === undefined ? null : String(v);
        return;
      }
      const col = SAMPLE_COLUMNS[f];
      if (col) {
        const n = num(v);
        // A heart rate of 0 means "no reading".
        s[col] = col === 'hr' && n === 0 ? null : n === null ? null : ['hr', 'power_w', 'cadence_rpm', 'resistance'].includes(col) ? Math.round(n) : round(n, 2);
      } else if (v !== null && v !== undefined) {
        (s.extra ??= {})[f] = v;
      }
    });
    out.set(s.t_ms, s); // a repeated time keeps the last row
  });
  return [...out.values()].sort((a, b) => a.t_ms - b.t_ms);
}

function parseSets(strength, p) {
  if (strength === undefined || strength === null) return [];
  if (!isObj(strength) || !Array.isArray(strength.sets)) {
    p.add('strength', 'must be {"sets": [...]}');
    return [];
  }
  if (strength.sets.length > MAX_SETS) {
    p.add('strength.sets', `has more than ${MAX_SETS} sets`);
    return [];
  }
  return strength.sets.map((s, i) => {
    const at = `strength.sets[${i}]`;
    if (!isObj(s)) {
      p.add(at, 'must be an object');
      return null;
    }
    const exerciseId = s.exercise_id !== undefined && s.exercise_id !== null ? String(s.exercise_id) : null;
    if (exerciseId !== null && !/^\d{1,15}$/.test(exerciseId)) p.add(`${at}.exercise_id`, 'must be a hub exercise id');
    const name = str(s.exercise, 80);
    if (!name && !exerciseId) p.add(`${at}.exercise`, 'needs an exercise name or exercise_id');
    // Weight: either a value with its unit ("weight": 25, "unit": "lb") or plain kilograms ("weight_kg").
    let weightKg = null;
    let weightValue = null;
    let weightUnit = null;
    if (num(s.weight) !== null) {
      weightUnit = s.unit ?? 'kg';
      if (!isWeightUnit(weightUnit)) p.add(`${at}.unit`, 'must be "kg" or "lb"');
      weightValue = round(s.weight, 2);
      weightKg = round(toKg(s.weight, weightUnit), 3);
    } else if (num(s.weight_kg) !== null) {
      weightKg = round(s.weight_kg, 3);
      weightValue = round(s.weight_kg, 2);
      weightUnit = 'kg';
    }
    if (weightKg !== null && (weightKg < 0 || weightKg > 1000)) p.add(`${at}.weight`, 'is out of range');
    const reps = int(s.reps);
    if (reps !== null && (reps < 0 || reps > 10_000)) p.add(`${at}.reps`, 'is out of range');
    const known = new Set(['exercise', 'exercise_id', 'reps', 'weight', 'unit', 'weight_kg', 'duration_s', 'rest_s', 'hr_avg']);
    const extra = Object.fromEntries(Object.entries(s).filter(([k]) => !known.has(k)));
    return {
      position: i,
      exercise_id: exerciseId,
      exercise_name: name,
      reps,
      weight_kg: weightKg,
      weight_value: weightValue,
      weight_unit: weightUnit,
      duration_s: int(s.duration_s),
      rest_s: int(s.rest_s),
      hr_avg: int(s.hr_avg),
      extra: Object.keys(extra).length ? extra : null,
    };
  });
}
