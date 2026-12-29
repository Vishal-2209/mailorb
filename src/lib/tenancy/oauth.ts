import { resolveDatabaseConfig } from "@/db/dialect";
import { openExternalDatabase } from "@/db/external";
import { getMasterSecret } from "./config";
import { decryptSecret, encryptSecret } from "./crypto";
import type { TenantSupabaseStorageConfig } from "./types";

export const OAUTH_STATE_COOKIE = "mailstorm_oauth_state";
export const OAUTH_DB_COOKIE = "mailstorm_oauth_db";

export type OAuthProviderName = "neon" | "supabase";

export type OAuthProvisionedDb = {
	provider: OAuthProviderName;
	projectName: string;
	databaseUrl: string;
	databaseDriver: "neon" | "node-postgres";
	storage?: TenantSupabaseStorageConfig;
	supabaseRef?: string;
	supabaseDbPass?: string;
	supabaseAccessToken?: string;
	ready?: boolean;
	createdAt: number;
};

type OAuthStatePayload = {
	provider: OAuthProviderName;
	state: string;
	codeVerifier: string;
	workspaceName?: string;
};

function readEnv(env: unknown, key: string): string | undefined {
	const rec = typeof env === "object" && env !== null ? (env as Record<string, unknown>) : undefined;
	const val = rec && typeof rec[key] === "string" ? (rec[key] as string).trim() : "";
	if (val) return val;
	const fromProc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[key]?.trim();
	return fromProc || undefined;
}

export function getOAuthAvailability(env: unknown): Record<OAuthProviderName, boolean> {
	return {
		neon: !!(readEnv(env, "NEON_OAUTH_CLIENT_ID") && readEnv(env, "NEON_OAUTH_CLIENT_SECRET")),
		supabase: !!(readEnv(env, "SUPABASE_OAUTH_CLIENT_ID") && readEnv(env, "SUPABASE_OAUTH_CLIENT_SECRET")),
	};
}

export function getOAuthCredentials(env: unknown, provider: OAuthProviderName): { clientId: string; clientSecret: string } | null {
	const prefix = provider === "neon" ? "NEON_OAUTH" : "SUPABASE_OAUTH";
	const clientId = readEnv(env, `${prefix}_CLIENT_ID`);
	const clientSecret = readEnv(env, `${prefix}_CLIENT_SECRET`);
	return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export function publicOriginForRequest(env: unknown, request: Request): string {
	const configured = readEnv(env, "APP_URL");
	if (configured) {
		try {
			return new URL(configured).origin;
		} catch {
			// Fall back to request URL origin.
		}
	}
	return new URL(request.url).origin;
}

function toBase64Url(bytes: Uint8Array): string {
	let binary = "";
	for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]!);
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function generatePkceChallenge(): Promise<{ state: string; codeVerifier: string; codeChallenge: string }> {
	const state = toBase64Url(crypto.getRandomValues(new Uint8Array(24)));
	const codeVerifier = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(codeVerifier));
	return { state, codeVerifier, codeChallenge: toBase64Url(new Uint8Array(digest)) };
}

export async function sealOAuthState(env: unknown, payload: OAuthStatePayload): Promise<string> {
	return encryptSecret(JSON.stringify(payload), getMasterSecret(env));
}

export async function unsealOAuthState(env: unknown, raw: string | undefined): Promise<OAuthStatePayload | null> {
	if (!raw) return null;
	try {
		return JSON.parse(await decryptSecret(raw, getMasterSecret(env))) as OAuthStatePayload;
	} catch {
		return null;
	}
}

export async function sealOAuthDb(env: unknown, payload: OAuthProvisionedDb): Promise<string> {
	return encryptSecret(JSON.stringify(payload), getMasterSecret(env));
}

export async function unsealOAuthDb(env: unknown, raw: string | undefined): Promise<OAuthProvisionedDb | null> {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(await decryptSecret(raw, getMasterSecret(env))) as OAuthProvisionedDb;
		if (Date.now() - parsed.createdAt > 60 * 60 * 1000) return null;
		return parsed;
	} catch {
		return null;
	}
}

export async function createNeonProjectDatabase(accessToken: string, workspaceName?: string): Promise<OAuthProvisionedDb> {
	const name = workspaceName?.trim().slice(0, 60) || `mailstorm-${Date.now().toString(36)}`;
	const createWithRegion = (regionId?: string) =>
		fetch("https://console.neon.tech/api/v2/projects", {
			method: "POST",
			headers: {
				Authorization: `Bearer ${accessToken}`,
				"Content-Type": "application/json",
				Accept: "application/json",
			},
			body: JSON.stringify({ project: { name, ...(regionId ? { region_id: regionId } : {}) } }),
		});
	let response = await createWithRegion("aws-ap-south-1");
	if (!response.ok && response.status === 400) {
		response = await createWithRegion("aws-ap-southeast-1");
	}
	if (!response.ok && response.status === 400) {
		response = await createWithRegion(undefined);
	}
	if (!response.ok) {
		const detail = await response.text().catch(() => "");
		throw new Error(`Neon project creation failed (${response.status}): ${detail.slice(0, 200)}`);
	}
	const data = (await response.json()) as {
		project?: { name?: string };
		connection_uris?: Array<{ connection_uri?: string }>;
	};
	const uri = data.connection_uris?.[0]?.connection_uri?.trim();
	if (!uri) throw new Error("Neon did not return a database connection URI.");
	return {
		provider: "neon",
		projectName: data.project?.name || name,
		databaseUrl: uri,
		databaseDriver: "neon",
		createdAt: Date.now(),
	};
}

async function fetchSupabasePoolerUri(
	accessToken: string,
	ref: string,
	dbPass: string,
	regionFallback: string,
	probeIfUnavailable = false,
): Promise<{ uri: string; fromApi: boolean; error?: string }> {
	const fallback = `postgresql://postgres.${ref}:${encodeURIComponent(dbPass)}@aws-0-${regionFallback}.pooler.supabase.com:6543/postgres?uselibpqcompat=true&sslmode=require`;
	let apiError: string | undefined;
	try {
		const poolerRes = await fetch(`https://api.supabase.com/v1/projects/${ref}/config/database/pooler`, {
			headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
		});
		if (poolerRes.ok) {
			const poolers = (await poolerRes.json()) as Array<{
				db_host?: string;
				db_port?: number;
				db_user?: string;
				db_name?: string;
				pool_mode?: string;
			}>;
			const preferred = poolers.find((p) => p.pool_mode === "transaction") ?? poolers[0];
			if (preferred?.db_host) {
				const rawUser = preferred.db_user || `postgres.${ref}`;
				const user = preferred.db_host.includes("pooler.supabase.com") && rawUser === "postgres" ? `postgres.${ref}` : rawUser;
				const port = preferred.db_port || 6543;
				const dbName = preferred.db_name || "postgres";
				return {
					uri: `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(dbPass)}@${preferred.db_host}:${port}/${dbName}?uselibpqcompat=true&sslmode=require`,
					fromApi: true,
				};
			}
		} else {
			apiError = `pooler API ${poolerRes.status}`;
		}
	} catch {
		apiError = "pooler API unreachable";
	}

	if (probeIfUnavailable) {
		const candidates = [
			`postgresql://postgres.${ref}:${encodeURIComponent(dbPass)}@aws-0-${regionFallback}.pooler.supabase.com:6543/postgres?uselibpqcompat=true&sslmode=require`,
			`postgresql://postgres.${ref}:${encodeURIComponent(dbPass)}@aws-1-${regionFallback}.pooler.supabase.com:6543/postgres?uselibpqcompat=true&sslmode=require`,
			`postgresql://postgres.${ref}:${encodeURIComponent(dbPass)}@aws-2-${regionFallback}.pooler.supabase.com:6543/postgres?uselibpqcompat=true&sslmode=require`,
			`postgresql://postgres:${encodeURIComponent(dbPass)}@db.${ref}.supabase.co:5432/postgres?uselibpqcompat=true&sslmode=require`,
		];
		for (const candidate of candidates) {
			try {
				const cfg = resolveDatabaseConfig({ DATABASE_URL: candidate, DATABASE_DRIVER: "node-postgres" });
				const db = openExternalDatabase(cfg, false);
				await (db as unknown as D1Database).prepare("SELECT 1").first();
				return { uri: candidate, fromApi: true };
			} catch {
				// Try next shard
			}
		}
	}

	return { uri: fallback, fromApi: false, error: apiError };
}

async function fetchSupabaseStorageConfig(
	accessToken: string,
	ref: string,
): Promise<{ storage?: TenantSupabaseStorageConfig; error?: string }> {
	try {
		const keysRes = await fetch(`https://api.supabase.com/v1/projects/${ref}/api-keys?reveal=true`, {
			headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
		});
		if (!keysRes.ok) return { error: `api-keys API ${keysRes.status}` };
		const keys = (await keysRes.json()) as Array<{ name?: string; api_key?: string }>;
		const serviceRole = keys.find((k) => k.name === "service_role")?.api_key?.trim();
		if (!serviceRole) return { error: "service_role key not returned yet" };
		await fetch(`https://${ref}.supabase.co/storage/v1/bucket`, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${serviceRole}`,
				apikey: serviceRole,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ id: "mailstorm-files", name: "mailstorm-files", public: false }),
		}).catch(() => undefined);
		return {
			storage: {
				provider: "supabase-storage",
				supabaseUrl: `https://${ref}.supabase.co`,
				serviceRoleKey: serviceRole,
				bucket: "mailstorm-files",
			},
		};
	} catch {
		return { error: "api-keys request failed" };
	}
}

/** Check if a newly-created Supabase project is ACTIVE_HEALTHY and resolve its exact pooler URI & storage key. */
export async function checkSupabaseProvisionStatus(
	oauthDb: OAuthProvisionedDb,
): Promise<{ db: OAuthProvisionedDb; status: string; ready: boolean; detail?: string }> {
	if (oauthDb.provider !== "supabase" || !oauthDb.supabaseRef || !oauthDb.supabaseAccessToken || !oauthDb.supabaseDbPass) {
		return { db: oauthDb, status: "ACTIVE_HEALTHY", ready: true };
	}
	if (oauthDb.ready && oauthDb.storage) {
		return { db: oauthDb, status: "ACTIVE_HEALTHY", ready: true };
	}

	const ref = oauthDb.supabaseRef;
	const token = oauthDb.supabaseAccessToken;
	let projectStatus = "COMING_UP";
	let region = "ap-south-1";

	try {
		const res = await fetch(`https://api.supabase.com/v1/projects/${ref}`, {
			headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
		});
		if (res.ok) {
			const project = (await res.json()) as { status?: string; region?: string };
			projectStatus = project.status || "COMING_UP";
			region = project.region || region;
		} else {
			return { db: oauthDb, status: `HTTP_${res.status}`, ready: false, detail: `Project status check returned ${res.status}` };
		}
	} catch {
		return { db: oauthDb, status: projectStatus, ready: false, detail: "Could not reach Supabase Management API" };
	}

	const isHealthy = projectStatus === "ACTIVE_HEALTHY";
	const pooler = await fetchSupabasePoolerUri(token, ref, oauthDb.supabaseDbPass, region, isHealthy);
	const storageResult = oauthDb.storage ? { storage: oauthDb.storage } : await fetchSupabaseStorageConfig(token, ref);
	const ready = isHealthy && pooler.fromApi && !!storageResult.storage;
	const detail = !isHealthy
		? `Supabase status: ${projectStatus}`
		: !pooler.fromApi
			? pooler.error
			: !storageResult.storage
				? storageResult.error
				: undefined;

	return {
		db: {
			...oauthDb,
			databaseUrl: pooler.uri,
			...(storageResult.storage ? { storage: storageResult.storage } : {}),
			ready,
		},
		status: projectStatus,
		ready,
		detail,
	};
}

/** Wait until a newly-created Supabase project reaches ACTIVE_HEALTHY and exposes its exact pooler + storage key. */
export async function waitForSupabaseProvisioned(oauthDb: OAuthProvisionedDb, timeoutMs = 75_000): Promise<OAuthProvisionedDb> {
	const deadline = Date.now() + timeoutMs;
	let current = oauthDb;
	while (Date.now() < deadline) {
		const check = await checkSupabaseProvisionStatus(current);
		current = check.db;
		if (check.ready) return current;
		await new Promise((r) => setTimeout(r, 3000));
	}
	return current;
}

export async function createSupabaseProjectDatabase(accessToken: string, workspaceName?: string): Promise<OAuthProvisionedDb> {
	const orgRes = await fetch("https://api.supabase.com/v1/organizations", {
		headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
	});
	if (!orgRes.ok) {
		throw new Error(`Could not list Supabase organizations (${orgRes.status}).`);
	}
	const orgs = (await orgRes.json()) as Array<{ id?: string; name?: string }>;
	const orgId = orgs[0]?.id;
	if (!orgId) throw new Error("No Supabase organization found in your account.");

	const name = workspaceName?.trim().slice(0, 60) || `mailstorm-${Date.now().toString(36)}`;
	const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
	const rand = crypto.getRandomValues(new Uint8Array(24));
	const dbPass = Array.from(rand, (b) => alphabet[b % alphabet.length]).join("");
	const createRes = await fetch("https://api.supabase.com/v1/projects", {
		method: "POST",
		headers: {
			Authorization: `Bearer ${accessToken}`,
			"Content-Type": "application/json",
			Accept: "application/json",
		},
		body: JSON.stringify({
			name,
			organization_id: orgId,
			db_pass: dbPass,
			region: "ap-south-1",
		}),
	});
	if (!createRes.ok) {
		const detail = await createRes.text().catch(() => "");
		throw new Error(`Supabase project creation failed (${createRes.status}): ${detail.slice(0, 200)}`);
	}
	const project = (await createRes.json()) as { id?: string; ref?: string; name?: string; region?: string; status?: string };
	const ref = project.ref || project.id;
	if (!ref) throw new Error("Supabase did not return a project ref.");

	const pooler = await fetchSupabasePoolerUri(accessToken, ref, dbPass, project.region || "ap-south-1");
	const storageResult = await fetchSupabaseStorageConfig(accessToken, ref);
	const ready = project.status === "ACTIVE_HEALTHY" && pooler.fromApi && !!storageResult.storage;

	return {
		provider: "supabase",
		projectName: project.name || name,
		databaseUrl: pooler.uri,
		databaseDriver: "node-postgres",
		...(storageResult.storage ? { storage: storageResult.storage } : {}),
		supabaseRef: ref,
		supabaseDbPass: dbPass,
		supabaseAccessToken: accessToken,
		ready,
		createdAt: Date.now(),
	};
}
