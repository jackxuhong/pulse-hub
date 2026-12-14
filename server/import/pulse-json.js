// Reads pulse.workout/1 records: one JSON object, a JSON array of them, or JSON lines (one record per line).
// Useful for moving records between hubs and as the pattern for the CSV importers.
export default {
  name: 'pulse-json',
  label: 'Pulse workout records (JSON or JSON lines)',
  detect(filename, text) {
    const t = text.trimStart();
    return /\.(json|jsonl|ndjson)$/i.test(filename) || t.startsWith('{') || t.startsWith('[');
  },
  parse(text, { profileId, profileName }) {
    const t = text.trim();
    let records;
    if (t.startsWith('[')) records = JSON.parse(t);
    else {
      try {
        records = [JSON.parse(t)];
      } catch {
        records = t.split(/\r?\n/).filter((l) => l.trim()).map((l, i) => {
          try {
            return JSON.parse(l);
          } catch {
            throw new Error(`line ${i + 1} is not JSON`);
          }
        });
      }
    }
    // When a person is chosen, every record is filed under them.
    return records.map((r) =>
      profileId && r && typeof r === 'object' ? { ...r, person: { id: profileId, name: profileName } } : r);
  },
};
