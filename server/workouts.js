import { withTx } from './db.js';
import { normalizeRecord } from './records.js';
import { HttpError, badRequest, notFound } from './errors.js';
import { toKg, isWeightUnit, isUnitSystem, round } from './units.js';

const SAMPLE_COLS = ['t_ms', 'at', 'phase', 'hr', 'speed_kmh', 'incline_pct', 'power_w', 'cadence_rpm', 'resistance',
  'distance_m', 'elevation_m', 'extra'];
const SAMPLE_TYPES = ['int[]', 'timestamptz[]', 'text[]', 'smallint[]', 'numeric[]', 'numeric[]', 'smallint[]',
  'smallint[]', 'smallint[]', 'numeric[]', 'numeric[]', 'jsonb[]'];

export const LIST_COLUMNS = `w.id, w.kind, w.activity, w.profile_id, w.person_name, p.name AS profile_name, w.app,
  w.device, w.simulated, w.program, w.started_at, w.duration_s, w.moving_s, w.ended, w.distance_m, w.calories_kcal,
  w.climb_m, w.hr_avg, w.hr_max, w.units, w.source, w.notes,
  (SELECT count(*)::int FROM workout_sets s WHERE s.workout_id = w.id) AS set_count`;

/**
 * Stores one record. Returns {status: 'created'|'exists', id}. A record the hub already has, even one in the
 * recycle bin, is never overwritten: devices resend until they hear back, so repeats must be harmless.
 */
export async function ingest(pool, record, { source = 'device', toleranceMs, nowMs = Date.now() } = {}) {
  const { workout, samples, sets } = normalizeRecord(record, { nowMs, toleranceMs });
  return withTx(pool, async (db) => {
    const seen = await db.query('SELECT 1 FROM workouts WHERE id = $1', [workout.id]);
    if (seen.rowCount) return { status: 'exists', id: workout.id };

    let profileId = null;
    let deletedAt = null;
    if (workout.person_id) {
      const pr = await db.query('SELECT id, deleted_at FROM profiles WHERE id = $1', [workout.person_id]);
      if (pr.rowCount) {
        profileId = pr.rows[0].id;
        // A workout for someone in the recycle bin goes to the bin with them, and comes back if they're restored.
        deletedAt = pr.rows[0].deleted_at;
      }
      // An unknown person id is kept as "unassigned" (with the name the device sent) rather than refused,
      // so nothing a device sends is ever lost. An admin can assign it to a profile in the web page.
    }

    const ins = await db.query(
      `INSERT INTO workouts (id, format, kind, activity, profile_id, person_name, app, app_version, device, simulated,
         program, started_at, started_at_device, clock_offset_ms, duration_s, moving_s, ended, distance_m,
         calories_kcal, climb_m, hr_avg, hr_max, hr_zone_s, units, details, notes, raw, source, deleted_at,
         deleted_with_profile)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,
         $29,$30)
       ON CONFLICT (id) DO NOTHING`,
      [workout.id, workout.format, workout.kind, workout.activity, profileId, workout.person_name, workout.app,
        workout.app_version, workout.device, workout.simulated, json(workout.program), workout.started_at,
        workout.started_at_device, workout.clock_offset_ms, workout.duration_s, workout.moving_s, workout.ended,
        workout.distance_m, workout.calories_kcal, workout.climb_m, workout.hr_avg, workout.hr_max, workout.hr_zone_s,
        workout.units, json(workout.details), workout.notes, JSON.stringify(workout.raw), source, deletedAt,
        deletedAt !== null],
    );
    if (ins.rowCount === 0) return { status: 'exists', id: workout.id };

    await insertSamples(db, workout.id, samples);
    await insertSets(db, workout.id, sets);
    return { status: 'created', id: workout.id };
  });
}

const json = (v) => (v === null || v === undefined ? null : JSON.stringify(v));

async function insertSamples(db, workoutId, samples) {
  // In chunks, as column arrays, so an hour of one-second samples is a handful of statements.
  for (let i = 0; i < samples.length; i += 5000) {
    const chunk = samples.slice(i, i + 5000);
    const arrays = SAMPLE_COLS.map((c) => chunk.map((s) => (c === 'extra' ? json(s.extra) : s[c])));
    const params = SAMPLE_COLS.map((_, j) => `$${j + 2}::${SAMPLE_TYPES[j]}`).join(', ');
    await db.query(
      `INSERT INTO workout_samples (workout_id, ${SAMPLE_COLS.join(', ')})
       SELECT $1, * FROM unnest(${params})`,
      [workoutId, ...arrays],
    );
  }
}

async function insertSets(db, workoutId, sets) {
  for (const s of sets) {
    let exerciseId = null;
    let name = s.exercise_name;
    if (s.exercise_id) {
      const e = await db.query('SELECT id, name FROM exercises WHERE id = $1', [s.exercise_id]);
      if (e.rowCount) {
        exerciseId = e.rows[0].id;
        name ??= e.rows[0].name;
      }
    }
    if (!exerciseId && name) {
      const e = await db.query(
        'SELECT id FROM exercises WHERE lower(name) = lower($1) AND deleted_at IS NULL', [name]);
      if (e.rowCount) exerciseId = e.rows[0].id;
    }
    await db.query(
      `INSERT INTO workout_sets (workout_id, position, exercise_id, exercise_name, reps, weight_kg, weight_value,
         weight_unit, duration_s, rest_s, hr_avg, extra)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [workoutId, s.position, exerciseId, name ?? `Exercise ${s.exercise_id}`, s.reps, s.weight_kg, s.weight_value,
        s.weight_unit, s.duration_s, s.rest_s, s.hr_avg, json(s.extra)],
    );
  }
}

/** Lists workouts, newest first. */
export async function list(pool, q) {
  const where = ['w.deleted_at IS NULL'];
  const args = [];
  const add = (sql, v) => {
    args.push(v);
    where.push(sql.replace('?', `$${args.length}`));
  };
  if (q.profile === 'none') where.push('w.profile_id IS NULL');
  else if (q.profile) add('w.profile_id = ?', idParam(q.profile, 'profile'));
  if (q.kind) add('w.kind = ?', String(q.kind));
  if (q.activity) add('w.activity = ?', String(q.activity));
  if (q.from) add('w.started_at >= ?', dateParam(q.from, 'from'));
  if (q.to) add('w.started_at < ?', dateParam(q.to, 'to'));
  if (q.before) add('w.started_at < ?', dateParam(q.before, 'before'));
  // Simulator runs are test runs: left out unless asked for.
  if (q.simulated !== 'include' && q.simulated !== 'only') where.push('NOT w.simulated');
  if (q.simulated === 'only') where.push('w.simulated');
  const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 500);
  args.push(limit);
  const r = await pool.query(
    `SELECT ${LIST_COLUMNS} FROM workouts w LEFT JOIN profiles p ON p.id = w.profile_id
     WHERE ${where.join(' AND ')} ORDER BY w.started_at DESC LIMIT $${args.length}`,
    args,
  );
  return r.rows;
}

/** SQL for a number in a workout's summary block. Anyone on the network can upload one, so it may be anything. */
const detail = (k) => `CASE WHEN jsonb_typeof(w.details->'${k}') = 'number' THEN (w.details->>'${k}')::float8 END AS ${k}`;

/** The condition for one person's real workouts in a date range, for the charts. */
function personRange(id, q) {
  const args = [idParam(id, 'id')];
  let where = 'w.profile_id = $1 AND w.deleted_at IS NULL AND NOT w.simulated';
  for (const [k, op] of [['from', '>='], ['to', '<']]) {
    if (!q[k]) continue;
    args.push(dateParam(q[k], k));
    where += ` AND w.started_at ${op} $${args.length}`;
  }
  return { where, args };
}

/** Every workout of a person, oldest first and without a limit: one small row each, no samples. */
export async function history(pool, id, q) {
  const { where, args } = personRange(id, q);
  const r = await pool.query(
    `SELECT w.id, w.kind, w.activity, w.program, w.source, w.units, w.started_at, w.duration_s, w.moving_s, w.distance_m,
       w.calories_kcal, w.climb_m, w.hr_avg, w.hr_max, w.hr_zone_s,
       ${['avg_speed_kmh', 'avg_power_w', 'avg_incline_pct'].map(detail).join(', ')},
       (SELECT count(*)::int FROM workout_sets s WHERE s.workout_id = w.id) AS set_count
     FROM workouts w WHERE ${where} ORDER BY w.started_at, w.id`, args);
  return r.rows;
}

/** Every strength set of a person, oldest first. A set sent with only a name is matched to the library by name. */
export async function setHistory(pool, id, q) {
  const { where, args } = personRange(id, q);
  const r = await pool.query(
    `SELECT w.id AS workout_id, w.started_at, e.id::text AS exercise_id, coalesce(e.name, s.exercise_name) AS exercise,
       e.body_part, s.reps, s.weight_kg, s.weight_value, s.weight_unit, s.duration_s
     FROM workout_sets s JOIN workouts w ON w.id = s.workout_id
     LEFT JOIN exercises e ON e.id = s.exercise_id
       OR (s.exercise_id IS NULL AND e.deleted_at IS NULL AND lower(e.name) = lower(s.exercise_name))
     WHERE ${where} ORDER BY w.started_at, w.id, s.position`, args);
  return r.rows;
}

/** One workout with its samples (as compact column arrays) and sets. */
export async function get(pool, id, { includeDeleted = false } = {}) {
  const r = await pool.query(
    `SELECT ${LIST_COLUMNS}, w.format, w.app_version, w.started_at_device, w.clock_offset_ms, w.hr_zone_s,
       w.details, w.received_at, w.updated_at, w.deleted_at
     FROM workouts w LEFT JOIN profiles p ON p.id = w.profile_id WHERE w.id = $1`,
    [id],
  );
  const w = r.rows[0];
  if (!w || (w.deleted_at && !includeDeleted)) throw notFound('No such workout.');
  const s = await pool.query(
    `SELECT t_ms, at, phase, hr, speed_kmh, incline_pct, power_w, cadence_rpm, resistance, distance_m, elevation_m
     FROM workout_samples WHERE workout_id = $1 ORDER BY t_ms`,
    [id],
  );
  const sets = await pool.query(
    `SELECT position, exercise_id, exercise_name, reps, weight_kg, weight_value, weight_unit, duration_s, rest_s, hr_avg
     FROM workout_sets WHERE workout_id = $1 ORDER BY position`,
    [id],
  );
  // Only the sample columns that have any value are sent.
  const fields = ['t_ms', 'phase', 'hr', 'speed_kmh', 'incline_pct', 'power_w', 'cadence_rpm', 'resistance',
    'distance_m', 'elevation_m'].filter((f) => f === 't_ms' || s.rows.some((row) => row[f] !== null));
  w.samples = { fields, rows: s.rows.map((row) => fields.map((f) => row[f])) };
  w.sets = sets.rows;
  return w;
}

/** The original record as the device sent it, for exports. */
export async function raw(pool, id) {
  const r = await pool.query('SELECT raw FROM workouts WHERE id = $1 AND deleted_at IS NULL', [id]);
  if (!r.rowCount) throw notFound('No such workout.');
  return r.rows[0].raw;
}

const EDITABLE = {
  profile_id: (v) => (v === null ? null : idParam(v, 'profile_id')),
  activity: (v) => nonEmpty(v, 'activity', 60),
  kind: (v) => oneOf(v, ['cardio', 'strength', 'other'], 'kind'),
  started_at: (v) => dateParam(v, 'started_at'),
  duration_s: (v) => numberIn(v, 0, 7 * 86400, 'duration_s', true),
  distance_m: (v) => (v === null ? null : numberIn(v, 0, 1e6, 'distance_m')),
  calories_kcal: (v) => (v === null ? null : numberIn(v, 0, 1e5, 'calories_kcal')),
  hr_avg: (v) => (v === null ? null : numberIn(v, 20, 250, 'hr_avg', true)),
  hr_max: (v) => (v === null ? null : numberIn(v, 20, 250, 'hr_max', true)),
  notes: (v) => (v === null ? null : String(v).slice(0, 2000)),
  simulated: (v) => Boolean(v),
  units: (v) => oneOf(v, ['metric', 'imperial'], 'units'),
};

/** Admin edit of a recorded workout. `sets`, when given, replaces all its strength sets. */
export async function update(pool, id, body) {
  return withTx(pool, async (db) => {
    const cur = await db.query('SELECT id FROM workouts WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
    if (!cur.rowCount) throw notFound('No such workout.');
    const cols = [];
    const args = [];
    for (const [k, check] of Object.entries(EDITABLE)) {
      if (!(k in body)) continue;
      args.push(check(body[k]));
      cols.push(`${k} = $${args.length}`);
    }
    if (body.profile_id !== undefined && body.profile_id !== null) {
      const p = await db.query('SELECT 1 FROM profiles WHERE id = $1 AND deleted_at IS NULL',
        [EDITABLE.profile_id(body.profile_id)]);
      if (!p.rowCount) throw badRequest('No such profile.');
    }
    if (cols.length) {
      args.push(id);
      await db.query(`UPDATE workouts SET ${cols.join(', ')}, updated_at = now() WHERE id = $${args.length}`, args);
    }
    if (Array.isArray(body.sets)) {
      const sets = body.sets.map((s, i) => editSet(s, i));
      await db.query('DELETE FROM workout_sets WHERE workout_id = $1', [id]);
      await insertSets(db, id, sets);
      await db.query('UPDATE workouts SET updated_at = now() WHERE id = $1', [id]);
    }
    return { id };
  });
}

function editSet(s, i) {
  if (!s || typeof s !== 'object') throw badRequest(`Set ${i + 1} is not valid.`);
  const unit = s.weight_unit ?? 'kg';
  if (!isWeightUnit(unit)) throw badRequest(`Set ${i + 1}: unit must be kg or lb.`);
  const value = s.weight_value === null || s.weight_value === undefined || s.weight_value === '' ? null
    : numberIn(Number(s.weight_value), 0, 2000, 'weight');
  const name = s.exercise_name ? String(s.exercise_name).trim().slice(0, 80) : null;
  if (!name && !s.exercise_id) throw badRequest(`Set ${i + 1} needs an exercise.`);
  return {
    position: i,
    exercise_id: s.exercise_id ? String(s.exercise_id) : null,
    exercise_name: name,
    reps: s.reps === null || s.reps === undefined || s.reps === '' ? null : numberIn(Number(s.reps), 0, 10000, 'reps', true),
    weight_kg: value === null ? null : round(toKg(value, unit), 3),
    weight_value: value === null ? null : round(value, 2),
    weight_unit: value === null ? null : unit,
    duration_s: s.duration_s ? Math.round(Number(s.duration_s)) : null,
    rest_s: s.rest_s ? Math.round(Number(s.rest_s)) : null,
    hr_avg: s.hr_avg ? Math.round(Number(s.hr_avg)) : null,
    extra: null,
  };
}

export function idParam(v, name) {
  const s = String(v);
  if (!/^\d{1,15}$/.test(s)) throw badRequest(`${name} must be a number.`);
  return s;
}
export function dateParam(v, name) {
  const d = typeof v === 'number' || /^\d+$/.test(String(v)) ? new Date(Number(v)) : new Date(String(v));
  if (Number.isNaN(d.getTime())) throw badRequest(`${name} must be a date.`);
  return d;
}
export function numberIn(v, min, max, name, integer = false) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    throw badRequest(`${name} must be a number from ${min} to ${max}.`);
  }
  return integer ? Math.round(v) : v;
}
function nonEmpty(v, name, max) {
  if (typeof v !== 'string' || !v.trim()) throw badRequest(`${name} can't be empty.`);
  return v.trim().slice(0, max);
}
export function oneOf(v, allowed, name) {
  if (!allowed.includes(v)) throw badRequest(`${name} must be one of: ${allowed.join(', ')}.`);
  return v;
}
export { HttpError, isUnitSystem };
