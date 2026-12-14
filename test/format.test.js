import { test } from 'node:test';
import assert from 'node:assert/strict';
import { duration, distance, speed, weight, kgIn, weeklyMinutes, ago } from '../web/src/format.js';

test('times, distances and speeds read the way people expect', () => {
  assert.equal(duration(65), '1:05');
  assert.equal(duration(3725), '1:02:05');
  assert.equal(distance(4210), '4.21 km');
  assert.equal(distance(1609.344, 'imperial'), '1.00 mi');
  assert.equal(speed(16.09344, 'imperial'), '10.0 mph');
});

test('a weight shows in the unit it was lifted in', () => {
  assert.equal(weight(25, 'lb'), '25 lb');
  assert.equal(weight(22.5, 'kg'), '22.5 kg');
  assert.equal(weight(null), 'body weight');
  assert.equal(kgIn(11.33980925, 'lb'), 25);
});

test('minutes are added up per week, oldest week first', () => {
  const now = new Date(2026, 11, 16, 12); // a Wednesday
  const weeks = weeklyMinutes([
    { started_at: new Date(2026, 11, 15, 8).toISOString(), duration_s: 1800 },
    { started_at: new Date(2026, 11, 14, 8).toISOString(), duration_s: 600 },
    { started_at: new Date(2026, 11, 13, 8).toISOString(), duration_s: 1200 },
  ], 3, now);
  assert.equal(weeks.length, 3);
  assert.equal(weeks[2].minutes, 40, 'Monday and Tuesday of this week');
  assert.equal(weeks[1].minutes, 20, 'Sunday belongs to last week');
  assert.equal(ago(new Date(now.getTime() - 3 * 86400_000).toISOString(), now.getTime()), '3 days ago');
});
