import { useState } from 'react';
import { extent, max } from 'd3-array';
import { scaleLinear, scaleRadial, scaleTime } from 'd3-scale';
import { arc, line } from 'd3-shape';
import { duration } from '../format.js';
import { go } from '../App.jsx';
import { BODY_PARTS, bodyBalance, exerciseList, exerciseProgress, within } from '../progress.js';
import { ChartCard, Grid, longDate, pointer, Readout, TimeAxis, useCursor, useWidth } from './common.jsx';

const M = { left: 48, right: 16, top: 14 };
const LINE_H = 170;
const BAR_H = 70;

export function StrengthProgress({ sets, range, units }) {
  // Records are worked out over everything, then only the chosen period is drawn.
  const list = exerciseList(within(sets, range));
  const [chosen, setChosen] = useState(null);
  const key = list.some((e) => e.key === chosen) ? chosen : list[0]?.key;
  const p = key ? exerciseProgress(sets, key, units) : null;
  const points = p ? p.points.filter((x) => x.date >= range.from && x.date < range.to) : [];
  const [ref, width] = useWidth();
  const [i, setI, keys] = useCursor(points.length, (n) => go(`workouts/${encodeURIComponent(points[n].id)}`));
  const show = (v) => (!p ? '' : p.metric === 'time' ? duration(v) : `${Math.round(v * 10) / 10} ${p.unit}`);
  const best = points.reduce((a, b) => (!a || b.value > a.value ? b : a), null);

  const pad = 4 * 86400_000;
  const [d0, d1] = extent(points, (x) => x.date);
  const x = scaleTime([+(d0 ?? 0) - pad, +(d1 ?? 1) + pad], [M.left, Math.max(M.left + 1, width - M.right)]);
  const [v0, v1] = extent(points, (q) => q.value);
  const y = scaleLinear([(v0 ?? 0) * 0.9, (v1 ?? 1) * 1.05], [M.top + LINE_H, M.top]).nice(4);
  const barTop = M.top + LINE_H + 34;
  const yb = scaleLinear([0, max(points, (q) => q.volume) || 1], [barTop + BAR_H, barTop]).nice(2);
  // As wide as the closest two workouts allow, with a gap between them.
  const w = Math.max(2, Math.min(24, ...points.slice(1).map((q, n) => x(q.date) - x(points[n].date) - 2)));
  const nearest = (e) => {
    const [px] = pointer(e);
    return points.reduce((b, q, n) => (Math.abs(x(q.date) - px) < Math.abs(x(points[b].date) - px) ? n : b), 0);
  };
  const cur = i === null ? null : points[i];

  return (
    <ChartCard
      title="Strength progress"
      about={best && `${p.label}: best ${show(best.value)} on ${longDate(best.date)}`}
      controls={list.length > 0 && (
        <select value={key} onChange={(e) => { setChosen(e.target.value); setI(null); }} aria-label="Exercise">
          {list.map((e) => <option key={e.key} value={e.key}>{e.name} ({e.sessions})</option>)}
        </select>
      )}
      table={p && { head: ['Workout', p.label, p.volume, 'Record'], rows: points.map((q) => [longDate(q.date), show(q.value), show(q.volume), [q.record && 'best', q.weightRecord && 'heaviest'].filter(Boolean).join(', ')]).reverse() }}
    >
      <div ref={ref}>
        {!points.length && <p className="muted">No strength sets in this period.</p>}
        {points.length > 0 && width > 0 && (
          <svg
            width={width} height={barTop + BAR_H + 22} role="img" aria-label={`${p.label} per workout, with ${p.volume.toLowerCase()} below. Arrow keys move, Enter opens the workout.`} {...keys}
            onPointerMove={(e) => setI(nearest(e))} onPointerLeave={() => setI(null)} onClick={(e) => go(`workouts/${encodeURIComponent(points[nearest(e)].id)}`)}
          >
            <Grid y={y} ticks={y.ticks(4)} x0={M.left} x1={width - M.right} format={p.metric === 'time' ? duration : String} />
            <Grid y={yb} ticks={yb.ticks(2)} x0={M.left} x1={width - M.right} format={p.metric === 'time' ? duration : (v) => (v >= 10000 ? `${v / 1000}K` : v.toLocaleString())} />
            <text className="tick" x={M.left} y={barTop - 8}>{p.volume}{p.metric !== 'time' && p.metric !== 'reps' && `, ${p.unit}`}</text>
            {cur && <line className="cross" x1={x(cur.date)} x2={x(cur.date)} y1={M.top} y2={barTop + BAR_H} />}
            {points.map((q, n) => {
              const h = Math.max(1, yb(0) - yb(q.volume));
              return <path key={q.id} className="bar-mark" opacity={i === null || i === n ? 1 : 0.5} d={`M${x(q.date) - w / 2},${yb(0)}v${-h + Math.min(4, h)}q0,${-Math.min(4, h)} ${Math.min(4, w / 2)},${-Math.min(4, h)}h${w - 2 * Math.min(4, w / 2)}q${Math.min(4, w / 2)},0 ${Math.min(4, w / 2)},${Math.min(4, h)}V${yb(0)}z`} />;
            })}
            <path className="line-mark" d={line((q) => x(q.date), (q) => y(q.value))(points)} />
            {points.map((q, n) => (
              <g key={q.id}>
                {q.record && <circle className="record" cx={x(q.date)} cy={y(q.value)} r="9" />}
                <circle className="dot" cx={x(q.date)} cy={y(q.value)} r={i === n ? 6 : 4} />
              </g>
            ))}
            <TimeAxis x={x} y={barTop + BAR_H + 17} width={width - M.left} />
          </svg>
        )}
      </div>
      {points.length > 0 && (
        <Readout>
          {cur ? `${longDate(cur.date)}: ${show(cur.value)}${cur.record ? ', a new best' : ''}${cur.heaviest > 0 ? `, heaviest ${show(cur.heaviest)}${cur.weightRecord ? ' (a record)' : ''}` : ''}, ${cur.sets} set${cur.sets === 1 ? '' : 's'}`
            : `A ring marks a new best.${p.metric === 'max' ? ' The max is an estimate, from sets of 1 to 12 reps.' : ''}`}
        </Readout>
      )}
    </ChartCard>
  );
}

const SIZE = 300;
const R0 = 26;
const R1 = 104;

/** Sets per body part, as petals; the outline is the period before. */
export function BodyBalance({ sets, range }) {
  const now = bodyBalance(within(sets, range));
  const before = range.prev ? bodyBalance(within(sets, range.prev)) : null;
  const [i, setI, keys] = useCursor(BODY_PARTS.length);
  const top = Math.max(1, ...BODY_PARTS.map((p) => Math.max(now.parts[p], before?.parts[p] ?? 0)));
  const r = scaleRadial([0, top], [R0, R1]);
  const turn = (2 * Math.PI) / BODY_PARTS.length;
  const petal = (n, from, to) => arc()({ innerRadius: from, outerRadius: to, startAngle: n * turn + 0.03, endAngle: (n + 1) * turn - 0.03, cornerRadius: 3 });
  const total = BODY_PARTS.reduce((s, p) => s + now.parts[p], 0);
  const missing = BODY_PARTS.filter((p) => !now.parts[p]);
  const hadBefore = before && BODY_PARTS.some((p) => before.parts[p]);
  const cur = i === null ? null : BODY_PARTS[i];
  return (
    <ChartCard
      title="Body-part balance" about={`${total} set${total === 1 ? '' : 's'} by body part`}
      table={{ head: ['Body part', 'Sets', ...(before ? ['Period before'] : [])], rows: BODY_PARTS.map((p) => [p, now.parts[p], ...(before ? [before.parts[p]] : [])]) }}
    >
      {total + now.unlinked === 0 ? <p className="muted">No strength sets in this period.</p> : (
        <>
          <svg className="radial" viewBox={`${-SIZE / 2 - 20} ${-SIZE / 2} ${SIZE + 40} ${SIZE}`} role="img" aria-label="Sets per body part. Arrow keys move." {...keys} onPointerLeave={() => setI(null)}>
            {BODY_PARTS.map((p, n) => {
              const a = (n + 0.5) * turn;
              const lx = Math.sin(a) * (R1 + 22);
              const ly = -Math.cos(a) * (R1 + 22);
              return (
                <g key={p} onPointerMove={() => setI(n)} onClick={() => setI(n)}>
                  <path className="petal-bg" d={petal(n, R0, R1)} />
                  {now.parts[p] > 0 && <path className="petal" opacity={i === null || i === n ? 1 : 0.5} d={petal(n, R0, r(now.parts[p]))} />}
                  {before?.parts[p] > 0 && <path className="petal-before" d={arc()({ innerRadius: r(before.parts[p]), outerRadius: r(before.parts[p]), startAngle: n * turn + 0.05, endAngle: (n + 1) * turn - 0.05 })} />}
                  <text className="tick strong" x={lx} y={ly} textAnchor="middle">{now.parts[p]}</text>
                  <text className="tick" x={lx} y={ly + 13} textAnchor="middle">{p}</text>
                </g>
              );
            })}
          </svg>
          <Readout>
            {cur ? `${cur}: ${now.parts[cur]} sets${before ? `, ${before.parts[cur]} in the period before` : ''}`
              : missing.length ? `No sets for ${missing.join(', ')}.` : 'Every body part was trained.'}
          </Readout>
          {hadBefore && <p className="muted small">The light line is the period before.</p>}
          {now.unlinked > 0 && <p className="muted small">{now.unlinked} more set{now.unlinked === 1 ? ' is' : 's are'} of exercises that aren't in the library, so their body part isn't known.</p>}
        </>
      )}
    </ChartCard>
  );
}
