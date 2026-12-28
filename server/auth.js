import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { HttpError, badRequest } from './errors.js';

const scrypt = promisify(crypto.scrypt);
const SCRYPT = { N: 16384, r: 8, p: 1 };
export const MIN_PASSWORD = 8;

/** scrypt hash as "scrypt$N$r$p$salt$hash" (base64url parts). */
export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 32, SCRYPT);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64url'), key.toString('base64url')].join('$');
}

export async function verifyPassword(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string') return false;
  const [algo, N, r, p, salt, hash] = stored.split('$');
  if (algo !== 'scrypt') return false;
  const expected = Buffer.from(hash, 'base64url');
  const key = await scrypt(password, Buffer.from(salt, 'base64url'), expected.length, {
    N: Number(N), r: Number(r), p: Number(p),
  });
  return crypto.timingSafeEqual(key, expected);
}

/**
 * The admin password. Read-only use needs nothing; anything that adds, changes or deletes profiles, exercises or
 * workouts needs an admin unlock, which the web page gets by sending the password to /api/v1/admin/login.
 *
 * The password comes from PULSE_ADMIN_PASSWORD when that is set (it's hashed in memory at start and never stored),
 * otherwise from the hub's settings table, where the first-run setup page saves its scrypt hash.
 */
export function createAuth(pool, config) {
  let envHash = null;
  const failures = new Map(); // ip -> [timestamps]

  async function setting(key) {
    const r = await pool.query('SELECT value FROM settings WHERE key = $1', [key]);
    return r.rows[0]?.value ?? null;
  }

  async function putSetting(key, value) {
    await pool.query(
      `INSERT INTO settings (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [key, value],
    );
  }

  async function init() {
    if (config.adminPassword) {
      if (config.adminPassword.length < MIN_PASSWORD) {
        throw new Error(`PULSE_ADMIN_PASSWORD must be at least ${MIN_PASSWORD} characters`);
      }
      envHash = await hashPassword(config.adminPassword);
    }
    if (!(await setting('session_secret'))) {
      await pool.query(
        `INSERT INTO settings (key, value) VALUES ('session_secret', $1) ON CONFLICT (key) DO NOTHING`,
        [crypto.randomBytes(32).toString('base64url')],
      );
    }
  }

  async function currentHash() {
    return envHash ?? (await setting('admin_password_hash'));
  }

  async function status() {
    if (envHash) return { configured: true, source: 'env' };
    return (await setting('admin_password_hash')) ? { configured: true, source: 'hub' } : { configured: false, source: null };
  }

  // Tokens carry a fingerprint of the password hash, so changing the password signs everyone out.
  const fingerprint = (hash) => crypto.createHash('sha256').update(hash).digest('base64url').slice(0, 12);

  async function issueToken() {
    const secret = await setting('session_secret');
    const hash = await currentHash();
    const exp = Date.now() + config.adminSessionHours * 3600_000;
    const body = Buffer.from(JSON.stringify({ exp, v: fingerprint(hash) })).toString('base64url');
    const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
    return { token: `${body}.${sig}`, expires_at: new Date(exp).toISOString() };
  }

  async function checkToken(token) {
    if (typeof token !== 'string' || !token.includes('.')) return false;
    const [body, sig] = token.split('.');
    const secret = await setting('session_secret');
    const hash = await currentHash();
    if (!secret || !hash) return false;
    const want = crypto.createHmac('sha256', secret).update(body).digest();
    const got = Buffer.from(sig, 'base64url');
    if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return false;
    try {
      const { exp, v } = JSON.parse(Buffer.from(body, 'base64url').toString());
      return exp > Date.now() && v === fingerprint(hash);
    } catch {
      return false;
    }
  }

  const bearer = (req) => {
    const h = req.get('authorization') || '';
    return h.startsWith('Bearer ') ? h.slice(7).trim() : null;
  };

  // A person's private link: "p.<id>.<link version>.<signature>". What is signed starts with "personal:", which an
  // admin token's body never can, so neither kind passes for the other.
  async function personalToken(id, version) {
    const secret = await setting('session_secret');
    const sig = crypto.createHmac('sha256', secret).update(`personal:${id}:${version}`).digest('base64url');
    return `p.${id}.${version}.${sig}`;
  }

  /** The id of the person a private link belongs to, or null if it is wrong, was reset, or they were deleted. */
  async function personalId(token) {
    const m = /^p\.(\d{1,15})\.\d{1,9}\.[\w-]{43}$/.exec(token ?? '');
    if (!m) return null;
    const r = await pool.query("SELECT link_version FROM profiles WHERE id = $1 AND deleted_at IS NULL AND status = 'active'", [m[1]]);
    if (!r.rowCount) return null;
    const want = Buffer.from(await personalToken(m[1], r.rows[0].link_version));
    const got = Buffer.from(token);
    return got.length === want.length && crypto.timingSafeEqual(got, want) ? m[1] : null;
  }

  /** Express middleware for a person's own things: their private link, or an admin (req.asAdmin). */
  async function requireSelf(req, _res, next) {
    const token = bearer(req);
    req.asAdmin = await checkToken(token);
    if (req.asAdmin || (await personalId(token)) === req.params.id) return next();
    next(new HttpError(401, 'This needs your own private link, or the admin password.'));
  }

  /** Express middleware for anything that changes profiles, exercises or recorded workouts. */
  async function requireAdmin(req, _res, next) {
    if (await checkToken(bearer(req))) return next();
    next(new HttpError(401, 'The admin password is needed for this. Unlock admin mode first.'));
  }

  // Five wrong passwords from one address in ten minutes locks that address out for ten minutes.
  function tooManyFailures(ip) {
    const now = Date.now();
    const recent = (failures.get(ip) || []).filter((t) => now - t < 600_000);
    failures.set(ip, recent);
    return recent.length >= 5;
  }

  async function login(password, ip) {
    if (tooManyFailures(ip)) throw new HttpError(429, 'Too many wrong passwords. Try again in a few minutes.');
    const hash = await currentHash();
    if (!hash) throw new HttpError(409, 'No admin password is set yet.');
    if (!(await verifyPassword(String(password ?? ''), hash))) {
      failures.get(ip).push(Date.now());
      throw new HttpError(401, 'That password is not right.');
    }
    failures.delete(ip);
    return issueToken();
  }

  async function setup(password) {
    if ((await status()).configured) throw new HttpError(409, 'An admin password is already set.');
    validateNew(password);
    // Only the first setup wins, even if two arrive at once.
    const r = await pool.query(
      `INSERT INTO settings (key, value) VALUES ('admin_password_hash', $1) ON CONFLICT (key) DO NOTHING`,
      [await hashPassword(password)],
    );
    if (r.rowCount === 0) throw new HttpError(409, 'An admin password is already set.');
    return issueToken();
  }

  async function change(current, next) {
    if (envHash) throw new HttpError(409, 'The admin password is set by PULSE_ADMIN_PASSWORD; change it there.');
    const hash = await currentHash();
    if (!(await verifyPassword(String(current ?? ''), hash))) throw new HttpError(401, 'The current password is not right.');
    validateNew(next);
    await putSetting('admin_password_hash', await hashPassword(next));
    return issueToken();
  }

  function validateNew(password) {
    if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
      throw badRequest(`The admin password needs at least ${MIN_PASSWORD} characters.`);
    }
    if (password.length > 200) throw badRequest('That password is too long.');
  }

  return { init, status, login, setup, change, checkToken, bearer, requireAdmin, requireSelf, personalToken, personalId };
}
