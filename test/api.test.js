import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { freshHub, runRecord, strengthRecord } from './helpers.js';
import { purgeExpired } from '../server/bin.js';

let hub;
let token;
const auth = () => ({ Authorization: `Bearer ${token}` });

before(async () => {
  hub = await freshHub();
});
after(async () => {
  await hub.pool.end();
});

test('health and an empty hub', async () => {
  const h = await request(hub.app).get('/api/v1/health').expect(200);
  assert.equal(h.body.ok, true);
  const p = await request(hub.app).get('/api/v1/profiles').expect(200);
  assert.deepEqual(p.body.profiles, []);
  const s = await request(hub.app).get('/api/v1/admin/status').expect(200);
  assert.deepEqual(s.body, { configured: false, source: null, unlocked: false });
});

test('first-run setup sets the admin password once', async () => {
  await request(hub.app).post('/api/v1/admin/setup').send({ password: 'short' }).expect(400);
  const r = await request(hub.app).post('/api/v1/admin/setup').send({ password: 'a long test password' }).expect(201);
  token = r.body.token;
  await request(hub.app).post('/api/v1/admin/setup').send({ password: 'another password' }).expect(409);
  const s = await request(hub.app).get('/api/v1/admin/status').set(auth()).expect(200);
  assert.deepEqual(s.body, { configured: true, source: 'hub', unlocked: true });
  await request(hub.app).post('/api/v1/admin/login').send({ password: 'wrong password' }).expect(401);
  const ok = await request(hub.app).post('/api/v1/admin/login').send({ password: 'a long test password' }).expect(200);
  assert.ok(ok.body.token);
});

test('changing profiles needs the admin password; reading does not', async () => {
  await request(hub.app).post('/api/v1/profiles').send({ name: 'Test Runner' }).expect(401);
  await request(hub.app).post('/api/v1/profiles').set({ Authorization: 'Bearer forged.token' }).send({ name: 'X' }).expect(401);
  const created = await request(hub.app).post('/api/v1/profiles').set(auth())
    .send({ name: 'Test Runner', email: 'runner@example.com', birth_year: 1990, weight: 150, weight_unit: 'lb', sex: 'other', max_hr: 185 })
    .expect(201);
  assert.equal(created.body.id, '1');
  assert.equal(created.body.weight, 150, 'shown back in the unit it was entered in');
  assert.equal(created.body.weight_unit, 'lb');
  assert.equal(created.body.weight_kg, 68.04);
  assert.equal(created.body.email, 'runner@example.com');

  const pub = await request(hub.app).get('/api/v1/profiles').expect(200);
  assert.equal(pub.body.profiles.length, 1);
  const p = pub.body.profiles[0];
  assert.equal(p.email, undefined, 'email stays on the hub');
  assert.equal(p.age, new Date().getUTCFullYear() - 1990);
  assert.equal(p.max_hr, 185);
  assert.ok(pub.body.server_time_ms);

  await request(hub.app).patch('/api/v1/profiles/1').send({ max_hr: 180 }).expect(401);
  const ed = await request(hub.app).patch('/api/v1/profiles/1').set(auth()).send({ max_hr: 180, settings: { treadmill: { warmup_s: 300 } } }).expect(200);
  assert.equal(ed.body.max_hr, 180);
  assert.deepEqual(ed.body.settings, { treadmill: { warmup_s: 300 } });
  await request(hub.app).patch('/api/v1/profiles/1').set(auth()).send({ weight: 5 }).expect(400);
});

test('profile names in English and Chinese', async () => {
  const patch = (names) => request(hub.app).patch('/api/v1/profiles/1').set(auth()).send({ names });
  const ed = await patch({ en: '  ', zh: ' 测试跑者 ' }).expect(200);
  assert.deepEqual(ed.body.names, { zh: '测试跑者' }, 'trimmed, empty language dropped');
  assert.equal(ed.body.name, 'Test Runner');
  const pub = await request(hub.app).get('/api/v1/profiles').expect(200);
  assert.deepEqual(pub.body.profiles[0].names, { zh: '测试跑者' });
  await patch({ fr: 'x' }).expect(400);
  await patch({ zh: 'x'.repeat(81) }).expect(400);
  await patch('x').expect(400);
});

test('a device can promote a person; they wait for approval', async () => {
  const pr = await request(hub.app).post('/api/v1/profiles/promote')
    .send({ device: 'treadmill', ref: 'local-7', name: 'Test Guest', age: 30 }).expect(201);
  assert.equal(pr.body.status, 'pending');
  const again = await request(hub.app).post('/api/v1/profiles/promote')
    .send({ device: 'treadmill', ref: 'local-7', name: 'Test Guest', age: 30 }).expect(200);
  assert.equal(again.body.id, pr.body.id, 'retries return the same profile');
  let list = await request(hub.app).get('/api/v1/profiles').expect(200);
  assert.equal(list.body.profiles.length, 1, 'pending people are not handed to devices');
  list = await request(hub.app).get('/api/v1/profiles?include=pending').set(auth()).expect(200);
  assert.equal(list.body.profiles.length, 2);
  await request(hub.app).post(`/api/v1/profiles/${pr.body.id}/approve`).expect(401);
  await request(hub.app).post(`/api/v1/profiles/${pr.body.id}/approve`).set(auth()).expect(200);
  list = await request(hub.app).get('/api/v1/profiles').expect(200);
  assert.deepEqual(list.body.profiles.map((p) => p.name), ['Test Runner', 'Test Guest'], 'oldest first');
});

test('exercise library: grouped by body part, admin edits, device promotes', async () => {
  const ex = await request(hub.app).get('/api/v1/exercises').expect(200);
  assert.ok(ex.body.body_parts.includes('chest'));
  assert.ok(ex.body.exercises.some((e) => e.name === 'Bench press' && e.body_part === 'chest'));
  await request(hub.app).post('/api/v1/exercises').send({ name: 'Sled push', body_part: 'legs' }).expect(401);
  const made = await request(hub.app).post('/api/v1/exercises').set(auth()).send({ name: 'Sled push', body_part: 'Legs', default_unit: 'lb' }).expect(201);
  assert.equal(made.body.body_part, 'legs');
  await request(hub.app).post('/api/v1/exercises').set(auth()).send({ name: 'sled push', body_part: 'legs' }).expect(409);
  const pr = await request(hub.app).post('/api/v1/exercises/promote').send({ device: 'gym-tablet', ref: 'ex-1', name: 'Band pull-apart', body_part: 'shoulders' }).expect(201);
  assert.equal(pr.body.status, 'pending');
  const same = await request(hub.app).post('/api/v1/exercises/promote').send({ device: 'other', ref: 'x', name: 'Bench Press', body_part: 'chest' }).expect(200);
  assert.equal(same.body.status, 'active', 'an existing exercise of the same name is reused');
});

test('devices upload workouts with no password; repeats are harmless', async () => {
  const rec = runRecord();
  const r = await request(hub.app).post('/api/v1/workouts').send(rec).expect(201);
  assert.equal(r.body.status, 'created');
  await request(hub.app).post('/api/v1/workouts').send(rec).expect(409);
  await request(hub.app).post('/api/v1/workouts').send({ ...rec, id: 'bad id' }).expect(422);
  await request(hub.app).post('/api/v1/workouts').set('Content-Type', 'application/json').send('{not json').expect(400);

  const w = await request(hub.app).get(`/api/v1/workouts/${rec.id}`).expect(200);
  assert.equal(w.body.profile_name, 'Test Runner');
  assert.equal(w.body.kind, 'cardio');
  assert.deepEqual(w.body.samples.fields, ['t_ms', 'phase', 'hr', 'speed_kmh', 'incline_pct', 'distance_m']);
  assert.equal(w.body.samples.rows.length, 3);
  const raw = await request(hub.app).get(`/api/v1/workouts/${rec.id}/raw`).expect(200);
  assert.deepEqual(raw.body, rec, 'the record is kept exactly as sent');
});

test('strength workouts store sets and match the exercise library', async () => {
  await request(hub.app).post('/api/v1/workouts').send(strengthRecord()).expect(201);
  const w = await request(hub.app).get('/api/v1/workouts/timer-strength-1764600000000').expect(200);
  assert.equal(w.body.kind, 'strength');
  assert.equal(w.body.sets.length, 3);
  const curl = w.body.sets[0];
  assert.equal(curl.weight_value, 25);
  assert.equal(curl.weight_unit, 'lb');
  assert.ok(curl.exercise_id, 'matched to the library by name');
  assert.equal(w.body.sets[2].exercise_id, null, 'an unknown exercise keeps its name');
});

test('unknown people and simulator runs are kept but set apart', async () => {
  await request(hub.app).post('/api/v1/workouts').send(runRecord({ id: 'run-unknown', person: { id: '999', name: 'Someone' } })).expect(201);
  await request(hub.app).post('/api/v1/workouts').send(runRecord({ id: 'run-sim', simulated: true })).expect(201);
  const list = await request(hub.app).get('/api/v1/workouts').expect(200);
  const ids = list.body.workouts.map((w) => w.id);
  assert.ok(ids.includes('run-unknown'));
  assert.ok(!ids.includes('run-sim'), 'simulator runs stay out of history');
  const withSim = await request(hub.app).get('/api/v1/workouts?simulated=include').expect(200);
  assert.ok(withSim.body.workouts.some((w) => w.id === 'run-sim'));
  const none = await request(hub.app).get('/api/v1/workouts?profile=none').expect(200);
  assert.deepEqual(none.body.workouts.map((w) => w.id), ['run-unknown']);
  const sum = await request(hub.app).get('/api/v1/summary').expect(200);
  assert.equal(sum.body.unassigned, 1);
});

test('editing and deleting workouts needs the admin password, and deletes go to the bin', async () => {
  await request(hub.app).patch('/api/v1/workouts/run-unknown').send({ profile_id: 1 }).expect(401);
  const ed = await request(hub.app).patch('/api/v1/workouts/run-unknown').set(auth()).send({ profile_id: 1, notes: 'Felt good' }).expect(200);
  assert.equal(ed.body.profile_name, 'Test Runner');
  assert.equal(ed.body.notes, 'Felt good');
  const sets = await request(hub.app).patch('/api/v1/workouts/timer-strength-1764600000000').set(auth())
    .send({ sets: [{ exercise_name: 'Dumbbell curl', reps: 10, weight_value: 30, weight_unit: 'lb' }] }).expect(200);
  assert.equal(sets.body.sets.length, 1);
  assert.equal(sets.body.sets[0].weight_value, 30);

  await request(hub.app).delete('/api/v1/workouts/run-unknown').expect(401);
  await request(hub.app).delete('/api/v1/workouts/run-unknown').set(auth()).expect(200);
  await request(hub.app).get('/api/v1/workouts/run-unknown').expect(404);
  const bin = await request(hub.app).get('/api/v1/bin').expect(200);
  assert.equal(bin.body.days, 30);
  assert.ok(bin.body.items.some((i) => i.type === 'workout' && i.id === 'run-unknown'));
  await request(hub.app).post('/api/v1/bin/workout/run-unknown/restore').expect(401);
  await request(hub.app).post('/api/v1/bin/workout/run-unknown/restore').set(auth()).expect(200);
  await request(hub.app).get('/api/v1/workouts/run-unknown').expect(200);
});

test('deleting a person takes their workouts to the bin, and restoring brings them back', async () => {
  const before = (await request(hub.app).get('/api/v1/workouts?profile=1&simulated=include')).body.workouts.length;
  assert.ok(before >= 3);
  const d = await request(hub.app).delete('/api/v1/profiles/1').set(auth()).expect(200);
  assert.equal(d.body.workouts_moved, before);
  assert.equal((await request(hub.app).get('/api/v1/workouts?profile=1&simulated=include')).body.workouts.length, 0);
  // A device that still has the person cached can upload; it goes straight to the bin with them.
  await request(hub.app).post('/api/v1/workouts').send(runRecord({ id: 'run-late' })).expect(201);
  const bin = (await request(hub.app).get('/api/v1/bin')).body.items;
  assert.ok(bin.some((i) => i.type === 'profile' && i.id === '1'));
  assert.ok(!bin.some((i) => i.type === 'workout'), 'their workouts are listed under the person, not one by one');
  await request(hub.app).post('/api/v1/bin/workout/run-late/restore').set(auth()).expect(409);
  const r = await request(hub.app).post('/api/v1/bin/profile/1/restore').set(auth()).expect(200);
  assert.equal(r.body.workouts_restored, before + 1);
});

test('the bin empties itself after its time', async () => {
  await request(hub.app).delete('/api/v1/workouts/run-sim').set(auth()).expect(200);
  await request(hub.app).delete('/api/v1/exercises/1').set(auth()).expect(200);
  let n = await purgeExpired(hub.pool, 30);
  assert.deepEqual(n, { workouts: 0, profiles: 0, exercises: 0 }, 'nothing is old enough yet');
  await hub.pool.query("UPDATE workouts SET deleted_at = now() - interval '31 days' WHERE id = 'run-sim'");
  n = await purgeExpired(hub.pool, 30);
  assert.equal(n.workouts, 1);
  const left = await hub.pool.query("SELECT 1 FROM workouts WHERE id = 'run-sim'");
  assert.equal(left.rowCount, 0);
  await request(hub.app).delete('/api/v1/bin/exercise/1').set(auth()).expect(200);
});

test('imports go through the same checks and can be run twice', async () => {
  const recs = [runRecord({ id: 'old-1', person: undefined }), runRecord({ id: 'old-2', person: undefined })];
  const body = { format: 'pulse-json', filename: 'old.json', content: JSON.stringify(recs), profile_id: '2' };
  await request(hub.app).post('/api/v1/import').send(body).expect(401);
  const dry = await request(hub.app).post('/api/v1/import').set(auth()).send({ ...body, dry_run: true }).expect(200);
  assert.equal(dry.body.added, 2);
  assert.equal((await hub.pool.query("SELECT 1 FROM workouts WHERE id LIKE 'old-%'")).rowCount, 0, 'a dry run stores nothing');
  const run = await request(hub.app).post('/api/v1/import').set(auth()).send(body).expect(200);
  assert.deepEqual([run.body.added, run.body.existing, run.body.failed.length], [2, 0, 0]);
  const again = await request(hub.app).post('/api/v1/import').set(auth()).send(body).expect(200);
  assert.deepEqual([again.body.added, again.body.existing], [0, 2]);
  const w = await request(hub.app).get('/api/v1/workouts/old-1').expect(200);
  assert.equal(w.body.source, 'import');
  assert.equal(w.body.profile_id, 2);
  const lines = await request(hub.app).post('/api/v1/import').set(auth())
    .send({ filename: 'x.jsonl', content: `${JSON.stringify(runRecord({ id: 'old-3' }))}\n{"format":"pulse.workout/1"}\n` }).expect(200);
  assert.equal(lines.body.added, 1);
  assert.equal(lines.body.failed.length, 1);
});

test('changing the password signs everyone out', async () => {
  const r = await request(hub.app).post('/api/v1/admin/password').set(auth())
    .send({ current: 'a long test password', password: 'a new test password' }).expect(200);
  await request(hub.app).post('/api/v1/exercises').set(auth()).send({ name: 'Old token', body_part: 'core' }).expect(401);
  token = r.body.token;
  await request(hub.app).post('/api/v1/exercises').set(auth()).send({ name: 'New token', body_part: 'core' }).expect(201);
});

test('too many wrong passwords locks the address out for a while', async () => {
  for (let i = 0; i < 5; i++) await request(hub.app).post('/api/v1/admin/login').send({ password: 'nope nope' }).expect(401);
  await request(hub.app).post('/api/v1/admin/login').send({ password: 'a new test password' }).expect(429);
});

test('a password from PULSE_ADMIN_PASSWORD wins and cannot be changed from the page', async () => {
  const envHub = await freshHub({ PULSE_ADMIN_PASSWORD: 'password from env' });
  try {
    const s = await request(envHub.app).get('/api/v1/admin/status').expect(200);
    assert.equal(s.body.source, 'env');
    await request(envHub.app).post('/api/v1/admin/setup').send({ password: 'something else' }).expect(409);
    const l = await request(envHub.app).post('/api/v1/admin/login').send({ password: 'password from env' }).expect(200);
    await request(envHub.app).post('/api/v1/admin/password').set({ Authorization: `Bearer ${l.body.token}` })
      .send({ current: 'password from env', password: 'new one here' }).expect(409);
  } finally {
    await envHub.pool.end();
  }
});
