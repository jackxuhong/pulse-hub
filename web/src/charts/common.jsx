import { useEffect, useRef, useState } from 'react';

/** The width of an element, so a chart is drawn at its real size and its text never scales. */
export function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return undefined;
    const o = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    o.observe(ref.current);
    return () => o.disconnect();
  }, []);
  return [ref, width];
}

/** Which of `n` marks is pointed at. The same for mouse, touch and arrow keys. */
export function useCursor(n, onEnter) {
  const [at, setAt] = useState(null);
  const i = at === null || at >= n ? null : at;
  const keys = {
    tabIndex: 0,
    onKeyDown: (e) => {
      const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
      if (step && n) {
        e.preventDefault();
        setAt(i === null ? n - 1 : Math.min(n - 1, Math.max(0, i + step)));
      } else if (e.key === 'Escape') setAt(null);
      else if (e.key === 'Enter' && i !== null) onEnter?.(i);
    },
  };
  return [i, setAt, keys];
}

export function ChartCard({ title, about, controls, children, table }) {
  return (
    <section className="card chart-card" aria-label={title}>
      <div className="title-row">
        <div>
          <h3>{title}</h3>
          {about && <p className="muted">{about}</p>}
        </div>
        {controls && <div className="buttons">{controls}</div>}
      </div>
      {children}
      {table && table.rows.length > 0 && (
        <details>
          <summary>Show as a table</summary>
          <div className="scroll">
            <table className="list plain">
              <thead><tr>{table.head.map((h, i) => <th key={h} className={i ? 'num' : ''}>{h}</th>)}</tr></thead>
              <tbody>{table.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={j ? 'num' : ''}>{c}</td>)}</tr>)}</tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}

/** What is pointed at, in words, in one fixed place: a floating box would sit under the finger. */
export const Readout = ({ children }) => <p className="readout" aria-live="polite">{children}</p>;

export const Legend = ({ items }) => (
  <ul className="legend">
    {items.map(([label, color]) => <li key={label}><i style={{ background: color }} />{label}</li>)}
  </ul>
);

/** Two or three choices next to each other. */
export const Choice = ({ label, value, options, onChange }) => (
  <div className="choice" role="group" aria-label={label}>
    {options.map(([v, text]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>)}
  </div>
);

export const shortDate = (d) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
export const longDate = (d) => d.toLocaleDateString(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' });

/** Dates under a chart, as many as fit. */
export function TimeAxis({ x, y, width }) {
  const ticks = x.ticks(Math.max(2, Math.floor(width / 90)));
  const span = x.domain()[1] - x.domain()[0];
  const format = (d) => (span < 200 * 86400_000 && ticks.length > 1 && ticks[1] - ticks[0] < 27 * 86400_000 ? shortDate(d)
    : d.toLocaleDateString(undefined, d.getMonth() === 0 ? { month: 'short', year: 'numeric' } : { month: 'short' }));
  // A label that would run over the edge is left out.
  return ticks.filter((t) => x(t) < x.range()[1] - 12).map((t) => <text key={+t} className="tick" x={x(t)} y={y} textAnchor="middle">{format(t)}</text>);
}
export const Grid = ({ y, ticks, x0, x1, format = String }) => ticks.map((t) => (
  <g key={t}>
    <line className="grid" x1={x0} x2={x1} y1={y(t)} y2={y(t)} />
    <text className="tick" x={x0 - 6} y={y(t) + 4} textAnchor="end">{format(t)}</text>
  </g>
));

/** The x and y of a pointer inside the svg it is over. */
export const pointer = (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
};
