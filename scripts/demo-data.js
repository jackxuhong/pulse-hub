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
  const lifts = [['Back squat', 95, 1.1], ['Bench press', 85, 0.7], ['Dumbbell curl', 20, 0.2], ['Lat pulldown', 80, 0.6], ['Farmer walk', 40, 0.3]];
  let count = 0;
  // About a year, oldest first, getting fitter and stronger on the way, with a two-week break.
  for (let ago = 360; ago >= 0; ago--) {
    if (ago > 190 && ago < 205) continue;
    if (rand() > 0.55) continue;
    const i = count++;
    const who = i % 3 === 0 ? b : a;
    const done = (360 - ago) / 360;
    const start = now - ago * day - Math.floor(rand() * 10 * 3600_000);
    const send = (r) => ingest(pool, { format: 'pulse.workout/1', person: { id: String(who.id) }, started_at_ms: start, units: who.units, ...r }, { source: 'device', toleranceMs: Infinity });
    const kind = rand();
    if (kind > 0.93) {
      await send({
        id: `demo-timer-${i}`, app: 'pulse-timer', device: 'gym-tablet', activity: 'timer', kind: 'other', program: { kind: 'tabata', name: 'Tabata' },
        duration_s: 600, timer: { mode: 'tabata', work_s: 20, rest_s: 10, rounds: 8, rounds_done: 8 },
      });
      continue;
    }
    if (kind > 0.58) {
      const sets = [];
      for (const [exercise, from, gain] of lifts) {
        if (rand() < 0.35) continue;
        const weight = Math.round((from + gain * done * 60 + rand() * 4) / 2.5) * 2.5;
        for (let k = 0; k < 3; k++) sets.push({ exercise, reps: 5 + Math.floor(rand() * 5), weight, unit: 'lb' });
      }
      sets.push({ exercise: 'Push-up', reps: 12 + Math.round(done * 14 + rand() * 4) });
      await send({ id: `demo-strength-${i}`, app: 'pulse-timer', device: 'gym-tablet', activity: 'strength', duration_s: 1500 + Math.floor(rand() * 1500), strength: { sets } });
      continue;
    }
    const bike = kind > 0.38;
    const secs = 900 + Math.floor(rand() * 2100);
    const walk = !bike && i % 4 === 0;
    const incline = rand() < 0.75 ? 0.5 : 4;
    const speed = bike ? 26 : walk ? 5.3 + done * 0.6 : 8 + done * 1.6 + rand() - (incline > 2 ? 2 : 0);
    const power = Math.round(130 + done * 40 + rand() * 20);
    const hr = rand() < 0.8 ? Math.round((walk ? 122 : 152) - done * 12 + rand() * 10) : null;
    const part = (f) => Math.round(secs * f);
    const dist = Math.round((speed / 3.6) * secs);
    const rows = [];
    // One-second points only for the latest, to keep this quick.
    if (ago < 21) {
      for (let t = 0; t <= secs; t++) {
        const v = Math.round((speed + Math.sin(t / 120)) * 10) / 10;
        const beat = hr && Math.round(hr - 25 + Math.min(30, t / 15) + 5 * Math.sin(t / 200));
        rows.push(bike ? [t, v, 80, power, beat] : [t, v, incline, beat]);
      }
    }
    await send({
      id: `demo-${bike ? 'ride' : 'run'}-${i}`, app: bike ? 'pulse-ride' : 'pulse-run', device: bike ? 'bike' : 'treadmill',
      activity: bike ? 'bike' : 'treadmill', program: { kind: 'plan', name: bike ? 'Hills' : 'Intervals' }, duration_s: secs, distance_m: dist,
      calories_kcal: Math.round(secs / 6), hr: hr && { avg: hr, max: hr + 22, zone_s: [part(0.02), part(0.13), part(0.3), part(0.35), part(0.17), part(0.03)] },
      ...(bike ? { bike: { avg_power_w: power, avg_speed_kmh: speed } } : { treadmill: { avg_speed_kmh: Math.round(speed * 10) / 10, avg_incline_pct: incline } }),
      ...(rows.length && { samples: { fields: bike ? ['t', 'speed_kmh', 'cadence_rpm', 'power_w', 'hr'] : ['t', 'speed_kmh', 'incline_pct', 'hr'], rows } }),
    });
  }
  console.log(`demo data added: 2 people, ${count} workouts`);
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
