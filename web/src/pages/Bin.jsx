import { useState } from 'react';
import { api } from '../api.js';
import { useAdmin } from '../App.jsx';
import { useLoad, Loading, Confirm, ErrorLine } from '../components/ui.jsx';
import { day, dateTime, titleCase } from '../format.js';

export default function Bin() {
  const admin = useAdmin();
  const bin = useLoad('/bin');
  const [purging, setPurging] = useState(null);
  const [error, setError] = useState(null);

  const restore = (i) => api(`/bin/${i.type}/${encodeURIComponent(i.id)}/restore`, { method: 'POST' }).then(bin.reload).catch(setError);

  return (
    <>
      <h1>Recycle bin</h1>
      <Loading state={bin}>
        {({ days, items }) => (
          <>
            <p className="muted">Deleted people, exercises and workouts stay here for {days} days and can be restored. After that they are removed for good. A person's workouts are kept with them.</p>
            <ErrorLine error={error} />
            {!items.length ? <p className="muted">The recycle bin is empty.</p> : (
              <table className="list">
                <thead><tr><th>What</th><th>Deleted</th><th>Removed for good on</th>{admin.unlocked && <th />}</tr></thead>
                <tbody>
                  {items.map((i) => (
                    <tr key={`${i.type}-${i.id}`}>
                      <td>
                        <span className="tag">{titleCase(i.type)}</span> {i.label}
                        {i.type === 'workout' && i.detail && <span className="muted"> · {dateTime(i.detail)}</span>}
                      </td>
                      <td>{day(i.deleted_at)}</td>
                      <td>{day(i.purge_at)}</td>
                      {admin.unlocked && (
                        <td className="row-buttons">
                          <button onClick={() => restore(i)}>Restore</button>
                          <button className="danger" onClick={() => setPurging(i)}>Delete now</button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {!admin.unlocked && items.length > 0 && <p className="muted">Unlock admin mode to restore.</p>}
          </>
        )}
      </Loading>
      {purging && (
        <Confirm
          title="Delete for good?"
          message={`"${purging.label}"${purging.type === 'profile' ? ' and all of their workouts' : ''} will be removed now and can't be brought back.`}
          confirmLabel="Delete for good"
          onConfirm={() => api(`/bin/${purging.type}/${encodeURIComponent(purging.id)}`, { method: 'DELETE' }).then(bin.reload)}
          onClose={() => setPurging(null)}
        />
      )}
    </>
  );
}
