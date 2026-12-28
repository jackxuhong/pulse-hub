import { useState } from 'react';
import { api } from '../api.js';
import { useAdmin } from '../App.jsx';
import { useLoad, Loading, Field, ErrorLine } from '../components/ui.jsx';

export default function Admin() {
  const admin = useAdmin();
  if (!admin.unlocked) return <p className="muted">Unlock admin mode to see this page.</p>;
  return (
    <>
      <h1>Admin</h1>
      <div className="groups">
        <ImportCard />
        <EmailStatus />
        <PasswordCard />
      </div>
    </>
  );
}

function ImportCard() {
  const formats = useLoad('/import/formats');
  const people = useLoad('/profiles');
  const [f, setF] = useState({ format: '', profile_id: '' });
  const [file, setFile] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function run(dryRun) {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const content = await file.text();
      const r = await api('/import', { method: 'POST', body: { ...f, format: f.format || null, profile_id: f.profile_id || null, filename: file.name, content, dry_run: dryRun } });
      setResult({ ...r, dryRun });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h3>Import old workouts</h3>
      <p className="muted">Brings in records exported from another app. Records the hub already has are skipped, so the same file can be imported twice safely. Check first to see what would happen.</p>
      <Field label="File"><input type="file" onChange={(e) => setFile(e.target.files[0] ?? null)} /></Field>
      <Field label="Format">
        <select value={f.format} onChange={(e) => setF({ ...f, format: e.target.value })}>
          <option value="">Work it out from the file</option>
          {(formats.data?.formats ?? []).map((x) => <option key={x.name} value={x.name}>{x.label}</option>)}
        </select>
      </Field>
      <Field label="Person" hint="Every workout in the file is filed under this person.">
        <select value={f.profile_id} onChange={(e) => setF({ ...f, profile_id: e.target.value })}>
          <option value="">As named in the file</option>
          {(people.data?.profiles ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </Field>
      <ErrorLine error={error} />
      {result && (
        <div className="notice">
          <p>{result.total} records: {result.added} {result.dryRun ? 'would be added' : 'added'}, {result.existing} already on the hub, {result.failed.length} with problems.</p>
          {result.failed.slice(0, 10).map((x) => <p key={x.index} className="error">Record {x.index + 1}: {x.error} {x.details ? x.details.map((d) => `${d.path} ${d.message}`).join('; ') : ''}</p>)}
        </div>
      )}
      <div className="actions">
        <button disabled={!file || busy} onClick={() => run(true)}>Check the file</button>
        <button className="primary" disabled={!file || busy} onClick={() => run(false)}>Import</button>
      </div>
    </section>
  );
}

function EmailStatus() {
  const mail = useLoad('/mail/status');
  return (
    <section className="card">
      <h3>Summary emails</h3>
      <Loading state={mail}>
        {(m) => (
          <>
            <p className="muted">
              {m.configured ? "Email is set up. People turn their own emails on from their private link, which you can copy on their page."
                : "Email isn't set up. Add PULSE_RESEND_KEY and the settings beside it, then start the hub again."}
            </p>
            {m.log.map((x) => (
              <p key={`${x.profile_id}${x.kind}${x.period}`} className={x.status === 'failed' ? 'error' : ''}>
                {x.name}, {x.kind} from {x.period}: {x.status === 'sending' ? 'started, not known whether it was sent' : x.status}{x.error && `. ${x.error}`}
              </p>
            ))}
          </>
        )}
      </Loading>
    </section>
  );
}

function PasswordCard() {
  const admin = useAdmin();
  const [f, setF] = useState({ current: '', password: '', again: '' });
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  if (admin.source === 'env') {
    return (
      <section className="card">
        <h3>Admin password</h3>
        <p className="muted">The admin password is set by the hub's PULSE_ADMIN_PASSWORD setting. Change it there and restart the hub.</p>
      </section>
    );
  }
  async function save(e) {
    e.preventDefault();
    setError(null);
    setMsg(null);
    if (f.password !== f.again) return setError('The two new passwords are not the same.');
    try {
      const r = await api('/admin/password', { method: 'POST', body: { current: f.current, password: f.password } });
      admin.signedIn(r.token);
      setF({ current: '', password: '', again: '' });
      setMsg('Password changed. Other browsers in admin mode have been locked.');
    } catch (err) {
      setError(err);
    }
  }
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <section className="card">
      <h3>Change the admin password</h3>
      <form onSubmit={save}>
        <Field label="Current password"><input type="password" value={f.current} onChange={set('current')} autoComplete="current-password" /></Field>
        <Field label="New password"><input type="password" value={f.password} onChange={set('password')} autoComplete="new-password" /></Field>
        <Field label="New password again"><input type="password" value={f.again} onChange={set('again')} autoComplete="new-password" /></Field>
        <ErrorLine error={error} />
        {msg && <p className="ok">{msg}</p>}
        <div className="actions"><button className="primary" disabled={!f.current || !f.password}>Change password</button></div>
      </form>
    </section>
  );
}
