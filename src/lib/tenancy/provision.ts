import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { resolveDatabaseConfig } from "@/db/dialect";
import { openExternalDatabase, type ExternalDatabase } from "@/db/external";
import { domains, mailboxes, users } from "@/db/schema";
import { isAppAvailable } from "@/lib/apps/availability";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { ensureBookingUsername } from "@/lib/booking/username";
import { addDomainForUser } from "@/lib/domains/service";
import { normalizeHostname } from "@/lib/domains/utils";
import { setDefaultPromotions } from "@/lib/promotions/settings";
import { newId } from "@/lib/ids";
import { ensureMailboxDomainRouting } from "@/lib/mailboxes/domain-addresses";
import { applyPendingMigrations, getMigrationStatus } from "@/lib/migrations/service";
import { runAccountSetup } from "@/lib/registers/account-setup";
import { b2RegionFromEndpoint, normalizeB2Endpoint } from "@/lib/storage/b2-config";
import { getControlDatabase } from "./config";
import { normalizeTenantDatabaseUrl, openTenantBucket, runWithTenant, withTenantEnv } from "./context";
import { createTenantRecord, getTenantByDomain, getTenantBySlug, normalizeTenantSlug, syncTenantDomain } from "./registry";
import type { TenantConfig, TenantStorageConfig } from "./types";

const storageSchema = z.discriminatedUnion("provider", [
	z.object({
		provider: z.literal("backblaze"),
		bucket: z.string().trim().min(2).max(128),
		endpoint: z.string().trim().min(5).max(255),
		keyId: z.string().trim().min(3).max(255),
		applicationKey: z.string().trim().min(3).max(512),
	}),
	z.object({
		provider: z.literal("s3"),
		bucket: z.string().trim().min(2).max(128),
		region: z.string().trim().regex(/^[a-z]{2}(-gov|-iso[a-z]?)?-[a-z]+-\d$/),
		keyId: z.string().trim().min(3).max(255),
		applicationKey: z.string().trim().min(3).max(512),
	}),
	z.object({
		provider: z.literal("r2-s3"),
		bucket: z.string().trim().min(2).max(128),
		endpoint: z.string().trim().min(5).max(255),
		keyId: z.string().trim().min(3).max(255),
		applicationKey: z.string().trim().min(3).max(512),
	}),
	z.object({
		provider: z.literal("vercel-blob"),
		token: z.string().trim().min(10).max(512),
	}),
	z.object({
		provider: z.literal("local-files"),
		directory: z.string().trim().min(2).max(255),
	}),
	z.object({
		provider: z.literal("supabase-storage"),
		supabaseUrl: z.string().trim().url().max(512),
		serviceRoleKey: z.string().trim().min(10).max(2048),
		bucket: z.string().trim().min(2).max(128),
	}),
]);

const dbDriverSchema = z.enum(["neon", "node-postgres", "postgres-js", "pglite"]).optional();

export const workspaceCreateSchema = z.object({
	mode: z.literal("create").optional().default("create"),
	useOAuthDb: z.boolean().optional(),
	useOAuthStorage: z.boolean().optional(),
	workspaceName: z.string().trim().max(80).optional(),
	slug: z.string().trim().min(2).max(48).optional(),
	databaseUrl: z.string().trim().min(8).max(2048).optional(),
	databaseDriver: dbDriverSchema,
	storage: storageSchema.optional(),
	domain: z.string().trim().min(3).max(253),
	username: z.string().trim().min(1).max(64).regex(/^[a-zA-Z0-9._+-]+$/),
	password: z.string().min(8).max(200),
	name: z.string().trim().min(1).max(100).optional(),
	resetEmail: z.string().trim().email().optional(),
});

export const workspaceLinkExistingSchema = z.object({
	mode: z.literal("existing"),
	useOAuthDb: z.boolean().optional(),
	useOAuthStorage: z.boolean().optional(),
	workspaceName: z.string().trim().max(80).optional(),
	slug: z.string().trim().min(2).max(48).optional(),
	databaseUrl: z.string().trim().min(8).max(2048).optional(),
	databaseDriver: dbDriverSchema,
	storage: storageSchema.optional(),
	email: z.string().trim().email(),
	password: z.string().min(1).max(200),
});

export const workspaceConnectSchema = z.union([workspaceLinkExistingSchema, workspaceCreateSchema]);

export type WorkspaceConnectInput = z.infer<typeof workspaceConnectSchema>;

export class WorkspaceProvisionError extends Error {
	constructor(
		message: string,
		readonly status = 400,
	) {
		super(message);
		this.name = "WorkspaceProvisionError";
	}
}

function isLocalDevAllowed(baseEnv: CloudflareEnv): boolean {
	return process.env.NODE_ENV !== "production" || baseEnv.MAILSTORM_RUNTIME === "node";
}

function defaultWorkspaceName(requested: string | undefined, seed: string): string {
	const trimmed = requested?.trim();
	if (trimmed && trimmed.length >= 2) return trimmed.slice(0, 80);
	const base = seed.split(".")[0]?.replace(/[^a-zA-Z0-9]+/g, " ").trim();
	if (base && base.length >= 2) {
		const titled = base.charAt(0).toUpperCase() + base.slice(1);
		return `${titled} Workspace`.slice(0, 80);
	}
	return "Mailorb Workspace";
}

async function ensureUniqueTenantSlug(baseEnv: CloudflareEnv, rawSeed: string): Promise<string> {
	let base = normalizeTenantSlug(rawSeed);
	if (base.length < 2) base = "workspace";
	base = base.slice(0, 40);
	if (!(await getTenantBySlug(baseEnv, base))) return base;
	for (let i = 0; i < 8; i += 1) {
		const suffix = Math.random().toString(36).slice(2, 6);
		const candidate = `${base}-${suffix}`.slice(0, 48);
		if (!(await getTenantBySlug(baseEnv, candidate))) return candidate;
	}
	return `${base.slice(0, 35)}-${Date.now().toString(36)}`;
}

function normalizeStorageConfig(baseEnv: CloudflareEnv, input: z.infer<typeof storageSchema> | undefined): TenantStorageConfig {
	if (!input) {
		throw new WorkspaceProvisionError("Object storage configuration is required.", 400);
	}
	if (input.provider === "supabase-storage") return input;
	if (input.provider === "local-files") {
		if (!isLocalDevAllowed(baseEnv)) {
			throw new WorkspaceProvisionError("Local file storage is only available in local/Node mode.", 400);
		}
		return input;
	}
	if (input.provider === "vercel-blob") return input;
	if (input.provider === "s3") {
		return {
			provider: "s3",
			bucket: input.bucket,
			region: input.region,
			endpoint: `s3.${input.region}.amazonaws.com`,
			keyId: input.keyId,
			applicationKey: input.applicationKey,
		};
	}
	if (input.provider === "backblaze") {
		const endpoint = normalizeB2Endpoint(input.endpoint);
		const region = b2RegionFromEndpoint(endpoint);
		if (!region) throw new WorkspaceProvisionError("Backblaze B2 endpoint must look like s3.us-west-004.backblazeb2.com.", 400);
		return { provider: "backblaze", bucket: input.bucket, endpoint, region, keyId: input.keyId, applicationKey: input.applicationKey };
	}
	const endpoint = normalizeB2Endpoint(input.endpoint);
	return { provider: "r2-s3", bucket: input.bucket, endpoint, region: "auto", keyId: input.keyId, applicationKey: input.applicationKey };
}

async function openAndCheckDatabase(baseEnv: CloudflareEnv, databaseUrl: string, databaseDriver?: string): Promise<ExternalDatabase> {
	const trimmed = normalizeTenantDatabaseUrl(databaseUrl);
	if (/^https?:\/\//i.test(trimmed)) {
		throw new WorkspaceProvisionError(
			"That looks like a Project API URL (https://...). Paste your PostgreSQL connection string starting with postgres:// or postgresql:// (in Supabase: Connect → Transaction Pooler).",
			400,
		);
	}
	const dbConfig = resolveDatabaseConfig({ DATABASE_URL: trimmed, DATABASE_DRIVER: databaseDriver });
	if (dbConfig.dialect !== "postgres") {
		throw new WorkspaceProvisionError("Only PostgreSQL databases (Supabase, Neon, PostgreSQL) are supported on the shared host.", 400);
	}
	if (dbConfig.driver === "pglite" && !isLocalDevAllowed(baseEnv)) {
		throw new WorkspaceProvisionError("PGlite is only available in local/Node development.", 400);
	}
	const tenantDb = openExternalDatabase(dbConfig, baseEnv.MAILSTORM_RUNTIME === "node");
	let lastError: unknown;
	for (let attempt = 0; attempt < 3; attempt += 1) {
		try {
			await (tenantDb as unknown as D1Database).prepare("SELECT 1").first();
			return tenantDb;
		} catch (error) {
			lastError = error;
			const msg = error instanceof Error ? error.message : "";
			const transient = /ENOTFOUND|ECONNREFUSED|Tenant or user not found|starting up|password authentication failed/i.test(msg);
			if (!transient || attempt === 2) break;
			await new Promise((r) => setTimeout(r, 2500));
		}
	}
	const message = lastError instanceof Error ? lastError.message : "connection failed";
	if (/Tenant or user not found|ENOTFOUND/i.test(message)) {
		throw new WorkspaceProvisionError(
			`Could not reach the database yet (${message}). Verify your pooler URL or wait a few seconds if the project was just created.`,
			503,
		);
	}
	throw new WorkspaceProvisionError(`Could not connect to database: ${message}`, 400);
}

async function probeTenantStorage(slug: string, name: string, databaseUrl: string, databaseDriver: string | undefined, storage: TenantStorageConfig): Promise<string> {
	const tenantId = newId("tnt");
	const probeTenant: TenantConfig = {
		id: tenantId,
		slug,
		name,
		databaseUrl,
		databaseDriver,
		storage,
		status: "active",
		createdAt: Math.floor(Date.now() / 1000),
		updatedAt: Math.floor(Date.now() / 1000),
	};
	const bucket = openTenantBucket(probeTenant);
	const probeKey = `_mailstorm/probe-${newId()}.txt`;
	try {
		await bucket.put(probeKey, "ok");
		const head = await bucket.head(probeKey);
		if (!head) throw new Error("Probe object could not be read back");
		await bucket.delete(probeKey);
	} catch (error) {
		throw new WorkspaceProvisionError(
			`Object storage check failed: ${error instanceof Error ? error.message : "verify bucket and credentials"}`,
			400,
		);
	}
	return tenantId;
}

async function deleteControlTenant(baseEnv: CloudflareEnv, tenantId: string): Promise<void> {
	const controlDb = getControlDatabase(baseEnv) as D1Database;
	await controlDb.prepare("DELETE FROM mailstorm_tenant_domains WHERE tenant_id = ?").bind(tenantId).run().catch(() => undefined);
	await controlDb.prepare("DELETE FROM mailstorm_tenants WHERE id = ?").bind(tenantId).run().catch(() => undefined);
}

/** Connect an already-populated Mailstorm PostgreSQL database without overwriting its existing data. */
export async function linkExistingTenantWorkspace(
	baseEnv: CloudflareEnv,
	input: z.infer<typeof workspaceLinkExistingSchema>,
): Promise<{ tenant: TenantConfig; userId: string; linkedDomains: string[] }> {
	if (!input.databaseUrl) throw new WorkspaceProvisionError("Database connection string is required.", 400);
	const databaseUrl = input.databaseUrl;
	const email = input.email.toLowerCase().trim();
	const emailDomain = normalizeHostname(email.split("@")[1] ?? "");
	const workspaceName = defaultWorkspaceName(input.workspaceName, emailDomain || "Mailorb");
	const slug = await ensureUniqueTenantSlug(baseEnv, input.slug || emailDomain.split(".")[0] || workspaceName);

	const storageConfig = normalizeStorageConfig(baseEnv, input.storage);
	const tenantDb = await openAndCheckDatabase(baseEnv, databaseUrl, input.databaseDriver);

	let status;
	try {
		status = await getMigrationStatus(tenantDb as unknown as D1Database);
	} catch (error) {
		throw new WorkspaceProvisionError(
			`Could not inspect existing Mailstorm schema: ${error instanceof Error ? error.message : "invalid database"}`,
			400,
		);
	}
	if (status.unknown.length > 0) {
		throw new WorkspaceProvisionError("This database contains unknown migrations incompatible with this Mailorb release.", 400);
	}

	const tableCheck = await (tenantDb as unknown as D1Database)
		.prepare("SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_name IN ('users', 'domains')")
		.all<{ table_name: string }>();
	const foundTables = new Set(tableCheck.results.map((r) => r.table_name));
	if (!foundTables.has("users") || !foundTables.has("domains")) {
		throw new WorkspaceProvisionError("No existing Mailorb tables found in this database. Use 'Create new workspace' for an empty database.", 400);
	}

	if (status.pending.length > 0) {
		await applyPendingMigrations(tenantDb as unknown as D1Database);
	}

	const drizzleDb = getDb({ DB: tenantDb as unknown as D1Database });
	const [user] = await drizzleDb.select().from(users).where(eq(users.email, email)).limit(1);
	if (!user || !verifyPassword(input.password, user.passwordHash)) {
		throw new WorkspaceProvisionError("Email or password did not match any active account in this database.", 401);
	}
	if (user.disabled || user.deletedAt) {
		throw new WorkspaceProvisionError("That account is disabled.", 403);
	}

	const existingDomains = await drizzleDb.select({ hostname: domains.hostname }).from(domains);
	const domainHostnames = Array.from(
		new Set([emailDomain, ...existingDomains.map((d) => normalizeHostname(d.hostname))].filter(Boolean)),
	);
	for (const hostname of domainHostnames) {
		if (await getTenantByDomain(baseEnv, hostname)) {
			throw new WorkspaceProvisionError(`Domain "${hostname}" is already linked to another workspace.`, 409);
		}
	}

	const tenantId = await probeTenantStorage(slug, workspaceName, databaseUrl, input.databaseDriver, storageConfig);
	const tenant = await createTenantRecord(baseEnv, {
		id: tenantId,
		slug,
		name: workspaceName,
		databaseUrl,
		databaseDriver: input.databaseDriver,
		storage: storageConfig,
		primaryDomain: domainHostnames[0],
	});

	try {
		for (let i = 0; i < domainHostnames.length; i += 1) {
			await syncTenantDomain(baseEnv, tenant.id, domainHostnames[i]!, "add", i === 0);
		}
	} catch (error) {
		await deleteControlTenant(baseEnv, tenant.id);
		throw new WorkspaceProvisionError(error instanceof Error ? error.message : "Could not link workspace domains", 409);
	}

	return { tenant, userId: user.id, linkedDomains: domainHostnames };
}

/**
 * Connect an empty PostgreSQL database (Supabase / Neon) and object storage,
 * run Mailstorm migrations on it, create the primary admin + domain + mailbox,
 * and register the encrypted tenant routing record in the control plane.
 */
export async function provisionTenantWorkspace(
	baseEnv: CloudflareEnv,
	input: WorkspaceConnectInput,
): Promise<{ tenant: TenantConfig; userId: string; linkedDomains?: string[] }> {
	if (input.mode === "existing") {
		return linkExistingTenantWorkspace(baseEnv, input);
	}
	if (!input.databaseUrl) throw new WorkspaceProvisionError("Database connection string is required.", 400);
	const databaseUrl = input.databaseUrl;

	const domainName = normalizeHostname(input.domain);
	const workspaceName = defaultWorkspaceName(input.workspaceName, domainName);
	const slug = await ensureUniqueTenantSlug(baseEnv, input.slug || domainName.split(".")[0] || workspaceName);

	if (await getTenantByDomain(baseEnv, domainName)) {
		throw new WorkspaceProvisionError(`Domain "${domainName}" is already registered to another workspace.`, 409);
	}

	const storageConfig = normalizeStorageConfig(baseEnv, input.storage);
	const tenantDb = await openAndCheckDatabase(baseEnv, databaseUrl, input.databaseDriver);

	try {
		await applyPendingMigrations(tenantDb as unknown as D1Database);
	} catch (error) {
		throw new WorkspaceProvisionError(
			`Database migration failed: ${error instanceof Error ? error.message : "check that the database is empty"}`,
			400,
		);
	}

	const tenantId = await probeTenantStorage(slug, workspaceName, databaseUrl, input.databaseDriver, storageConfig);
	const tenant = await createTenantRecord(baseEnv, {
		id: tenantId,
		slug,
		name: workspaceName,
		databaseUrl,
		databaseDriver: input.databaseDriver,
		storage: storageConfig,
		primaryDomain: domainName,
	});

	const username = input.username.toLowerCase().trim();
	const email = `${username}@${domainName}`;
	const displayName = input.name?.trim() || username;
	const userId = newId("usr");

	try {
		await runWithTenant(tenant, async () => {
			const tenantEnv = withTenantEnv(baseEnv, tenant);
			const db = getDb(tenantEnv);
			const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
			if (existing) throw new WorkspaceProvisionError("Admin email already exists in this database.", 409);

			await db.insert(users).values({
				id: userId,
				remoteContentMode: "ask",
				email,
				resetEmail: input.resetEmail,
				passwordHash: hashPassword(input.password),
				name: displayName,
				role: "admin",
				isPrimaryAdmin: true,
			});

			const state: { changes: null; domain?: Awaited<ReturnType<typeof addDomainForUser>>["domain"] } = { changes: null };
			const setup = await runAccountSetup(
				[
					{
						owner: "app-booking",
						id: "booking-username",
						run: async () => {
							await ensureBookingUsername(tenantEnv, userId, email);
						},
					},
					{
						owner: "core",
						id: "domain",
						run: async () => {
							const added = await addDomainForUser(tenantEnv, userId, domainName, {
								enableRouting: false,
								enableSending: false,
								skipDns: true,
							});
							state.domain = added.domain;
						},
					},
					{
						owner: "app-email",
						id: "personal-mailbox",
						run: async () => {
							if (!(await isAppAvailable(tenantEnv, "app-email"))) return;
							const domain = state.domain!;
							const mailboxId = newId("mbx");
							await db.insert(mailboxes).values({
								id: mailboxId,
								userId,
								domainId: domain.id,
								localPart: username,
								displayName,
							});
							await setDefaultPromotions(db, mailboxId);
							await ensureMailboxDomainRouting(tenantEnv, db, {
								id: mailboxId,
								domainId: domain.id,
								localPart: username,
								useAllDomains: true,
							});
						},
					},
				],
				state,
			);

			if (!setup.ok) {
				await db.delete(users).where(eq(users.id, userId)).catch(() => undefined);
				throw setup.failed?.error instanceof Error ? setup.failed.error : new Error("Account initialization failed");
			}
		});
		await syncTenantDomain(baseEnv, tenant.id, domainName, "add", true);
		return { tenant, userId };
	} catch (error) {
		await deleteControlTenant(baseEnv, tenant.id);
		if (error instanceof WorkspaceProvisionError) throw error;
		throw new WorkspaceProvisionError(error instanceof Error ? error.message : "Workspace setup failed", 500);
	}
}
