import { useState } from 'react';
import { api } from '../api.js';
import { useAdmin } from '../App.jsx';
import { useLoad, Loading, Confirm, Modal, Field, ErrorLine } from '../components/ui.jsx';
import { titleCase } from '../format.js';

export default function Exercises() {
  const admin = useAdmin();
  const ex = useLoad(admin.unlocked ? '/exercises?include=pending' : '/exercises');
  const [editing, setEditing] = useState(null); // {} for new
  const [deleting, setDeleting] = useState(null);

  return (
    <>
      <div className="title-row">
        <h1>Exercises</h1>
        {admin.unlocked && <button className="primary" onClick={() => setEditing({})}>Add an exercise</button>}
      </div>
      <p className="muted">The devices download this list. An exercise added on a device and sent to the hub waits here until it's approved.</p>
      <Loading state={ex}>
        {({ body_parts: parts, exercises }) => (
          <div className="groups">
            {parts.filter((bp) => exercises.some((e) => e.body_part === bp)).map((bp) => (
              <section key={bp} className="card">
                <h3>{titleCase(bp)}</h3>
                <ul className="plain">
                  {exercises.filter((e) => e.body_part === bp).map((e) => (
                    <li key={e.id}>
                      <span>
                        {e.name}
                        {e.default_unit && <span className="muted"> · {e.default_unit}</span>}
                        {e.status === 'pending' && <span className="tag amber">New from a device</span>}
                      </span>
                      {admin.unlocked && (
                        <span className="row-buttons">
                          {e.status === 'pending' && <button onClick={() => api(`/exercises/${e.id}/approve`, { method: 'POST' }).then(ex.reload)}>Approve</button>}
                          <button onClick={() => setEditing(e)}>Edit</button>
                          <button className="danger" onClick={() => setDeleting(e)}>Delete</button>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </Loading>
      {editing && <ExerciseForm exercise={editing.id ? editing : null} parts={ex.data?.body_parts ?? []} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); ex.reload(); }} />}
      {deleting && (
        <Confirm
          title={`Delete ${deleting.name}?`}
          message="It goes to the recycle bin for 30 days. Workouts that used it keep the exercise's name."
          confirmLabel="Move to recycle bin"
          onConfirm={() => api(`/exercises/${deleting.id}`, { method: 'DELETE' }).then(ex.reload)}
          onClose={() => setDeleting(null)}
        />
      )}
    </>
  );
}

function ExerciseForm({ exercise, parts, onClose, onSaved }) {
  const [f, setF] = useState({
    name: exercise?.name ?? '', body_part: exercise?.body_part ?? 'chest', kind: exercise?.kind ?? 'strength',
    default_unit: exercise?.default_unit ?? '', notes: exercise?.notes ?? '',
  });
  const [error, setError] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function save(e) {
    e.preventDefault();
    try {
      const body = { ...f, default_unit: f.default_unit || null, notes: f.notes || null };
      await (exercise ? api(`/exercises/${exercise.id}`, { method: 'PATCH', body }) : api('/exercises', { method: 'POST', body }));
      onSaved();
    } catch (err) {
      setError(err);
    }
  }
  return (
    <Modal title={exercise ? `Edit ${exercise.name}` : 'Add an exercise'} onClose={onClose}>
      <form onSubmit={save}>
        <Field label="Name"><input value={f.name} onChange={set('name')} required autoFocus maxLength={80} /></Field>
        <Field label="Body part">
          <input list="body-parts" value={f.body_part} onChange={set('body_part')} required />
          <datalist id="body-parts">{parts.map((p) => <option key={p} value={p} />)}</datalist>
        </Field>
        <Field label="Kind">
          <select value={f.kind} onChange={set('kind')}><option value="strength">Strength</option><option value="cardio">Cardio</option><option value="other">Other</option></select>
        </Field>
        <Field label="Usual weight unit" hint="For example lb for dumbbells sold in pounds.">
          <select value={f.default_unit} onChange={set('default_unit')}><option value="">None (body weight)</option><option value="kg">kg</option><option value="lb">lb</option></select>
        </Field>
        <Field label="Notes"><textarea value={f.notes} onChange={set('notes')} rows={2} /></Field>
        <ErrorLine error={error} />
        <div className="actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary">Save</button>
        </div>
      </form>
    </Modal>
  );
}
