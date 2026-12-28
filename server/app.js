import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import { createAuth } from './auth.js';
import { HttpError, badRequest } from './errors.js';
import * as W from './workouts.js';
import * as L from './library.js';
import * as Bin from './bin.js';
import { createMailer } from './mail.js';
import { importers, runImport } from './import/index.js';

export const VERSION = '0.1.0';

/**
 * The hub's HTTP API and web page.
 *
 * Open to anyone on the network (no password):
 *   - reading everything (profiles without email, exercises, workouts, the recycle bin list)
 *   - what devices do: download profiles and exercises, upload finished workouts, and "promote" a person or
 *     exercise kept on the device, which then waits for an admin to approve it
 * Needs the admin password (Authorization: Bearer <token from /api/v1/admin/login>):
 *   - adding, editing, deleting, approving profiles and exercises; editing and deleting workouts;
 *     restoring or emptying the recycle bin; imports
 * Needs a person's private link, or the admin password: that person's email choices
 */
export async function createApp(pool, config, { log = console, fetchFn } = {}) {
  const auth = createAuth(pool, config);
  await auth.init();
  const mailer = createMailer(pool, config, auth, { log, fetchFn });
  const app = express();
  app.locals.mailer = mailer;
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:'], styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"], connectSrc: ["'self'"], upgradeInsecureRequests: null,
      },
    },
    // The hub is plain HTTP on the home network.
    strictTransportSecurity: false,
    crossOriginOpenerPolicy: false,
  }));
  if (config.logRequests) {
    app.use((req, res, next) => {
      const t = Date.now();
      res.on('finish', () => {
        if (req.path.startsWith('/api/')) log.info?.(`${req.method} ${req.path} ${res.statusCode} ${Date.now() - t}ms`);
      });
      next();
    });
  }
  app.use('/api', express.json({ limit: config.maxUploadBytes }));

  const api = express.Router();
  const admin = auth.requireAdmin;
  const isAdmin = async (req) => auth.checkToken(auth.bearer(req));

  api.get('/health', async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ ok: true, version: VERSION, server_time_ms: Date.now() });
  });

  // ----- admin password -----
  api.get('/admin/status', async (req, res) => {
    res.json({ ...(await auth.status()), unlocked: await isAdmin(req) });
  });
  api.post('/admin/setup', async (req, res) => res.status(201).json(await auth.setup(req.body?.password)));
  api.post('/admin/login', async (req, res) => res.json(await auth.login(req.body?.password, req.ip)));
  api.post('/admin/password', admin, async (req, res) => res.json(await auth.change(req.body?.current, req.body?.password)));

  // ----- profiles -----
  // Devices call this at start. The shape matches what Pulse Run already reads.
  api.get('/profiles', async (req, res) => {
    const all = req.query.include === 'pending' && (await isAdmin(req));
    const asAdmin = await isAdmin(req);
    const rows = await L.listProfiles(pool, { includePending: all });
    res.json({ profiles: rows.map((r) => L.publicProfile(r, { admin: asAdmin })), server_time_ms: Date.now() });
  });
  api.get('/profiles/:id', async (req, res) => {
    res.json(L.publicProfile(await L.getProfile(pool, req.params.id), { admin: await isAdmin(req) }));
  });
  api.post('/profiles/promote', async (req, res) => {
    const { profile, created } = await L.promoteProfile(pool, req.body ?? {});
    res.status(created ? 201 : 200).json(L.publicProfile(profile));
  });
  api.post('/profiles', admin, async (req, res) => {
    res.status(201).json(L.publicProfile(await L.createProfile(pool, req.body), { admin: true }));
  });
  api.patch('/profiles/:id', admin, async (req, res) => {
    res.json(L.publicProfile(await L.updateProfile(pool, req.params.id, req.body ?? {}), { admin: true }));
  });
  api.post('/profiles/:id/approve', admin, async (req, res) => res.json(await L.approve(pool, 'profiles', req.params.id)));
  api.delete('/profiles/:id', admin, async (req, res) => res.json(await L.deleteProfile(pool, req.params.id)));

  // For the charts: everything, without the limit of /workouts, but only the fields they need.
  api.get('/profiles/:id/history', async (req, res) => {
    await L.getProfile(pool, req.params.id);
    res.json({ workouts: await W.history(pool, req.params.id, req.query) });
  });
  api.get('/profiles/:id/sets', async (req, res) => {
    await L.getProfile(pool, req.params.id);
    res.json({ sets: await W.setHistory(pool, req.params.id, req.query) });
  });

  // ----- private links and email choices -----
  api.get('/me', async (req, res) => {
    const id = await auth.personalId(auth.bearer(req));
    if (!id) throw new HttpError(401, 'This link no longer works. Ask for a new one.');
    res.json({ id });
  });
  api.get('/profiles/:id/mail', auth.requireSelf, async (req, res) => res.json(await mailer.choices(req.params.id, { admin: req.asAdmin })));
  api.patch('/profiles/:id/mail', auth.requireSelf, async (req, res) => res.json(await mailer.choose(req.params.id, req.body, { admin: req.asAdmin })));
  api.post('/profiles/:id/mail/test', admin, async (req, res) => res.json(await mailer.sendTest(req.params.id)));
  api.post('/profiles/:id/link/reset', admin, async (req, res) => res.json(await mailer.resetLink(req.params.id)));
  api.get('/mail/status', admin, async (_req, res) => res.json(await mailer.status()));

  // ----- exercise library -----
  api.get('/exercises', async (req, res) => {
    const all = req.query.include === 'pending' && (await isAdmin(req));
    const rows = await L.listExercises(pool, { includePending: all });
    const parts = [...new Set([...L.BODY_PARTS, ...rows.map((r) => r.body_part)])];
    res.json({ body_parts: parts, exercises: rows.map(L.publicExercise) });
  });
  api.post('/exercises/promote', async (req, res) => {
    const { exercise, created } = await L.promoteExercise(pool, req.body ?? {});
    res.status(created ? 201 : 200).json(L.publicExercise(exercise));
  });
  api.post('/exercises', admin, async (req, res) => res.status(201).json(L.publicExercise(await L.createExercise(pool, req.body))));
  api.patch('/exercises/:id', admin, async (req, res) => {
    res.json(L.publicExercise(await L.updateExercise(pool, req.params.id, req.body ?? {})));
  });
  api.post('/exercises/:id/approve', admin, async (req, res) => res.json(await L.approve(pool, 'exercises', req.params.id)));
  api.delete('/exercises/:id', admin, async (req, res) => res.json(await L.deleteExercise(pool, req.params.id)));

  // ----- workouts -----
  // Devices upload each finished workout here. Open without a password: it only ever adds a new record and never
  // changes or replaces one, so the worst a wrong upload can do is add a workout an admin then deletes.
  api.post('/workouts', async (req, res) => {
    if (req.body === undefined || req.body === null) throw badRequest('Send the workout record as JSON.');
    const r = await W.ingest(pool, req.body, { source: 'device', toleranceMs: config.clockToleranceMs });
    res.status(r.status === 'created' ? 201 : 409).json(r);
  });
  api.get('/workouts', async (req, res) => res.json({ workouts: await W.list(pool, req.query) }));
  api.get('/workouts/:id', async (req, res) => res.json(await W.get(pool, req.params.id)));
  api.get('/workouts/:id/raw', async (req, res) => res.json(await W.raw(pool, req.params.id)));
  api.patch('/workouts/:id', admin, async (req, res) => {
    await W.update(pool, req.params.id, req.body ?? {});
    res.json(await W.get(pool, req.params.id));
  });
  api.delete('/workouts/:id', admin, async (req, res) => res.json(await Bin.deleteWorkout(pool, req.params.id)));

  // Totals per person for the home page: workouts and minutes in the last 7 and 30 days, last workout.
  api.get('/summary', async (_req, res) => {
    const r = await pool.query(
      `SELECT p.id::text AS profile_id,
         count(w.id) FILTER (WHERE w.started_at > now() - interval '7 days')::int AS workouts_7d,
         coalesce(sum(w.duration_s) FILTER (WHERE w.started_at > now() - interval '7 days'), 0)::int AS seconds_7d,
         count(w.id) FILTER (WHERE w.started_at > now() - interval '30 days')::int AS workouts_30d,
         coalesce(sum(w.duration_s) FILTER (WHERE w.started_at > now() - interval '30 days'), 0)::int AS seconds_30d,
         count(w.id)::int AS workouts_all, max(w.started_at) AS last_at
       FROM profiles p LEFT JOIN workouts w ON w.profile_id = p.id AND w.deleted_at IS NULL AND NOT w.simulated
       WHERE p.deleted_at IS NULL GROUP BY p.id`,
    );
    const unassigned = await pool.query(
      'SELECT count(*)::int AS n FROM workouts WHERE profile_id IS NULL AND deleted_at IS NULL AND NOT simulated');
    res.json({ people: r.rows, unassigned: unassigned.rows[0].n });
  });

  // ----- recycle bin -----
  api.get('/bin', async (_req, res) => res.json({ days: config.binDays, items: await Bin.listBin(pool, config.binDays) }));
  api.post('/bin/:type/:id/restore', admin, async (req, res) => res.json(await Bin.restore(pool, req.params.type, req.params.id)));
  api.delete('/bin/:type/:id', admin, async (req, res) => res.json(await Bin.purgeOne(pool, req.params.type, req.params.id)));

  // ----- imports of older records -----
  api.get('/import/formats', (_req, res) => res.json({ formats: importers.map((i) => ({ name: i.name, label: i.label })) }));
  api.post('/import', admin, async (req, res) => {
    const b = req.body ?? {};
    res.json(await runImport(pool, {
      format: b.format || null, filename: b.filename, text: b.content, profileId: b.profile_id || null,
      dryRun: b.dry_run === true, toleranceMs: config.clockToleranceMs,
    }));
  });

  app.use('/api/v1', api);
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'No such API call.')));

  // ----- web page -----
  const webDir = config.webDir ?? path.resolve(import.meta.dirname, '..', 'dist');
  if (fs.existsSync(path.join(webDir, 'index.html'))) {
    app.use(express.static(webDir, { index: false, maxAge: '1h' }));
    app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(webDir, 'index.html'), { maxAge: 0 }));
  } else {
    app.get('/', (_req, res) => res.type('text').send('Pulse Hub API is running. Build the web page with "npm run build".'));
  }

  // ----- errors -----
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'That is not valid JSON.' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'That upload is too large.' });
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, details: err.details });
    if (err.code === '23505') return res.status(409).json({ error: 'That already exists.' });
    if (err.code === '22P02' || err.code === '22003') return res.status(400).json({ error: 'A value is not valid.' });
    log.error?.(`${req.method} ${req.path} failed:`, err);
    res.status(500).json({ error: 'Something went wrong on the hub.' });
  });
  return app;
}
