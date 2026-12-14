import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRecord, kindOf } from '../server/records.js';
import { hashPassword, verifyPassword } from '../server/auth.js';
import { toKg, fromKg, round } from '../server/units.js';
import { runRecord, strengthRecord } from './helpers.js';

test('a Pulse Run record splits into core and samples', () => {
  const now = Date.now();
  const { workout, samples, sets } = normalizeRecord(runRecord({ device_time_ms: now }), { nowMs: now });
  assert.equal(workout.kind, 'cardio');
  assert.equal(workout.person_id, '1');
  assert.equal(workout.hr_avg, 142);
  assert.deepEqual(workout.details, { avg_speed_kmh: 8.4, max_speed_kmh: 9.5, avg_incline_pct: 4.1, max_incline_pct: 8.0 });
  assert.equal(workout.clock_offset_ms, 0);
  assert.equal(samples.length, 3);
  assert.equal(samples[0].phase, 'warmup');
  assert.equal(samples[2].phase, 'main');
  assert.equal(samples[1].hr, null, 'heart rate 0 means no reading');
  assert.equal(samples[2].t_ms, 2000);
  assert.equal(samples[2].at.getTime(), workout.started_at.getTime() + 2000, 'every point has its own time');
  assert.equal(sets.length, 0);
});

test('a device clock that is off is corrected, a small difference is not', () => {
  const now = Date.UTC(2026, 11, 14, 12, 0, 0);
  const rec = runRecord({ device_time_ms: now - 3 * 3600_000 }); // device clock three hours slow
  const { workout } = normalizeRecord(rec, { nowMs: now, toleranceMs: 120_000 });
  assert.equal(workout.clock_offset_ms, 3 * 3600_000);
  assert.equal(workout.started_at.getTime(), rec.started_at_ms + 3 * 3600_000);
  assert.equal(workout.started_at_device.getTime(), rec.started_at_ms);
  const small = normalizeRecord(runRecord({ device_time_ms: now - 30_000 }), { nowMs: now, toleranceMs: 120_000 });
  assert.equal(small.workout.clock_offset_ms, 0);
});

test('strength sets keep the unit they were lifted in', () => {
  const { workout, sets } = normalizeRecord(strengthRecord());
  assert.equal(workout.kind, 'strength');
  assert.equal(sets[0].weight_value, 25);
  assert.equal(sets[0].weight_unit, 'lb');
  assert.equal(sets[0].weight_kg, 11.34);
  assert.equal(sets[1].weight_kg, 80);
  assert.equal(sets[2].weight_kg, null);
});

test('bad records are refused with every problem listed', () => {
  assert.throws(
    () => normalizeRecord({ format: 'nope', id: 'bad id!', started_at_ms: 'x' }),
    (e) => e.status === 422 && e.details.length >= 4,
  );
  assert.throws(() => normalizeRecord(runRecord({ samples: { fields: ['hr'], rows: [[1]] } })), (e) => e.status === 422);
  assert.throws(() => normalizeRecord(strengthRecord({ strength: { sets: [{ reps: 3 }] } })), (e) => e.status === 422);
  assert.throws(() => normalizeRecord([]), (e) => e.status === 422);
});

test('kind comes from the record or its activity', () => {
  assert.equal(kindOf({ activity: 'bike' }), 'cardio');
  assert.equal(kindOf({ activity: 'weights' }), 'strength');
  assert.equal(kindOf({ activity: 'yoga' }), 'other');
  assert.equal(kindOf({ activity: 'yoga', kind: 'strength' }), 'strength');
});

test('units convert both ways', () => {
  assert.equal(round(fromKg(toKg(25, 'lb'), 'lb'), 3), 25);
  assert.equal(toKg(80, 'kg'), 80);
});

test('passwords are hashed and checked', async () => {
  const h = await hashPassword('correct horse');
  assert.match(h, /^scrypt\$/);
  assert.equal(await verifyPassword('correct horse', h), true);
  assert.equal(await verifyPassword('wrong horse', h), false);
});
