import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';

/** Loads from the hub; returns { data, error, loading, reload }. */
export function useLoad(path, token) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const load = useCallback(() => {
    if (!path) return;
    setState((s) => ({ ...s, loading: true }));
    api(path, token ? { token } : {})
      .then((data) => setState({ data, error: null, loading: false }))
      .catch((error) => setState({ data: null, error, loading: false }));
  }, [path, token]);
  useEffect(load, [load]);
  return { ...state, reload: load };
}

export function Loading({ state, children }) {
  if (state.error) return <p className="error">{state.error.message}</p>;
  if (!state.data) return <p className="muted">Loading…</p>;
  return children(state.data);
}

export function Modal({ title, children, onClose, wide }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

/** A confirm step before anything is deleted, saying where it goes and for how long. */
export function Confirm({ title, message, confirmLabel = 'Delete', danger = true, onConfirm, onClose }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function go() {
    setBusy(true);
    try {
      await onConfirm();
      onClose();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <Modal title={title} onClose={onClose}>
      <p>{message}</p>
      <ErrorLine error={error} />
      <div className="actions">
        <button onClick={onClose}>Cancel</button>
        <button className={danger ? 'danger' : 'primary'} disabled={busy} onClick={go} autoFocus>{confirmLabel}</button>
      </div>
    </Modal>
  );
}

export function Field({ label, hint, children }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function ErrorLine({ error }) {
  if (!error) return null;
  return <p className="error">{typeof error === 'string' ? error : error.message}</p>;
}

export function Stat({ label, value, sub }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <strong>{value}</strong>
      {sub && <small>{sub}</small>}
    </div>
  );
}

/** Simple line chart for a workout's time series. `points` are [seconds, value]. */
export function LineChart({ title, points, color = 'var(--acc)', unit = '', height = 140 }) {
  const pts = points.filter(([, v]) => v !== null && v !== undefined);
  if (pts.length < 2) return null;
  const step = Math.ceil(pts.length / 600);
  const data = pts.filter((_, i) => i % step === 0);
  const W = 800;
  const H = height;
  const t0 = data[0][0];
  const t1 = data[data.length - 1][0] || 1;
  let lo = Math.min(...data.map((p) => p[1]));
  let hi = Math.max(...data.map((p) => p[1]));
  if (hi === lo) {
    hi += 1;
    lo -= 1;
  }
  const x = (t) => ((t - t0) / (t1 - t0 || 1)) * W;
  const y = (v) => H - 6 - ((v - lo) / (hi - lo)) * (H - 12);
  const d = data.map(([t, v], i) => `${i ? 'L' : 'M'}${x(t).toFixed(1)},${y(v).toFixed(1)}`).join('');
  return (
    <figure className="chart">
      <figcaption>
        {title}
        <span className="muted">{` ${Math.round(lo)}–${Math.round(hi)} ${unit}`}</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={title}>
        <path d={d} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
    </figure>
  );
}

/** Bar chart of minutes per week. */
export function WeekBars({ weeks }) {
  const max = Math.max(30, ...weeks.map((w) => w.minutes));
  return (
    <figure className="bars">
      <figcaption>Minutes per week</figcaption>
      <div className="bar-row">
        {weeks.map((w) => (
          <div key={w.start.toISOString()} className="bar" title={`Week of ${w.start.toLocaleDateString()}: ${w.minutes} min`}>
            <div style={{ height: `${(w.minutes / max) * 100}%` }} />
            <small>{w.start.toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' })}</small>
          </div>
        ))}
      </div>
    </figure>
  );
}
