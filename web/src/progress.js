// The sums behind the charts on a person's page. Days and weeks are in the browser's time zone; weeks start on Monday.
import { KG_PER_LB } from './format.js';

export const ACTIVITIES = ['treadmill', 'strength', 'bike', 'timer', 'other'];
export const activityOf = (w) => (ACTIVITIES.includes(w.activity) ? w.activity : 'other');

export const dayStart = (t) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d;
};
// By calendar day, not by 24 hours, so a clock change doesn't shift it.
export const addDays = (t, n) => {
  const d = new Date(t);
  d.setDate(d.getDate() + n);
  return d;
};
export const weekStart = (t) => {
  const d = dayStart(t);
  return addDays(d, -((d.getDay() + 6) % 7));
};
export const dayKey = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const at = (w) => new Date(w.started_at).getTime();
export const within = (list, { from, to }) => list.filter((w) => at(w) >= from && at(w) < to);

/** The choices for the date range. `prev` is the same length before it, for comparing. `first` is the oldest workout. */
export function ranges(first, now = new Date()) {
  const to = addDays(dayStart(now), 1);
  const months = (n) => {
    const from = dayStart(now);
    from.setMonth(from.getMonth() - n);
    const before = new Date(from);
    before.setMonth(before.getMonth() - n);
    return { from, to, prev: { from: before, to: from } };
  };
  const out = [
    { key: '3m', label: 'Last 3 months', ...months(3) },
    { key: '6m', label: 'Last 6 months', ...months(6) },
    { key: '12m', label: 'Last 12 months', ...months(12) },
  ];
  const start = first ? new Date(first) : now;
  for (let y = now.getFullYear(); y >= start.getFullYear(); y--) {
    out.push({ key: String(y), label: String(y), from: new Date(y, 0, 1), to: new Date(y + 1, 0, 1), prev: { from: new Date(y - 1, 0, 1), to: new Date(y, 0, 1) } });
  }
  return [...out, { key: 'all', label: 'All time', from: dayStart(start), to, prev: null }];
}

// ---------- training calendar ----------

/** Fixed steps, so a colour means the same for everyone and every year. */
export const MINUTE_STEPS = [1, 10, 20, 40, 60];
export const minuteLevel = (seconds) => (seconds > 0 ? Math.max(1, MINUTE_STEPS.filter((m) => seconds / 60 >= m).length) : 0);

/** Weeks as columns of 7 days, Monday first. A day outside the range is null. */
export function calendarWeeks(workouts, { from, to }) {
  const days = new Map();
  for (const w of workouts) {
    const k = dayKey(w.started_at);
    const d = days.get(k) ?? { seconds: 0, workouts: [] };
    d.seconds += w.duration_s;
    d.workouts.push(w);
    days.set(k, d);
  }
  const weeks = [];
  for (let m = weekStart(from); m < to; m = addDays(m, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => {
      const date = addDays(m, i);
      if (date < from || date >= to) return null;
      return { date, key: dayKey(date), seconds: 0, workouts: [], ...days.get(dayKey(date)) };
    }));
  }
  return weeks;
}

/** Weeks in a row with a workout. This week counts once it has one, and doesn't break the streak before that. */
export function streaks(workouts, now = new Date()) {
  const active = new Set(workouts.map((w) => dayKey(weekStart(w.started_at))));
  let longest = 0;
  for (const k of active) {
    const [y, m, d] = k.split('-').map(Number);
    const start = new Date(y, m - 1, d);
    if (active.has(dayKey(addDays(start, -7)))) continue;
    let n = 1;
    while (active.has(dayKey(addDays(start, 7 * n)))) n++;
    longest = Math.max(longest, n);
  }
  let week = weekStart(now);
  if (!active.has(dayKey(week))) week = addDays(week, -7);
  let current = 0;
  while (active.has(dayKey(addDays(week, -7 * current)))) current++;
  return { current, longest };
}

// ---------- strength ----------

const nameKey = (s) => s.exercise.trim().toLowerCase();

/** Exercises with their number of sessions, most trained first. */
export function exerciseList(sets) {
  const m = new Map();
  for (const s of sets) {
    const e = m.get(nameKey(s)) ?? { key: nameKey(s), name: s.exercise, sessions: new Set() };
    e.sessions.add(s.workout_id);
    m.set(e.key, e);
  }
  return [...m.values()].map((e) => ({ ...e, sessions: e.sessions.size })).sort((a, b) => b.sessions - a.sessions || a.name.localeCompare(b.name));
}

/** Estimated one-rep max (Epley), only from sets of 1 to 12 reps: above that it is a guess. */
export const oneRepMax = (kg, reps) => (!(kg > 0) || !(reps >= 1 && reps <= 12) ? null : reps === 1 ? kg : kg * (1 + reps / 30));

const METRICS = {
  max: { label: 'Estimated one-rep max', volume: 'Volume' },
  weight: { label: 'Heaviest weight', volume: 'Volume' },
  reps: { label: 'Most reps in a set', volume: 'Total reps' },
  time: { label: 'Longest set', volume: 'Total time' },
};

/**
 * One exercise over time: a point per workout with its best and its volume. What "best" is depends on what was logged:
 * an estimated max, else the weight, else reps (body weight), else time. Records are against everything before them.
 */
export function exerciseProgress(sets, key, units) {
  const mine = sets.filter((s) => nameKey(s) === key);
  const lifted = new Set(mine.filter((s) => s.weight_kg > 0).map((s) => s.weight_unit ?? 'kg'));
  const unit = lifted.size === 1 ? [...lifted][0] : units === 'imperial' ? 'lb' : 'kg';
  const show = (kg) => (unit === 'lb' ? kg / KG_PER_LB : kg);
  const metric = mine.some((s) => oneRepMax(s.weight_kg, s.reps)) ? 'max' : lifted.size ? 'weight' : mine.some((s) => s.reps) ? 'reps' : 'time';
  const value = { max: (s) => oneRepMax(s.weight_kg, s.reps), weight: (s) => s.weight_kg, reps: (s) => s.reps, time: (s) => s.duration_s }[metric];
  const volume = { max: (s) => (s.weight_kg ?? 0) * (s.reps ?? 0), weight: (s) => (s.weight_kg ?? 0) * (s.reps ?? 0), reps: (s) => s.reps ?? 0, time: (s) => s.duration_s ?? 0 }[metric];
  const kg = metric === 'max' || metric === 'weight';
  const byWorkout = new Map();
  for (const s of mine) byWorkout.set(s.workout_id, [...(byWorkout.get(s.workout_id) ?? []), s]);
  let best = null;
  let heaviest = null;
  const points = [];
  for (const [id, list] of byWorkout) {
    const top = Math.max(...list.map((s) => value(s) ?? 0));
    const heavy = Math.max(...list.map((s) => s.weight_kg ?? 0));
    if (!top) continue;
    points.push({
      id, date: new Date(list[0].started_at), sets: list.length, value: kg ? show(top) : top, heaviest: show(heavy),
      volume: list.reduce((n, s) => n + (kg ? show(volume(s)) : volume(s)), 0),
      record: best !== null && top > best + 1e-9, weightRecord: heaviest > 0 && heavy > heaviest + 1e-9,
    });
    best = Math.max(best ?? 0, top);
    heaviest = Math.max(heaviest ?? 0, heavy);
  }
  return { metric, ...METRICS[metric], unit: kg ? unit : metric === 'reps' ? 'reps' : 's', points };
}

export const BODY_PARTS = ['chest', 'back', 'shoulders', 'arms', 'core', 'legs', 'full body'];

/** Sets per body part. `unlinked` are those of exercises that aren't in the library. */
export function bodyBalance(sets) {
  const parts = Object.fromEntries(BODY_PARTS.map((p) => [p, 0]));
  let unlinked = 0;
  for (const s of sets) {
    if (s.body_part === null) unlinked++;
    else if (s.body_part in parts) parts[s.body_part]++;
  }
  return { parts, unlinked };
}

// ---------- cardio fitness ----------

/** Average grade in %, from the machine or from climb and distance. null when there is no telling. */
export function incline(w) {
  if (w.avg_incline_pct !== null) return w.avg_incline_pct;
  return w.climb_m !== null && w.distance_m > 0 ? (w.climb_m / w.distance_m) * 100 : null;
}
export const FLAT_PCT = 2;
export const MIN_FITNESS_S = 600;
// ponytail: one line on the average speed, so a session of half walking and half running lands on either side.
// Split by the one-second points if that misleads. Pulse Run's 8 km/h is for the speed of the moment, not an average with a warm-up in it.
export const RUN_KMH = 7;

/** What may be compared with each other: walks with walks and runs with runs, or a change of mix looks like a change of fitness. */
export const fitnessGroups = (points, activity) => (activity === 'bike' ? [{ name: 'Rides', points }] : [
  { name: 'Walks', points: points.filter((p) => p.effort < RUN_KMH) },
  { name: 'Runs', points: points.filter((p) => p.effort >= RUN_KMH) },
]).filter((g) => g.points.length);

/** Runs (speed) or rides (power) that can be placed against heart rate, and why the others can't. */
export function fitnessPoints(workouts, activity, { flatOnly = true } = {}) {
  const left = { short: 0, heart: 0, effort: 0, steep: 0, unknown: 0 };
  const points = [];
  for (const w of workouts) {
    if (w.activity !== activity) continue;
    const effort = activity === 'bike' ? w.avg_power_w : w.avg_speed_kmh ?? (w.distance_m > 0 ? (w.distance_m / (w.moving_s || w.duration_s)) * 3.6 : null);
    const grade = activity === 'treadmill' ? incline(w) : null;
    if (w.duration_s < MIN_FITNESS_S) left.short++;
    else if (!w.hr_avg) left.heart++;
    else if (!(effort > 0)) left.effort++;
    else if (activity === 'treadmill' && flatOnly && grade === null) left.unknown++;
    else if (activity === 'treadmill' && flatOnly && grade >= FLAT_PCT) left.steep++;
    else points.push({ id: w.id, date: new Date(w.started_at), effort, hr: w.hr_avg, seconds: w.duration_s, incline: grade });
  }
  return { points, left };
}

/** The last 6 weeks against the 6 before. Without a verdict unless both have at least 3 workouts. */
export function fitnessChange(points, now = new Date()) {
  const mid = addDays(now, -42);
  const old = addDays(now, -84);
  const mean = (list) => ({ effort: list.reduce((n, p) => n + p.effort, 0) / list.length, hr: list.reduce((n, p) => n + p.hr, 0) / list.length, n: list.length });
  const after = points.filter((p) => p.date > mid && p.date <= now);
  const before = points.filter((p) => p.date > old && p.date <= mid);
  if (after.length < 3 || before.length < 3) return { before: { n: before.length }, after: { n: after.length }, verdict: null };
  const a = mean(after);
  const b = mean(before);
  // Within 2 % is the same: day-to-day scatter is larger than that.
  const step = (x, y) => (x > y * 1.02 ? 1 : x < y * 0.98 ? -1 : 0);
  const effort = step(a.effort, b.effort);
  const hr = step(a.hr, b.hr);
  const verdict = effort === 0 && hr === 0 ? 'same' : effort >= 0 && hr <= 0 ? 'fitter' : effort <= 0 && hr >= 0 ? 'harder' : 'mixed';
  return { before: b, after: a, effort, hr, verdict };
}

// ---------- weekly stream ----------

export const ZONE_KEYS = ['z0', 'z1', 'z2', 'z3', 'z4', 'z5', 'none'];

/** Seconds per week, by activity or by heart-rate zone. Every week is there, also the empty ones. */
export function weeklyTime(workouts, { from, to }, by = 'activity') {
  const keys = by === 'zone' ? ZONE_KEYS : ACTIVITIES;
  const weeks = [];
  const index = new Map();
  for (let m = weekStart(from); m < to; m = addDays(m, 7)) {
    index.set(dayKey(m), weeks.length);
    weeks.push({ start: m, total: 0, ...Object.fromEntries(keys.map((k) => [k, 0])) });
  }
  for (const w of workouts) {
    const row = weeks[index.get(dayKey(weekStart(w.started_at)))];
    if (!row) continue;
    row.total += w.duration_s;
    if (by !== 'zone') {
      row[activityOf(w)] += w.duration_s;
      continue;
    }
    // Zone times can add up to a little more or less than the workout; the week's total must not change.
    const zones = (w.hr_zone_s ?? []).slice(0, 6);
    const sum = zones.reduce((a, b) => a + b, 0);
    const fit = sum > w.duration_s ? w.duration_s / sum : 1;
    zones.forEach((s, i) => (row[`z${i}`] += s * fit));
    row.none += Math.max(0, w.duration_s - sum);
  }
  return weeks;
}
