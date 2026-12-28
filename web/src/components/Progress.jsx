import { useState } from 'react';
import { useLoad, Loading, Stat } from './ui.jsx';
import { distance, minutes } from '../format.js';
import { ranges, within } from '../progress.js';
import Calendar from '../charts/Calendar.jsx';
import Fitness from '../charts/Fitness.jsx';
import Stream from '../charts/Stream.jsx';
import { BodyBalance, StrengthProgress } from '../charts/Strength.jsx';

/** A person's charts. Everything is loaded once; one date range applies to all of them. */
export default function Progress({ id, units }) {
  const history = useLoad(`/profiles/${id}/history`);
  const sets = useLoad(`/profiles/${id}/sets`);
  const [key, setKey] = useState('12m');
  return (
    <Loading state={history}>
      {({ workouts: all }) => {
        if (!all.length) return <p className="muted">No workouts yet. Charts show up here after the first one.</p>;
        const options = ranges(all[0].started_at);
        const range = options.find((r) => r.key === key) ?? options[2];
        const list = within(all, range);
        // Charts over time start at the first workout, not with months of nothing.
        const first = new Date(all[0].started_at);
        const filled = { ...range, from: first > range.from && first < range.to ? first : range.from, to: new Date(Math.min(range.to, Date.now())) };
        const month = within(all, { from: Date.now() - 30 * 86400_000, to: Infinity });
        const total = (l, f) => l.reduce((n, w) => n + (w[f] || 0), 0);
        return (
          <>
            <div className="stats">
              <Stat label="Last 30 days" value={`${month.length} workout${month.length === 1 ? '' : 's'}`} sub={minutes(total(month, 'duration_s'))} />
              <Stat label="All workouts" value={all.length} sub={minutes(total(all, 'duration_s'))} />
              <Stat label="Distance, all time" value={distance(total(all, 'distance_m'), units)} />
              <Stat label={range.label} value={`${list.length} workout${list.length === 1 ? '' : 's'}`} sub={minutes(total(list, 'duration_s'))} />
            </div>
            <div className="filter-row">
              <label>Show <select value={range.key} onChange={(e) => setKey(e.target.value)}>{options.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</select></label>
            </div>
            <div className="charts">
              <Calendar workouts={all} range={range} />
              <Stream key={range.key} workouts={list} range={filled} />
              <Loading state={sets}>
                {({ sets: s }) => s.length > 0 && (
                  <div className="strength-row">
                    <StrengthProgress sets={s} range={range} units={units} />
                    <BodyBalance sets={s} range={range} />
                  </div>
                )}
              </Loading>
              <Fitness key={`f${range.key}`} workouts={list} all={all} range={range} units={units} />
            </div>
          </>
        );
      }}
    </Loading>
  );
}
