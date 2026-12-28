-- Opt-in summary emails. Everyone starts with them off.
-- link_version is part of a person's private link: raising it makes their old links stop working.
ALTER TABLE profiles
  ADD COLUMN link_version integer NOT NULL DEFAULT 1,
  ADD COLUMN mail_weekly  boolean NOT NULL DEFAULT false,
  ADD COLUMN mail_monthly boolean NOT NULL DEFAULT false;

-- One row per email, written before it is sent, so a restart can't send it twice.
-- 'sending' that stays that way: the hub stopped midway, and it isn't known whether the email went out.
CREATE TABLE mail_log (
  profile_id bigint NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('weekly', 'monthly')),
  period     date NOT NULL,
  status     text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'failed')),
  attempts   integer NOT NULL DEFAULT 1,
  error      text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (profile_id, kind, period)
);
