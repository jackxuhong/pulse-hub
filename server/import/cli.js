// Command line import, run inside the hub's container or anywhere with the hub's database settings:
//   node server/import/cli.js --format pulse-json --profile 3 [--dry-run] file.json
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig } from '../config.js';
import { createPool, migrate } from '../db.js';
import { importers, runImport } from './index.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    format: { type: 'string' },
    profile: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
    list: { type: 'boolean', default: false },
  },
});

if (values.list || !positionals.length) {
  console.log('Usage: node server/import/cli.js [--format NAME] [--profile ID] [--dry-run] FILE...');
  console.log('Formats:');
  for (const i of importers) console.log(`  ${i.name.padEnd(14)} ${i.label}`);
  process.exit(positionals.length ? 0 : 1);
}

const pool = createPool(loadConfig().db);
try {
  await migrate(pool);
  for (const file of positionals) {
    const text = await fs.readFile(file, 'utf8');
    const s = await runImport(pool, {
      format: values.format, filename: path.basename(file), text, profileId: values.profile, dryRun: values['dry-run'],
    });
    console.log(`${file}: ${s.importer}, ${s.total} records, ${s.added} ${values['dry-run'] ? 'would be added' : 'added'}, ` +
      `${s.existing} already there, ${s.failed.length} failed`);
    for (const f of s.failed) console.log(`  record ${f.index + 1} (${f.id ?? 'no id'}): ${f.error} ${f.details ? JSON.stringify(f.details) : ''}`);
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
