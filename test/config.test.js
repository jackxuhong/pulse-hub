import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadConfig } from '../server/config.js';

test('a setting with a note after it stops the hub from starting', () => {
  for (const name of ['PGPORT', 'PORT', 'PULSE_BIN_DAYS', 'PULSE_CLOCK_TOLERANCE_S', 'PULSE_ADMIN_SESSION_HOURS']) {
    assert.throws(() => loadConfig({ [name]: '30   # a note' }), new RegExp(name));
  }
  assert.throws(() => loadConfig({ PGSSL: 'true   # a note' }), /PGSSL/);
});

test('settings are read, and an empty one means its default', () => {
  const c = loadConfig({ PGSSL: 'true', PULSE_BIN_DAYS: '7', PORT: '' });
  assert.deepEqual([c.db.ssl, c.binDays, c.port, c.clockToleranceMs], [{ rejectUnauthorized: true }, 7, 8080, 120_000]);
  assert.equal(loadConfig({}).db.ssl, undefined);
});

test('.env.example works with any line uncommented, read the way Docker does', () => {
  const env = {};
  for (const line of fs.readFileSync(new URL('../.env.example', import.meta.url), 'utf8').split('\n')) {
    const m = /^(?:# )?([A-Z_]+)=(.*)$/.exec(line);
    if (m) env[m[1]] = m[2];
  }
  const c = loadConfig(env);
  assert.deepEqual([c.db.ssl, c.binDays, c.clockToleranceMs], [{ rejectUnauthorized: true }, 30, 120_000]);
});
