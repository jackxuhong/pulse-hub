import { useEffect, useRef, useState } from 'react';
import { minutes, titleCase } from '../format.js';
import WorkoutList from '../components/WorkoutList.jsx';
import { ACTIVITIES, activityOf, addDays, calendarWeeks, dayKey, minuteLevel, MINUTE_STEPS, streaks, within } from '../progress.js';
import { ChartCard, longDate, pointer, Readout } from './common.jsx';

const STEP = 17;
const LEFT = 34;
const TOP = 20;
const weeksText = (n) => `${n} week${n === 1 ? '' : 's'}`;

/** One square per day, darker to brighter by minutes. */
export default function Calendar({ workouts, range }) {
  const [activity, setActivity] = useState('');
  const [picked, setPicked] = useState(null);
  const [hover, setHover] = useState(null);
  const scroller = useRef(null);
  const all = activity ? workouts.filter((w) => activityOf(w) === activity) : workouts;
  const weeks = calendarWeeks(within(all, range), range);
  const days = weeks.flat().filter(Boolean);
  const byKey = new Map(days.map((d) => [d.key, d]));
  const day = byKey.get(picked);
  const shown = byKey.get(hover) ?? day;
  const streak = streaks(all);
  const today = dayKey(new Date());

  // On a phone, start at the newest days, or at today when the range runs past it.
  useEffect(() => {
    const el = scroller.current;
    const i = weeks.findIndex((w) => w.some((d) => d?.key === today));
    if (el) el.scrollLeft = i < 0 ? el.scrollWidth : LEFT + (i + 2) * STEP - el.clientWidth;
  }, [range.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const find = (e) => {
    const [x, y] = pointer(e);
    return weeks[Math.floor((x - LEFT) / STEP)]?.[Math.floor((y - TOP) / STEP)]?.key ?? null;
  };
  const keys = (e) => {
    const n = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!n) return;
    e.preventDefault();
    const from = day ? day.date : byKey.get(today)?.date ?? days.at(-1).date;
    const next = dayKey(day ? addDays(from, n) : from);
    if (byKey.has(next)) setPicked(next);
  };

  const active = days.filter((d) => d.seconds > 0);
  // The month a range starts in gets a label only if the next one leaves room for it.
  const nextMonth = weeks.findIndex((w, i) => i > 0 && w.some((d) => d?.date.getDate() === 1));
  let lastLabel = -9;
  return (
    <ChartCard
      title="Training calendar"
      about={`${active.length} active day${active.length === 1 ? '' : 's'} · current streak ${weeksText(streak.current)} · longest ${weeksText(streak.longest)}`}
      controls={(
        <select value={activity} onChange={(e) => setActivity(e.target.value)} aria-label="Activity in the calendar">
          <option value="">All activities</option>
          {ACTIVITIES.map((a) => <option key={a} value={a}>{titleCase(a)}</option>)}
        </select>
      )}
      table={{ head: ['Day', 'Time', 'Workouts'], rows: active.map((d) => [longDate(d.date), minutes(d.seconds), d.workouts.length]).reverse() }}
    >
      <div className="scroll" ref={scroller} tabIndex={0} onKeyDown={keys} role="group" aria-label="Training calendar. Arrow keys move from day to day.">
        <svg
          className="cal" width={LEFT + weeks.length * STEP} height={TOP + 7 * STEP} aria-hidden="true"
          onPointerMove={(e) => setHover(find(e))} onPointerLeave={() => setHover(null)} onClick={(e) => setPicked(find(e))}
        >
          {['Mon', 'Wed', 'Fri', 'Sun'].map((d, i) => <text key={d} className="tick" x={0} y={TOP + i * 2 * STEP + 11}>{d}</text>)}
          {weeks.map((week, i) => {
            const first = week.find((d) => d && (d.date.getDate() === 1 || (i === 0 && (nextMonth < 0 || nextMonth > 2) && d === week.find(Boolean))));
            const label = first && i - lastLabel > 2;
            if (label) lastLabel = i;
            return (
              <g key={i} transform={`translate(${LEFT + i * STEP} 0)`}>
                {label && <text className="tick" y={11}>{first.date.toLocaleDateString(undefined, first.date.getMonth() === 0 ? { month: 'short', year: 'numeric' } : { month: 'short' })}</text>}
                {week.map((d, j) => d && (
                  <rect
                    key={d.key} className={`m${minuteLevel(d.seconds)}${d.key === picked ? ' on' : ''}${d.key === hover ? ' over' : ''}${d.key > today ? ' future' : ''}`}
                    y={TOP + j * STEP} width={STEP - 3} height={STEP - 3} rx="3"
                  />
                ))}
              </g>
            );
          })}
        </svg>
      </div>
      <div className="cal-foot">
        <Readout>{shown ? `${longDate(shown.date)}: ${shown.seconds ? `${minutes(shown.seconds)}, ${shown.workouts.length} workout${shown.workouts.length === 1 ? '' : 's'}` : 'no workout'}` : 'Choose a day to see its workouts.'}</Readout>
        <p className="scale muted">
          <svg width="14" height="14" className="cal" aria-hidden="true"><rect className="m0" width="14" height="14" rx="3" /></svg> none
          {MINUTE_STEPS.map((m, i) => (
            <span key={m}><svg width="14" height="14" className="cal" aria-hidden="true"><rect className={`m${i + 1}`} width="14" height="14" rx="3" /></svg> {i === 0 ? `under ${MINUTE_STEPS[1]}` : i === MINUTE_STEPS.length - 1 ? `${m}+ min` : m}</span>
          ))}
        </p>
      </div>
      {day?.workouts.length > 0 && <WorkoutList workouts={[...day.workouts].reverse()} />}
    </ChartCard>
  );
}
