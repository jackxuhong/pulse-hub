// All settings come from environment variables, so the same image runs anywhere.
export function loadConfig(env = process.env) {
  const db = env.DATABASE_URL
    ? { connectionString: env.DATABASE_URL }
    : {
        host: env.PGHOST || 'localhost',
        port: Number(env.PGPORT || 5432),
        database: env.PGDATABASE || 'pulse',
        user: env.PGUSER || 'pulse',
        password: env.PGPASSWORD,
      };
  if (env.PGSSL === 'true') db.ssl = { rejectUnauthorized: env.PGSSL_VERIFY !== 'false' };
  return {
    port: Number(env.PORT || 8080),
    host: env.HOST || '0.0.0.0',
    db,
    // Optional. When set, this is the admin password and the web page can't change it.
    adminPassword: env.PULSE_ADMIN_PASSWORD || null,
    // How long an admin unlock lasts in the web page.
    adminSessionHours: Number(env.PULSE_ADMIN_SESSION_HOURS || 12),
    binDays: Number(env.PULSE_BIN_DAYS || 30),
    // A device clock this far off the hub's is corrected; smaller differences are left alone.
    clockToleranceMs: Number(env.PULSE_CLOCK_TOLERANCE_S || 120) * 1000,
    maxUploadBytes: env.PULSE_MAX_UPLOAD || '25mb',
    webDir: env.PULSE_WEB_DIR || null,
    logRequests: env.PULSE_LOG_REQUESTS !== 'false',
  };
}
