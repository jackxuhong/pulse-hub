import { distance, duration, dateTime, titleCase } from '../format.js';

export default function WorkoutList({ workouts, showPerson = false }) {
  if (!workouts.length) return <p className="muted">No workouts yet.</p>;
  return (
    <table className="list">
      <thead>
        <tr>
          <th>When</th>
          {showPerson && <th>Who</th>}
          <th>What</th>
          <th className="num">Time</th>
          <th className="num">Distance</th>
          <th className="num">Avg HR</th>
        </tr>
      </thead>
      <tbody>
        {workouts.map((w) => (
          <tr key={w.id} onClick={() => (window.location.hash = `#/workouts/${encodeURIComponent(w.id)}`)}>
            <td><a href={`#/workouts/${encodeURIComponent(w.id)}`}>{dateTime(w.started_at)}</a></td>
            {showPerson && <td>{w.profile_name ?? w.person_name ?? 'Unassigned'}</td>}
            <td>
              {titleCase(w.activity)}
              {w.program?.name && <span className="muted"> · {w.program.name}</span>}
              {w.kind === 'strength' && w.set_count > 0 && <span className="muted"> · {w.set_count} sets</span>}
              {w.simulated && <span className="tag blue">Simulator</span>}
              {w.source === 'import' && <span className="tag">Imported</span>}
            </td>
            <td className="num">{duration(w.duration_s)}</td>
            <td className="num">{w.distance_m ? distance(w.distance_m, w.units) : '–'}</td>
            <td className="num">{w.hr_avg ?? '–'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
