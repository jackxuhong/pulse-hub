// Opt-in summary emails, sent through Resend. Off until PULSE_RESEND_KEY is set.
import { HttpError, badRequest, notFound } from './errors.js';
import { idParam } from './workouts.js';
import { duePeriods, lastPeriod, loadSummary, renderSummary } from './summary.js';

const KINDS = ['weekly', 'monthly'];

/** Sends one email. `key` makes a repeat harmless: Resend drops a second one with the same key within 24 hours. */
export async function sendMail(mail, message, key, fetchFn = fetch) {
  const res = await fetchFn('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${mail.resendKey}`, 'Content-Type': 'application/json', ...(key && { 'Idempotency-Key': key }) },
    body: JSON.stringify({ from: mail.from, ...message }),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.ok) return;
  const body = await res.json().catch(() => ({}));
  // The first try did get through, and a workout has arrived since, so the text differs.
  if (body.name === 'invalid_idempotent_request') return;
  // Resend's messages can quote an address, and this ends up in the log.
  throw new Error(`Resend answered ${res.status}: ${String(body.message ?? 'no reason given').replace(/\S+@\S+/g, '(address)').slice(0, 300)}`);
}

export function createMailer(pool, config, auth, { log = console, fetchFn = fetch } = {}) {
  const mail = config.mail;

  async function person(id) {
    const r = await pool.query(
      `SELECT id, name, names, email, units, status, link_version, mail_weekly, mail_monthly FROM profiles
       WHERE id = $1 AND deleted_at IS NULL`, [idParam(id, 'id')]);
    if (!r.rowCount) throw notFound('No such profile.');
    return r.rows[0];
  }

  async function choices(id, { admin = false } = {}) {
    const p = await person(id);
    const out = { configured: Boolean(mail), has_address: Boolean(p.email), weekly: p.mail_weekly, monthly: p.mail_monthly };
    if (admin) out.link_path = `/#/me/${await auth.personalToken(p.id, p.link_version)}`;
    return out;
  }

  /** Turning an email on is the person's own choice; an admin can only turn one off. */
  async function choose(id, body, { admin = false } = {}) {
    const p = await person(id);
    for (const k of KINDS) {
      const v = body?.[k];
      if (v === undefined) continue;
      if (typeof v !== 'boolean') throw badRequest(`${k} must be true or false.`);
      if (v && admin && !p[`mail_${k}`]) throw new HttpError(403, 'Only the person can turn their emails on, from their own link.');
      if (v && !p.email) throw badRequest('There is no email address to send to. An admin can add one.');
      p[`mail_${k}`] = v;
    }
    await pool.query('UPDATE profiles SET mail_weekly = $2, mail_monthly = $3, updated_at = now() WHERE id = $1', [p.id, p.mail_weekly, p.mail_monthly]);
    return choices(id, { admin });
  }

  async function resetLink(id) {
    const p = await person(id);
    await pool.query('UPDATE profiles SET link_version = link_version + 1 WHERE id = $1', [p.id]);
    return choices(id, { admin: true });
  }

  async function summary(p, period) {
    const link = `${mail.publicUrl}/#/me/${await auth.personalToken(p.id, p.link_version)}`;
    const data = await loadSummary(pool, p.id, period, mail.timeZone);
    return { to: [p.email], ...renderSummary(data, { name: p.names?.en ?? p.name, units: p.units, link }) };
  }

  /** Sends the last summary again, marked as a test. Only to someone who has asked for it. */
  async function sendTest(id) {
    if (!mail) throw new HttpError(409, "Email isn't set up on this hub.");
    const p = await person(id);
    const kind = KINDS.find((k) => p[`mail_${k}`]);
    if (!kind || !p.email) throw new HttpError(409, 'This person has not turned emails on.');
    const m = await summary(p, lastPeriod(kind, new Date(), mail.timeZone));
    try {
      await sendMail(mail, { ...m, subject: `Test: ${m.subject}` }, null, fetchFn);
    } catch (e) {
      throw new HttpError(502, `The email was not sent. ${e.message}`);
    }
    return { sent: true };
  }

  /** Sends what is due. Safe to run at any time, and from two hubs at once. */
  async function sendDue(now = new Date()) {
    if (!mail) return 0;
    let sent = 0;
    for (const period of duePeriods(now, mail.timeZone)) {
      const people = await pool.query(
        `SELECT id FROM profiles WHERE deleted_at IS NULL AND status = 'active' AND email IS NOT NULL AND mail_${period.kind} ORDER BY id`);
      for (const { id } of people.rows) {
        // Claimed before sending. Only a known failure is tried again: hourly, and within Resend's 24 hours.
        const claim = await pool.query(
          `INSERT INTO mail_log (profile_id, kind, period) VALUES ($1, $2, $3)
           ON CONFLICT (profile_id, kind, period) DO UPDATE SET status = 'sending', attempts = mail_log.attempts + 1, updated_at = now()
           WHERE mail_log.status = 'failed' AND mail_log.attempts < 12 AND mail_log.updated_at < now() - interval '1 hour'
           RETURNING attempts`, [id, period.kind, period.from]);
        if (!claim.rowCount) continue;
        let error = null;
        try {
          await sendMail(mail, await summary(await person(id), period), `pulse-${period.kind}-${period.from}-${id}`, fetchFn);
          sent++;
        } catch (e) {
          error = e.message;
          log.error?.(`${period.kind} email for person ${id} not sent: ${error}`);
        }
        await pool.query(
          'UPDATE mail_log SET status = $4, error = $5, updated_at = now() WHERE profile_id = $1 AND kind = $2 AND period = $3',
          [id, period.kind, period.from, error ? 'failed' : 'sent', error]);
      }
    }
    return sent;
  }

  async function status() {
    const r = await pool.query(
      `SELECT m.profile_id::text, p.name, m.kind, to_char(m.period, 'YYYY-MM-DD') AS period, m.status, m.error, m.updated_at
       FROM mail_log m JOIN profiles p ON p.id = m.profile_id ORDER BY m.updated_at DESC LIMIT 20`);
    return { configured: Boolean(mail), log: r.rows };
  }

  return { choices, choose, resetLink, sendTest, sendDue, status };
}
