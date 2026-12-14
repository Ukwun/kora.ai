DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM payments
    WHERE provider_reference IS NOT NULL
    GROUP BY provider, provider_reference
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate payment provider references exist; resolve them before applying migration 008';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS payments_provider_reference_uidx
  ON payments (provider, provider_reference)
  WHERE provider_reference IS NOT NULL;
