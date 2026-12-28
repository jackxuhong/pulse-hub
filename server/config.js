// All settings come from environment variables, so the same image runs anywhere.
// A bad value stops the hub from starting. Quietly carrying on would turn off TLS, the bin's clean-up or clock correction.
export function loadConfig(env = process.env) {
  const number = (name, fallback) => {
    const n = Number(env[name] || fallback);
    if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a number, not "${env[name]}". Put nothing after the value.`);
    return n;
  };
  const ssl = (env.PGSSL || 'false').trim();
  if (ssl !== 'true' && ssl !== 'false') throw new Error(`PGSSL must be true or false, not "${env.PGSSL}". Put nothing after the value.`);
  const db = env.DATABASE_URL
    ? { connectionString: env.DATABASE_URL }
    : {
        host: env.PGHOST || 'localhost',
        port: number('PGPORT', 5432),
        database: env.PGDATABASE || 'pulse',
        user: env.PGUSER || 'pulse',
        password: env.PGPASSWORD,
      };
  if (ssl === 'true') db.ssl = { rejectUnauthorized: env.PGSSL_VERIFY !== 'false' };
  return {
    port: number('PORT', 8080),
    host: env.HOST || '0.0.0.0',
    db,
    // Optional. When set, this is the admin password and the web page can't change it.
    adminPassword: env.PULSE_ADMIN_PASSWORD || null,
    // How long an admin unlock lasts in the web page.
    adminSessionHours: number('PULSE_ADMIN_SESSION_HOURS', 12),
    binDays: number('PULSE_BIN_DAYS', 30),
    // A device clock this far off the hub's is corrected; smaller differences are left alone.
    clockToleranceMs: number('PULSE_CLOCK_TOLERANCE_S', 120) * 1000,
    maxUploadBytes: env.PULSE_MAX_UPLOAD || '25mb',
    webDir: env.PULSE_WEB_DIR || null,
    logRequests: env.PULSE_LOG_REQUESTS !== 'false',
  };
}
