import { useState } from 'react';
import { api } from '../api.js';
import { useAdmin, go } from '../App.jsx';
import { useLoad, Loading } from '../components/ui.jsx';
import ProfileForm from '../components/ProfileForm.jsx';
import { ago, minutes, weight } from '../format.js';

export default function Home() {
  const admin = useAdmin();
  const profiles = useLoad(admin.unlocked ? '/profiles?include=pending' : '/profiles');
  const summary = useLoad('/summary');
  const [adding, setAdding] = useState(false);

  const byId = Object.fromEntries((summary.data?.people ?? []).map((s) => [s.profile_id, s]));

  return (
    <>
      <div className="title-row">
        <h1>People</h1>
        {admin.unlocked && <button className="primary" onClick={() => setAdding(true)}>Add a person</button>}
      </div>
      <Loading state={profiles}>
        {({ profiles: list }) => (
          <>
            {!list.length && <p className="muted">No one yet. {admin.unlocked ? 'Add the first person.' : 'Unlock admin mode to add people.'}</p>}
            <div className="cards">
              {list.map((p) => {
                const s = byId[p.id];
                const zh = p.names?.zh;
                return (
                  <a key={p.id} className={`card person${p.status === 'pending' ? ' pending' : ''}`} href={`#/people/${p.id}`}>
                    {/* Last character of a Chinese name: siblings often share the ones before it. */}
                    <div className="avatar">{zh ? [...zh].at(-1) : p.name.slice(0, 1).toUpperCase()}</div>
                    <h3>{p.name}{zh && zh !== p.name && <> <span lang="zh">{zh}</span></>}</h3>
                    <p className="muted">{[p.age && `${p.age}`, p.weight && weight(p.weight, p.weight_unit)].filter(Boolean).join(' · ') || ' '}</p>
                    {p.status === 'pending'
                      ? <p className="tag amber">Sent from {p.source_device ?? 'a device'}, waiting for approval</p>
                      : (
                        <dl>
                          <div><dt>This week</dt><dd>{minutes(s?.seconds_7d)}</dd></div>
                          <div><dt>30 days</dt><dd>{s?.workouts_30d ?? 0} workouts</dd></div>
                          <div><dt>Last</dt><dd>{ago(s?.last_at)}</dd></div>
                        </dl>
                      )}
                  </a>
                );
              })}
            </div>
          </>
        )}
      </Loading>
      {summary.data?.unassigned > 0 && (
        <p className="notice">
          {summary.data.unassigned} workout{summary.data.unassigned === 1 ? '' : 's'} came in for a person the hub doesn't know.{' '}
          <a href="#/unassigned">See them</a>
        </p>
      )}
      {adding && (
        <ProfileForm
          onClose={() => setAdding(false)}
          onSaved={(p) => {
            setAdding(false);
            go(`people/${p.id}`);
          }}
        />
      )}
    </>
  );
}

export async function approveProfile(id) {
  return api(`/profiles/${id}/approve`, { method: 'POST' });
}
