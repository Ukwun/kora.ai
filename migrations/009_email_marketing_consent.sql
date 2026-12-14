ALTER TABLE users
  ADD COLUMN IF NOT EXISTS marketing_email_opt_in BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS marketing_email_opt_in_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS marketing_email_opt_out_at TIMESTAMPTZ;

ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS marketing_email_opt_in BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS marketing_email_opt_in_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS marketing_email_opt_out_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS marketing_consent_evidence TEXT;
