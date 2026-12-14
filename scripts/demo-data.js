// Fills an EMPTY hub with made-up people and workouts, to try the web page. Refuses if the hub has any profiles,
// so it can't mix demo data into a real hub.   PG* settings as for the hub, then: npm run demo
import { loadConfig } from '../server/config.js';
import { createPool, migrate } from '../server/db.js';
import { createProfile } from '../server/library.js';
import { ingest } from '../server/workouts.js';

const pool = createPool(loadConfig().db);
try {
  await migrate(pool);
  const n = (await pool.query('SELECT count(*)::int AS n FROM profiles')).rows[0].n;
  if (n > 0) throw new Error('This hub already has profiles; demo data goes only into an empty hub.');
  const a = await createProfile(pool, { name: 'Demo Alex', birth_year: 1980, weight: 172, weight_unit: 'lb', max_hr: 178, units: 'imperial' });
  const b = await createProfile(pool, { name: 'Demo Sam', birth_year: 2006, weight: 61, weight_unit: 'kg', sex: 'other' });
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const day = 86400_000;
  const now = Date.now();
  for (let i = 0; i < 40; i++) {
    const who = i % 3 === 0 ? b : a;
    const start = now - Math.floor(i * 1.6 * day) - 18 * 3600_000 + Math.floor(rand() * 3600_000);
    if (i % 4 === 3) {
      await ingest(pool, {
        format: 'pulse.workout/1', id: `demo-strength-${i}`, app: 'pulse-timer', device: 'gym-tablet',
        person: { id: String(who.id) }, activity: 'strength', started_at_ms: start, duration_s: 1800 + Math.floor(rand() * 1200),
        hr: { avg: 118, max: 151 },
        strength: { sets: [
          { exercise: 'Back squat', reps: 5, weight: 135, unit: 'lb' }, { exercise: 'Back squat', reps: 5, weight: 135, unit: 'lb' },
          { exercise: 'Dumbbell curl', reps: 12, weight: 25, unit: 'lb' }, { exercise: 'Push-up', reps: 20 },
        ] },
      }, { source: 'device', toleranceMs: Infinity });
      continue;
    }
    const bike = i % 2 === 1;
    const secs = 1200 + Math.floor(rand() * 1800);
    const rows = [];
    let dist = 0;
    for (let t = 0; t <= secs; t += 1) {
      const sp = bike ? 24 + 6 * Math.sin(t / 120) : 7 + 2.5 * Math.sin(t / 300) + (t > 120 ? 1.5 : 0);
      dist += sp / 3.6;
      const hr = Math.round(95 + Math.min(60, t / 12) + 8 * Math.sin(t / 200));
      rows.push(bike ? [t, Math.round(sp * 10) / 10, Math.round(70 + 20 * Math.sin(t / 90)), Math.round(150 + 40 * Math.sin(t / 150)), hr, Math.round(dist)]
        : [t, Math.round(sp * 10) / 10, Math.round(2 + 2 * Math.sin(t / 400)), hr, Math.round(dist)]);
    }
    await ingest(pool, {
      format: 'pulse.workout/1', id: `demo-${bike ? 'ride' : 'run'}-${i}`, app: bike ? 'pulse-ride' : 'pulse-run',
      device: bike ? 'bike' : 'treadmill', person: { id: String(who.id) }, activity: bike ? 'bike' : 'treadmill',
      program: { kind: 'plan', name: bike ? 'Rolling hills' : 'Intervals' }, started_at_ms: start, duration_s: secs,
      distance_m: Math.round(dist), calories_kcal: Math.round(secs / 6), units: who.units,
      hr: { avg: 142, max: 168, zone_s: [30, 200, Math.round(secs / 3), Math.round(secs / 3), 120, 20] },
      samples: bike
        ? { fields: ['t', 'speed_kmh', 'cadence_rpm', 'power_w', 'hr', 'distance_m'], rows }
        : { fields: ['t', 'speed_kmh', 'incline_pct', 'hr', 'distance_m'], rows },
    }, { source: 'device', toleranceMs: Infinity });
  }
  console.log('demo data added: 2 people, 40 workouts');
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
