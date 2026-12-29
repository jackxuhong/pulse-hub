// A zone with clock changes, whatever the computer is set to.
process.env.TZ = 'America/New_York';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../web/src/progress.js';

const w = (start, o = {}) => ({
  id: String(start), started_at: new Date(start).toISOString(), activity: 'treadmill', duration_s: 1800, moving_s: null, distance_m: 5000,
  climb_m: null, hr_avg: 140, hr_zone_s: null, avg_speed_kmh: 10, avg_power_w: null, avg_incline_pct: 0, ...o,
});
const local = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min);

test('calendar: local days, whole weeks from Monday, right across a clock change', () => {
  const range = { from: local(2026, 3, 1, 0), to: local(2026, 4, 1, 0) };
  const weeks = P.calendarWeeks([w(local(2026, 3, 8, 23, 59)), w(local(2026, 3, 9, 0, 1)), w(local(2026, 3, 9, 20), { duration_s: 600 })], range);
  const days = weeks.flat().filter(Boolean);
  assert.equal(days.length, 31);
  assert.ok(weeks.every((x) => x.length === 7));
  assert.equal(weeks[0].filter(Boolean).length, 1, '1 March 2026 is a Sunday');
  const by = Object.fromEntries(days.map((d) => [d.key, d]));
  assert.equal(by['2026-03-08'].seconds, 1800, 'a minute before midnight, on the day the clocks change');
  assert.equal(by['2026-03-09'].seconds, 2400);
  assert.equal(by['2026-03-09'].workouts.length, 2);
  assert.deepEqual([0, 30, 599, 600, 1200, 2400, 3600, 9999].map(P.minuteLevel), [0, 1, 1, 2, 3, 4, 5, 5]);
});

test('streaks count weeks, over a new year, and an unfinished week breaks nothing', () => {
  const list = [local(2026, 12, 15), local(2026, 12, 27), local(2026, 12, 28), local(2027, 1, 10), local(2026, 10, 1)].map((d) => w(d));
  assert.deepEqual(P.streaks(list, local(2027, 1, 13)), { current: 4, longest: 4 }, 'nothing yet this week');
  assert.deepEqual(P.streaks(list, local(2027, 1, 20)), { current: 0, longest: 4 });
  assert.deepEqual(P.streaks([...list, w(local(2027, 1, 13))], local(2027, 1, 13)), { current: 5, longest: 5 });
  assert.deepEqual(P.streaks([], local(2027, 1, 13)), { current: 0, longest: 0 });
});

const set = (day, o) => ({ workout_id: `w${day}`, started_at: local(2026, 12, day).toISOString(), exercise: 'Curl', body_part: 'arms', reps: 10, weight_kg: null, weight_value: null, weight_unit: null, duration_s: null, ...o });
const kg = (v) => ({ weight_kg: v, weight_value: v, weight_unit: 'kg' });
const lb = (v) => ({ weight_kg: v * 0.45359237, weight_value: v, weight_unit: 'lb' });

test('strength: estimates, units and records', () => {
  assert.equal(P.oneRepMax(100, 1), 100);
  assert.ok(Math.abs(P.oneRepMax(90, 10) - 120) < 1e-9);
  assert.equal(P.oneRepMax(90, 13), null);
  const one = P.exerciseProgress([set(1, lb(25)), set(2, { ...lb(30), reps: 5 }), set(2, { ...lb(30), reps: 15 }), set(3, { ...lb(30), reps: 6, exercise: 'CURL ' })], 'curl', 'metric');
  assert.deepEqual([one.metric, one.unit, one.points.length], ['max', 'lb', 3], 'one unit used, so that one is shown');
  assert.deepEqual(one.points.map((p) => Math.round(p.value * 10) / 10), [33.3, 35, 36]);
  assert.deepEqual(one.points.map((p) => p.record), [false, true, true], 'the first is no record');
  assert.deepEqual(one.points.map((p) => p.weightRecord), [false, true, false]);
  assert.equal(Math.round(one.points[1].volume), 600);
  const mixed = [set(1, lb(25)), set(2, kg(12))];
  assert.equal(P.exerciseProgress(mixed, 'curl', 'metric').unit, 'kg');
  assert.equal(P.exerciseProgress(mixed, 'curl', 'imperial').unit, 'lb');
  const body = P.exerciseProgress([set(1, { reps: 20 }), set(2, { reps: 25 })], 'curl', 'metric');
  assert.deepEqual([body.metric, body.points[1].value, body.points[1].record], ['reps', 25, true]);
  assert.equal(P.exerciseProgress([set(1, { ...kg(20), reps: 20 })], 'curl', 'metric').metric, 'weight', 'too many reps to estimate');
  assert.equal(P.exerciseProgress([set(1, { reps: null, duration_s: 60 })], 'curl', 'metric').metric, 'time');
});

test('strength: balance counts what is missing and what is not in the library', () => {
  const b = P.bodyBalance([set(1), set(1), set(1, { body_part: null }), set(1, { body_part: 'cardio' }), set(1, { body_part: 'legs' })]);
  assert.deepEqual([b.parts.arms, b.parts.legs, b.parts.chest, b.unlinked], [2, 1, 0, 1]);
  assert.ok(!('cardio' in b.parts));
  assert.deepEqual(P.exerciseList([set(1, { exercise: 'Row' }), set(1), set(2, { exercise: 'curl' })]).map((e) => [e.name, e.sessions]), [['Curl', 2], ['Row', 1]]);
});

test('fitness: flat runs only, and nothing left out without a word', () => {
  const d = local(2026, 12, 1);
  const list = [
    w(d), w(d, { avg_incline_pct: 2 }), w(d, { avg_incline_pct: null }), w(d, { avg_incline_pct: null, climb_m: 50 }), w(d, { avg_incline_pct: null, climb_m: 150 }),
    w(d, { hr_avg: null }), w(d, { duration_s: 599 }), w(d, { activity: 'bike', avg_power_w: 150 }),
  ];
  const flat = P.fitnessPoints(list, 'treadmill');
  assert.equal(flat.points.length, 2, 'one flat, one worked out as 1 %');
  assert.deepEqual(flat.left, { short: 1, heart: 1, effort: 0, steep: 2, unknown: 1 });
  assert.equal(P.fitnessPoints(list, 'treadmill', { flatOnly: false }).points.length, 5);
  assert.equal(P.fitnessPoints(list, 'bike').points[0].effort, 150);
  assert.equal(P.fitnessPoints([w(d, { avg_speed_kmh: null })], 'treadmill').points[0].effort, 10, 'from distance and time');
});

test('fitness: the last 6 weeks against the 6 before, or nothing with too little', () => {
  const now = local(2026, 12, 28);
  const p = (days, effort, hr) => ({ date: P.addDays(now, -days), effort, hr });
  const old = [p(50, 9, 150), p(60, 9, 150), p(70, 9, 150)];
  const change = (effort, hr) => P.fitnessChange([...old, p(1, effort, hr), p(10, effort, hr), p(20, effort, hr)], now);
  assert.equal(change(10, 145).verdict, 'fitter');
  assert.equal(change(9, 140).verdict, 'fitter');
  assert.equal(change(8, 155).verdict, 'harder');
  assert.equal(change(10, 160).verdict, 'mixed');
  assert.equal(change(9.1, 151).verdict, 'same');
  assert.deepEqual(P.fitnessChange([...old, p(1, 10, 140), p(2, 10, 140)], now), { before: { n: 3 }, after: { n: 2 }, verdict: null });
});

test('fitness: more walks than before is not a change of fitness', () => {
  const now = local(2026, 12, 28);
  const many = (n, from, effort, hr) => Array.from({ length: n }, (_, i) => ({ date: P.addDays(now, -from - i), effort, hr }));
  const points = [...many(3, 50, 5.5, 120), ...many(6, 60, 9, 150), ...many(6, 1, 5.5, 120), ...many(3, 20, 9, 150)];
  assert.notEqual(P.fitnessChange(points, now).verdict, 'same', 'all together it looks like one');
  const groups = P.fitnessGroups(points, 'treadmill');
  assert.deepEqual(groups.map((g) => [g.name, P.fitnessChange(g.points, now).verdict]), [['Walks', 'same'], ['Runs', 'same']]);
  assert.deepEqual(P.fitnessGroups([{ effort: P.RUN_KMH }], 'treadmill').map((g) => g.name), ['Runs'], 'no empty group');
  assert.deepEqual(P.fitnessGroups([{ effort: 5 }, { effort: 200 }], 'bike').map((g) => g.points.length), [2], 'watts are not split');
});

test('stream: every week is there and adds up to the calendar', () => {
  const range = { from: local(2026, 10, 19, 0), to: local(2026, 11, 16, 0) };
  const list = [
    w(local(2026, 10, 20), { hr_zone_s: [0, 600, 600, 300, 0, 0] }), w(local(2026, 10, 25, 23), { activity: 'rowing' }),
    w(local(2026, 11, 10), { hr_zone_s: [0, 0, 3600, 0, 0, 0] }),
  ];
  const act = P.weeklyTime(list, range);
  assert.deepEqual(act.map((x) => x.total), [3600, 0, 0, 1800], 'over the clock change on 1 November');
  assert.deepEqual([act[0].treadmill, act[0].other], [1800, 1800]);
  const zone = P.weeklyTime(list, range, 'zone');
  assert.deepEqual([zone[0].z1, zone[0].none, zone[3].z2], [600, 300 + 1800, 1800]);
  const days = P.calendarWeeks(list, range).map((x) => x.reduce((n, d) => n + (d?.seconds ?? 0), 0));
  for (const t of [act, zone]) {
    assert.deepEqual(t.map((x) => x.total), days);
    for (const x of t) assert.equal(Object.entries(x).filter(([k]) => k !== 'start' && k !== 'total').reduce((n, [, v]) => n + v, 0), x.total);
  }
});

test('ranges reach back to the first workout and include today', () => {
  const now = local(2027, 1, 5);
  const r = P.ranges(local(2026, 10, 18), now);
  assert.deepEqual(r.map((x) => x.key), ['3m', '6m', '12m', '2027', '2026', 'all']);
  for (const x of r.filter((y) => y.key !== '2026')) assert.ok(x.to > now, x.key);
  assert.equal(P.within([w(local(2026, 10, 18))], r.at(-1)).length, 1);
});
