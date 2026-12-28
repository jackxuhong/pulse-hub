import { loadConfig } from '../server/config.js';
import { createPool, migrate } from '../server/db.js';
import { createApp } from '../server/app.js';

// Tests use their own database: TEST_DATABASE_URL, or the usual PG* settings with PGDATABASE=pulse_test.
// Every table is dropped and rebuilt, so never point this at a real hub database.
export function testDbConfig() {
  if (process.env.TEST_DATABASE_URL) return { connectionString: process.env.TEST_DATABASE_URL };
  const db = loadConfig().db;
  return { ...db, database: process.env.PGDATABASE_TEST || 'pulse_test' };
}

export async function freshHub(env = {}, options = {}) {
  const pool = createPool(testDbConfig());
  const name = (await pool.query('SELECT current_database() AS d')).rows[0].d;
  if (!/test/.test(name)) throw new Error(`refusing to wipe database "${name}": its name must contain "test"`);
  await pool.query(`DROP TABLE IF EXISTS mail_log, workout_sets, workout_samples, workouts, exercises, profiles, settings,
    schema_migrations CASCADE`);
  await migrate(pool);
  const config = { ...loadConfig({ ...process.env, PULSE_ADMIN_PASSWORD: '', ...env }), logRequests: false, webDir: '/nonexistent' };
  const app = await createApp(pool, config, { log: {}, ...options });
  return { pool, app, config };
}

/** A record in the shape Pulse Run sends. */
export function runRecord(overrides = {}) {
  const start = Date.UTC(2026, 11, 1, 12, 0, 0);
  return {
    format: 'pulse.workout/1',
    id: 'run-treadmill-1764590400000',
    app: 'pulse-run',
    app_version: '1.1.0',
    device: 'treadmill',
    person: { id: '1', name: 'Test Runner' },
    activity: 'treadmill',
    simulated: false,
    program: { kind: 'plan', name: 'Hills' },
    started_at_ms: start,
    device_time_ms: Date.now(),
    duration_s: 1800,
    moving_s: 1795,
    ended: 'complete',
    distance_m: 4210,
    calories_kcal: 312,
    climb_m: 96.4,
    hr: { avg: 142, max: 168, zone_s: [0, 60, 420, 900, 400, 20], max_hr: 185 },
    treadmill: { avg_speed_kmh: 8.4, max_speed_kmh: 9.5, avg_incline_pct: 4.1, max_incline_pct: 8.0 },
    samples: {
      fields: ['t', 'phase', 'speed_kmh', 'incline_pct', 'hr', 'distance_m'],
      phases: ['warmup', 'main', 'cooldown', 'finished'],
      rows: [[0, 0, 3.0, 0.0, 98, 0], [1, 0, 3.1, 0.0, 0, 1], [2, 1, 8.0, 2.0, 120, 3]],
    },
    ...overrides,
  };
}

export function strengthRecord(overrides = {}) {
  return {
    format: 'pulse.workout/1',
    id: 'timer-strength-1764600000000',
    app: 'pulse-timer',
    device: 'gym-tablet',
    person: { id: '1', name: 'Test Lifter' },
    activity: 'strength',
    started_at_ms: Date.UTC(2026, 11, 2, 18, 0, 0),
    duration_s: 2400,
    hr: null,
    strength: {
      sets: [
        { exercise: 'Dumbbell curl', reps: 12, weight: 25, unit: 'lb' },
        { exercise: 'Back squat', reps: 5, weight: 80, unit: 'kg' },
        { exercise: 'Made-up move', reps: 10 },
      ],
    },
    ...overrides,
  };
}
