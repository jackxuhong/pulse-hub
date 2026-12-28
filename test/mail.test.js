import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { freshHub, runRecord, strengthRecord } from './helpers.js';
import { duePeriods, lastPeriod, renderSummary } from '../server/summary.js';
import { loadConfig } from '../server/config.js';

const ENV = { PULSE_RESEND_KEY: 're_test', PULSE_MAIL_FROM: 'Hub <hub@example.com>', PULSE_PUBLIC_URL: 'http://hub.example.lan:8080/', PULSE_TIMEZONE: 'America/New_York' };
let hub;
let admin;
let sent = [];
let answer = () => new Response('{}', { status: 200 });
const fetchFn = async (url, o) => {
  sent.push({ url, headers: o.headers, ...JSON.parse(o.body) });
  return answer();
};
const call = (method, path, token, body) => {
  const r = request(hub.app)[method](`/api/v1${path}`);
  if (token) r.set({ Authorization: `Bearer ${token}` });
  return r.send(body);
};
const linkOf = async (id) => (await call('get', `/profiles/${id}/mail`, admin).expect(200)).body.link_path.replace('/#/me/', '');
// Monday 7 December 2026, 09:00 in New York.
const MONDAY = new Date('2026-12-07T14:00:00Z');

before(async () => {
  hub = await freshHub(ENV, { fetchFn });
  admin = (await call('post', '/admin/setup', null, { password: 'a long test password' })).body.token;
  for (const p of [{ name: 'Runner', email: 'runner@example.com' }, { name: 'Lifter', email: 'lifter@example.com' }, { name: 'No Address' }]) {
    await call('post', '/profiles', admin, p).expect(201);
  }
});
after(() => hub.pool.end());

const iso = (s, tz = 'America/New_York') => duePeriods(new Date(s), tz).map((p) => `${p.kind} ${p.from} ${p.to}`);

test('summaries are due from 08:00 local time, for 48 hours', () => {
  assert.deepEqual(iso('2026-12-07T12:59:00Z'), [], '07:59');
  assert.deepEqual(iso('2026-12-07T13:00:00Z'), ['weekly 2026-11-30 2026-12-07']);
  assert.deepEqual(iso('2026-12-09T12:59:00Z'), ['weekly 2026-11-30 2026-12-07']);
  assert.deepEqual(iso('2026-12-09T13:00:00Z'), []);
  assert.deepEqual(iso('2027-01-01T13:00:00Z'), ['monthly 2026-12-01 2027-01-01'], 'across a new year');
  assert.deepEqual(iso('2026-03-09T11:59:00Z'), [], 'the day after the clocks went forward');
  assert.deepEqual(iso('2026-03-09T12:00:00Z'), ['weekly 2026-03-02 2026-03-09']);
  assert.equal(lastPeriod('weekly', new Date('2026-12-06T12:00:00Z'), 'UTC').from, '2026-11-23', 'a Sunday is still in its own week');
});

test('settings beside the key are checked', () => {
  assert.equal(loadConfig({}).mail, null);
  assert.equal(loadConfig(ENV).mail.publicUrl, 'http://hub.example.lan:8080');
  for (const k of ['PULSE_MAIL_FROM', 'PULSE_PUBLIC_URL', 'PULSE_TIMEZONE']) assert.throws(() => loadConfig({ ...ENV, [k]: '' }), new RegExp(k));
  assert.throws(() => loadConfig({ ...ENV, PULSE_TIMEZONE: 'Nowhere/Town' }), /PULSE_TIMEZONE/);
  assert.throws(() => loadConfig({ ...ENV, PULSE_PUBLIC_URL: 'hub:8080' }), /PULSE_PUBLIC_URL/);
});

test('a private link reaches only its own person, and nothing an admin does', async () => {
  const mine = await linkOf(1);
  assert.equal((await call('get', '/me', mine).expect(200)).body.id, '1');
  const m = (await call('get', '/profiles/1/mail', mine).expect(200)).body;
  assert.deepEqual(m, { configured: true, has_address: true, weekly: false, monthly: false }, 'off at first, and no link in it');
  await call('get', '/profiles/2/mail', mine).expect(401);
  await call('patch', '/profiles/2/mail', mine, { weekly: true }).expect(401);
  await call('get', '/profiles/1/mail').expect(401);
  await call('patch', '/profiles/1', mine, { email: 'thief@example.com' }).expect(401);
  await call('post', '/profiles/1/link/reset', mine).expect(401);
  await call('post', '/profiles/1/mail/test', mine).expect(401);
  await call('get', '/mail/status', mine).expect(401);
  await call('get', '/me', admin).expect(401);
  await call('get', '/me', mine.replace('p.1.', 'p.2.')).expect(401);
  await call('get', '/me', `${mine.slice(0, -3)}AAA`).expect(401);
  const open = await call('get', '/profiles');
  assert.doesNotMatch(JSON.stringify(open.body), /mail|link/, 'devices see none of it');
});

test('only the person can turn emails on; an admin can turn them off', async () => {
  const mine = await linkOf(1);
  await call('patch', '/profiles/1/mail', admin, { weekly: true }).expect(403);
  await call('patch', '/profiles/1/mail', mine, { weekly: 'yes' }).expect(400);
  await call('patch', '/profiles/3/mail', await linkOf(3), { weekly: true }).expect(400);
  assert.equal((await call('patch', '/profiles/1/mail', mine, { weekly: true }).expect(200)).body.weekly, true);
  assert.equal((await call('patch', '/profiles/1/mail', admin, { weekly: false }).expect(200)).body.weekly, false);
  assert.equal((await call('patch', '/profiles/1/mail', mine, { weekly: true, monthly: true }).expect(200)).body.monthly, true);
});

test('the weekly email: right numbers, only to who asked, once', async () => {
  const at = (s) => Date.parse(s);
  const run = (id, start, o = {}) => call('post', '/workouts', null, runRecord({ id, started_at_ms: at(start), device_time_ms: undefined, person: { id: '1' }, ...o })).expect(201);
  await run('before', '2026-11-25T12:00:00Z', { duration_s: 1200, distance_m: 3000 });
  await run('late-sunday', '2026-12-07T04:30:00Z', { duration_s: 1800, distance_m: 5000 }); // 23:30 on Sunday in New York
  await run('monday', '2026-12-07T05:30:00Z'); // the next week
  await run('sim', '2026-12-02T12:00:00Z', { simulated: true });
  await run('deleted', '2026-12-02T13:00:00Z');
  await call('delete', '/workouts/deleted', admin).expect(200);
  const lift = (id, start, weight, exercise) => call('post', '/workouts', null, strengthRecord({
    id, started_at_ms: at(start), person: { id: '1' }, strength: { sets: [{ exercise, reps: 5, weight, unit: 'lb' }] } })).expect(201);
  await lift('lift-1', '2026-11-24T12:00:00Z', 40, '<b>Curl</b>');
  await lift('lift-2', '2026-12-03T12:00:00Z', 45, '<B>curl</B>');

  sent = [];
  assert.equal(await hub.app.locals.mailer.sendDue(MONDAY), 1);
  const [m] = sent;
  assert.equal(m.url, 'https://api.resend.com/emails');
  assert.deepEqual(m.to, ['runner@example.com']);
  assert.equal(m.headers['Idempotency-Key'], 'pulse-weekly-2026-11-30-1');
  assert.equal(m.subject, 'Your week: 2 workouts, 1 h 10 min');
  assert.match(m.text, /Nov 30 to Dec 6/);
  assert.match(m.text, /Distance: 5\.0 km \(3\.0 km the week before\)/);
  assert.match(m.text, /Sun: 30 min/);
  assert.match(m.text, /Farthest treadmill workout: 5\.0 km/);
  assert.match(m.text, /Heaviest .*: 45 lb/);
  assert.doesNotMatch(m.html, /<b>curl/i, 'names from an upload are escaped');
  assert.doesNotMatch(m.text, /142|168|bpm|heart/i, 'no heart rate');
  const link = /http:\/\/hub\.example\.lan:8080\/#\/me\/(\S+)/.exec(m.text)[1];
  await call('get', '/me', link).expect(200);
  assert.equal(await hub.app.locals.mailer.sendDue(MONDAY), 0, 'not twice');
  assert.equal(sent.length, 1);
});

test('two hubs at once send one email; a failure is tried again after an hour', async () => {
  await hub.pool.query('DELETE FROM mail_log');
  sent = [];
  const { sendDue } = hub.app.locals.mailer;
  const n = await Promise.all([sendDue(MONDAY), sendDue(MONDAY), sendDue(MONDAY)]);
  assert.equal(n.reduce((a, b) => a + b), 1);
  assert.equal(sent.length, 1);

  await hub.pool.query('DELETE FROM mail_log');
  answer = () => new Response(JSON.stringify({ message: 'You can only send to runner@example.com' }), { status: 403 });
  assert.equal(await sendDue(MONDAY), 0);
  const s = (await call('get', '/mail/status', admin).expect(200)).body;
  assert.equal(s.log[0].status, 'failed');
  assert.match(s.log[0].error, /403: You can only send to \(address\)/, 'no address in the log');
  answer = () => new Response('{}', { status: 200 });
  assert.equal(await sendDue(MONDAY), 0, 'not straight away');
  await hub.pool.query("UPDATE mail_log SET updated_at = now() - interval '61 minutes'");
  assert.equal(await sendDue(MONDAY), 1);

  // Stopped halfway: it may have gone out, so it is left alone.
  await hub.pool.query("UPDATE mail_log SET status = 'sending', updated_at = now() - interval '5 hours'");
  assert.equal(await sendDue(MONDAY), 0);
});

test('nothing for someone who opted out, was deleted or whose link was reset', async () => {
  const old = await linkOf(1);
  await call('post', '/profiles/1/link/reset', admin).expect(200);
  await call('get', '/me', old).expect(401);
  await call('post', '/profiles/2/mail/test', admin).expect(409);
  sent = [];
  await call('post', '/profiles/1/mail/test', admin).expect(200);
  assert.match(sent[0].subject, /^Test: /);
  sent = [];
  await hub.pool.query('DELETE FROM mail_log');
  const mine = await linkOf(1);
  await call('delete', '/profiles/1', admin).expect(200);
  await call('get', '/me', mine).expect(401);
  assert.equal(await hub.app.locals.mailer.sendDue(MONDAY), 0);
  await call('post', '/bin/profile/1/restore', admin).expect(200);
  await call('patch', '/profiles/1/mail', mine, { weekly: false }).expect(200);
  assert.equal(await hub.app.locals.mailer.sendDue(MONDAY), 0);
  assert.equal(sent.length, 0);
});

test('an empty month, and a first one with nothing to compare', () => {
  const period = lastPeriod('monthly', new Date('2026-12-01T14:00:00Z'), 'UTC');
  const zero = { workouts: 0, seconds: 0, distance_m: 0, calories: 0, days: 0 };
  const bars = [{ from: '2026-11-01', to: '2026-11-07', seconds: 600 }, { from: '2026-11-29', to: '2026-11-30', seconds: 0 }];
  const who = { name: 'Sam', units: 'imperial', link: 'http://x/#/me/t' };
  const quiet = renderSummary({ period, now: zero, before: zero, bars, records: [], activities: [] }, who);
  assert.match(quiet.subject, /quiet/);
  assert.match(quiet.html, /<meta charset="utf-8">/);
  const first = renderSummary({ period, now: { ...zero, workouts: 1, seconds: 600, distance_m: 1609.344, days: 1 }, before: zero, bars, records: [], activities: [{ activity: 'bike', seconds: 600 }] }, who);
  assert.match(first.text, /Distance: 1\.0 mi \(nothing to compare with yet\)/);
  assert.match(first.html, /Hi Sam, 1 workout in November/);
  assert.match(first.text, /Best week: Nov 1–7/);
});
