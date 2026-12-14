ALTER TABLE whatsapp_messages
  ADD COLUMN IF NOT EXISTS template_id TEXT REFERENCES whatsapp_templates(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS whatsapp_consents (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
  phone TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('unknown', 'opted_in', 'opted_out')),
  source TEXT NOT NULL,
  evidence TEXT NOT NULL,
  provider_message_id TEXT,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, phone)
);

CREATE INDEX IF NOT EXISTS whatsapp_consents_customer_idx
  ON whatsapp_consents(organization_id, customer_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS whatsapp_messages_provider_status_idx
  ON whatsapp_messages(provider_message_id, status)
  WHERE provider_message_id IS NOT NULL;
