import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { freshHub, runRecord, strengthRecord } from './helpers.js';

test('history and sets for the charts: no limit, real workouts only', async (t) => {
  const hub = await freshHub();
  t.after(() => hub.pool.end());
  const { token } = (await request(hub.app).post('/api/v1/admin/setup').send({ password: 'a long test password' }).expect(201)).body;
  const auth = () => ({ Authorization: `Bearer ${token}` });
  const p = (await request(hub.app).post('/api/v1/profiles').set(auth()).send({ name: 'Chart Tester' }).expect(201)).body.id;
  const other = { person: { id: p }, device_time_ms: undefined };
  const send = (r) => request(hub.app).post('/api/v1/workouts').send(r).expect(201);
  await send(runRecord({ ...other, id: 'chart-run', treadmill: { avg_speed_kmh: 8.4, avg_incline_pct: 'steep' } }));
  await send(runRecord({ ...other, id: 'chart-sim', simulated: true }));
  await send(runRecord({ ...other, id: 'chart-gone' }));
  await request(hub.app).delete('/api/v1/workouts/chart-gone').set(auth()).expect(200);
  await send(strengthRecord({ ...other, id: 'chart-lift' }));
  await hub.pool.query("UPDATE workout_sets SET exercise_id = NULL WHERE workout_id = 'chart-lift'");
  await hub.pool.query(
    `INSERT INTO workouts (id, format, kind, activity, profile_id, started_at, started_at_device, duration_s, raw)
     SELECT 'chart-' || i, 'pulse.workout/1', 'cardio', 'bike', $1, timestamptz '2024-01-01' + i * interval '1 day', now(), 60, '{}' FROM generate_series(1, 600) i`, [p]);

  const all = (await request(hub.app).get(`/api/v1/profiles/${p}/history`).expect(200)).body.workouts;
  assert.equal(all.length, 602, 'more than the 500 of /workouts, without the simulator and deleted ones');
  const run = all.find((w) => w.id === 'chart-run');
  assert.deepEqual([run.avg_speed_kmh, run.avg_incline_pct, run.hr_zone_s[2]], [8.4, null, 420], 'a value that is no number is left out');
  const some = (await request(hub.app).get(`/api/v1/profiles/${p}/history?from=2026-12-01&to=2026-12-02`).expect(200)).body.workouts;
  assert.deepEqual(some.map((w) => w.id), ['chart-run']);

  const sets = (await request(hub.app).get(`/api/v1/profiles/${p}/sets`).expect(200)).body.sets;
  assert.deepEqual(sets.map((s) => [s.exercise, s.body_part]), [['Dumbbell curl', 'arms'], ['Back squat', 'legs'], ['Made-up move', null]], 'matched by name');
  await request(hub.app).get('/api/v1/profiles/99999/history').expect(404);
  await request(hub.app).get('/api/v1/profiles/99999/sets').expect(404);
  await request(hub.app).get(`/api/v1/profiles/${p}/history?from=never`).expect(400);
});
