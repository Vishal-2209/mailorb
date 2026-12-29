import { resolveDatabaseConfig, type DatabaseConfig } from "@/db/dialect";
import { openExternalDatabase, type ExternalDatabase } from "@/db/external";

export const TENANT_COOKIE = "mailstorm_tenant";
export const TENANT_HEADER = "x-mailstorm-tenant";

type EnvLike = unknown;

function readEnvVar(env: EnvLike, key: string): string | undefined {
	const record = typeof env === "object" && env !== null ? (env as Record<string, unknown>) : undefined;
	const fromEnv = record && typeof record[key] === "string" ? (record[key] as string).trim() : "";
	if (fromEnv) return fromEnv;
	const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
	const fromProc = proc?.[key]?.trim();
	return fromProc || undefined;
}

/** True when this deployment runs as a multi-tenant BYOD host (e.g. mail.va7.dev). */
export function isMultiTenantEnabled(env?: EnvLike): boolean {
	const raw = readEnvVar(env, "MAILSTORM_MULTI_TENANT")?.toLowerCase();
	return raw === "1" || raw === "true" || raw === "yes";
}

/** Secret used to AES-GCM encrypt tenant credentials and sign tenant cookies. */
export function getMasterSecret(env?: EnvLike): string {
	const explicit = readEnvVar(env, "MAILSTORM_MASTER_KEY");
	if (explicit) return explicit;
	const cronFallback = readEnvVar(env, "CRON_SECRET");
	if (cronFallback) return cronFallback;
	const nodeEnv = readEnvVar(env, "NODE_ENV");
	if (nodeEnv !== "production") return "mailstorm-dev-insecure-master-key-change-me";
	throw new Error("MAILSTORM_MASTER_KEY is required when MAILSTORM_MULTI_TENANT is enabled in production.");
}

const controlDbsKey = "__mailstormControlDbs" as const;
const controlDbs: Map<string, ExternalDatabase> =
	((globalThis as Record<string, unknown>)[controlDbsKey] as Map<string, ExternalDatabase> | undefined) ??
	((globalThis as Record<string, unknown>)[controlDbsKey] = new Map<string, ExternalDatabase>());

/** Resolve the database used for the multi-tenant control registry. */
export function getControlDatabaseConfig(env?: EnvLike): DatabaseConfig {
	const url =
		readEnvVar(env, "MAILSTORM_CONTROL_DATABASE_URL") ??
		readEnvVar(env, "DATABASE_URL") ??
		readEnvVar(env, "TURSO_DATABASE_URL");
	const driver = readEnvVar(env, "MAILSTORM_CONTROL_DATABASE_DRIVER") ?? readEnvVar(env, "DATABASE_DRIVER");
	const authToken =
		readEnvVar(env, "MAILSTORM_CONTROL_DATABASE_AUTH_TOKEN") ??
		readEnvVar(env, "DATABASE_AUTH_TOKEN") ??
		readEnvVar(env, "TURSO_AUTH_TOKEN");
	return resolveDatabaseConfig({ DATABASE_URL: url, DATABASE_DRIVER: driver, DATABASE_AUTH_TOKEN: authToken });
}

/** Open (and cache) the control-plane database handle. */
export function getControlDatabase(env?: CloudflareEnv): ExternalDatabase | D1Database {
	const config = getControlDatabaseConfig(env);
	if (config.driver === "d1") {
		if (!env?.DB) throw new Error("No control database configured (set MAILSTORM_CONTROL_DATABASE_URL or DATABASE_URL).");
		return env.DB;
	}
	const key = `${config.driver}|${config.url}`;
	let db = controlDbs.get(key);
	if (!db) {
		const runtime = readEnvVar(env, "MAILSTORM_RUNTIME") ?? (readEnvVar(env, "VERCEL") ? "vercel" : undefined);
		const shared = runtime === "node" || runtime === "vercel";
		db = openExternalDatabase(config, shared);
		controlDbs.set(key, db);
	}
	return db;
}
