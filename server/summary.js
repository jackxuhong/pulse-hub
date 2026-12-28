// What a weekly or monthly summary email says. Numbers come from the same workouts as the person's page: nothing
// from the simulator or the recycle bin. Heart rate, body weight and age are left out, because the email passes
// through a mail provider.
const DAY = 86400_000;
const parse = (d) => Date.parse(`${d}T00:00:00Z`);
export const addDays = (d, n) => new Date(parse(d) + n * DAY).toISOString().slice(0, 10);
const addMonths = (d, n) => {
  const x = new Date(parse(d));
  return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + n, 1)).toISOString().slice(0, 10);
};

/** The local date and hour in a time zone. */
function local(now, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

/** The last finished week (Monday to Sunday) or month. Dates are local; `to` is the day after the last one. */
export function lastPeriod(kind, now, timeZone) {
  const { date } = local(now, timeZone);
  if (kind === 'weekly') {
    const to = addDays(date, -((new Date(parse(date)).getUTCDay() + 6) % 7));
    return { kind, from: addDays(to, -7), to, prev: addDays(to, -14) };
  }
  const to = `${date.slice(0, 8)}01`;
  return { kind, from: addMonths(to, -1), to, prev: addMonths(to, -2) };
}

/** Summaries due now: from 08:00 on the first day after the period, up to 48 hours late. */
export function duePeriods(now, timeZone) {
  const { date, hour } = local(now, timeZone);
  return ['weekly', 'monthly'].map((k) => lastPeriod(k, now, timeZone)).filter((p) => {
    const hours = ((parse(date) - parse(p.to)) / DAY) * 24 + hour;
    return hours >= 8 && hours < 56;
  });
}

export async function loadSummary(pool, profileId, period, timeZone) {
  const at = (n) => `($${n}::date)::timestamp AT TIME ZONE $2`;
  const live = 'w.profile_id = $1 AND w.deleted_at IS NULL AND NOT w.simulated';
  const [rows, best, lifts] = await Promise.all([
    pool.query(
      `SELECT to_char(w.started_at AT TIME ZONE $2, 'YYYY-MM-DD') AS day, w.activity, w.duration_s, w.distance_m, w.calories_kcal
       FROM workouts w WHERE ${live} AND w.started_at >= ${at(3)} AND w.started_at < ${at(4)}`,
      [profileId, timeZone, period.prev, period.to]),
    // A record needs something earlier to beat, so a first ever workout isn't one.
    pool.query(
      `SELECT w.activity,
         max(w.duration_s) FILTER (WHERE w.started_at >= ${at(3)}) AS time_now, max(w.duration_s) FILTER (WHERE w.started_at < ${at(3)}) AS time_before,
         max(w.distance_m) FILTER (WHERE w.started_at >= ${at(3)}) AS dist_now, max(w.distance_m) FILTER (WHERE w.started_at < ${at(3)}) AS dist_before
       FROM workouts w WHERE ${live} AND w.started_at < ${at(4)} GROUP BY w.activity ORDER BY w.activity`,
      [profileId, timeZone, period.from, period.to]),
    pool.query(
      `SELECT * FROM (
         SELECT min(s.exercise_name) AS name,
           max(s.weight_kg) FILTER (WHERE w.started_at >= ${at(3)}) AS kg_now, max(s.weight_kg) FILTER (WHERE w.started_at < ${at(3)}) AS kg_before,
           (array_agg(s.weight_value ORDER BY s.weight_kg DESC) FILTER (WHERE w.started_at >= ${at(3)}))[1] AS value,
           (array_agg(s.weight_unit ORDER BY s.weight_kg DESC) FILTER (WHERE w.started_at >= ${at(3)}))[1] AS unit
         FROM workout_sets s JOIN workouts w ON w.id = s.workout_id
         WHERE ${live} AND w.started_at < ${at(4)} AND s.weight_kg > 0 GROUP BY lower(s.exercise_name)) x
       WHERE kg_now > kg_before ORDER BY name`,
      [profileId, timeZone, period.from, period.to]),
  ]);
  const total = (list) => ({
    workouts: list.length,
    seconds: list.reduce((n, w) => n + w.duration_s, 0),
    distance_m: list.reduce((n, w) => n + (w.distance_m ?? 0), 0),
    calories: Math.round(list.reduce((n, w) => n + (w.calories_kcal ?? 0), 0)),
    days: new Set(list.map((w) => w.day)).size,
  });
  const cur = rows.rows.filter((w) => w.day >= period.from);
  const sumBy = (list, key) => list.reduce((m, w) => m.set(key(w), (m.get(key(w)) ?? 0) + w.duration_s), new Map());

  // One bar per day, or per week of the month (days 1-7, 8-14, ...).
  const byDay = sumBy(cur, (w) => w.day);
  const bars = [];
  const step = period.kind === 'weekly' ? 1 : 7;
  for (let d = period.from; d < period.to; d = addDays(d, step)) {
    let seconds = 0;
    let last = d;
    for (let i = 0; i < step && addDays(d, i) < period.to; i++) {
      last = addDays(d, i);
      seconds += byDay.get(last) ?? 0;
    }
    bars.push({ from: d, to: last, seconds });
  }
  const records = [];
  for (const b of best.rows) {
    if (b.time_before !== null && b.time_now > b.time_before) records.push({ type: 'longest', activity: b.activity, seconds: b.time_now });
    if (b.dist_before > 0 && b.dist_now > b.dist_before) records.push({ type: 'farthest', activity: b.activity, distance_m: b.dist_now });
  }
  for (const l of lifts.rows) records.push({ type: 'heaviest', name: l.name, value: l.value, unit: l.unit });
  return {
    period, now: total(cur), before: total(rows.rows.filter((w) => w.day < period.from)), bars, records,
    activities: [...sumBy(cur, (w) => w.activity)].map(([activity, seconds]) => ({ activity, seconds })).sort((a, b) => b.seconds - a.seconds),
  };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const title = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const date = (d, o) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...o }).format(parse(d));
const short = (d) => date(d, { month: 'short', day: 'numeric' });
const time = (s) => {
  const m = Math.round(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
};

/** The email itself, as {subject, text, html}. `link` is the person's private link. */
export function renderSummary(s, { name, units, link }) {
  const weekly = s.period.kind === 'weekly';
  const word = weekly ? 'week' : 'month';
  const dist = (m) => (units === 'imperial' ? `${(m / 1609.344).toFixed(1)} mi` : `${(m / 1000).toFixed(1)} km`);
  const label = weekly ? `${short(s.period.from)} to ${short(addDays(s.period.to, -1))}` : date(s.period.from, { month: 'long', year: 'numeric' });
  const barLabel = (b) => (weekly ? date(b.from, { weekday: 'short' }) : b.from === b.to ? short(b.from) : `${short(b.from)}–${date(b.to, { day: 'numeric' })}`);
  const n = s.now.workouts;
  const count = `${n} workout${n === 1 ? '' : 's'}`;
  const subject = n ? `Your ${word}: ${count}, ${time(s.now.seconds)}` : `Your ${word}: a quiet one`;

  const stats = [['Workouts', n, s.before.workouts, String], ['Time', s.now.seconds, s.before.seconds, time]];
  if (s.now.distance_m || s.before.distance_m) stats.push(['Distance', s.now.distance_m, s.before.distance_m, dist]);
  if (s.now.calories || s.before.calories) stats.push(['Calories', s.now.calories, s.before.calories, (v) => `${v} kcal`]);
  if (!weekly) stats.push(['Active days', s.now.days, s.before.days, String]);
  const versus = (v, f) => (s.before.workouts ? `${f(v)} the ${word} before` : `nothing to compare with yet`);
  const records = s.records.map((r) => (r.type === 'longest' ? `Longest ${r.activity} workout: ${time(r.seconds)}`
    : r.type === 'farthest' ? `Farthest ${r.activity} workout: ${dist(r.distance_m)}` : `Heaviest ${r.name}: ${Number(r.value)} ${r.unit}`));
  const bestWeek = !weekly && n ? s.bars.reduce((a, b) => (b.seconds > a.seconds ? b : a)) : null;
  const quiet = `No workouts recorded last ${word}. The machines are ready when you are.`;
  const foot = 'You get this because you turned it on. The link opens your page, where you can also turn these emails off. '
    + "It works on the home network, or through a VPN into it. It is private: don't forward this email.";

  const text = [
    `Hi ${name},`, '', `${label}`, '',
    ...(n ? [
      ...stats.map(([l, a, b, f]) => `${l}: ${f(a)} (${versus(b, f)})`), '',
      ...s.bars.map((b) => `${barLabel(b)}: ${b.seconds ? time(b.seconds) : '-'}`),
      ...(bestWeek ? ['', `Best week: ${barLabel(bestWeek)}`] : []),
      '', 'By activity', ...s.activities.map((a) => `${title(a.activity)}: ${time(a.seconds)}`),
      ...(records.length ? ['', 'New records', ...records.map((r) => `* ${r}`)] : []),
    ] : [quiet]),
    '', `See more: ${link}`, '', foot,
  ].join('\n');

  // Mail apps run no scripts and many drop SVG, so the bars are table cells.
  const max = Math.max(1, ...s.bars.map((b) => b.seconds));
  const h2 = (t) => `<h2 style="font-size:16px;margin:28px 0 8px;color:#FFB547">${t}</h2>`;
  const row = (a, b) => `<tr><td style="padding:4px 0">${a}</td><td align="right" style="padding:4px 0">${b}</td></tr>`;
  const table = (inner) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:15px;color:#EEF3F4">${inner}</table>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0;background:#0E1417">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#0E1417"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#172127" style="max-width:560px;border-radius:12px;font-family:Arial,sans-serif;color:#EEF3F4"><tr><td style="padding:24px">
<p style="margin:0;color:#8798A0;font-size:14px">${esc(label)}</p>
<h1 style="font-size:22px;margin:4px 0 16px">Hi ${esc(name)}, ${n ? `${count} ${weekly ? 'last week' : `in ${date(s.period.from, { month: 'long' })}`}` : `a quiet ${word}`}</h1>
${n ? `${table(stats.map(([l, a, b, f]) => row(esc(l), `<strong>${esc(f(a))}</strong><br><span style="font-size:12px;color:#8798A0">${esc(versus(b, f))}</span>`)).join(''))}
${h2(weekly ? 'Day by day' : 'Week by week')}${table(s.bars.map((b) => {
    const w = Math.round((b.seconds / max) * 100);
    const bar = b.seconds ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td width="${w}%" height="14" bgcolor="#FFB547" style="font-size:0;border-radius:3px">&nbsp;</td>${w < 100 ? '<td style="font-size:0">&nbsp;</td>' : ''}</tr></table>` : '';
    return `<tr><td width="90" style="padding:4px 0">${esc(barLabel(b))}</td><td style="padding:4px 8px">${bar}</td><td width="90" align="right">${b.seconds ? time(b.seconds) : '–'}</td></tr>`;
  }).join(''))}${bestWeek ? `<p style="margin:8px 0 0">Best week: ${esc(barLabel(bestWeek))}</p>` : ''}
${h2('By activity')}${table(s.activities.map((a) => row(esc(title(a.activity)), time(a.seconds))).join(''))}
${records.length ? `${h2('New records')}<ul style="margin:0;padding-left:20px">${records.map((r) => `<li style="padding:2px 0">${esc(r)}</li>`).join('')}</ul>` : ''}` : `<p>${quiet}</p>`}
<p style="margin:28px 0"><a href="${esc(link)}" style="background:#FFB547;color:#241703;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">See your page</a></p>
<p style="margin:0;color:#8798A0;font-size:12px">${esc(foot)}</p>
</td></tr></table></td></tr></table></body></html>`;
  return { subject, text, html };
}
