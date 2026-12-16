import { readDatabase, writeDatabase, type ActivityEvent, type Customer, type Invoice, type Payment, type Task } from "./store";
import { deleteStructuredEntityMemory, recordStructuredEntityMemory } from "./business-memory-records";
import { postgresEnabled, query, withTransaction } from "./db";
import { publishActivityEvent } from "./realtime";

function createId(prefix: string) {
  return `${prefix}_${crypto.randomUUID()}`;
}

function normalizePostgresRecord(key: "customers" | "tasks" | "invoices" | "payments", row: Record<string, unknown>) {
  const common = { id: row.id, organizationId: row.organization_id, createdAt: row.created_at, updatedAt: row.updated_at };
  if (key === "customers") return { ...common, name: row.name, email: row.email, phone: row.phone, status: row.status, notes: row.notes, marketingEmailOptIn: row.marketing_email_opt_in, marketingEmailOptInAt: row.marketing_email_opt_in_at, marketingEmailOptOutAt: row.marketing_email_opt_out_at, marketingConsentEvidence: row.marketing_consent_evidence, createdBy: row.created_by } as Customer;
  if (key === "tasks") return { ...common, title: row.title, description: row.description, status: row.status, priority: row.priority, assignedTo: row.assigned_to, createdBy: row.created_by, dueAt: row.due_at } as Task;
  if (key === "invoices") return { ...common, customerId: row.customer_id, number: row.number, amount: Number(row.amount), currency: row.currency, status: row.status, dueAt: row.due_at, createdBy: row.created_by } as Invoice;
  return { ...common, invoiceId: row.invoice_id, customerId: row.customer_id, amount: Number(row.amount), currency: row.currency, provider: row.provider, providerReference: row.provider_reference, status: row.status, receivedAt: row.received_at } as Payment;
}

export async function listOrganizationRecords<T extends { organizationId: string }>(
  key: "customers" | "tasks" | "invoices" | "payments",
  organizationId: string,
  options: { limit?: number; offset?: number } = {},
): Promise<T[]> {
  const limit = Math.min(Math.max(options.limit ?? 200, 1), 1000);
  const offset = Math.max(options.offset ?? 0, 0);
  if (postgresEnabled) {
    const statements = {
      customers: `SELECT id, organization_id AS "organizationId", name, email, phone, status, notes, marketing_email_opt_in AS "marketingEmailOptIn", marketing_email_opt_in_at AS "marketingEmailOptInAt", marketing_email_opt_out_at AS "marketingEmailOptOutAt", marketing_consent_evidence AS "marketingConsentEvidence", created_by AS "createdBy", created_at AS "createdAt", updated_at AS "updatedAt" FROM customers WHERE organization_id = $1 ORDER BY created_at DESC`,
      tasks: `SELECT id, organization_id AS "organizationId", title, description, status, priority, assigned_to AS "assignedTo", created_by AS "createdBy", due_at AS "dueAt", created_at AS "createdAt", updated_at AS "updatedAt" FROM tasks WHERE organization_id = $1 ORDER BY created_at DESC`,
      invoices: `SELECT id, organization_id AS "organizationId", customer_id AS "customerId", number, amount::float8 AS amount, currency, status, due_at AS "dueAt", created_by AS "createdBy", created_at AS "createdAt", updated_at AS "updatedAt" FROM invoices WHERE organization_id = $1 ORDER BY created_at DESC`,
      payments: `SELECT id, organization_id AS "organizationId", invoice_id AS "invoiceId", customer_id AS "customerId", amount::float8 AS amount, currency, provider, provider_reference AS "providerReference", status, received_at AS "receivedAt", created_at AS "createdAt" FROM payments WHERE organization_id = $1 ORDER BY created_at DESC`,
    } as const;
    const result = await query<T>(`${statements[key]} LIMIT $2 OFFSET $3`, [organizationId, limit, offset]);
    return result.rows;
  }
  const database = await readDatabase();
  return database[key].filter((record) => record.organizationId === organizationId).slice(offset, offset + limit) as unknown as T[];
}

export async function listOrganizationActivity(organizationId: string, options: { limit?: number; offset?: number } = {}): Promise<ActivityEvent[]> {
  const limit = Math.min(Math.max(options.limit ?? 200, 1), 1000);
  const offset = Math.max(options.offset ?? 0, 0);
  if (postgresEnabled) {
    const result = await query<ActivityEvent>(`SELECT activity_events.id, activity_events.organization_id AS "organizationId", activity_events.actor_user_id AS "actorUserId", users.name AS "actorName", activity_events.type, activity_events.entity_type AS "entityType", activity_events.entity_id AS "entityId", activity_events.payload, activity_events.created_at AS "createdAt" FROM activity_events LEFT JOIN users ON users.id = activity_events.actor_user_id WHERE activity_events.organization_id = $1 ORDER BY activity_events.created_at DESC LIMIT $2 OFFSET $3`, [organizationId, limit, offset]);
    return result.rows;
  }
  const database = await readDatabase();
  return database.activityEvents
    .filter((event) => event.organizationId === organizationId)
    .map((event) => ({
      ...event,
      actorName: database.users.find((user) => user.id === event.actorUserId)?.name,
    })).slice(offset, offset + limit);
}

export async function createCustomer(data: Omit<Customer, "id" | "createdAt" | "updatedAt">) {
  if (postgresEnabled) {
    const now = new Date().toISOString();
    const customer = await withTransaction(async (client) => {
      const id = createId("cus");
      const result = await client.query<Customer>(`INSERT INTO customers (id, organization_id, name, email, phone, status, notes, marketing_email_opt_in, marketing_email_opt_in_at, marketing_email_opt_out_at, marketing_consent_evidence, created_by, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$13) RETURNING id, organization_id AS "organizationId", name, email, phone, status, notes, marketing_email_opt_in AS "marketingEmailOptIn", marketing_email_opt_in_at AS "marketingEmailOptInAt", marketing_email_opt_out_at AS "marketingEmailOptOutAt", marketing_consent_evidence AS "marketingConsentEvidence", created_by AS "createdBy", created_at AS "createdAt", updated_at AS "updatedAt"`, [id, data.organizationId, data.name, data.email ?? null, data.phone ?? null, data.status, data.notes ?? null, data.marketingEmailOptIn ?? false, data.marketingEmailOptInAt ?? null, data.marketingEmailOptOutAt ?? null, data.marketingConsentEvidence ?? null, data.createdBy, now]);
      const event = { id: createId("evt"), organizationId: data.organizationId, actorUserId: data.createdBy, type: "customer.created", entityType: "customer", entityId: id, payload: { name: data.name }, createdAt: now } satisfies ActivityEvent;
      await client.query("INSERT INTO activity_events (id, organization_id, actor_user_id, type, entity_type, entity_id, payload, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [event.id, event.organizationId, event.actorUserId, event.type, event.entityType, event.entityId, event.payload, now]);
      return { customer: result.rows[0], event };
    });
    await publishActivityEvent(customer.event);
    await mirrorMemory(customer.customer.organizationId, customer.customer.createdBy, "customer", customer.customer.id, customer.customer.name, customer.customer);
    return customer.customer;
  }
  const database = await readDatabase();
  const now = new Date().toISOString();
  const customer: Customer = { ...data, id: createId("cus"), createdAt: now, updatedAt: now };
  database.customers.push(customer);
  const event = await recordActivity(database, data.organizationId, data.createdBy, "customer.created", "customer", customer.id, { name: customer.name });
  await writeDatabase(database);
  await publishActivityEvent(event);
  await mirrorMemory(customer.organizationId, customer.createdBy, "customer", customer.id, customer.name, customer);
  return customer;
}

export async function createTask(data: Omit<Task, "id" | "createdAt" | "updatedAt">) {
  if (postgresEnabled) {
    const now = new Date().toISOString();
    const task = await withTransaction(async (client) => {
      const taskId = createId("task");
      const result = await client.query<Task>(`INSERT INTO tasks (id, organization_id, title, description, status, priority, assigned_to, created_by, due_at, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10) RETURNING id, organization_id AS "organizationId", title, description, status, priority, assigned_to AS "assignedTo", created_by AS "createdBy", due_at AS "dueAt", created_at AS "createdAt", updated_at AS "updatedAt"`, [taskId, data.organizationId, data.title, data.description ?? null, data.status, data.priority, data.assignedTo ?? null, data.createdBy, data.dueAt ?? null, now]);
      const event = { id: createId("evt"), organizationId: data.organizationId, actorUserId: data.createdBy, type: "task.created", entityType: "task", entityId: taskId, payload: { title: data.title }, createdAt: now } satisfies ActivityEvent;
      await client.query("INSERT INTO activity_events (id, organization_id, actor_user_id, type, entity_type, entity_id, payload, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [event.id, event.organizationId, event.actorUserId, event.type, event.entityType, event.entityId, event.payload, now]);
      return { task: result.rows[0], event };
    });
    await publishActivityEvent(task.event);
    await mirrorMemory(task.task.organizationId, task.task.createdBy, "task", task.task.id, task.task.title, task.task);
    return task.task;
  }
  const database = await readDatabase();
  const now = new Date().toISOString();
  const task: Task = { ...data, id: createId("task"), createdAt: now, updatedAt: now };
  database.tasks.push(task);
  const event = await recordActivity(database, data.organizationId, data.createdBy, "task.created", "task", task.id, { title: task.title });
  await writeDatabase(database);
  await publishActivityEvent(event);
  await mirrorMemory(task.organizationId, task.createdBy, "task", task.id, task.title, task);
  return task;
}

export async function createInvoice(data: Omit<Invoice, "id" | "createdAt" | "updatedAt">) {
  if (postgresEnabled) {
    const now = new Date().toISOString();
    const invoice = await withTransaction(async (client) => {
      const invoiceId = createId("inv");
      const result = await client.query<Invoice>(`INSERT INTO invoices (id, organization_id, customer_id, number, amount, currency, status, due_at, created_by, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10) RETURNING id, organization_id AS "organizationId", customer_id AS "customerId", number, amount::float8 AS amount, currency, status, due_at AS "dueAt", created_by AS "createdBy", created_at AS "createdAt", updated_at AS "updatedAt"`, [invoiceId, data.organizationId, data.customerId ?? null, data.number, data.amount, data.currency, data.status, data.dueAt ?? null, data.createdBy, now]);
      const event = { id: createId("evt"), organizationId: data.organizationId, actorUserId: data.createdBy, type: "invoice.created", entityType: "invoice", entityId: invoiceId, payload: { amount: data.amount, number: data.number }, createdAt: now } satisfies ActivityEvent;
      await client.query("INSERT INTO activity_events (id, organization_id, actor_user_id, type, entity_type, entity_id, payload, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [event.id, event.organizationId, event.actorUserId, event.type, event.entityType, event.entityId, event.payload, now]);
      return { invoice: result.rows[0], event };
    });
    await publishActivityEvent(invoice.event);
    await mirrorMemory(invoice.invoice.organizationId, invoice.invoice.createdBy, "invoice", invoice.invoice.id, invoice.invoice.number, invoice.invoice);
    return invoice.invoice;
  }
  const database = await readDatabase();
  const now = new Date().toISOString();
  const invoice: Invoice = { ...data, id: createId("inv"), createdAt: now, updatedAt: now };
  database.invoices.push(invoice);
  const event = await recordActivity(database, data.organizationId, data.createdBy, "invoice.created", "invoice", invoice.id, { amount: invoice.amount, number: invoice.number });
  await writeDatabase(database);
  await publishActivityEvent(event);
  await mirrorMemory(invoice.organizationId, invoice.createdBy, "invoice", invoice.id, invoice.number, invoice);
  return invoice;
}

export async function createPayment(data: Omit<Payment, "id" | "createdAt">, actorUserId = "system") {
  if (postgresEnabled) {
    const now = new Date().toISOString();
    const result = await withTransaction(async (client) => {
      const inserted = await client.query<Payment>(
        `INSERT INTO payments (id, organization_id, invoice_id, customer_id, amount, currency, provider, provider_reference, status, received_at, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (provider, provider_reference) WHERE provider_reference IS NOT NULL DO NOTHING
         RETURNING id, organization_id AS "organizationId", invoice_id AS "invoiceId", customer_id AS "customerId", amount::float8 AS amount, currency, provider, provider_reference AS "providerReference", status, received_at AS "receivedAt", created_at AS "createdAt"`,
        [createId("pay"), data.organizationId, data.invoiceId ?? null, data.customerId ?? null, data.amount, data.currency, data.provider, data.providerReference ?? null, data.status, data.receivedAt ?? null, now],
      );
      if (!inserted.rowCount && data.providerReference) {
        const existing = await client.query<Payment>(
          `SELECT id, organization_id AS "organizationId", invoice_id AS "invoiceId", customer_id AS "customerId", amount::float8 AS amount, currency, provider, provider_reference AS "providerReference", status, received_at AS "receivedAt", created_at AS "createdAt"
           FROM payments WHERE provider = $1 AND provider_reference = $2`,
          [data.provider, data.providerReference],
        );
        if (existing.rows[0]) return { payment: existing.rows[0], event: null };
      }
      const payment = inserted.rows[0];
      if (!payment) throw new Error("Payment could not be persisted.");
      const event: ActivityEvent = {
        id: createId("evt"),
        organizationId: data.organizationId,
        actorUserId,
        type: "payment.received",
        entityType: "payment",
        entityId: payment.id,
        payload: { amount: payment.amount },
        createdAt: now,
      };
      await client.query(
        "INSERT INTO activity_events (id, organization_id, actor_user_id, type, entity_type, entity_id, payload, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        [event.id, event.organizationId, actorUserId === "system" ? null : actorUserId, event.type, event.entityType, event.entityId, event.payload, now],
      );
      return { payment, event };
    });
    if (result.event) await publishActivityEvent(result.event);
    await mirrorMemory(result.payment.organizationId, actorUserId, "payment", result.payment.id, `Payment ${result.payment.providerReference ?? result.payment.id}`, result.payment);
    return result.payment;
  }

  const database = await readDatabase();
  const duplicate = data.providerReference
    ? database.payments.find((entry) => entry.provider === data.provider && entry.providerReference === data.providerReference)
    : undefined;
  if (duplicate) return duplicate;
  const payment: Payment = { ...data, id: createId("pay"), createdAt: new Date().toISOString() };
  database.payments.push(payment);
  const event = await recordActivity(database, data.organizationId, actorUserId, "payment.received", "payment", payment.id, { amount: payment.amount });
  await writeDatabase(database);
  await publishActivityEvent(event);
  await mirrorMemory(payment.organizationId, "system", "payment", payment.id, `Payment ${payment.providerReference ?? payment.id}`, payment);
  return payment;
}

export async function updateOrganizationRecord(
  key: "customers" | "tasks" | "invoices" | "payments",
  organizationId: string,
  id: string,
  changes: Record<string, unknown>,
  actorUserId = "system"
) {
  if (postgresEnabled) {
    const allowed = { customers: ["name", "email", "phone", "status", "notes", "marketingEmailOptIn", "marketingEmailOptInAt", "marketingEmailOptOutAt", "marketingConsentEvidence"], tasks: ["title", "description", "status", "priority", "assignedTo", "dueAt"], invoices: ["number", "amount", "currency", "status", "dueAt"], payments: ["status", "receivedAt"] }[key];
    const fields = Object.keys(changes).filter((field) => allowed.includes(field));
    if (!fields.length) return null;
    const columnMap: Record<string, string> = { marketingEmailOptIn: "marketing_email_opt_in", marketingEmailOptInAt: "marketing_email_opt_in_at", marketingEmailOptOutAt: "marketing_email_opt_out_at", marketingConsentEvidence: "marketing_consent_evidence", assignedTo: "assigned_to", dueAt: "due_at", receivedAt: "received_at" };
    const assignments = fields.map((field, index) => `${columnMap[field] ?? field}=$${index + 3}`);
    const values = fields.map((field) => changes[field]);
    const table = key;
    const result = await withTransaction(async (client) => {
      const updated = await client.query<Record<string, unknown>>(`UPDATE ${table} SET ${assignments.join(", ")}, updated_at=NOW() WHERE id=$1 AND organization_id=$2 RETURNING *`, [id, organizationId, ...values]);
      const record = updated.rows[0] ? normalizePostgresRecord(key, updated.rows[0]) : null;
      if (!record) return null;
      const event = { id: createId("evt"), organizationId, actorUserId, type: `${key.slice(0, -1)}.updated`, entityType: key.slice(0, -1), entityId: id, payload: { changedFields: fields }, createdAt: new Date().toISOString() } satisfies ActivityEvent;
      await client.query("INSERT INTO activity_events (id, organization_id, actor_user_id, type, entity_type, entity_id, payload, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [event.id, organizationId, actorUserId === "system" ? null : actorUserId, event.type, event.entityType, event.entityId, event.payload, event.createdAt]);
      return { record, event };
    });
    if (!result) return null;
    await publishActivityEvent(result.event);
    return result.record;
  }
  const database = await readDatabase();
  const records = database[key] as Array<{ id: string; organizationId: string; updatedAt?: string }>;
  const record = records.find((entry) => entry.id === id && entry.organizationId === organizationId);
  if (!record) return null;
  Object.assign(record, changes, { updatedAt: new Date().toISOString() });
  const event = await recordActivity(database, organizationId, actorUserId, `${key.slice(0, -1)}.updated`, key.slice(0, -1), id, { changedFields: Object.keys(changes) });
  await writeDatabase(database);
  await publishActivityEvent(event);
  const entityType = key === "customers" ? "customer" : key === "tasks" ? "task" : key === "invoices" ? "invoice" : "payment";
  await mirrorMemory(organizationId, "createdBy" in record ? String(record.createdBy) : "system", entityType, id, "title" in record ? String(record.title) : "number" in record ? String(record.number) : "name" in record ? String(record.name) : id, record);
  return record;
}

export async function deleteOrganizationRecord(
  key: "customers" | "tasks" | "invoices" | "payments",
  organizationId: string,
  id: string,
  actorUserId = "system"
) {
  if (postgresEnabled) {
    const table = key;
    const result = await withTransaction(async (client) => {
      const deleted = await client.query(`DELETE FROM ${table} WHERE id=$1 AND organization_id=$2 RETURNING id`, [id, organizationId]);
      if (!deleted.rowCount) return false;
      await client.query("INSERT INTO activity_events (id, organization_id, actor_user_id, type, entity_type, entity_id, payload, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())", [createId("evt"), organizationId, actorUserId === "system" ? null : actorUserId, `${key.slice(0, -1)}.deleted`, key.slice(0, -1), id, {}]);
      return true;
    });
    if (result) await deleteMemoryMirror(organizationId, key === "customers" ? "customer" : key === "tasks" ? "task" : key === "invoices" ? "invoice" : "payment", id);
    return result;
  }
  const database = await readDatabase();
  const records = database[key] as Array<{ id: string; organizationId: string }>;
  const index = records.findIndex((entry) => entry.id === id && entry.organizationId === organizationId);
  if (index < 0) return false;
  records.splice(index, 1);
  const event = await recordActivity(database, organizationId, actorUserId, `${key.slice(0, -1)}.deleted`, key.slice(0, -1), id, {});
  await writeDatabase(database);
  await publishActivityEvent(event);
  await deleteMemoryMirror(organizationId, key === "customers" ? "customer" : key === "tasks" ? "task" : key === "invoices" ? "invoice" : "payment", id);
  return true;
}

async function mirrorMemory(organizationId: string, createdBy: string, entityType: "customer" | "task" | "invoice" | "payment", entityId: string, title: string, data: Record<string, unknown>) {
  try {
    await recordStructuredEntityMemory({ organizationId, createdBy, entityType, entityId, title, summary: `${title} · ${entityType} record`, data });
  } catch (error) {
    console.error("Unable to mirror the saved record into business memory.", error);
  }
}

async function deleteMemoryMirror(organizationId: string, entityType: "customer" | "task" | "invoice" | "payment", entityId: string) {
  try {
    await deleteStructuredEntityMemory(organizationId, entityType, entityId, "system");
  } catch (error) {
    console.error("Unable to remove the deleted record from business memory.", error);
  }
}

async function recordActivity(
  database: Awaited<ReturnType<typeof readDatabase>>,
  organizationId: string,
  actorUserId: string,
  type: string,
  entityType: string,
  entityId: string,
  payload: Record<string, unknown>
): Promise<ActivityEvent> {
  const event: ActivityEvent = {
    id: createId("evt"),
    organizationId,
    actorUserId,
    type,
    entityType,
    entityId,
    payload,
    createdAt: new Date().toISOString(),
  };
  database.activityEvents.push(event);
  return event;
}
