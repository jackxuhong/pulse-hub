import { useEffect, useState } from 'react';
import { extent } from 'd3-array';
import { scaleLinear, scaleSqrt } from 'd3-scale';
import { duration } from '../format.js';
import { go } from '../App.jsx';
import { fitnessChange, fitnessGroups, fitnessPoints, MIN_FITNESS_S, FLAT_PCT, RUN_KMH } from '../progress.js';
import { ChartCard, Choice, Grid, longDate, pointer, Readout, useCursor, useWidth } from './common.jsx';

const M = { left: 44, right: 20, top: 16, bottom: 40 };
const H = 340;
const OLD = '#6b5226';
const NEW = '#ffb547';
const TEXT = {
  fitter: 'a sign of getting fitter', harder: 'the same work took more effort lately', same: 'about the same', mixed: 'no clear change, as both moved the same way',
};

/** Speed or power against heart rate, one bubble per workout, old to new. */
export default function Fitness({ workouts, all, range, units }) {
  const has = (a) => all.some((w) => w.activity === a);
  const [picked, setPicked] = useState(null);
  const activity = picked ?? (fitnessPoints(all, 'treadmill').points.length >= fitnessPoints(all, 'bike').points.length ? 'treadmill' : 'bike');
  const [flatOnly, setFlatOnly] = useState(true);
  const [part, setPart] = useState(100);
  const [playing, setPlaying] = useState(false);
  const [ref, width] = useWidth();
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const bike = activity === 'bike';
  const imperial = units === 'imperial';
  const { points, left } = fitnessPoints(workouts, activity, { flatOnly });
  const t0 = +(points[0]?.date ?? 0);
  const t1 = Math.min(Date.now(), +range.to);
  const asOf = new Date(t0 + ((t1 - t0) * part) / 100);
  const seen = points.filter((p) => p.date <= asOf || part === 100);
  const groups = fitnessGroups(fitnessPoints(all, activity, { flatOnly }).points, activity).map((g) => ({ name: g.name, change: fitnessChange(g.points, asOf) }));
  const changes = groups.filter((g) => g.change.verdict);
  const [i, setI, keys] = useCursor(seen.length, (n) => go(`workouts/${encodeURIComponent(seen[n].id)}`));

  useEffect(() => {
    if (!playing) return undefined;
    const t = setInterval(() => setPart((v) => Math.min(100, v + 1)), 60);
    return () => clearInterval(t);
  }, [playing]);
  useEffect(() => {
    if (part >= 100) setPlaying(false);
  }, [part]);

  const conv = (v) => (!bike && imperial ? v / 1.609344 : v);
  const unit = bike ? 'W' : imperial ? 'mph' : 'km/h';
  const effort = (v) => `${bike ? Math.round(v) : conv(v).toFixed(1)} ${unit}`;
  const both = changes.flatMap((g) => [g.change.before, g.change.after]);
  const [x0, x1] = extent([...points, ...both], (p) => conv(p.effort));
  const [y0, y1] = extent([...points, ...both], (p) => p.hr);
  const padX = bike ? 10 : 0.5;
  const x = scaleLinear([(x0 ?? 0) - padX, (x1 ?? 1) + padX], [M.left, Math.max(M.left + 1, width - M.right)]).nice();
  const y = scaleLinear([(y0 ?? 0) - 6, (y1 ?? 1) + 6], [H - M.bottom, M.top]).nice();
  const r = scaleSqrt([0, 3600], [0, 17]).clamp(true);
  const color = scaleLinear([t0, Math.max(t0 + 1, t1)], [OLD, NEW]).clamp(true);
  const px = (p) => x(conv(p.effort));
  const line = x(conv(RUN_KMH));
  const split = !bike && line > M.left + 60 && line < width - M.right - 40;
  const nearest = (e) => {
    const [mx, my] = pointer(e);
    let best = null;
    let d = 32;
    seen.forEach((p, n) => {
      const q = Math.hypot(px(p) - mx, y(p.hr) - my);
      if (q < d) [best, d] = [n, q];
    });
    return best;
  };
  const cur = i === null ? null : seen[i];
  const out = [[left.heart, 'without heart rate'], [left.steep, `with an incline of ${FLAT_PCT} % or more`], [left.unknown, 'with unknown incline'], [left.short, `under ${MIN_FITNESS_S / 60} minutes`], [left.effort, bike ? 'without power' : 'without speed']]
    .filter(([n]) => n).map(([n, why]) => `${n} ${why}`);
  const word = (s, up, down) => (s > 0 ? up : s < 0 ? down : null);

  return (
    <ChartCard
      title="Cardio fitness map" about="Fitter means further right (faster) or lower (lower heart rate). Bigger is longer, brighter is newer."
      controls={(
        <>
          {has('treadmill') && has('bike') && <Choice label="Machine" value={activity} options={[['treadmill', 'Treadmill'], ['bike', 'Bike']]} onChange={(v) => { setPicked(v); setI(null); }} />}
          {!bike && <label className="check"><input type="checkbox" checked={flatOnly} onChange={(e) => { setFlatOnly(e.target.checked); setI(null); }} /> Flat only</label>}
        </>
      )}
      table={{ head: ['Workout', bike ? 'Average power' : 'Average speed', 'Average heart rate', 'Time', ...(bike ? [] : ['Incline'])], rows: points.map((p) => [longDate(p.date), effort(p.effort), p.hr, duration(p.seconds), ...(bike ? [] : [p.incline === null ? 'unknown' : `${p.incline.toFixed(1)} %`])]).reverse() }}
    >
      <div ref={ref}>
        {!points.length && <p className="muted">No workouts to place here in this period. It needs {bike ? 'rides' : 'walks or runs'} of {MIN_FITNESS_S / 60} minutes or more with heart rate.</p>}
        {points.length > 0 && width > 0 && (
          <svg
            width={width} height={H} role="img" aria-label={`${bike ? 'Power' : 'Speed'} against heart rate, one bubble per workout. Arrow keys move, Enter opens the workout.`} {...keys}
            onPointerMove={(e) => setI(nearest(e))} onPointerLeave={() => setI(null)}
            onClick={(e) => { const n = nearest(e); if (n !== null) go(`workouts/${encodeURIComponent(seen[n].id)}`); }}
          >
            <defs><marker id="tip" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0L8,4L0,8z" fill="var(--fg)" /></marker></defs>
            <Grid y={y} ticks={y.ticks(5)} x0={M.left} x1={width - M.right} />
            {x.ticks(Math.max(3, Math.floor(width / 110))).map((t) => <text key={t} className="tick" x={x(t)} y={H - M.bottom + 17} textAnchor="middle">{t}</text>)}
            <text className="tick" x={width - M.right} y={H - 6} textAnchor="end">{bike ? 'Average power' : 'Average speed'}, {unit}</text>
            <text className="tick" x={M.left} y={11}>bpm</text>
            {split && (
              <g className="split">
                <line x1={line} y1={M.top} x2={line} y2={H - M.bottom} />
                <text className="tick" x={line - 6} y={11} textAnchor="end">Walks</text>
                <text className="tick" x={line + 6} y={11}>Runs</text>
              </g>
            )}
            {seen.map((p) => <circle key={p.id} className="bubble" cx={px(p)} cy={y(p.hr)} r={Math.max(4, r(p.seconds))} fill={color(+p.date)} />)}
            {changes.map(({ name, change }) => (
              <g key={name} className="change">
                <line x1={px(change.before)} y1={y(change.before.hr)} x2={px(change.after)} y2={y(change.after.hr)} markerEnd="url(#tip)" />
                <circle cx={px(change.before)} cy={y(change.before.hr)} r="5" />
              </g>
            ))}
            {cur && <circle className="focus" cx={px(cur)} cy={y(cur.hr)} r={Math.max(4, r(cur.seconds)) + 3} />}
          </svg>
        )}
      </div>
      {points.length > 0 && (
        <>
          <Readout>{cur ? `${longDate(cur.date)}: ${effort(cur.effort)} at ${cur.hr} bpm, ${duration(cur.seconds)}` : 'Point at a bubble for its workout, or choose it to open it.'}</Readout>
          <p className="muted small">{changes.length > 0 && <>The arrow{changes.length === 1 ? ' goes' : 's go'} from the average of the 6 weeks before to that of the last 6 weeks{part < 100 && ` up to ${longDate(asOf)}`}. </>}{!bike && `Walks average under ${effort(RUN_KMH)}, runs that or more.`}</p>
          {groups.map(({ name, change }) => (
            <p key={name}>
              {name}: {change.verdict
                ? <>{effort(change.before.effort)} at {Math.round(change.before.hr)} bpm before, {effort(change.after.effort)} at {Math.round(change.after.hr)} bpm lately{change.effort || change.hr ? '. ' : ': '}{[word(change.effort, bike ? 'More power' : 'Faster', bike ? 'Less power' : 'Slower'), word(change.hr, 'higher heart rate', 'lower heart rate')].filter(Boolean).join(', ')}{change.effort || change.hr ? ': ' : ''}<strong>{TEXT[change.verdict]}</strong>.</>
                : <span className="muted">too few to compare, with {change.after.n} in the last 6 weeks and {change.before.n} in the 6 before. It takes 3 in each.</span>}
            </p>
          ))}
          {points.length > 1 && (
            <div className="time-slider">
              {!still && <button type="button" onClick={() => { if (!playing && part >= 100) setPart(0); setPlaying(!playing); }}>{playing ? 'Pause' : 'Play'}</button>}
              <input type="range" min="0" max="100" value={part} onChange={(e) => { setPlaying(false); setPart(Number(e.target.value)); }} aria-label="Show workouts up to" aria-valuetext={longDate(asOf)} />
              <span className="muted">up to {longDate(asOf)}</span>
            </div>
          )}
        </>
      )}
      {out.length > 0 && <p className="muted small">Left out: {out.join(', ')}.</p>}
    </ChartCard>
  );
}
