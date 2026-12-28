import { useEffect, useState, useCallback, createContext, useContext } from 'react';
import { api, adminToken, me } from './api.js';
import { Modal, Field, ErrorLine } from './components/ui.jsx';
import Home from './pages/Home.jsx';
import Person from './pages/Person.jsx';
import Workout from './pages/Workout.jsx';
import Exercises from './pages/Exercises.jsx';
import Bin from './pages/Bin.jsx';
import Unassigned from './pages/Unassigned.jsx';
import Admin from './pages/Admin.jsx';

// Admin mode: reading needs nothing; adding, editing and deleting needs the admin password.
const AdminContext = createContext(null);
export const useAdmin = () => useContext(AdminContext);

function useRoute() {
  const read = () => window.location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => {
      setRoute(read());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export const go = (path) => {
  window.location.hash = `#/${path}`;
};

export default function App() {
  const route = useRoute();
  const [status, setStatus] = useState(null);
  const [unlocking, setUnlocking] = useState(false);

  const refresh = useCallback(() => api('/admin/status').then(setStatus).catch(() => setStatus({ configured: false, unlocked: false })), []);
  useEffect(() => {
    refresh();
  }, [refresh]);

  const admin = {
    unlocked: Boolean(status?.unlocked),
    configured: Boolean(status?.configured),
    source: status?.source,
    unlock: () => setUnlocking(true),
    lock: () => {
      adminToken.set(null);
      refresh();
    },
    signedIn: (token) => {
      adminToken.set(token);
      setUnlocking(false);
      refresh();
    },
    refresh,
  };

  let page;
  const [section, id, tab] = route;
  if (section === 'people' && id) page = <Person id={id} tab={tab} />;
  else if (section === 'me' && id) page = <MyLink key={id} token={id} />;
  else if (section === 'workouts' && id) page = <Workout id={id} />;
  else if (section === 'exercises') page = <Exercises />;
  else if (section === 'bin') page = <Bin />;
  else if (section === 'unassigned') page = <Unassigned />;
  else if (section === 'admin') page = <Admin />;
  else page = <Home />;

  return (
    <AdminContext.Provider value={admin}>
      <header className="top">
        <a className="brand" href="#/">
          <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M3 17h6l3-7 5 14 4-10 2 3h6" /></svg>
          Pulse Hub
        </a>
        <nav>
          <a href="#/" className={!section || section === 'people' ? 'on' : ''}>People</a>
          <a href="#/exercises" className={section === 'exercises' ? 'on' : ''}>Exercises</a>
          <a href="#/bin" className={section === 'bin' ? 'on' : ''}>Recycle bin</a>
          {admin.unlocked && <a href="#/admin" className={section === 'admin' ? 'on' : ''}>Admin</a>}
        </nav>
        {status && (admin.unlocked
          ? <button className="lock open" onClick={admin.lock} title="Leave admin mode">Admin on · Lock</button>
          : <button className="lock" onClick={admin.unlock}>{admin.configured ? 'Unlock admin' : 'Set admin password'}</button>)}
      </header>
      <main>{page}</main>
      {unlocking && <UnlockDialog configured={admin.configured} onDone={admin.signedIn} onClose={() => setUnlocking(false)} />}
    </AdminContext.Provider>
  );
}

/** A person's private link: remembers them for this tab, then swaps the link for their page in the address bar. */
function MyLink({ token }) {
  const [error, setError] = useState(null);
  useEffect(() => {
    api('/me', { token })
      .then(({ id }) => {
        me.set({ id, token });
        window.location.replace(`#/people/${id}`);
      })
      .catch((e) => {
        me.set(null);
        setError(e.message);
      });
  }, [token]);
  return error ? <p className="error" role="alert">{error}</p> : <p className="muted">Loading…</p>;
}

function UnlockDialog({ configured, onDone, onClose }) {
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    if (!configured && password !== again) return setError('The two passwords are not the same.');
    setBusy(true);
    setError(null);
    try {
      const r = await api(configured ? '/admin/login' : '/admin/setup', { method: 'POST', body: { password } });
      onDone(r.token);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={configured ? 'Unlock admin mode' : 'Set the admin password'} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="muted">
          {configured
            ? 'Adding, editing and deleting needs the admin password. Viewing never does.'
            : 'No admin password is set yet. Choose one (at least 8 characters). Anyone can still view everything; changes will need this password.'}
        </p>
        <Field label="Password">
          <input type="password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={configured ? 'current-password' : 'new-password'} />
        </Field>
        {!configured && (
          <Field label="Same password again">
            <input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" />
          </Field>
        )}
        <ErrorLine error={error} />
        <div className="actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy || !password}>{configured ? 'Unlock' : 'Set password'}</button>
        </div>
      </form>
    </Modal>
  );
}
