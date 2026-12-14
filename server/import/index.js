// Importers turn an export file from an older app into pulse.workout/1 records, which then go through the same
// checks and storage as a device upload (marked source "import"). Records the hub already has are skipped, so an
// import can be run again safely.
//
// An importer is a module with:
//   name     short id used on the command line and in the API, e.g. "gym-clock"
//   label    what it reads, shown in the web page
//   detect(filename, text) -> boolean   optional; true when the file looks like this format
//   parse(text, options) -> Array<record>
//       options: { profileId, profileName, filename, timeZone }  (profileId: the hub person to file them under)
//       Each record needs a stable id built from the source data (e.g. "import-gymclock-<profile>-<start ms>"),
//       so a second import of the same file adds nothing.
//
// Importers for the existing apps' CSV files are added here once there is a sample export from each device.
import pulseJson from './pulse-json.js';
import { ingest } from '../workouts.js';
import { normalizeRecord } from '../records.js';
import { HttpError, badRequest } from '../errors.js';

export const importers = [pulseJson];

export function findImporter(name, filename, text) {
  if (name) {
    const imp = importers.find((i) => i.name === name);
    if (!imp) throw badRequest(`No importer called "${name}". Known: ${importers.map((i) => i.name).join(', ')}.`);
    return imp;
  }
  const imp = importers.find((i) => i.detect?.(filename ?? '', text));
  if (!imp) throw badRequest('Could not tell what kind of file this is. Choose the format.');
  return imp;
}

/**
 * Runs one import. With dryRun the records are checked but nothing is stored.
 * Returns { importer, total, added, existing, failed: [{ index, id, error, details }] }.
 */
export async function runImport(pool, { format, filename, text, profileId = null, dryRun = false, toleranceMs }) {
  if (typeof text !== 'string' || !text.trim()) throw badRequest('The file is empty.');
  const imp = findImporter(format, filename, text);
  let profileName = null;
  if (profileId) {
    const p = await pool.query('SELECT name FROM profiles WHERE id = $1 AND deleted_at IS NULL', [String(profileId)]);
    if (!p.rowCount) throw badRequest('No such profile.');
    profileName = p.rows[0].name;
  }
  let records;
  try {
    records = imp.parse(text, { profileId: profileId ? String(profileId) : null, profileName, filename });
  } catch (e) {
    throw new HttpError(422, `The file could not be read as ${imp.label}: ${e.message}`);
  }
  const summary = { importer: imp.name, total: records.length, added: 0, existing: 0, failed: [] };
  for (const [index, record] of records.entries()) {
    try {
      if (dryRun) {
        normalizeRecord(record, { toleranceMs: Infinity });
        const seen = await pool.query('SELECT 1 FROM workouts WHERE id = $1', [record.id]);
        summary[seen.rowCount ? 'existing' : 'added'] += 1;
        continue;
      }
      // Old records carry no send time, so clock correction is off for imports.
      const r = await ingest(pool, record, { source: 'import', toleranceMs: Infinity });
      summary[r.status === 'created' ? 'added' : 'existing'] += 1;
    } catch (e) {
      summary.failed.push({ index, id: record?.id ?? null, error: e.message, details: e.details });
    }
  }
  return summary;
}
