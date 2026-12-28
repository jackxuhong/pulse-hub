import { useState } from 'react';
import { api, me } from '../api.js';
import { useAdmin } from '../App.jsx';
import { useLoad, ErrorLine } from './ui.jsx';

const KINDS = [['weekly', 'Weekly summary, on Mondays'], ['monthly', 'Monthly summary, on the 1st']];

/** Email choices, for the person themselves (from their private link) or an admin, who can only turn them off. */
export default function EmailCard({ id }) {
  const admin = useAdmin();
  const mine = me.get()?.id === id ? me.get().token : undefined;
  const first = useLoad(`/profiles/${id}/mail`, mine);
  const [saved, setSaved] = useState(null);
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const m = saved ?? first.data;
  if (first.error) return <ErrorLine error={first.error} />;
  if (!m) return null;

  async function run(path, options, done) {
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      const r = await api(path, options);
      if (r.configured !== undefined) setSaved((s) => ({ ...(s ?? m), ...r }));
      setMsg(done);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card email">
      <h2>Summary emails</h2>
      {!m.configured && <p className="muted">Email isn't set up on this hub yet, so nothing is sent.</p>}
      {!m.has_address && <p className="muted">There is no email address yet. An admin can add one with Edit.</p>}
      {KINDS.map(([k, label]) => (
        <label className="check" key={k}>
          <input
            type="checkbox" checked={m[k]} disabled={busy || (!m[k] && (!mine || !m.has_address))}
            onChange={(e) => run(`/profiles/${id}/mail`, { method: 'PATCH', body: { [k]: e.target.checked }, ...(mine && { token: mine }) }, 'Saved.')}
          /> {label}
        </label>
      ))}
      {mine
        ? <p className="muted">Emails have workout totals and records, but no heart rate, weight or age.</p>
        : <p className="muted">Only the person can turn these on, from their private link. Anyone with the link can change their emails.</p>}
      {admin.unlocked && m.link_path && (
        <>
          <label className="field"><span>Private link</span><input readOnly value={window.location.origin + m.link_path} onFocus={(e) => e.target.select()} /></label>
          <div className="buttons">
            <button disabled={busy} onClick={() => run(`/profiles/${id}/link/reset`, { method: 'POST' }, 'New link made. The old one no longer works.')}>Reset link</button>
            {m.configured && (m.weekly || m.monthly) && (
              <button disabled={busy} onClick={() => run(`/profiles/${id}/mail/test`, { method: 'POST' }, 'Test email sent.')}>Send a test</button>
            )}
          </div>
        </>
      )}
      <ErrorLine error={error} />
      <p className="ok" role="status">{msg}</p>
    </section>
  );
}
