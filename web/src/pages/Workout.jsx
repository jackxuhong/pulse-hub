import { useState } from 'react';
import { api } from '../api.js';
import { useAdmin, go } from '../App.jsx';
import { useLoad, Loading, Confirm, Stat, LineChart, Modal, Field, ErrorLine } from '../components/ui.jsx';
import { dateTime, distance, duration, speed, timerSummary, titleCase, weight, M_PER_MILE } from '../format.js';

const CHARTS = [
  { field: 'hr', title: 'Heart rate', unit: 'bpm', color: 'var(--bad)' },
  { field: 'speed_kmh', title: 'Speed', unit: 'km/h', color: 'var(--acc)', imperial: { unit: 'mph', f: (v) => v / 1.609344 } },
  { field: 'incline_pct', title: 'Incline', unit: '%', color: 'var(--ok)' },
  { field: 'power_w', title: 'Power', unit: 'W', color: 'var(--blue)' },
  { field: 'cadence_rpm', title: 'Cadence', unit: 'rpm', color: 'var(--zone1)' },
  { field: 'resistance', title: 'Resistance', unit: '', color: 'var(--mute)' },
];

export default function Workout({ id }) {
  const admin = useAdmin();
  const w = useLoad(`/workouts/${encodeURIComponent(id)}`);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);

  return (
    <Loading state={w}>
      {(d) => {
        const who = d.profile_name ?? d.person_name ?? 'Unassigned';
        const col = (f) => d.samples.fields.indexOf(f);
        const t = col('t_ms');
        const timer = d.activity === 'timer' ? timerSummary(d.details) : null;
        return (
          <>
            <a className="back" href={d.profile_id ? `#/people/${d.profile_id}` : '#/unassigned'}>← {who}</a>
            <div className="title-row">
              <div>
                <h1>
                  {titleCase(d.activity)}
                  {d.program?.name && <span className="muted"> · {d.program.name}</span>}
                  {d.simulated && <span className="tag blue">Simulator</span>}
                </h1>
                <p className="muted">
                  {who} · {dateTime(d.started_at)} · from {d.app ?? 'unknown app'}{d.device ? ` on ${d.device}` : ''}
                  {d.source === 'import' && ' · imported'}
                  {d.clock_offset_ms !== 0 && ` · device clock corrected by ${Math.round(d.clock_offset_ms / 60000)} min`}
                </p>
              </div>
              <div className="buttons">
                <a className="button" href={`/api/v1/workouts/${encodeURIComponent(d.id)}/raw`} download={`${d.id}.json`}>Download record</a>
                {admin.unlocked && <button onClick={() => setEditing(true)}>Edit</button>}
                {admin.unlocked && <button className="danger" onClick={() => setDeleting(true)}>Delete</button>}
              </div>
            </div>
            <div className="stats">
              <Stat label="Time" value={duration(d.duration_s)} sub={d.ended === 'early' ? 'stopped early' : null} />
              {timer?.mode && <Stat label="Timer" value={timer.mode} sub={timer.plan} />}
              {timer?.rounds && <Stat label="Rounds" value={timer.rounds} sub={timer.sets} />}
              {d.distance_m !== null && <Stat label="Distance" value={distance(d.distance_m, d.units)} />}
              {d.details?.avg_speed_kmh !== undefined && <Stat label="Avg speed" value={speed(d.details.avg_speed_kmh, d.units)} />}
              {d.hr_avg !== null && <Stat label="Heart rate" value={`${d.hr_avg} avg`} sub={d.hr_max ? `${d.hr_max} max` : null} />}
              {d.calories_kcal !== null && <Stat label="Calories" value={`${Math.round(d.calories_kcal)} kcal`} />}
              {d.climb_m !== null && <Stat label="Climb" value={d.units === 'imperial' ? `${Math.round(d.climb_m * 3.28084)} ft` : `${Math.round(d.climb_m)} m`} />}
            </div>
            {d.notes && <p className="notes">{d.notes}</p>}
            {d.hr_zone_s?.some((z) => z > 0) && <Zones zones={d.hr_zone_s} />}
            {t >= 0 && CHARTS.filter((c) => col(c.field) >= 0).map((c) => {
              const i = col(c.field);
              const conv = d.units === 'imperial' && c.imperial ? c.imperial : null;
              return (
                <LineChart
                  key={c.field}
                  title={c.title}
                  unit={conv ? conv.unit : c.unit}
                  color={c.color}
                  points={d.samples.rows.map((r) => [r[t] / 1000, r[i] === null ? null : conv ? conv.f(r[i]) : r[i]])}
                />
              );
            })}
            {timer?.laps.length > 0 && <LapsTable laps={timer.laps} />}
            {d.sets.length > 0 && <SetsTable sets={d.sets} />}
            {editing && <EditWorkout workout={d} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); w.reload(); }} />}
            {deleting && (
              <Confirm
                title="Delete this workout?"
                message="It goes to the recycle bin. You can restore it from there for 30 days; after that it's gone for good."
                confirmLabel="Move to recycle bin"
                onConfirm={() => api(`/workouts/${encodeURIComponent(d.id)}`, { method: 'DELETE' }).then(() => go(d.profile_id ? `people/${d.profile_id}` : ''))}
                onClose={() => setDeleting(false)}
              />
            )}
          </>
        );
      }}
    </Loading>
  );
}

function Zones({ zones }) {
  const total = zones.reduce((a, b) => a + b, 0) || 1;
  return (
    <figure className="zones">
      <figcaption>Heart-rate zones</figcaption>
      <div className="zone-bar">
        {zones.map((z, i) => z > 0 && (
          <div key={i} className={`z${i}`} style={{ flexGrow: z }} title={`Zone ${i}: ${duration(z)}`}>
            {z / total > 0.08 ? `Z${i}` : ''}
          </div>
        ))}
      </div>
    </figure>
  );
}

function SetsTable({ sets }) {
  return (
    <table className="list">
      <thead><tr><th>#</th><th>Exercise</th><th className="num">Reps</th><th className="num">Weight</th><th className="num">Time</th></tr></thead>
      <tbody>
        {sets.map((s) => (
          <tr key={s.position}>
            <td>{s.position + 1}</td>
            <td>{s.exercise_name}{!s.exercise_id && <span className="tag">not in library</span>}</td>
            <td className="num">{s.reps ?? '–'}</td>
            <td className="num">{s.weight_value === null ? '–' : weight(s.weight_value, s.weight_unit)}</td>
            <td className="num">{s.duration_s ? duration(s.duration_s) : '–'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function LapsTable({ laps }) {
  return (
    <table className="list">
      <thead><tr><th>Lap</th><th className="num">Time</th><th className="num">Total</th></tr></thead>
      <tbody>
        {laps.map((l, i) => (
          <tr key={i}>
            <td>{i + 1}</td>
            <td className="num">{duration(l.lap_s)}</td>
            <td className="num">{duration(l.total_s)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const localInput = (iso) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

function EditWorkout({ workout: w, onClose, onSaved }) {
  const people = useLoad('/profiles');
  const imperial = w.units === 'imperial';
  const [f, setF] = useState({
    profile_id: w.profile_id ? String(w.profile_id) : '',
    activity: w.activity,
    started_at: localInput(w.started_at),
    minutes: String(Math.round((w.duration_s / 60) * 10) / 10),
    distance: w.distance_m === null ? '' : String(Math.round((w.distance_m / (imperial ? M_PER_MILE : 1000)) * 100) / 100),
    calories_kcal: w.calories_kcal ?? '',
    notes: w.notes ?? '',
    simulated: w.simulated,
  });
  const [sets, setSets] = useState(w.sets.map((s) => ({ ...s })));
  const [error, setError] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const setSet = (i, k, v) => setSets(sets.map((s, j) => (j === i ? { ...s, [k]: v } : s)));

  async function save(e) {
    e.preventDefault();
    setError(null);
    const body = {
      profile_id: f.profile_id ? Number(f.profile_id) : null,
      activity: f.activity,
      started_at: new Date(f.started_at).toISOString(),
      duration_s: Math.round(Number(f.minutes) * 60),
      distance_m: f.distance === '' ? null : Number(f.distance) * (imperial ? M_PER_MILE : 1000),
      calories_kcal: f.calories_kcal === '' ? null : Number(f.calories_kcal),
      notes: f.notes || null,
      simulated: f.simulated,
    };
    if (w.sets.length || sets.length) {
      body.sets = sets.map((s) => ({
        exercise_id: s.exercise_id, exercise_name: s.exercise_name, reps: s.reps === '' ? null : Number(s.reps),
        weight_value: s.weight_value === '' || s.weight_value === null ? null : Number(s.weight_value), weight_unit: s.weight_unit || 'kg',
        duration_s: s.duration_s,
      }));
    }
    try {
      await api(`/workouts/${encodeURIComponent(w.id)}`, { method: 'PATCH', body });
      onSaved();
    } catch (err) {
      setError(err);
    }
  }

  return (
    <Modal title="Edit workout" onClose={onClose} wide>
      <form onSubmit={save} className="grid2">
        <Field label="Person">
          <select value={f.profile_id} onChange={set('profile_id')}>
            <option value="">Unassigned</option>
            {(people.data?.profiles ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <Field label="Activity"><input value={f.activity} onChange={set('activity')} required /></Field>
        <Field label="Started"><input type="datetime-local" value={f.started_at} onChange={set('started_at')} required /></Field>
        <Field label="Minutes"><input type="number" step="0.1" min="0" value={f.minutes} onChange={set('minutes')} required /></Field>
        <Field label={`Distance (${imperial ? 'mi' : 'km'})`}><input type="number" step="0.01" min="0" value={f.distance} onChange={set('distance')} /></Field>
        <Field label="Calories"><input type="number" min="0" value={f.calories_kcal} onChange={set('calories_kcal')} /></Field>
        <Field label="Notes"><textarea value={f.notes} onChange={set('notes')} rows={2} /></Field>
        <label className="check"><input type="checkbox" checked={f.simulated} onChange={set('simulated')} /> Simulator run (kept out of history)</label>
        {(w.kind === 'strength' || sets.length > 0) && (
          <div className="span2">
            <h3>Sets</h3>
            {sets.map((s, i) => (
              <div className="set-row" key={i}>
                <input value={s.exercise_name} onChange={(e) => setSet(i, 'exercise_name', e.target.value)} aria-label="Exercise" />
                <input type="number" min="0" value={s.reps ?? ''} onChange={(e) => setSet(i, 'reps', e.target.value)} aria-label="Reps" placeholder="reps" />
                <input type="number" step="0.5" min="0" value={s.weight_value ?? ''} onChange={(e) => setSet(i, 'weight_value', e.target.value)} aria-label="Weight" placeholder="weight" />
                <select value={s.weight_unit || 'kg'} onChange={(e) => setSet(i, 'weight_unit', e.target.value)} aria-label="Unit"><option>kg</option><option>lb</option></select>
                <button type="button" onClick={() => setSets(sets.filter((_, j) => j !== i))} aria-label="Remove set">✕</button>
              </div>
            ))}
            <button type="button" onClick={() => setSets([...sets, { exercise_name: sets.at(-1)?.exercise_name ?? '', reps: '', weight_value: '', weight_unit: sets.at(-1)?.weight_unit ?? 'kg' }])}>Add a set</button>
          </div>
        )}
        <div className="span2"><ErrorLine error={error} /></div>
        <div className="actions span2">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary">Save</button>
        </div>
      </form>
    </Modal>
  );
}
