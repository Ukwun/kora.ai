import fs from "fs/promises";
import path from "path";
import { createHash } from "node:crypto";
import bcrypt from "bcryptjs";
import type { BusinessProfile } from "./business-profile";
import { postgresEnabled, query, withTransaction } from "./db";
import { isProductionRuntime } from "./database-config";
import { recordStructuredEntityMemory } from "./business-memory-records";
import type { BusinessMemoryRecord, MemoryAuditEvent } from "./business-memory-records";

export type UserRole = "owner" | "admin" | "manager" | "employee";

export type BusinessUser = {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  title?: string;
  organizationId: string;
  createdAt: string;
  emailVerified: boolean;
  accountStatus: "active" | "suspended";
  marketingEmailOptIn?: boolean;
  marketingEmailOptInAt?: string;
  marketingEmailOptOutAt?: string;
};

export type Organization = {
  id: string;
  name: string;
  industry: string;
  timezone: string;
  currency: string;
  createdAt: string;
};

export type OnboardingState = {
  userId: string;
  businessName: string;
  industry: string;
  goals: string[];
  tools: string[];
  challenges: string[];
  createdAt: string;
};

export type Customer = {
  id: string;
  organizationId: string;
  name: string;
  email?: string;
  phone?: string;
  status: "active" | "inactive" | "at_risk";
  notes?: string;
  marketingEmailOptIn?: boolean;
  marketingEmailOptInAt?: string;
  marketingEmailOptOutAt?: string;
  marketingConsentEvidence?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type Task = {
  id: string;
  organizationId: string;
  title: string;
  description?: string;
  status: "todo" | "in_progress" | "done";
  priority: "low" | "medium" | "high";
  assignedTo?: string;
  createdBy: string;
  dueAt?: string;
  createdAt: string;
  updatedAt: string;
};

export type Invoice = {
  id: string;
  organizationId: string;
  customerId?: string;
  number: string;
  amount: number;
  currency: string;
  status: "draft" | "sent" | "paid" | "overdue" | "cancelled";
  dueAt?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type Payment = {
  id: string;
  organizationId: string;
  invoiceId?: string;
  customerId?: string;
  amount: number;
  currency: string;
  provider: string;
  providerReference?: string;
  status: "pending" | "received" | "failed" | "refunded";
  receivedAt?: string;
  createdAt: string;
};

export type ActivityEvent = {
  id: string;
  organizationId: string;
  actorUserId: string;
  actorName?: string;
  type: string;
  entityType: string;
  entityId?: string;
  payload: Record<string, unknown>;
  createdAt: string;
};

export type Membership = {
  id: string;
  organizationId: string;
  userId?: string;
  email: string;
  role: UserRole;
  status: "active" | "invited" | "revoked";
  token?: string;
  expiresAt?: string;
  createdAt: string;
};

export type PasswordResetToken = {
  tokenHash: string;
  userId: string;
  expiresAt: string;
  usedAt?: string;
};

export type EmailVerificationToken = { tokenHash: string; userId: string; expiresAt: string; usedAt?: string };

export type BillingSubscription = {
  organizationId: string;
  plan: "starter" | "growth" | "business";
  status: "trial" | "active" | "past_due" | "cancelled";
  provider?: string;
  providerCustomerId?: string;
  providerSubscriptionId?: string;
  currentPeriodEnd?: string;
  seatLimit: number;
  updatedAt: string;
};

export type ChatThread = {
  id: string;
  organizationId: string;
  participants: string[];
  createdBy: string;
  status: "pending" | "active" | "rejected";
  createdAt: string;
  updatedAt: string;
};

export type ChatMessage = {
  id: string;
  threadId: string;
  organizationId: string;
  senderId: string;
  senderName: string;
  content: string;
  attachment?: {
    kind: "file" | "image" | "video" | "pdf";
    name: string;
    url?: string;
    sizeLabel?: string;
  } | null;
  createdAt: string;
  status: "sent" | "delivered" | "read";
};

export type AppDatabase = {
  schemaVersion: number;
  organizations: Organization[];
  users: BusinessUser[];
  onboarding: OnboardingState[];
  profiles: BusinessProfile[];
  customers: Customer[];
  tasks: Task[];
  invoices: Invoice[];
  payments: Payment[];
  activityEvents: ActivityEvent[];
  memberships: Membership[];
  passwordResetTokens: PasswordResetToken[];
  emailVerificationTokens: EmailVerificationToken[];
  billingSubscriptions: BillingSubscription[];
  chatThreads: ChatThread[];
  chatMessages: ChatMessage[];
  businessMemoryRecords: BusinessMemoryRecord[];
  businessMemoryAuditEvents: MemoryAuditEvent[];
};

const dataDir = path.join(process.cwd(), "data");
const dbPath = path.join(dataDir, "app-db.json");
const storeGlobal = globalThis as typeof globalThis & {
  koraDevelopmentDatabaseWriteQueue?: Promise<void>;
};

async function replaceDevelopmentDatabase(data: AppDatabase) {
  const write = async () => {
    const temporaryPath = `${dbPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
    await fs.writeFile(temporaryPath, JSON.stringify(data, null, 2), "utf-8");
    await fs.rename(temporaryPath, dbPath);
  };
  const pendingWrite = (storeGlobal.koraDevelopmentDatabaseWriteQueue ?? Promise.resolve()).then(write, write);
  storeGlobal.koraDevelopmentDatabaseWriteQueue = pendingWrite.then(() => undefined, () => undefined);
  await pendingWrite;
}

function assertProductionDatabase() {
  if (isProductionRuntime() && !postgresEnabled) {
    throw new Error("DATABASE_URL is required in production; refusing to use file storage");
  }
  if (!isProductionRuntime() && process.env.ALLOW_DEVELOPMENT_FILE_STORE === "false") {
    throw new Error("Development file storage is disabled; configure DATABASE_URL for this environment.");
  }
}

function defaultDatabaseForDevelopment(): AppDatabase {
  return {
    schemaVersion: 1,
    organizations: defaultOrganizations,
    users: defaultUsers,
    onboarding: [],
    profiles: [],
    customers: [],
    tasks: [],
    invoices: [],
    payments: [],
    activityEvents: [],
    memberships: defaultUsers.map((user) => ({ id: `mem_${user.id}`, organizationId: user.organizationId, userId: user.id, email: user.email, role: user.role, status: "active", createdAt: user.createdAt })),
    passwordResetTokens: [],
    emailVerificationTokens: [],
    billingSubscriptions: [],
    chatThreads: [],
    chatMessages: [],
    businessMemoryRecords: [],
    businessMemoryAuditEvents: [],
  };
}

const defaultOrganizations: Organization[] = [
  {
    id: "org_kora_1",
    name: "Kora Works Ltd",
    industry: "Operations & Services",
    timezone: "Africa/Lagos",
    currency: "NGN",
    createdAt: new Date().toISOString(),
  },
];

const defaultUsers: BusinessUser[] = [
  {
    id: "user_demo_1",
    name: "John Akinrinde",
    email: "demo@kora.ng",
    passwordHash: bcrypt.hashSync("demo1234", 10),
    role: "owner",
    title: "Founder & CEO",
    organizationId: "org_kora_1",
    emailVerified: true,
    accountStatus: "active",
    createdAt: new Date().toISOString(),
  },
  {
    id: "user_demo_2",
    name: "Aisha Bello",
    email: "ops@kora.ng",
    passwordHash: bcrypt.hashSync("demo1234", 10),
    role: "admin",
    title: "Operations Lead",
    organizationId: "org_kora_1",
    emailVerified: true,
    accountStatus: "active",
    createdAt: new Date().toISOString(),
  },
  {
    id: "user_demo_3",
    name: "Musa Danjuma",
    email: "sales@kora.ng",
    passwordHash: bcrypt.hashSync("demo1234", 10),
    role: "manager",
    title: "Sales Manager",
    organizationId: "org_kora_1",
    emailVerified: true,
    accountStatus: "active",
    createdAt: new Date().toISOString(),
  },
];

const defaultDatabase = defaultDatabaseForDevelopment();

export async function ensureDatabase() {
  assertProductionDatabase();
  if (postgresEnabled) return;
  await fs.mkdir(dataDir, { recursive: true });

  try {
    await fs.access(dbPath);
  } catch {
    await replaceDevelopmentDatabase(defaultDatabase);
  }
}

export async function readDatabase(): Promise<AppDatabase> {
  if (postgresEnabled) return readPostgresDatabase();
  await ensureDatabase();

  const raw = await fs.readFile(dbPath, "utf-8");
  try {
    const parsed = JSON.parse(raw) as AppDatabase;
    const users = (parsed.users ?? defaultDatabase.users).map((user) => ({ ...user, emailVerified: user.emailVerified ?? true, accountStatus: user.accountStatus ?? "active", marketingEmailOptIn: user.marketingEmailOptIn ?? false }));
    const customers = (parsed.customers ?? defaultDatabase.customers).map((customer) => ({ ...customer, marketingEmailOptIn: customer.marketingEmailOptIn ?? false }));
    const memberships = parsed.memberships ?? [];
    if (!parsed.schemaVersion || parsed.schemaVersion < 1) {
      for (const user of users) {
        if (!memberships.some((membership) => membership.userId === user.id && membership.organizationId === user.organizationId)) memberships.push({ id: `mem_${user.id}`, organizationId: user.organizationId, userId: user.id, email: user.email, role: user.role, status: "active", createdAt: user.createdAt });
      }
    }
    const database = {
      schemaVersion: 1,
      organizations: parsed.organizations ?? defaultDatabase.organizations,
      users,
      onboarding: parsed.onboarding ?? defaultDatabase.onboarding,
      profiles: parsed.profiles ?? defaultDatabase.profiles,
      customers,
      tasks: parsed.tasks ?? defaultDatabase.tasks,
      invoices: parsed.invoices ?? defaultDatabase.invoices,
      payments: parsed.payments ?? defaultDatabase.payments,
      activityEvents: parsed.activityEvents ?? defaultDatabase.activityEvents,
      memberships,
      passwordResetTokens: parsed.passwordResetTokens ?? defaultDatabase.passwordResetTokens,
      emailVerificationTokens: parsed.emailVerificationTokens ?? defaultDatabase.emailVerificationTokens,
      billingSubscriptions: parsed.billingSubscriptions ?? defaultDatabase.billingSubscriptions,
      chatThreads: parsed.chatThreads ?? defaultDatabase.chatThreads,
      chatMessages: parsed.chatMessages ?? defaultDatabase.chatMessages,
      businessMemoryRecords: parsed.businessMemoryRecords ?? defaultDatabase.businessMemoryRecords,
      businessMemoryAuditEvents: parsed.businessMemoryAuditEvents ?? defaultDatabase.businessMemoryAuditEvents,
    };
    if (!parsed.schemaVersion || parsed.schemaVersion < 1) await writeDatabase(database);
    return database;
  } catch {
    await replaceDevelopmentDatabase(defaultDatabase);
    return defaultDatabase;
  }
}

export async function writeDatabase(data: AppDatabase) {
  if (postgresEnabled) return writePostgresDatabase(data);
  await ensureDatabase();
  await replaceDevelopmentDatabase(data);
}

async function readPostgresDatabase(): Promise<AppDatabase> {
  const [organizations, users, onboarding, profiles, customers, tasks, invoices, payments, activityEvents, memberships, passwordResetTokens, emailVerificationTokens, billingSubscriptions] = await Promise.all([
    query<Organization>("SELECT id, name, industry, timezone, currency, created_at AS \"createdAt\" FROM organizations"),
    query<BusinessUser>("SELECT id, name, email, password_hash AS \"passwordHash\", role, title, organization_id AS \"organizationId\", created_at AS \"createdAt\", email_verified AS \"emailVerified\", account_status AS \"accountStatus\", marketing_email_opt_in AS \"marketingEmailOptIn\", marketing_email_opt_in_at AS \"marketingEmailOptInAt\", marketing_email_opt_out_at AS \"marketingEmailOptOutAt\" FROM users"),
    query<OnboardingState>("SELECT user_id AS \"userId\", business_name AS \"businessName\", industry, goals, tools, challenges, created_at AS \"createdAt\" FROM onboarding_states"),
    query<{ id: string; userId: string; organizationId: string; data: Partial<BusinessProfile>; createdAt: string; updatedAt: string }>("SELECT id, user_id AS \"userId\", organization_id AS \"organizationId\", data, created_at AS \"createdAt\", updated_at AS \"updatedAt\" FROM business_profiles"),
    query<Customer>("SELECT id, organization_id AS \"organizationId\", name, email, phone, status, notes, marketing_email_opt_in AS \"marketingEmailOptIn\", marketing_email_opt_in_at AS \"marketingEmailOptInAt\", marketing_email_opt_out_at AS \"marketingEmailOptOutAt\", marketing_consent_evidence AS \"marketingConsentEvidence\", created_by AS \"createdBy\", created_at AS \"createdAt\", updated_at AS \"updatedAt\" FROM customers"),
    query<Task>("SELECT id, organization_id AS \"organizationId\", title, description, status, priority, assigned_to AS \"assignedTo\", created_by AS \"createdBy\", due_at AS \"dueAt\", created_at AS \"createdAt\", updated_at AS \"updatedAt\" FROM tasks"),
    query<Invoice>("SELECT id, organization_id AS \"organizationId\", customer_id AS \"customerId\", number, amount::float8 AS amount, currency, status, due_at AS \"dueAt\", created_by AS \"createdBy\", created_at AS \"createdAt\", updated_at AS \"updatedAt\" FROM invoices"),
    query<Payment>("SELECT id, organization_id AS \"organizationId\", invoice_id AS \"invoiceId\", customer_id AS \"customerId\", amount::float8 AS amount, currency, provider, provider_reference AS \"providerReference\", status, received_at AS \"receivedAt\", created_at AS \"createdAt\" FROM payments"),
    query<ActivityEvent>("SELECT id, organization_id AS \"organizationId\", actor_user_id AS \"actorUserId\", type, entity_type AS \"entityType\", entity_id AS \"entityId\", payload, created_at AS \"createdAt\" FROM activity_events"),
    query<Membership>("SELECT id, organization_id AS \"organizationId\", user_id AS \"userId\", email, role, status, invite_token AS token, invite_expires_at AS \"expiresAt\", COALESCE(invited_at, joined_at, NOW()) AS \"createdAt\" FROM memberships"),
    query<PasswordResetToken>("SELECT token_hash AS \"tokenHash\", user_id AS \"userId\", expires_at AS \"expiresAt\", used_at AS \"usedAt\" FROM password_reset_tokens"),
    query<EmailVerificationToken>("SELECT token_hash AS \"tokenHash\", user_id AS \"userId\", expires_at AS \"expiresAt\", used_at AS \"usedAt\" FROM email_verification_tokens"),
    query<BillingSubscription>("SELECT organization_id AS \"organizationId\", plan, status, provider, provider_customer_id AS \"providerCustomerId\", provider_subscription_id AS \"providerSubscriptionId\", current_period_end AS \"currentPeriodEnd\", seat_limit AS \"seatLimit\", updated_at AS \"updatedAt\" FROM billing_subscriptions"),
  ]);

  return {
    schemaVersion: 1,
    organizations: organizations.rows,
    users: users.rows,
    onboarding: onboarding.rows,
    profiles: profiles.rows.map(({ data, ...row }) => ({ ...row, ...data }) as BusinessProfile),
    customers: customers.rows,
    tasks: tasks.rows,
    invoices: invoices.rows,
    payments: payments.rows,
    activityEvents: activityEvents.rows,
    memberships: memberships.rows,
    passwordResetTokens: passwordResetTokens.rows,
    emailVerificationTokens: emailVerificationTokens.rows,
    billingSubscriptions: billingSubscriptions.rows,
    chatThreads: [],
    chatMessages: [],
    businessMemoryRecords: [],
    businessMemoryAuditEvents: [],
  };
}

async function writePostgresDatabase(data: AppDatabase) {
  await withTransaction(async (client) => {
    for (const organization of data.organizations) await client.query("INSERT INTO organizations (id, name, industry, timezone, currency, created_at) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, industry=EXCLUDED.industry, timezone=EXCLUDED.timezone, currency=EXCLUDED.currency", [organization.id, organization.name, organization.industry, organization.timezone, organization.currency, organization.createdAt]);
    for (const user of data.users) await client.query("INSERT INTO users (id, organization_id, name, email, password_hash, role, title, created_at, email_verified, account_status, marketing_email_opt_in, marketing_email_opt_in_at, marketing_email_opt_out_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (id) DO UPDATE SET organization_id=EXCLUDED.organization_id, name=EXCLUDED.name, email=EXCLUDED.email, password_hash=EXCLUDED.password_hash, role=EXCLUDED.role, title=EXCLUDED.title, email_verified=EXCLUDED.email_verified, account_status=EXCLUDED.account_status, marketing_email_opt_in=EXCLUDED.marketing_email_opt_in, marketing_email_opt_in_at=EXCLUDED.marketing_email_opt_in_at, marketing_email_opt_out_at=EXCLUDED.marketing_email_opt_out_at", [user.id, user.organizationId, user.name, user.email, user.passwordHash, user.role, user.title ?? null, user.createdAt, user.emailVerified, user.accountStatus, user.marketingEmailOptIn ?? false, user.marketingEmailOptInAt ?? null, user.marketingEmailOptOutAt ?? null]);
    for (const profile of data.profiles) {
      const { id, userId, organizationId, createdAt, updatedAt, ...profileData } = profile;
      await client.query("INSERT INTO business_profiles (id, user_id, organization_id, data, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO UPDATE SET data=EXCLUDED.data, updated_at=EXCLUDED.updated_at", [id, userId, organizationId, profileData, createdAt, updatedAt]);
    }
    for (const entry of data.onboarding) await client.query("INSERT INTO onboarding_states (user_id, business_name, industry, goals, tools, challenges, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (user_id) DO UPDATE SET business_name=EXCLUDED.business_name, industry=EXCLUDED.industry, goals=EXCLUDED.goals, tools=EXCLUDED.tools, challenges=EXCLUDED.challenges", [entry.userId, entry.businessName, entry.industry, entry.goals, entry.tools, entry.challenges, entry.createdAt]);
    for (const customer of data.customers) await client.query("INSERT INTO customers (id, organization_id, name, email, phone, status, notes, marketing_email_opt_in, marketing_email_opt_in_at, marketing_email_opt_out_at, marketing_consent_evidence, created_by, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, email=EXCLUDED.email, phone=EXCLUDED.phone, status=EXCLUDED.status, notes=EXCLUDED.notes, marketing_email_opt_in=EXCLUDED.marketing_email_opt_in, marketing_email_opt_in_at=EXCLUDED.marketing_email_opt_in_at, marketing_email_opt_out_at=EXCLUDED.marketing_email_opt_out_at, marketing_consent_evidence=EXCLUDED.marketing_consent_evidence, updated_at=EXCLUDED.updated_at", [customer.id, customer.organizationId, customer.name, customer.email ?? null, customer.phone ?? null, customer.status, customer.notes ?? null, customer.marketingEmailOptIn ?? false, customer.marketingEmailOptInAt ?? null, customer.marketingEmailOptOutAt ?? null, customer.marketingConsentEvidence ?? null, customer.createdBy, customer.createdAt, customer.updatedAt]);
    for (const task of data.tasks) await client.query("INSERT INTO tasks (id, organization_id, title, description, status, priority, assigned_to, created_by, due_at, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (id) DO UPDATE SET title=EXCLUDED.title, description=EXCLUDED.description, status=EXCLUDED.status, priority=EXCLUDED.priority, assigned_to=EXCLUDED.assigned_to, due_at=EXCLUDED.due_at, updated_at=EXCLUDED.updated_at", [task.id, task.organizationId, task.title, task.description ?? null, task.status, task.priority, task.assignedTo ?? null, task.createdBy, task.dueAt ?? null, task.createdAt, task.updatedAt]);
    for (const invoice of data.invoices) await client.query("INSERT INTO invoices (id, organization_id, customer_id, number, amount, currency, status, due_at, created_by, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (id) DO UPDATE SET customer_id=EXCLUDED.customer_id, number=EXCLUDED.number, amount=EXCLUDED.amount, currency=EXCLUDED.currency, status=EXCLUDED.status, due_at=EXCLUDED.due_at, updated_at=EXCLUDED.updated_at", [invoice.id, invoice.organizationId, invoice.customerId ?? null, invoice.number, invoice.amount, invoice.currency, invoice.status, invoice.dueAt ?? null, invoice.createdBy, invoice.createdAt, invoice.updatedAt]);
    for (const payment of data.payments) await client.query("INSERT INTO payments (id, organization_id, invoice_id, customer_id, amount, currency, provider, provider_reference, status, received_at, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (id) DO UPDATE SET invoice_id=EXCLUDED.invoice_id, customer_id=EXCLUDED.customer_id, amount=EXCLUDED.amount, currency=EXCLUDED.currency, provider=EXCLUDED.provider, provider_reference=EXCLUDED.provider_reference, status=EXCLUDED.status, received_at=EXCLUDED.received_at", [payment.id, payment.organizationId, payment.invoiceId ?? null, payment.customerId ?? null, payment.amount, payment.currency, payment.provider, payment.providerReference ?? null, payment.status, payment.receivedAt ?? null, payment.createdAt]);
    for (const event of data.activityEvents) await client.query("INSERT INTO activity_events (id, organization_id, actor_user_id, type, entity_type, entity_id, payload, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (id) DO UPDATE SET payload=EXCLUDED.payload", [event.id, event.organizationId, event.actorUserId, event.type, event.entityType, event.entityId ?? null, event.payload, event.createdAt]);
    for (const membership of data.memberships) await client.query("INSERT INTO memberships (id, organization_id, user_id, email, role, status, invited_at, invite_token, invite_expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (id) DO UPDATE SET user_id=EXCLUDED.user_id, email=EXCLUDED.email, role=EXCLUDED.role, status=EXCLUDED.status, invited_at=EXCLUDED.invited_at, invite_token=EXCLUDED.invite_token, invite_expires_at=EXCLUDED.invite_expires_at", [membership.id, membership.organizationId, membership.userId ?? null, membership.email, membership.role, membership.status, membership.createdAt, membership.token ?? null, membership.expiresAt ?? null]);
    for (const token of data.passwordResetTokens) await client.query("INSERT INTO password_reset_tokens (token_hash, user_id, expires_at, used_at) VALUES ($1,$2,$3,$4) ON CONFLICT (token_hash) DO UPDATE SET expires_at=EXCLUDED.expires_at, used_at=EXCLUDED.used_at", [token.tokenHash, token.userId, token.expiresAt, token.usedAt ?? null]);
    for (const token of data.emailVerificationTokens) await client.query("INSERT INTO email_verification_tokens (token_hash, user_id, expires_at, used_at) VALUES ($1,$2,$3,$4) ON CONFLICT (token_hash) DO UPDATE SET expires_at=EXCLUDED.expires_at, used_at=EXCLUDED.used_at", [token.tokenHash, token.userId, token.expiresAt, token.usedAt ?? null]);
    for (const subscription of data.billingSubscriptions) await client.query("INSERT INTO billing_subscriptions (organization_id, plan, status, provider, provider_customer_id, provider_subscription_id, current_period_end, seat_limit, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (organization_id) DO UPDATE SET plan=EXCLUDED.plan, status=EXCLUDED.status, provider=EXCLUDED.provider, provider_customer_id=EXCLUDED.provider_customer_id, provider_subscription_id=EXCLUDED.provider_subscription_id, current_period_end=EXCLUDED.current_period_end, seat_limit=EXCLUDED.seat_limit, updated_at=EXCLUDED.updated_at", [subscription.organizationId, subscription.plan, subscription.status, subscription.provider ?? null, subscription.providerCustomerId ?? null, subscription.providerSubscriptionId ?? null, subscription.currentPeriodEnd ?? null, subscription.seatLimit, subscription.updatedAt]);
  });
}

export async function findUserByEmail(email: string) {
  if (postgresEnabled) {
    const result = await query<BusinessUser>(`SELECT id, name, email, password_hash AS "passwordHash", role, title, organization_id AS "organizationId", created_at AS "createdAt", email_verified AS "emailVerified", account_status AS "accountStatus", marketing_email_opt_in AS "marketingEmailOptIn", marketing_email_opt_in_at AS "marketingEmailOptInAt", marketing_email_opt_out_at AS "marketingEmailOptOutAt" FROM users WHERE LOWER(email) = $1 LIMIT 1`, [email.toLowerCase()]);
    return result.rows[0] ?? null;
  }
  const db = await readDatabase();
  return db.users.find((user) => user.email.toLowerCase() === email.toLowerCase()) ?? null;
}

export async function listUserMemberships(userId: string) {
  if (postgresEnabled) {
    const result = await query<Membership>(`SELECT id, organization_id AS "organizationId", user_id AS "userId", email, role, status, COALESCE(joined_at, invited_at, NOW()) AS "createdAt" FROM memberships WHERE user_id = $1 AND status = 'active' ORDER BY joined_at ASC`, [userId]);
    return result.rows;
  }
  const database = await readDatabase();
  return database.memberships.filter((membership) => membership.userId === userId && membership.status === "active");
}

export async function addOrganizationMembership(user: BusinessUser, organizationId: string, role: UserRole = "owner") {
  const membership: Membership = { id: `mem_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`, organizationId, userId: user.id, email: user.email, role, status: "active", createdAt: new Date().toISOString() };
  if (postgresEnabled) {
    await query(`INSERT INTO memberships (id, organization_id, user_id, email, role, status, joined_at) VALUES ($1,$2,$3,$4,$5,'active',NOW())`, [membership.id, organizationId, user.id, user.email, role]);
    return membership;
  }
  const database = await readDatabase();
  database.memberships.push(membership);
  await writeDatabase(database);
  return membership;
}

export async function acceptOrganizationInvite(token: string, user: BusinessUser) {
  const tokenHash = createHash("sha256").update(token).digest("hex");
  if (postgresEnabled) {
    return withTransaction(async (client) => {
      const inviteResult = await client.query<Membership>(`SELECT id, organization_id AS "organizationId", user_id AS "userId", email, role, status FROM memberships WHERE invite_token = $1 AND LOWER(email) = LOWER($2) AND status = 'invited' AND invite_expires_at > NOW() FOR UPDATE`, [tokenHash, user.email]);
      const invite = inviteResult.rows[0];
      if (!invite) return null;
      const current = await client.query<Membership>(`SELECT id FROM memberships WHERE organization_id = $1 AND user_id = $2 AND status = 'active' LIMIT 1`, [invite.organizationId, user.id]);
      if (current.rowCount) {
        await client.query(`UPDATE memberships SET role = $2 WHERE id = $1`, [current.rows[0].id, invite.role]);
        await client.query(`UPDATE memberships SET status = 'revoked', invite_token = NULL, invite_expires_at = NULL WHERE id = $1`, [invite.id]);
        return { ...invite, id: current.rows[0].id, userId: user.id, status: "active" as const };
      }
      const accepted = await client.query<Membership>(`UPDATE memberships SET user_id = $2, status = 'active', joined_at = NOW(), invite_token = NULL, invite_expires_at = NULL WHERE id = $1 RETURNING id, organization_id AS "organizationId", user_id AS "userId", email, role, status, NOW() AS "createdAt"`, [invite.id, user.id]);
      return accepted.rows[0] ?? null;
    });
  }
  const database = await readDatabase();
  const invite = database.memberships.find((membership) => membership.token === tokenHash && membership.email.toLowerCase() === user.email.toLowerCase() && membership.status === "invited" && (!membership.expiresAt || Date.parse(membership.expiresAt) > Date.now()));
  if (!invite) return null;
  const existingMembership = database.memberships.find((membership) => membership.organizationId === invite.organizationId && membership.userId === user.id && membership.status === "active");
  if (existingMembership) {
    existingMembership.role = invite.role;
    invite.status = "revoked";
    invite.token = undefined;
    invite.expiresAt = undefined;
    await writeDatabase(database);
    return existingMembership;
  }
  invite.status = "active";
  invite.userId = user.id;
  invite.token = undefined;
  invite.expiresAt = undefined;
  await writeDatabase(database);
  return invite;
}

export async function findOrganizationById(id: string) {
  if (postgresEnabled) {
    const result = await query<Organization>(`SELECT id, name, industry, timezone, currency, created_at AS "createdAt" FROM organizations WHERE id = $1 LIMIT 1`, [id]);
    return result.rows[0] ?? null;
  }
  const db = await readDatabase();
  return db.organizations.find((organization) => organization.id === id) ?? null;
}

export async function updateUserOrganization(userId: string, organizationId: string) {
  const db = await readDatabase();
  const user = db.users.find((entry) => entry.id === userId);

  if (!user) {
    return null;
  }

  user.organizationId = organizationId;
  await writeDatabase(db);
  return user;
}

export async function createUser(data: {
  name: string;
  email: string;
  passwordHash: string;
  role?: UserRole;
  organizationId?: string;
  emailVerified?: boolean;
  marketingEmailOptIn?: boolean;
}) {
  const db = await readDatabase();
  const user: BusinessUser = {
    id: `user_${Math.random().toString(36).slice(2, 9)}_${Date.now().toString(36)}`,
    name: data.name,
    email: data.email.toLowerCase(),
    passwordHash: data.passwordHash,
    role: data.role ?? "owner",
    organizationId: data.organizationId ?? "org_kora_1",
    emailVerified: data.emailVerified ?? true,
    accountStatus: "active",
    marketingEmailOptIn: data.marketingEmailOptIn ?? false,
    marketingEmailOptInAt: data.marketingEmailOptIn ? new Date().toISOString() : undefined,
    createdAt: new Date().toISOString(),
  };

  db.users.push(user);
  db.memberships.push({ id: `mem_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`, organizationId: user.organizationId, userId: user.id, email: user.email, role: user.role, status: "active", createdAt: user.createdAt });
  await writeDatabase(db);
  return user;
}

export async function updateUserMarketingEmailPreference(userId: string, optIn: boolean) {
  const now = new Date().toISOString();
  if (postgresEnabled) {
    const result = await query<BusinessUser>(
      `UPDATE users
       SET marketing_email_opt_in = $2,
           marketing_email_opt_in_at = CASE WHEN $2 THEN $3 ELSE marketing_email_opt_in_at END,
           marketing_email_opt_out_at = CASE WHEN $2 THEN NULL ELSE $3 END
       WHERE id = $1
       RETURNING id, name, email, password_hash AS "passwordHash", role, title, organization_id AS "organizationId", created_at AS "createdAt", email_verified AS "emailVerified", account_status AS "accountStatus", marketing_email_opt_in AS "marketingEmailOptIn", marketing_email_opt_in_at AS "marketingEmailOptInAt", marketing_email_opt_out_at AS "marketingEmailOptOutAt"`,
      [userId, optIn, now],
    );
    return result.rows[0] ?? null;
  }
  const database = await readDatabase();
  const user = database.users.find((entry) => entry.id === userId);
  if (!user) return null;
  user.marketingEmailOptIn = optIn;
  if (optIn) {
    user.marketingEmailOptInAt = now;
    user.marketingEmailOptOutAt = undefined;
  } else {
    user.marketingEmailOptOutAt = now;
  }
  await writeDatabase(database);
  return user;
}

export async function createOrganization(data: {
  name: string;
  industry: string;
  timezone: string;
  currency: string;
}) {
  const db = await readDatabase();
  const organization: Organization = {
    id: `org_${Math.random().toString(36).slice(2, 9)}_${Date.now().toString(36)}`,
    name: data.name,
    industry: data.industry,
    timezone: data.timezone,
    currency: data.currency,
    createdAt: new Date().toISOString(),
  };

  db.organizations.push(organization);
  await writeDatabase(db);
  return organization;
}

export async function deleteOrganization(organizationId: string) {
  if (postgresEnabled) {
    const result = await query("DELETE FROM organizations WHERE id = $1", [organizationId]);
    return Boolean(result.rowCount);
  }
  const database = await readDatabase();
  const exists = database.organizations.some((organization) => organization.id === organizationId);
  if (!exists) return false;
  database.organizations = database.organizations.filter((organization) => organization.id !== organizationId);
  database.users = database.users.filter((user) => user.organizationId !== organizationId);
  database.onboarding = database.onboarding.filter((entry) => database.users.some((user) => user.id === entry.userId));
  database.profiles = database.profiles.filter((profile) => profile.organizationId !== organizationId);
  database.customers = database.customers.filter((entry) => entry.organizationId !== organizationId);
  database.tasks = database.tasks.filter((entry) => entry.organizationId !== organizationId);
  database.invoices = database.invoices.filter((entry) => entry.organizationId !== organizationId);
  database.payments = database.payments.filter((entry) => entry.organizationId !== organizationId);
  database.activityEvents = database.activityEvents.filter((entry) => entry.organizationId !== organizationId);
  database.memberships = database.memberships.filter((entry) => entry.organizationId !== organizationId);
  database.billingSubscriptions = database.billingSubscriptions.filter((entry) => entry.organizationId !== organizationId);
  database.businessMemoryRecords = database.businessMemoryRecords.filter((entry) => entry.organizationId !== organizationId);
  database.businessMemoryAuditEvents = database.businessMemoryAuditEvents.filter((entry) => entry.organizationId !== organizationId);
  await writeDatabase(database);
  return true;
}

export async function updateOrganizationProfile(organizationId: string, changes: Pick<Organization, "name" | "industry" | "currency" | "timezone">) {
  if (postgresEnabled) {
    const result = await query<Organization>(`UPDATE organizations SET name = $2, industry = $3, currency = $4, timezone = $5 WHERE id = $1 RETURNING id, name, industry, timezone, currency, created_at AS "createdAt"`, [organizationId, changes.name, changes.industry, changes.currency, changes.timezone]);
    return result.rows[0] ?? null;
  }
  const database = await readDatabase();
  const organization = database.organizations.find((entry) => entry.id === organizationId);
  if (!organization) return null;
  organization.name = changes.name;
  organization.industry = changes.industry;
  organization.currency = changes.currency;
  organization.timezone = changes.timezone;
  await writeDatabase(database);
  return organization;
}

export async function saveOnboarding(data: Omit<OnboardingState, "createdAt"> & { createdAt?: string }) {
  const db = await readDatabase();
  const existingIndex = db.onboarding.findIndex((entry) => entry.userId === data.userId);
  const entry: OnboardingState = {
    userId: data.userId,
    businessName: data.businessName,
    industry: data.industry,
    goals: data.goals,
    tools: data.tools,
    challenges: data.challenges,
    createdAt: data.createdAt ?? new Date().toISOString(),
  };

  if (existingIndex >= 0) {
    db.onboarding[existingIndex] = entry;
  } else {
    db.onboarding.push(entry);
  }

  await writeDatabase(db);
  return entry;
}

export async function getOnboardingForUser(userId: string) {
  const db = await readDatabase();
  return db.onboarding.find((entry) => entry.userId === userId) ?? null;
}

export async function findBusinessProfile(userId: string, organizationId: string) {
  if (postgresEnabled) {
    const result = await query<{ id: string; userId: string; organizationId: string; data: Partial<BusinessProfile>; createdAt: string; updatedAt: string }>(`SELECT id, user_id AS "userId", organization_id AS "organizationId", data, created_at AS "createdAt", updated_at AS "updatedAt" FROM business_profiles WHERE user_id = $1 AND organization_id = $2 LIMIT 1`, [userId, organizationId]);
    const row = result.rows[0];
    return row ? { ...row, ...row.data } as BusinessProfile : null;
  }
  const db = await readDatabase();
  return db.profiles.find(
    (profile) => profile.userId === userId && profile.organizationId === organizationId
  ) ?? null;
}

export async function saveBusinessProfile(profile: BusinessProfile) {
  if (postgresEnabled) {
    const { id, userId, organizationId, createdAt, updatedAt, ...profileData } = profile;
    await query(`INSERT INTO business_profiles (id, user_id, organization_id, data, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (user_id, organization_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`, [id, userId, organizationId, profileData, createdAt, updatedAt]);
    try {
      await recordStructuredEntityMemory({
        organizationId: profile.organizationId,
        createdBy: profile.userId,
        entityType: "organization_profile",
        entityId: profile.id,
        title: profile.businessName || "Business profile",
        summary: `${profile.industry || profile.type} business · ${profile.employees} employees · focus: ${profile.mainChallenge.replace(/_/g, " ")}`,
        source: "user_confirmed",
        verificationStatus: "user_confirmed",
        data: {
          businessName: profile.businessName, industry: profile.industry, country: profile.country, currency: profile.currency, timezone: profile.timezone, type: profile.type, employees: profile.employees, customersPerMonth: profile.customersPerMonth, monthlyRevenueRange: profile.monthlyRevenueRange, offerings: profile.offerings, goals: profile.goals, communicationChannels: profile.communicationChannels, preferredPaymentMethods: profile.preferredPaymentMethods, workingHours: profile.workingHours, reportingPreferences: profile.reportingPreferences, software: profile.existingSoftware, mainChallenge: profile.mainChallenge, profileSource: profile.profileSource, profileUpdatedAt: profile.profileUpdatedAt, integrations: profile.integrations.map(({ type, connected, connectedAt }) => ({ type, connected, connectedAt })), onboardingComplete: profile.onboardingComplete,
        },
      });
    } catch (error) {
      console.error("Unable to mirror the saved business profile into business memory.", error);
    }
    return profile;
  }
  const db = await readDatabase();
  const existingIndex = db.profiles.findIndex((entry) => entry.id === profile.id);

  if (existingIndex >= 0) {
    db.profiles[existingIndex] = profile;
  } else {
    db.profiles.push(profile);
  }

  await writeDatabase(db);
  try {
    await recordStructuredEntityMemory({
      organizationId: profile.organizationId,
      createdBy: profile.userId,
      entityType: "organization_profile",
      entityId: profile.id,
      title: profile.businessName || "Business profile",
      summary: `${profile.industry || profile.type} business · ${profile.employees} employees · focus: ${profile.mainChallenge.replace(/_/g, " ")}`,
      source: "user_confirmed",
      verificationStatus: "user_confirmed",
      data: {
        businessName: profile.businessName,
        industry: profile.industry,
        country: profile.country,
        currency: profile.currency,
        timezone: profile.timezone,
        type: profile.type,
        employees: profile.employees,
        customersPerMonth: profile.customersPerMonth,
        monthlyRevenueRange: profile.monthlyRevenueRange,
        offerings: profile.offerings,
        goals: profile.goals,
        communicationChannels: profile.communicationChannels,
        preferredPaymentMethods: profile.preferredPaymentMethods,
        workingHours: profile.workingHours,
        reportingPreferences: profile.reportingPreferences,
        software: profile.existingSoftware,
        mainChallenge: profile.mainChallenge,
        profileSource: profile.profileSource,
        profileUpdatedAt: profile.profileUpdatedAt,
        integrations: profile.integrations.map(({ type, connected, connectedAt }) => ({ type, connected, connectedAt })),
        onboardingComplete: profile.onboardingComplete,
      },
    });
  } catch (error) {
    console.error("Unable to mirror the saved business profile into business memory.", error);
  }
  return profile;
}
