import { useState } from 'react';
import { max, min } from 'd3-array';
import { scaleLinear, scaleTime } from 'd3-scale';
import { area, curveMonotoneX, stack, stackOffsetNone, stackOffsetWiggle } from 'd3-shape';
import { minutes, titleCase } from '../format.js';
import { ACTIVITIES, weeklyTime, ZONE_KEYS } from '../progress.js';
import { ChartCard, Choice, Grid, Legend, longDate, pointer, Readout, TimeAxis, useCursor, useWidth } from './common.jsx';

const M = { left: 44, right: 12, top: 10, bottom: 24 };
const H = 260;
const ZONES = { z0: 'Zone 0', z1: 'Zone 1', z2: 'Zone 2', z3: 'Zone 3', z4: 'Zone 4', z5: 'Zone 5', none: 'No zone data' };

/** Time per week, stacked by activity or heart-rate zone. */
export default function Stream({ workouts, range }) {
  const [by, setBy] = useState('activity');
  const [shape, setShape] = useState('flow');
  const [zoom, setZoom] = useState(null);
  const [drag, setDrag] = useState(null);
  const [ref, width] = useWidth();
  const all = weeklyTime(workouts, range, by);
  const weeks = zoom ? all.slice(zoom[0], zoom[1] + 1) : all;
  const [i, setI, keys] = useCursor(weeks.length);
  const name = (k) => (by === 'zone' ? ZONES[k] : titleCase(k));
  const color = (k) => `var(--${by === 'zone' ? 'zone' : 'act'}-${k})`;
  // Only what occurs, but always in the same order and colours.
  const used = (by === 'zone' ? ZONE_KEYS : ACTIVITIES).filter((k) => all.some((w) => w[k] > 0));
  const layers = stack().keys(used).offset(shape === 'flow' ? stackOffsetWiggle : stackOffsetNone)(weeks);
  const x = scaleTime([weeks[0]?.start ?? 0, weeks.at(-1)?.start ?? 1], [M.left, Math.max(M.left + 1, width - M.right)]);
  const lo = shape === 'flow' ? min(layers, (l) => min(l, (d) => d[0])) ?? 0 : 0;
  const hi = max(layers, (l) => max(l, (d) => d[1])) || 1;
  // Minutes on the axis, in round steps.
  const y = scaleLinear([lo / 60, hi / 60], [H - M.bottom, M.top]);
  if (shape === 'plain') y.nice(4);
  const draw = area().curve(curveMonotoneX).x((d) => x(d.data.start)).y0((d) => y(d[0] / 60)).y1((d) => y(d[1] / 60));
  const near = (px) => weeks.reduce((b, w, n) => (Math.abs(x(w.start) - px) < Math.abs(x(weeks[b].start) - px) ? n : b), 0);
  const cur = i === null ? null : weeks[i];
  const base = zoom?.[0] ?? 0;
  const change = (a, b) => {
    const from = Math.max(0, a);
    const to = Math.min(all.length - 1, b);
    setI(null);
    if (to - from >= 2) setZoom(from === 0 && to === all.length - 1 ? null : [from, to]);
  };
  const [a, b] = zoom ?? [0, all.length - 1];
  const quarter = Math.max(1, Math.round((b - a) / 4));
  const enough = weeks.length > 1 && used.length > 0;

  return (
    <ChartCard
      title="Time per week" about={by === 'zone' ? 'By heart-rate zone' : 'By activity'}
      controls={(
        <>
          <Choice label="Split by" value={by} options={[['activity', 'Activity'], ['zone', 'Heart-rate zone']]} onChange={setBy} />
          <Choice label="Shape" value={shape} options={[['flow', 'Flowing'], ['plain', 'From zero']]} onChange={setShape} />
        </>
      )}
      table={{ head: ['Week of', ...used.map(name), 'Total'], rows: weeks.map((w) => [longDate(w.start), ...used.map((k) => minutes(w[k])), minutes(w.total)]).reverse() }}
    >
      <div ref={ref}>
        {!enough && <p className="muted">This needs workouts in a period of at least two weeks.</p>}
        {enough && width > 0 && (
          <svg
            className="stream" width={width} height={H} role="img" aria-label="Time per week, stacked. Arrow keys move from week to week." {...keys}
            onPointerDown={(e) => { if (e.pointerType === 'mouse') { e.currentTarget.setPointerCapture(e.pointerId); setDrag([pointer(e)[0], pointer(e)[0]]); } }}
            onPointerMove={(e) => { const [px] = pointer(e); setI(near(px)); if (drag) setDrag([drag[0], px]); }}
            onPointerUp={() => {
              if (drag && Math.abs(drag[1] - drag[0]) > 12) {
                const [p, q] = drag.map(near).sort((m, n) => m - n);
                change(base + p, base + q);
              }
              setDrag(null);
            }}
            onPointerCancel={() => setDrag(null)} onPointerLeave={() => setI(null)}
          >
            {shape === 'plain' && <Grid y={y} ticks={y.ticks(4)} x0={M.left} x1={width - M.right} />}
            {shape === 'plain' && <text className="tick" x={0} y={H - 7}>min</text>}
            {layers.map((l) => <path key={l.key} d={draw(l)} fill={color(l.key)} className="layer" />)}
            {cur && <line className="cross" x1={x(cur.start)} x2={x(cur.start)} y1={M.top} y2={H - M.bottom} />}
            {drag && <rect className="brush" x={Math.min(...drag)} width={Math.abs(drag[1] - drag[0])} y={M.top} height={H - M.top - M.bottom} />}
            <TimeAxis x={x} y={H - 7} width={width - M.left} />
          </svg>
        )}
      </div>
      {enough && (
        <>
          <Legend items={used.map((k) => [name(k), color(k)])} />
          <Readout>
            {cur ? `Week of ${longDate(cur.start)}: ${cur.total ? `${minutes(cur.total)} (${used.filter((k) => cur[k] > 0).map((k) => `${name(k)} ${minutes(cur[k])}`).join(', ')})` : 'no workouts'}`
              : shape === 'flow' ? 'The thickness is the time. Drag across to zoom in.' : 'Drag across to zoom in.'}
          </Readout>
          <div className="buttons small-buttons">
            <button type="button" disabled={b - a < 4} onClick={() => change(a + quarter, b - (b - a - quarter >= 3 ? quarter : 0))}>Zoom in</button>
            <button type="button" disabled={!zoom} onClick={() => change(a - quarter, b + quarter)}>Zoom out</button>
            <button type="button" disabled={a === 0} onClick={() => change(a - Math.min(a, quarter), b - Math.min(a, quarter))}>Earlier</button>
            <button type="button" disabled={b === all.length - 1} onClick={() => { const s = Math.min(all.length - 1 - b, quarter); change(a + s, b + s); }}>Later</button>
            <button type="button" disabled={!zoom} onClick={() => { setZoom(null); setI(null); }}>Show all</button>
          </div>
        </>
      )}
    </ChartCard>
  );
}
