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
  // Email is off without a key. With one, a missing or wrong setting beside it stops the hub.
  let mail = null;
  if (env.PULSE_RESEND_KEY) {
    for (const k of ['PULSE_MAIL_FROM', 'PULSE_PUBLIC_URL', 'PULSE_TIMEZONE']) {
      if (!env[k]) throw new Error(`${k} is needed when PULSE_RESEND_KEY is set.`);
    }
    if (!/^https?:\/\/[^\s/?#]+\/?$/.test(env.PULSE_PUBLIC_URL)) throw new Error('PULSE_PUBLIC_URL must look like http://pulse-hub.example.lan:8080.');
    try {
      new Intl.DateTimeFormat('en', { timeZone: env.PULSE_TIMEZONE });
    } catch {
      throw new Error('PULSE_TIMEZONE must be a time zone such as Europe/London.');
    }
    mail = { resendKey: env.PULSE_RESEND_KEY, from: env.PULSE_MAIL_FROM, publicUrl: env.PULSE_PUBLIC_URL.replace(/\/$/, ''), timeZone: env.PULSE_TIMEZONE };
  }
  return {
    mail,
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
