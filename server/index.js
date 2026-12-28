import { loadConfig } from './config.js';
import { createPool, migrate } from './db.js';
import { createApp } from './app.js';
import { purgeExpired } from './bin.js';

const config = loadConfig();
const pool = createPool(config.db);
pool.on('error', (e) => console.error('database connection error:', e.message));

// The database may still be starting when the container comes up, so wait for it for a while.
for (let attempt = 1; ; attempt++) {
  try {
    await migrate(pool, (m) => console.log(m));
    break;
  } catch (e) {
    if (attempt >= 30) {
      console.error(`can't reach the database: ${e.message}`);
      process.exit(1);
    }
    console.log(`waiting for the database (${e.message})`);
    await new Promise((r) => setTimeout(r, 2000));
  }
}

const app = await createApp(pool, config);

async function purge() {
  try {
    const n = await purgeExpired(pool, config.binDays);
    if (n.workouts + n.profiles + n.exercises) console.log(`recycle bin: purged ${JSON.stringify(n)}`);
  } catch (e) {
    console.error('recycle bin purge failed:', e.message);
  }
}
await purge();
setInterval(purge, 3600_000).unref();

let mailing = false;
async function mail() {
  if (mailing) return;
  mailing = true;
  try {
    const n = await app.locals.mailer.sendDue();
    if (n) console.log(`email: sent ${n}`);
  } catch (e) {
    console.error('sending email failed:', e.message);
  } finally {
    mailing = false;
  }
}
mail();
setInterval(mail, 300_000).unref();

const server = app.listen(config.port, config.host, () => {
  console.log(`Pulse Hub listening on http://${config.host}:${config.port}`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    console.log(`${sig}: shutting down`);
    server.close(() => pool.end().then(() => process.exit(0)));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
