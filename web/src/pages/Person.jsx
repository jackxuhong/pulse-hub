import { useState } from 'react';
import { api, me } from '../api.js';
import { useAdmin, go } from '../App.jsx';
import { useLoad, Loading, Confirm } from '../components/ui.jsx';
import ProfileForm from '../components/ProfileForm.jsx';
import EmailCard from '../components/EmailCard.jsx';
import WorkoutList from '../components/WorkoutList.jsx';
import Progress from '../components/Progress.jsx';
import { weight } from '../format.js';

export default function Person({ id, tab }) {
  const admin = useAdmin();
  const profile = useLoad(`/profiles/${id}`);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);

  return (
    <Loading state={profile}>
      {(p) => {
        return (
          <>
            <a className="back" href="#/">← People</a>
            <div className="title-row">
              <div>
                <h1>{p.name}{p.status === 'pending' && <span className="tag amber">Waiting for approval</span>}</h1>
                <p className="muted">
                  {[p.age && `${p.age} years`, p.weight && weight(p.weight, p.weight_unit), p.max_hr && `max HR ${p.max_hr}`,
                    p.units === 'imperial' ? 'imperial units' : 'metric units', admin.unlocked && p.email].filter(Boolean).join(' · ')}
                </p>
              </div>
              {admin.unlocked && (
                <div className="buttons">
                  {p.status === 'pending' && (
                    <button className="primary" onClick={() => api(`/profiles/${p.id}/approve`, { method: 'POST' }).then(profile.reload)}>Approve</button>
                  )}
                  <button onClick={() => setEditing(true)}>Edit</button>
                  <button className="danger" onClick={() => setDeleting(true)}>Delete</button>
                </div>
              )}
            </div>
            <nav className="tabs" aria-label={`${p.name}'s page`}>
              <a href={`#/people/${id}`} className={tab ? '' : 'on'} aria-current={tab ? undefined : 'page'}>Progress</a>
              <a href={`#/people/${id}/workouts`} className={tab ? 'on' : ''} aria-current={tab ? 'page' : undefined}>Workouts</a>
            </nav>
            {tab === 'workouts' ? <Workouts id={id} /> : <Progress key={id} id={id} units={p.units} />}
            {p.status === 'active' && (admin.unlocked || me.get()?.id === id) && <EmailCard key={`${p.email}${admin.unlocked}`} id={id} />}
            {editing && <ProfileForm profile={p} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); profile.reload(); }} />}
            {deleting && (
              <Confirm
                title={`Delete ${p.name}?`}
                message={`${p.name} and all of their workouts go to the recycle bin. You can restore them from there for 30 days; after that they're gone for good.`}
                confirmLabel="Move to recycle bin"
                onConfirm={() => api(`/profiles/${p.id}`, { method: 'DELETE' }).then(() => go(''))}
                onClose={() => setDeleting(false)}
              />
            )}
          </>
        );
      }}
    </Loading>
  );
}

function Workouts({ id }) {
  const [kind, setKind] = useState('');
  const [sim, setSim] = useState(false);
  const workouts = useLoad(`/workouts?profile=${id}&limit=500${kind ? `&kind=${kind}` : ''}${sim ? '&simulated=include' : ''}`);
  return (
    <>
      <div className="title-row">
        <h2>Workouts</h2>
        <div className="buttons">
          <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Kind of workout">
            <option value="">All kinds</option>
            <option value="cardio">Cardio</option>
            <option value="strength">Strength</option>
            <option value="other">Other</option>
          </select>
          <label className="check"><input type="checkbox" checked={sim} onChange={(e) => setSim(e.target.checked)} /> Simulator runs</label>
        </div>
      </div>
      <Loading state={workouts}>
        {({ workouts: list }) => (
          <>
            <WorkoutList workouts={list} />
            {list.length === 500 && <p className="muted">These are the latest 500. Older ones are in the calendar under Progress.</p>}
          </>
        )}
      </Loading>
    </>
  );
}
