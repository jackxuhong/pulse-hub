// Formatting for the page. Values come from the hub in metric; each workout and profile says which units to show.
export const KG_PER_LB = 0.45359237;
export const M_PER_MILE = 1609.344;

export function duration(seconds) {
  if (seconds === null || seconds === undefined) return '–';
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}

export function minutes(seconds) {
  const m = Math.round((seconds || 0) / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}

export function distance(m, units = 'metric') {
  if (m === null || m === undefined) return '–';
  return units === 'imperial' ? `${(m / M_PER_MILE).toFixed(2)} mi` : `${(m / 1000).toFixed(2)} km`;
}

export function speed(kmh, units = 'metric') {
  if (kmh === null || kmh === undefined) return '–';
  return units === 'imperial' ? `${(kmh / 1.609344).toFixed(1)} mph` : `${kmh.toFixed(1)} km/h`;
}

/** A weight in the unit it was entered in: 25 lb stays 25 lb. */
export function weight(value, unit) {
  if (value === null || value === undefined) return 'body weight';
  const v = Number(value);
  return `${Number.isInteger(v) ? v : v.toFixed(1)} ${unit || 'kg'}`;
}

export function kgIn(kg, unit) {
  if (kg === null || kg === undefined) return null;
  return unit === 'lb' ? Math.round((kg / KG_PER_LB) * 10) / 10 : Math.round(kg * 10) / 10;
}

export function dateTime(iso) {
  if (!iso) return '–';
  return new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function day(iso) {
  if (!iso) return '–';
  return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function ago(iso, now = Date.now()) {
  if (!iso) return 'never';
  const d = Math.floor((now - new Date(iso).getTime()) / 86400_000);
  if (d <= 0) return 'today';
  if (d === 1) return 'yesterday';
  if (d < 14) return `${d} days ago`;
  if (d < 60) return `${Math.floor(d / 7)} weeks ago`;
  return `${Math.floor(d / 30)} months ago`;
}

export const titleCase = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

const TIMER_MODES = { stopwatch: 'Stopwatch', countdown: 'Countdown', amrap: 'AMRAP', emom: 'EMOM', tabata: 'Tabata', custom: 'Custom' };

/** A timer workout's block, ready to show. Anyone on the network can upload one, so nothing in it is taken on trust. */
export function timerSummary(t) {
  const n = (v) => (Number.isFinite(v) ? v : null);
  const work = n(t?.work_s);
  const rest = n(t?.rest_s);
  const sets = n(t?.sets) ?? 1;
  const rounds = n(t?.rounds);
  const done = n(t?.rounds_done);
  const planned = rounds === null ? null : rounds * sets;
  const ends = Array.isArray(t?.laps_ms) ? t.laps_ms.filter(Number.isFinite) : [];
  return {
    mode: typeof t?.mode === 'string' ? TIMER_MODES[t.mode] ?? titleCase(t.mode) : null,
    plan: work === null ? null
      : t.mode === 'emom' ? `every ${duration(work)}`
      : rest === null ? duration(work) : `${duration(work)} work, ${duration(rest)} rest`,
    rounds: done === null ? null : planned === null ? String(done) : `${done} of ${planned}`,
    sets: sets > 1 && rounds !== null ? `${sets} sets of ${rounds}` : null,
    // Each lap is sent as the time on the clock when it ended.
    laps: ends.map((ms, i) => ({ lap_s: (ms - (ends[i - 1] ?? 0)) / 1000, total_s: ms / 1000 })),
  };
}

/** Minutes per week for the last `weeks` weeks, oldest first. Weeks start on Monday. */
export function weeklyMinutes(workouts, weeks = 12, now = new Date()) {
  const monday = new Date(now);
  monday.setHours(0, 0, 0, 0);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const out = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const start = new Date(monday);
    start.setDate(start.getDate() - i * 7);
    out.push({ start, minutes: 0 });
  }
  for (const w of workouts) {
    const t = new Date(w.started_at);
    for (let i = out.length - 1; i >= 0; i--) {
      if (t >= out[i].start) {
        if (i === out.length - 1 || t < out[i + 1].start) out[i].minutes += (w.duration_s || 0) / 60;
        break;
      }
    }
  }
  return out.map((w) => ({ ...w, minutes: Math.round(w.minutes) }));
}
