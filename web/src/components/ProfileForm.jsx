import { useState } from 'react';
import { api } from '../api.js';
import { Modal, Field, ErrorLine } from './ui.jsx';

/** Add or edit a person. Weight is entered in kg or lb and shown back the same way. */
export default function ProfileForm({ profile, onSaved, onClose }) {
  const [f, setF] = useState({
    name: profile?.name ?? '',
    name_en: profile?.names?.en ?? '',
    name_zh: profile?.names?.zh ?? '',
    email: profile?.email ?? '',
    birth_year: profile?.birth_year ?? '',
    sex: profile?.sex ?? '',
    weight: profile?.weight ?? '',
    weight_unit: profile?.weight_unit ?? 'kg',
    height_cm: profile?.height_cm ?? '',
    max_hr: profile?.max_hr ?? '',
    units: profile?.units ?? 'metric',
  });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { name_en, name_zh, ...rest } = f;
    const body = {
      ...rest,
      names: { en: name_en, zh: name_zh },
      birth_year: f.birth_year === '' ? null : Number(f.birth_year),
      weight: f.weight === '' ? null : Number(f.weight),
      height_cm: f.height_cm === '' ? null : Number(f.height_cm),
      max_hr: f.max_hr === '' ? null : Number(f.max_hr),
      sex: f.sex || null,
      email: f.email || null,
    };
    try {
      const saved = profile
        ? await api(`/profiles/${profile.id}`, { method: 'PATCH', body })
        : await api('/profiles', { method: 'POST', body });
      onSaved(saved);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal title={profile ? `Edit ${profile.name}` : 'Add a person'} onClose={onClose}>
      <form onSubmit={save} className="grid2">
        <Field label="Name"><input value={f.name} onChange={set('name')} autoFocus required maxLength={80} /></Field>
        <Field label="English name" hint="Shown by apps set to English. Empty uses Name."><input value={f.name_en} onChange={set('name_en')} maxLength={80} /></Field>
        <Field label="Chinese name" hint="Shown by apps set to Chinese. Empty uses Name."><input value={f.name_zh} onChange={set('name_zh')} maxLength={80} lang="zh" /></Field>
        <Field label="Birth year" hint="Devices get the age from this."><input type="number" value={f.birth_year} onChange={set('birth_year')} min="1900" max={new Date().getFullYear()} /></Field>
        <Field label="Weight">
          <div className="joined">
            <input type="number" step="0.1" value={f.weight} onChange={set('weight')} />
            <select value={f.weight_unit} onChange={set('weight_unit')}><option value="kg">kg</option><option value="lb">lb</option></select>
          </div>
        </Field>
        <Field label="Sex" hint="Used for calorie estimates.">
          <select value={f.sex} onChange={set('sex')}><option value="">Not set</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option></select>
        </Field>
        <Field label="Max heart rate" hint="Leave empty to estimate from age."><input type="number" value={f.max_hr} onChange={set('max_hr')} min="100" max="230" /></Field>
        <Field label="Height (cm)"><input type="number" step="0.5" value={f.height_cm} onChange={set('height_cm')} /></Field>
        <Field label="Units" hint="How distance and speed are shown.">
          <select value={f.units} onChange={set('units')}><option value="metric">Metric (km, kg)</option><option value="imperial">Imperial (mi, lb)</option></select>
        </Field>
        <Field label="Email" hint="Kept on the hub only."><input type="email" value={f.email} onChange={set('email')} /></Field>
        <div className="span2"><ErrorLine error={error} /></div>
        <div className="actions span2">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy}>Save</button>
        </div>
      </form>
    </Modal>
  );
}
