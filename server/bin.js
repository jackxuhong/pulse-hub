// Recycle bin: deleting only marks a row. It can be restored for PULSE_BIN_DAYS (30) days, then it's purged for good.
import { withTx } from './db.js';
import { HttpError, notFound, badRequest } from './errors.js';

export async function listBin(pool, binDays) {
  const r = await pool.query(
    `SELECT 'profile' AS type, id::text AS id, name AS label, NULL::text AS detail, deleted_at FROM profiles
       WHERE deleted_at IS NOT NULL
     UNION ALL
     SELECT 'exercise', id::text, name, body_part, deleted_at FROM exercises WHERE deleted_at IS NOT NULL
     UNION ALL
     SELECT 'workout', w.id, w.activity || ' · ' || coalesce(p.name, w.person_name, 'unassigned'),
       to_char(w.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), w.deleted_at
       FROM workouts w LEFT JOIN profiles p ON p.id = w.profile_id
       WHERE w.deleted_at IS NOT NULL AND NOT w.deleted_with_profile
     ORDER BY deleted_at DESC`,
  );
  return r.rows.map((row) => ({
    ...row,
    purge_at: new Date(new Date(row.deleted_at).getTime() + binDays * 86400_000).toISOString(),
  }));
}

export async function deleteWorkout(pool, id) {
  const r = await pool.query('UPDATE workouts SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL', [id]);
  if (!r.rowCount) throw notFound('No such workout.');
  return { id };
}

export async function restore(pool, type, id) {
  return withTx(pool, async (db) => {
    if (type === 'profile') {
      const r = await db.query('UPDATE profiles SET deleted_at = NULL, updated_at = now() WHERE id = $1 AND deleted_at IS NOT NULL', [id]);
      if (!r.rowCount) throw notFound('Not in the recycle bin.');
      const w = await db.query(
        `UPDATE workouts SET deleted_at = NULL, deleted_with_profile = false
         WHERE profile_id = $1 AND deleted_with_profile`, [id]);
      return { type, id, workouts_restored: w.rowCount };
    }
    if (type === 'exercise') {
      try {
        const r = await db.query('UPDATE exercises SET deleted_at = NULL, updated_at = now() WHERE id = $1 AND deleted_at IS NOT NULL', [id]);
        if (!r.rowCount) throw notFound('Not in the recycle bin.');
      } catch (e) {
        if (e.code === '23505') throw new HttpError(409, 'An exercise with that name exists now. Rename it first.');
        throw e;
      }
      return { type, id };
    }
    if (type === 'workout') {
      const r = await db.query('SELECT deleted_with_profile FROM workouts WHERE id = $1 AND deleted_at IS NOT NULL', [id]);
      if (!r.rowCount) throw notFound('Not in the recycle bin.');
      if (r.rows[0].deleted_with_profile) throw new HttpError(409, 'This workout went with its person. Restore the person.');
      await db.query('UPDATE workouts SET deleted_at = NULL WHERE id = $1', [id]);
      return { type, id };
    }
    throw badRequest('type must be profile, exercise or workout.');
  });
}

/** Deletes one bin item for good, now. */
export async function purgeOne(pool, type, id) {
  return withTx(pool, async (db) => {
    if (type === 'workout') {
      const r = await db.query('DELETE FROM workouts WHERE id = $1 AND deleted_at IS NOT NULL', [id]);
      if (!r.rowCount) throw notFound('Not in the recycle bin.');
    } else if (type === 'profile') {
      const p = await db.query('SELECT 1 FROM profiles WHERE id = $1 AND deleted_at IS NOT NULL', [id]);
      if (!p.rowCount) throw notFound('Not in the recycle bin.');
      await db.query('DELETE FROM workouts WHERE profile_id = $1', [id]);
      await db.query('DELETE FROM profiles WHERE id = $1', [id]);
    } else if (type === 'exercise') {
      const r = await db.query('DELETE FROM exercises WHERE id = $1 AND deleted_at IS NOT NULL', [id]);
      if (!r.rowCount) throw notFound('Not in the recycle bin.');
    } else throw badRequest('type must be profile, exercise or workout.');
    return { type, id, purged: true };
  });
}

/** Purges everything that has been in the bin longer than binDays. Runs at start and every hour. */
export async function purgeExpired(pool, binDays) {
  return withTx(pool, async (db) => {
    const cutoff = `now() - make_interval(days => $1)`;
    const w = await db.query(`DELETE FROM workouts WHERE deleted_at < ${cutoff}`, [binDays]);
    const gone = await db.query(`SELECT id FROM profiles WHERE deleted_at < ${cutoff}`, [binDays]);
    for (const { id } of gone.rows) await db.query('DELETE FROM workouts WHERE profile_id = $1', [id]);
    const p = await db.query(`DELETE FROM profiles WHERE deleted_at < ${cutoff}`, [binDays]);
    const e = await db.query(`DELETE FROM exercises WHERE deleted_at < ${cutoff}`, [binDays]);
    return { workouts: w.rowCount, profiles: p.rowCount, exercises: e.rowCount };
  });
}
