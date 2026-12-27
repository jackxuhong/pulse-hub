// Profiles and the exercise library: both are managed on the hub, downloaded and cached by the devices, and can be
// "promoted" from a device, which leaves them waiting for an admin to approve.
import { withTx } from './db.js';
import { badRequest, notFound, HttpError } from './errors.js';
import { toKg, fromKg, isWeightUnit, isUnitSystem, round } from './units.js';
import { numberIn, oneOf, idParam } from './workouts.js';

export const BODY_PARTS = ['chest', 'back', 'shoulders', 'arms', 'legs', 'core', 'full body', 'cardio', 'other'];

// Languages a profile name can be given in. Apps show names[language], falling back to name.
const NAME_LANGS = ['en', 'zh'];

const thisYear = () => new Date().getUTCFullYear();
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// ---------- profiles ----------

/** Checks profile fields; `partial` allows leaving fields out (for edits). Returns column values. */
export function profileFields(body, { partial = false } = {}) {
  if (!isObj(body)) throw badRequest('Send the profile as a JSON object.');
  const out = {};
  const has = (k) => body[k] !== undefined;
  if (has('name') || !partial) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 80) throw badRequest('A profile needs a name (up to 80 characters).');
    out.name = name;
  }
  // Replaces the whole map; a language left empty is dropped.
  if (has('names')) {
    if (!isObj(body.names)) throw badRequest('names must be an object, such as {"en": "...", "zh": "..."}.');
    const names = {};
    for (const [lang, v] of Object.entries(body.names)) {
      if (!NAME_LANGS.includes(lang)) throw badRequest(`names can only use: ${NAME_LANGS.join(', ')}.`);
      const n = typeof v === 'string' ? v.trim() : v;
      if (n === null || n === '') continue;
      if (typeof n !== 'string' || n.length > 80) throw badRequest('Each of names must be text, up to 80 characters.');
      names[lang] = n;
    }
    out.names = JSON.stringify(names);
  }
  if (has('email')) {
    const e = body.email === null || body.email === '' ? null : String(body.email).trim();
    if (e !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw badRequest('That email address does not look right.');
    out.email = e;
  }
  if (has('birth_year')) {
    out.birth_year = body.birth_year === null || body.birth_year === '' ? null
      : numberIn(Number(body.birth_year), 1900, thisYear(), 'birth_year', true);
  } else if (has('age')) {
    out.birth_year = body.age === null || body.age === '' ? null : thisYear() - numberIn(Number(body.age), 1, 120, 'age', true);
  }
  if (has('sex')) out.sex = body.sex === null || body.sex === '' ? null : oneOf(body.sex, ['male', 'female', 'other'], 'sex');
  // Weight as entered: {"weight": 150, "weight_unit": "lb"}, or plain {"weight_kg": 68}.
  if (has('weight') || has('weight_kg')) {
    const unit = body.weight_unit ?? 'kg';
    if (!isWeightUnit(unit)) throw badRequest('weight_unit must be kg or lb.');
    const v = has('weight') ? body.weight : body.weight_kg;
    if (v === null || v === '') out.weight_kg = null;
    else {
      const kg = has('weight') ? toKg(Number(v), unit) : Number(v);
      out.weight_kg = round(numberIn(kg, 10, 400, 'weight'), 2);
    }
    out.weight_unit = has('weight') ? unit : body.weight_unit && isWeightUnit(body.weight_unit) ? body.weight_unit : 'kg';
  } else if (has('weight_unit')) {
    if (!isWeightUnit(body.weight_unit)) throw badRequest('weight_unit must be kg or lb.');
    out.weight_unit = body.weight_unit;
  }
  if (has('height_cm')) out.height_cm = body.height_cm === null || body.height_cm === '' ? null : numberIn(Number(body.height_cm), 50, 250, 'height_cm');
  if (has('max_hr')) out.max_hr = body.max_hr === null || body.max_hr === '' ? null : numberIn(Number(body.max_hr), 100, 230, 'max_hr', true);
  if (has('units')) {
    if (!isUnitSystem(body.units)) throw badRequest('units must be metric or imperial.');
    out.units = body.units;
  }
  if (has('settings')) {
    if (!isObj(body.settings)) throw badRequest('settings must be an object, one entry per device kind.');
    if (JSON.stringify(body.settings).length > 64 * 1024) throw badRequest('settings is too large.');
    out.settings = JSON.stringify(body.settings);
  }
  return out;
}

const PROFILE_COLS = `id, name, names, email, birth_year, sex, weight_kg, weight_unit, height_cm, max_hr, units, settings, status,
  source_device, created_at, updated_at, deleted_at`;

/** What a device or a visitor sees. Email stays on the hub, shown only in admin mode. */
export function publicProfile(r, { admin = false } = {}) {
  const out = {
    id: String(r.id),
    name: r.name,
    names: r.names,
    age: r.birth_year ? thisYear() - r.birth_year : null,
    birth_year: r.birth_year,
    sex: r.sex,
    weight_kg: r.weight_kg,
    weight: r.weight_kg === null ? null : round(fromKg(r.weight_kg, r.weight_unit), 1),
    weight_unit: r.weight_unit,
    height_cm: r.height_cm,
    max_hr: r.max_hr,
    units: r.units,
    settings: r.settings,
    status: r.status,
  };
  if (admin) Object.assign(out, { email: r.email, source_device: r.source_device, created_at: r.created_at, updated_at: r.updated_at });
  return out;
}

export async function listProfiles(pool, { includePending = false } = {}) {
  const r = await pool.query(
    `SELECT ${PROFILE_COLS} FROM profiles WHERE deleted_at IS NULL ${includePending ? '' : "AND status = 'active'"}
     ORDER BY status, birth_year NULLS LAST, lower(name)`,
  );
  return r.rows;
}

export async function getProfile(pool, id) {
  const r = await pool.query(`SELECT ${PROFILE_COLS} FROM profiles WHERE id = $1 AND deleted_at IS NULL`, [idParam(id, 'id')]);
  if (!r.rowCount) throw notFound('No such profile.');
  return r.rows[0];
}

export async function createProfile(pool, body, { status = 'active', device = null, ref = null } = {}) {
  const f = profileFields(body);
  const cols = Object.keys(f);
  const vals = Object.values(f);
  cols.push('status', 'source_device', 'source_ref');
  vals.push(status, device, ref);
  const r = await pool.query(
    `INSERT INTO profiles (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING ${PROFILE_COLS}`,
    vals,
  );
  return r.rows[0];
}

export async function updateProfile(pool, id, body) {
  const f = profileFields(body, { partial: true });
  const cols = Object.keys(f);
  if (!cols.length) return getProfile(pool, id);
  const r = await pool.query(
    `UPDATE profiles SET ${cols.map((c, i) => `${c} = $${i + 1}`).join(', ')}, updated_at = now()
     WHERE id = $${cols.length + 1} AND deleted_at IS NULL RETURNING ${PROFILE_COLS}`,
    [...Object.values(f), idParam(id, 'id')],
  );
  if (!r.rowCount) throw notFound('No such profile.');
  return r.rows[0];
}

/** Moves a profile and all its workouts to the recycle bin together. */
export async function deleteProfile(pool, id) {
  return withTx(pool, async (db) => {
    const r = await db.query(
      'UPDATE profiles SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING deleted_at', [idParam(id, 'id')]);
    if (!r.rowCount) throw notFound('No such profile.');
    const w = await db.query(
      `UPDATE workouts SET deleted_at = $2, deleted_with_profile = true WHERE profile_id = $1 AND deleted_at IS NULL`,
      [id, r.rows[0].deleted_at],
    );
    return { id: String(id), workouts_moved: w.rowCount };
  });
}

/**
 * A device sends a person kept on the device with "promote to hub". It waits as pending until an admin approves it.
 * Sending the same device + ref again returns the same profile, so a device can retry safely.
 */
export async function promoteProfile(pool, body) {
  const device = deviceRef(body.device, 'device');
  const ref = deviceRef(body.ref, 'ref');
  const seen = await pool.query(
    `SELECT ${PROFILE_COLS} FROM profiles WHERE source_device = $1 AND source_ref = $2 AND deleted_at IS NULL`, [device, ref]);
  if (seen.rowCount) return { profile: seen.rows[0], created: false };
  const { device: _d, ref: _r, email: _e, settings: _s, ...fields } = body;
  return { profile: await createProfile(pool, fields, { status: 'pending', device, ref }), created: true };
}

function deviceRef(v, name) {
  if (typeof v !== 'string' || !/^[A-Za-z0-9._:@ -]{1,80}$/.test(v)) throw badRequest(`${name} is required (letters, digits, . _ : @ - and spaces).`);
  return v;
}

export async function approve(pool, table, id) {
  const r = await pool.query(
    `UPDATE ${table} SET status = 'active', updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
    [idParam(id, 'id')],
  );
  if (!r.rowCount) throw notFound();
  return { id: String(id), status: 'active' };
}

// ---------- exercises ----------

export function exerciseFields(body, { partial = false } = {}) {
  if (!isObj(body)) throw badRequest('Send the exercise as a JSON object.');
  const out = {};
  const has = (k) => body[k] !== undefined;
  if (has('name') || !partial) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 80) throw badRequest('An exercise needs a name (up to 80 characters).');
    out.name = name;
  }
  if (has('body_part') || !partial) {
    const bp = typeof body.body_part === 'string' ? body.body_part.trim().toLowerCase() : '';
    if (!bp || bp.length > 40) throw badRequest(`body_part is required, for example: ${BODY_PARTS.join(', ')}.`);
    out.body_part = bp;
  }
  if (has('kind')) out.kind = oneOf(body.kind, ['strength', 'cardio', 'other'], 'kind');
  if (has('default_unit')) {
    out.default_unit = body.default_unit === null || body.default_unit === '' ? null : body.default_unit;
    if (out.default_unit !== null && !isWeightUnit(out.default_unit)) throw badRequest('default_unit must be kg, lb or empty.');
  }
  if (has('notes')) out.notes = body.notes === null ? null : String(body.notes).slice(0, 1000);
  return out;
}

const EXERCISE_COLS = 'id, name, body_part, kind, default_unit, notes, status, source_device, created_at, updated_at';

export const publicExercise = (r) => ({
  id: String(r.id), name: r.name, body_part: r.body_part, kind: r.kind, default_unit: r.default_unit, notes: r.notes,
  status: r.status,
});

export async function listExercises(pool, { includePending = false } = {}) {
  const r = await pool.query(
    `SELECT ${EXERCISE_COLS} FROM exercises WHERE deleted_at IS NULL ${includePending ? '' : "AND status = 'active'"}
     ORDER BY body_part, lower(name)`,
  );
  return r.rows;
}

export async function createExercise(pool, body, { status = 'active', device = null, ref = null } = {}) {
  const f = exerciseFields(body);
  const cols = [...Object.keys(f), 'status', 'source_device', 'source_ref'];
  const vals = [...Object.values(f), status, device, ref];
  try {
    const r = await pool.query(
      `INSERT INTO exercises (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING ${EXERCISE_COLS}`,
      vals,
    );
    return r.rows[0];
  } catch (e) {
    if (e.code === '23505') throw new HttpError(409, `There is already an exercise called "${f.name}".`);
    throw e;
  }
}

export async function updateExercise(pool, id, body) {
  const f = exerciseFields(body, { partial: true });
  const cols = Object.keys(f);
  try {
    const r = await pool.query(
      `UPDATE exercises SET ${[...cols.map((c, i) => `${c} = $${i + 1}`), 'updated_at = now()'].join(', ')}
       WHERE id = $${cols.length + 1} AND deleted_at IS NULL RETURNING ${EXERCISE_COLS}`,
      [...Object.values(f), idParam(id, 'id')],
    );
    if (!r.rowCount) throw notFound('No such exercise.');
    return r.rows[0];
  } catch (e) {
    if (e.code === '23505') throw new HttpError(409, `There is already an exercise called "${f.name}".`);
    throw e;
  }
}

export async function deleteExercise(pool, id) {
  const r = await pool.query('UPDATE exercises SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL', [idParam(id, 'id')]);
  if (!r.rowCount) throw notFound('No such exercise.');
  return { id: String(id) };
}

/** Same as promoteProfile, for an exercise added on a device. An existing exercise of the same name is reused. */
export async function promoteExercise(pool, body) {
  const device = deviceRef(body.device, 'device');
  const ref = deviceRef(body.ref, 'ref');
  const seen = await pool.query(
    `SELECT ${EXERCISE_COLS} FROM exercises WHERE deleted_at IS NULL
       AND ((source_device = $1 AND source_ref = $2) OR lower(name) = lower($3)) ORDER BY status LIMIT 1`,
    [device, ref, typeof body.name === 'string' ? body.name.trim() : ''],
  );
  if (seen.rowCount) return { exercise: seen.rows[0], created: false };
  const { device: _d, ref: _r, ...fields } = body;
  return { exercise: await createExercise(pool, fields, { status: 'pending', device, ref }), created: true };
}
