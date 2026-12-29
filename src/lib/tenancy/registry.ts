import { isExternalDatabase } from "@/db/external";
import { newId } from "@/lib/ids";
import { getControlDatabase, getControlDatabaseConfig, getMasterSecret } from "./config";
import { decryptSecret, encryptSecret } from "./crypto";
import type { TenantConfig, TenantStatus, TenantStorageConfig, TenantSummary } from "./types";

type EncryptedPayload = {
	databaseUrl: string;
	databaseDriver?: string;
	databaseAuthToken?: string;
	storage: TenantStorageConfig;
};

type TenantRow = {
	id: string;
	slug: string;
	name: string;
	encrypted_config: string;
	status: string;
	created_at: number | string;
	updated_at: number | string;
};

type DomainRow = {
	hostname: string;
	tenant_id: string;
	is_primary: number | boolean;
	created_at: number | string;
};

const CACHE_TTL_MS = 60_000;
const TENANT_CACHE_LIMIT = 500;
const LOOKUP_CACHE_LIMIT = 1000;

type RegistryState = {
	tenantCache: Map<string, { value: TenantConfig; expiresAt: number }>;
	domainCache: Map<string, { tenantId: string | null; expiresAt: number }>;
	slugCache: Map<string, { tenantId: string | null; expiresAt: number }>;
	inflightId: Map<string, Promise<TenantConfig | null>>;
	inflightSlug: Map<string, Promise<TenantConfig | null>>;
	inflightDomain: Map<string, Promise<TenantConfig | null>>;
};

const registryKey = "__mailstormRegistryState" as const;
const state: RegistryState =
	((globalThis as Record<string, unknown>)[registryKey] as RegistryState | undefined) ??
	((globalThis as Record<string, unknown>)[registryKey] = {
		tenantCache: new Map(),
		domainCache: new Map(),
		slugCache: new Map(),
		inflightId: new Map(),
		inflightSlug: new Map(),
		inflightDomain: new Map(),
	});

const { tenantCache, domainCache, slugCache, inflightId, inflightSlug, inflightDomain } = state;
const bootstrappedDbs = new WeakSet<object>();

function setLru<K, V>(map: Map<K, V>, key: K, value: V, limit: number): void {
	map.delete(key);
	if (map.size >= limit) {
		const oldest = map.keys().next().value;
		if (oldest !== undefined) map.delete(oldest);
	}
	map.set(key, value);
}

export function clearTenancyCaches(tenantId?: string): void {
	if (!tenantId) {
		tenantCache.clear();
		domainCache.clear();
		slugCache.clear();
		return;
	}
	tenantCache.delete(tenantId);
	for (const [host, entry] of domainCache) {
		if (entry.tenantId === tenantId) domainCache.delete(host);
	}
	for (const [slug, entry] of slugCache) {
		if (entry.tenantId === tenantId) slugCache.delete(slug);
	}
}

function cacheTenant(tenant: TenantConfig): TenantConfig {
	const expiresAt = Date.now() + CACHE_TTL_MS;
	setLru(tenantCache, tenant.id, { value: tenant, expiresAt }, TENANT_CACHE_LIMIT);
	setLru(slugCache, tenant.slug, { tenantId: tenant.id, expiresAt }, LOOKUP_CACHE_LIMIT);
	return tenant;
}

export function normalizeTenantSlug(input: string): string {
	return input
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9-]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 48);
}

export function normalizeDomainHost(hostname: string): string {
	return hostname.trim().toLowerCase().replace(/\.+$/, "");
}

async function ensureControlTables(db: D1Database, dialect: "sqlite" | "postgres" | "mysql"): Promise<void> {
	if (bootstrappedDbs.has(db)) return;
	if (dialect === "postgres") {
		const check = await db
			.prepare(
				"SELECT to_regclass('mailstorm_tenants') AS tenants, to_regclass('mailstorm_tenant_domains') AS domains, to_regclass('mailstorm_pairing_codes') AS pairing, to_regclass('mailstorm_passkey_lookup') AS passkeys, to_regclass('mailstorm_webauthn_challenges') AS challenges",
			)
			.first<{ tenants: string | null; domains: string | null; pairing: string | null; passkeys: string | null; challenges: string | null }>()
			.catch(() => null);
		if (check?.tenants && check?.domains && check?.pairing && check?.passkeys && check?.challenges) {
			bootstrappedDbs.add(db);
			return;
		}
	}
	const statements =
		dialect === "mysql"
			? [
					`CREATE TABLE IF NOT EXISTS mailstorm_tenants (
						id VARCHAR(64) PRIMARY KEY,
						slug VARCHAR(128) NOT NULL UNIQUE,
						name VARCHAR(255) NOT NULL,
						encrypted_config LONGTEXT NOT NULL,
						status VARCHAR(32) NOT NULL DEFAULT 'active',
						created_at BIGINT NOT NULL,
						updated_at BIGINT NOT NULL
					)`,
					`CREATE TABLE IF NOT EXISTS mailstorm_tenant_domains (
						hostname VARCHAR(255) PRIMARY KEY,
						tenant_id VARCHAR(64) NOT NULL,
						is_primary BOOLEAN NOT NULL DEFAULT FALSE,
						created_at BIGINT NOT NULL,
						INDEX idx_mailstorm_tenant_domains_tenant (tenant_id)
					)`,
					`CREATE TABLE IF NOT EXISTS mailstorm_pairing_codes (
						code_hash VARCHAR(64) PRIMARY KEY,
						tenant_id VARCHAR(64) NOT NULL,
						challenge_token TEXT NOT NULL,
						expires_at BIGINT NOT NULL,
						INDEX idx_mailstorm_pairing_codes_expires (expires_at)
					)`,
					`CREATE TABLE IF NOT EXISTS mailstorm_passkey_lookup (
						credential_hash VARCHAR(128) PRIMARY KEY,
						tenant_id VARCHAR(64) NOT NULL,
						updated_at BIGINT NOT NULL
					)`,
					`CREATE TABLE IF NOT EXISTS mailstorm_webauthn_challenges (
						ceremony_hash VARCHAR(128) PRIMARY KEY,
						challenge TEXT NOT NULL,
						purpose VARCHAR(32) NOT NULL,
						binding_hash VARCHAR(128) NOT NULL,
						expires_at BIGINT NOT NULL,
						INDEX idx_mailstorm_webauthn_expires (expires_at)
					)`,
				]
			: dialect === "postgres"
				? [
						`CREATE TABLE IF NOT EXISTS mailstorm_tenants (
							id TEXT PRIMARY KEY,
							slug TEXT NOT NULL UNIQUE,
							name TEXT NOT NULL,
							encrypted_config TEXT NOT NULL,
							status TEXT NOT NULL DEFAULT 'active',
							created_at BIGINT NOT NULL,
							updated_at BIGINT NOT NULL
						)`,
						`CREATE TABLE IF NOT EXISTS mailstorm_tenant_domains (
							hostname TEXT PRIMARY KEY,
							tenant_id TEXT NOT NULL,
							is_primary BOOLEAN NOT NULL DEFAULT FALSE,
							created_at BIGINT NOT NULL
						)`,
						`CREATE INDEX IF NOT EXISTS idx_mailstorm_tenant_domains_tenant ON mailstorm_tenant_domains (tenant_id)`,
						`CREATE TABLE IF NOT EXISTS mailstorm_pairing_codes (
							code_hash TEXT PRIMARY KEY,
							tenant_id TEXT NOT NULL,
							challenge_token TEXT NOT NULL,
							expires_at BIGINT NOT NULL
						)`,
						`CREATE INDEX IF NOT EXISTS idx_mailstorm_pairing_codes_expires ON mailstorm_pairing_codes (expires_at)`,
						`CREATE TABLE IF NOT EXISTS mailstorm_passkey_lookup (
							credential_hash TEXT PRIMARY KEY,
							tenant_id TEXT NOT NULL,
							updated_at BIGINT NOT NULL
						)`,
						`CREATE TABLE IF NOT EXISTS mailstorm_webauthn_challenges (
							ceremony_hash TEXT PRIMARY KEY,
							challenge TEXT NOT NULL,
							purpose TEXT NOT NULL,
							binding_hash TEXT NOT NULL,
							expires_at BIGINT NOT NULL
						)`,
						`CREATE INDEX IF NOT EXISTS idx_mailstorm_webauthn_expires ON mailstorm_webauthn_challenges (expires_at)`,
					]
				: [
						`CREATE TABLE IF NOT EXISTS mailstorm_tenants (
							id TEXT PRIMARY KEY,
							slug TEXT NOT NULL UNIQUE,
							name TEXT NOT NULL,
							encrypted_config TEXT NOT NULL,
							status TEXT NOT NULL DEFAULT 'active',
							created_at INTEGER NOT NULL,
							updated_at INTEGER NOT NULL
						)`,
						`CREATE TABLE IF NOT EXISTS mailstorm_tenant_domains (
							hostname TEXT PRIMARY KEY,
							tenant_id TEXT NOT NULL,
							is_primary INTEGER NOT NULL DEFAULT 0,
							created_at INTEGER NOT NULL
						)`,
						`CREATE INDEX IF NOT EXISTS idx_mailstorm_tenant_domains_tenant ON mailstorm_tenant_domains (tenant_id)`,
						`CREATE TABLE IF NOT EXISTS mailstorm_pairing_codes (
							code_hash TEXT PRIMARY KEY,
							tenant_id TEXT NOT NULL,
							challenge_token TEXT NOT NULL,
							expires_at INTEGER NOT NULL
						)`,
						`CREATE INDEX IF NOT EXISTS idx_mailstorm_pairing_codes_expires ON mailstorm_pairing_codes (expires_at)`,
						`CREATE TABLE IF NOT EXISTS mailstorm_passkey_lookup (
							credential_hash TEXT PRIMARY KEY,
							tenant_id TEXT NOT NULL,
							updated_at INTEGER NOT NULL
						)`,
						`CREATE TABLE IF NOT EXISTS mailstorm_webauthn_challenges (
							ceremony_hash TEXT PRIMARY KEY,
							challenge TEXT NOT NULL,
							purpose TEXT NOT NULL,
							binding_hash TEXT NOT NULL,
							expires_at INTEGER NOT NULL
						)`,
						`CREATE INDEX IF NOT EXISTS idx_mailstorm_webauthn_expires ON mailstorm_webauthn_challenges (expires_at)`,
					];
	for (const sql of statements) {
		await db.prepare(sql).run();
	}
	bootstrappedDbs.add(db);
}

async function openReadyControlDb(env?: CloudflareEnv): Promise<D1Database> {
	const db = getControlDatabase(env) as D1Database;
	const dialect = isExternalDatabase(db) ? db.config.dialect : getControlDatabaseConfig(env).dialect;
	await ensureControlTables(db, dialect);
	return db;
}

async function decodeTenantRow(row: TenantRow, env?: CloudflareEnv): Promise<TenantConfig> {
	const secret = getMasterSecret(env);
	const json = await decryptSecret(row.encrypted_config, secret);
	const payload = JSON.parse(json) as EncryptedPayload;
	return {
		id: row.id,
		slug: row.slug,
		name: row.name,
		databaseUrl: payload.databaseUrl,
		databaseDriver: payload.databaseDriver,
		databaseAuthToken: payload.databaseAuthToken,
		storage: payload.storage,
		status: row.status === "suspended" ? "suspended" : "active",
		createdAt: Number(row.created_at),
		updatedAt: Number(row.updated_at),
	};
}

export async function createTenantRecord(
	env: CloudflareEnv | undefined,
	input: {
		id?: string;
		slug: string;
		name: string;
		databaseUrl: string;
		databaseDriver?: string;
		databaseAuthToken?: string;
		storage: TenantStorageConfig;
		primaryDomain?: string;
	},
): Promise<TenantConfig> {
	const db = await openReadyControlDb(env);
	const slug = normalizeTenantSlug(input.slug);
	if (slug.length < 2) throw new Error("Workspace slug must be at least 2 characters.");

	const id = input.id ?? newId("tnt");
	const now = Math.floor(Date.now() / 1000);
	const payload: EncryptedPayload = {
		databaseUrl: input.databaseUrl.trim(),
		databaseDriver: input.databaseDriver?.trim() || undefined,
		databaseAuthToken: input.databaseAuthToken?.trim() || undefined,
		storage: input.storage,
	};
	const encryptedConfig = await encryptSecret(JSON.stringify(payload), getMasterSecret(env));

	await db
		.prepare(
			"INSERT INTO mailstorm_tenants (id, slug, name, encrypted_config, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
		)
		.bind(id, slug, input.name.trim(), encryptedConfig, "active", now, now)
		.run();

	if (input.primaryDomain) {
		const hostname = normalizeDomainHost(input.primaryDomain);
		await db
			.prepare("INSERT INTO mailstorm_tenant_domains (hostname, tenant_id, is_primary, created_at) VALUES (?, ?, ?, ?)")
			.bind(hostname, id, true, now)
			.run();
	}

	clearTenancyCaches(id);
	return cacheTenant({
		id,
		slug,
		name: input.name.trim(),
		...payload,
		status: "active",
		createdAt: now,
		updatedAt: now,
	});
}

export async function getTenantById(env: CloudflareEnv | undefined, tenantId: string): Promise<TenantConfig | null> {
	const cached = tenantCache.get(tenantId);
	if (cached && cached.expiresAt > Date.now()) {
		tenantCache.delete(tenantId);
		tenantCache.set(tenantId, cached);
		return cached.value;
	}
	const pending = inflightId.get(tenantId);
	if (pending) return pending;

	const promise = (async () => {
		const db = await openReadyControlDb(env);
		const row = await db
			.prepare("SELECT id, slug, name, encrypted_config, status, created_at, updated_at FROM mailstorm_tenants WHERE id = ? LIMIT 1")
			.bind(tenantId)
			.first<TenantRow>();
		if (!row) return null;
		return cacheTenant(await decodeTenantRow(row, env));
	})().finally(() => {
		if (inflightId.get(tenantId) === promise) inflightId.delete(tenantId);
	});
	inflightId.set(tenantId, promise);
	return promise;
}

export async function getTenantBySlug(env: CloudflareEnv | undefined, slugInput: string): Promise<TenantConfig | null> {
	const slug = normalizeTenantSlug(slugInput);
	if (!slug) return null;
	const cachedId = slugCache.get(slug);
	if (cachedId && cachedId.expiresAt > Date.now()) {
		return cachedId.tenantId ? getTenantById(env, cachedId.tenantId) : null;
	}
	const pending = inflightSlug.get(slug);
	if (pending) return pending;

	const promise = (async () => {
		const db = await openReadyControlDb(env);
		const row = await db
			.prepare("SELECT id, slug, name, encrypted_config, status, created_at, updated_at FROM mailstorm_tenants WHERE slug = ? LIMIT 1")
			.bind(slug)
			.first<TenantRow>();
		if (!row) {
			setLru(slugCache, slug, { tenantId: null, expiresAt: Date.now() + CACHE_TTL_MS }, LOOKUP_CACHE_LIMIT);
			return null;
		}
		return cacheTenant(await decodeTenantRow(row, env));
	})().finally(() => {
		if (inflightSlug.get(slug) === promise) inflightSlug.delete(slug);
	});
	inflightSlug.set(slug, promise);
	return promise;
}

export async function getTenantByDomain(env: CloudflareEnv | undefined, hostnameInput: string): Promise<TenantConfig | null> {
	const hostname = normalizeDomainHost(hostnameInput);
	if (!hostname) return null;
	const cached = domainCache.get(hostname);
	if (cached && cached.expiresAt > Date.now()) {
		return cached.tenantId ? getTenantById(env, cached.tenantId) : null;
	}
	const pending = inflightDomain.get(hostname);
	if (pending) return pending;

	const promise = (async () => {
		const db = await openReadyControlDb(env);
		const row = await db
			.prepare("SELECT tenant_id FROM mailstorm_tenant_domains WHERE hostname = ? LIMIT 1")
			.bind(hostname)
			.first<{ tenant_id: string }>();
		if (!row) {
			setLru(domainCache, hostname, { tenantId: null, expiresAt: Date.now() + CACHE_TTL_MS }, LOOKUP_CACHE_LIMIT);
			return null;
		}
		setLru(domainCache, hostname, { tenantId: row.tenant_id, expiresAt: Date.now() + CACHE_TTL_MS }, LOOKUP_CACHE_LIMIT);
		return getTenantById(env, row.tenant_id);
	})().finally(() => {
		if (inflightDomain.get(hostname) === promise) inflightDomain.delete(hostname);
	});
	inflightDomain.set(hostname, promise);
	return promise;
}

export async function getTenantByEmail(env: CloudflareEnv | undefined, email: string): Promise<TenantConfig | null> {
	const at = email.lastIndexOf("@");
	if (at < 0) return null;
	const domain = email.slice(at + 1).trim().toLowerCase();
	if (!domain) return null;
	return getTenantByDomain(env, domain);
}

export async function syncTenantDomain(
	env: CloudflareEnv | undefined,
	tenantId: string,
	hostnameInput: string,
	action: "add" | "remove",
	isPrimary = false,
): Promise<void> {
	const db = await openReadyControlDb(env);
	const hostname = normalizeDomainHost(hostnameInput);
	if (!hostname) return;

	if (action === "remove") {
		await db
			.prepare("DELETE FROM mailstorm_tenant_domains WHERE hostname = ? AND tenant_id = ?")
			.bind(hostname, tenantId)
			.run();
		domainCache.delete(hostname);
		return;
	}

	const existing = await db
		.prepare("SELECT tenant_id FROM mailstorm_tenant_domains WHERE hostname = ? LIMIT 1")
		.bind(hostname)
		.first<{ tenant_id: string }>();
	if (existing && existing.tenant_id !== tenantId) {
		throw new Error(`Domain "${hostname}" is already connected to another workspace.`);
	}
	if (!existing) {
		const now = Math.floor(Date.now() / 1000);
		await db
			.prepare("INSERT INTO mailstorm_tenant_domains (hostname, tenant_id, is_primary, created_at) VALUES (?, ?, ?, ?)")
			.bind(hostname, tenantId, isPrimary, now)
			.run();
	}
	domainCache.set(hostname, { tenantId, expiresAt: Date.now() + CACHE_TTL_MS });
}

export async function listActiveTenants(env?: CloudflareEnv): Promise<TenantConfig[]> {
	const db = await openReadyControlDb(env);
	const result = await db
		.prepare("SELECT id, slug, name, encrypted_config, status, created_at, updated_at FROM mailstorm_tenants WHERE status = 'active' ORDER BY created_at ASC")
		.all<TenantRow>();
	return Promise.all(result.results.map((row) => decodeTenantRow(row, env)));
}

export async function getTenantSummary(env: CloudflareEnv | undefined, tenant: TenantConfig): Promise<TenantSummary> {
	const db = await openReadyControlDb(env);
	const domainsResult = await db
		.prepare("SELECT hostname FROM mailstorm_tenant_domains WHERE tenant_id = ? ORDER BY created_at ASC")
		.bind(tenant.id)
		.all<Pick<DomainRow, "hostname">>();
	return {
		id: tenant.id,
		slug: tenant.slug,
		name: tenant.name,
		storageProvider: tenant.storage.provider,
		bucket:
			tenant.storage.provider === "vercel-blob"
				? "vercel-blob"
				: tenant.storage.provider === "local-files"
					? tenant.storage.directory
					: tenant.storage.bucket,
		domains: domainsResult.results.map((d) => d.hostname),
		status: tenant.status as TenantStatus,
		createdAt: tenant.createdAt,
	};
}

export async function updateTenantCredentials(
	env: CloudflareEnv | undefined,
	tenantId: string,
	patch: Partial<Pick<TenantConfig, "name" | "databaseUrl" | "databaseDriver" | "databaseAuthToken" | "storage" | "status">>,
): Promise<TenantConfig | null> {
	const current = await getTenantById(env, tenantId);
	if (!current) return null;
	const next: TenantConfig = {
		...current,
		...patch,
		updatedAt: Math.floor(Date.now() / 1000),
	};
	const payload: EncryptedPayload = {
		databaseUrl: next.databaseUrl,
		databaseDriver: next.databaseDriver,
		databaseAuthToken: next.databaseAuthToken,
		storage: next.storage,
	};
	const encryptedConfig = await encryptSecret(JSON.stringify(payload), getMasterSecret(env));
	const db = await openReadyControlDb(env);
	await db
		.prepare("UPDATE mailstorm_tenants SET name = ?, encrypted_config = ?, status = ?, updated_at = ? WHERE id = ?")
		.bind(next.name, encryptedConfig, next.status, next.updatedAt, tenantId)
		.run();
	clearTenancyCaches(tenantId);
	return cacheTenant(next);
}

/** Register a short-lived multi-tenant phone pairing code in the control DB so phones only enter the code. */
export async function registerTenantPairingCode(
	env: CloudflareEnv | undefined,
	codeHash: string,
	tenantId: string,
	challengeToken: string,
	expiresAtSec: number,
): Promise<void> {
	const db = await openReadyControlDb(env);
	const now = Math.floor(Date.now() / 1000);
	await db.prepare("DELETE FROM mailstorm_pairing_codes WHERE expires_at <= ?").bind(now).run();
	await db
		.prepare(
			"INSERT INTO mailstorm_pairing_codes (code_hash, tenant_id, challenge_token, expires_at) VALUES (?, ?, ?, ?)",
		)
		.bind(codeHash, tenantId, challengeToken, expiresAtSec)
		.run();
}

/** Look up a short-lived pairing code in the control DB without consuming it. */
export async function lookupTenantPairingCode(
	env: CloudflareEnv | undefined,
	codeHash: string,
): Promise<{ tenantId: string; challengeToken: string } | null> {
	const db = await openReadyControlDb(env);
	const now = Math.floor(Date.now() / 1000);
	const row = await db
		.prepare(
			"SELECT tenant_id, challenge_token FROM mailstorm_pairing_codes WHERE code_hash = ? AND expires_at > ? LIMIT 1",
		)
		.bind(codeHash, now)
		.first<{ tenant_id: string; challenge_token: string }>();
	return row ? { tenantId: row.tenant_id, challengeToken: row.challenge_token } : null;
}

/** Delete a redeemed pairing code from the control DB. */
export async function deleteTenantPairingCode(env: CloudflareEnv | undefined, codeHash: string): Promise<void> {
	const db = await openReadyControlDb(env);
	await db.prepare("DELETE FROM mailstorm_pairing_codes WHERE code_hash = ?").bind(codeHash).run();
}

/** Index a registered passkey credential hash -> tenant id for 1-tap discoverable logins. */
export async function registerTenantPasskeyCredential(
	env: CloudflareEnv | undefined,
	credentialHash: string,
	tenantId: string,
): Promise<void> {
	const db = await openReadyControlDb(env);
	const dialect = isExternalDatabase(db) ? db.config.dialect : getControlDatabaseConfig(env).dialect;
	const now = Math.floor(Date.now() / 1000);
	if (dialect === "mysql") {
		await db
			.prepare(
				"INSERT INTO mailstorm_passkey_lookup (credential_hash, tenant_id, updated_at) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE tenant_id = VALUES(tenant_id), updated_at = VALUES(updated_at)",
			)
			.bind(credentialHash, tenantId, now)
			.run();
		return;
	}
	await db
		.prepare(
			"INSERT INTO mailstorm_passkey_lookup (credential_hash, tenant_id, updated_at) VALUES (?, ?, ?) ON CONFLICT (credential_hash) DO UPDATE SET tenant_id = excluded.tenant_id, updated_at = excluded.updated_at",
		)
		.bind(credentialHash, tenantId, now)
		.run();
}

export async function unregisterTenantPasskeyCredential(env: CloudflareEnv | undefined, credentialHash: string): Promise<void> {
	const db = await openReadyControlDb(env);
	await db.prepare("DELETE FROM mailstorm_passkey_lookup WHERE credential_hash = ?").bind(credentialHash).run();
}

export async function lookupTenantByPasskeyCredentialHash(
	env: CloudflareEnv | undefined,
	credentialHash: string,
): Promise<TenantConfig | null> {
	const db = await openReadyControlDb(env);
	const row = await db
		.prepare("SELECT tenant_id FROM mailstorm_passkey_lookup WHERE credential_hash = ? LIMIT 1")
		.bind(credentialHash)
		.first<{ tenant_id: string }>();
	if (!row) return null;
	const tenant = await getTenantById(env, row.tenant_id);
	return tenant?.status === "active" ? tenant : null;
}

export async function createControlWebAuthnChallengeRow(
	env: CloudflareEnv | undefined,
	input: { ceremonyHash: string; challenge: string; purpose: string; bindingHash: string; expiresAtSec: number },
): Promise<void> {
	const db = await openReadyControlDb(env);
	const now = Math.floor(Date.now() / 1000);
	await db.prepare("DELETE FROM mailstorm_webauthn_challenges WHERE expires_at <= ?").bind(now).run();
	await db
		.prepare(
			"INSERT INTO mailstorm_webauthn_challenges (ceremony_hash, challenge, purpose, binding_hash, expires_at) VALUES (?, ?, ?, ?, ?)",
		)
		.bind(input.ceremonyHash, input.challenge, input.purpose, input.bindingHash, input.expiresAtSec)
		.run();
}

export async function consumeControlWebAuthnChallengeRow(
	env: CloudflareEnv | undefined,
	input: { ceremonyHash: string; purpose: string; bindingHashes: string[] },
): Promise<{ challenge: string; bindingIndex: number } | null> {
	if (input.bindingHashes.length === 0) return null;
	const db = await openReadyControlDb(env);
	const now = Math.floor(Date.now() / 1000);
	const row = await db
		.prepare(
			"SELECT ceremony_hash, challenge, binding_hash, expires_at FROM mailstorm_webauthn_challenges WHERE ceremony_hash = ? AND purpose = ? AND expires_at > ? LIMIT 1",
		)
		.bind(input.ceremonyHash, input.purpose, now)
		.first<{ ceremony_hash: string; challenge: string; binding_hash: string; expires_at: number | string }>();
	if (!row) return null;
	const bindingIndex = input.bindingHashes.indexOf(row.binding_hash);
	if (bindingIndex < 0) return null;
	await db.prepare("DELETE FROM mailstorm_webauthn_challenges WHERE ceremony_hash = ?").bind(input.ceremonyHash).run();
	return { challenge: row.challenge, bindingIndex };
}
