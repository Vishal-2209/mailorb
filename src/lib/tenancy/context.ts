import { AsyncLocalStorage } from "node:async_hooks";
import { resolveDatabaseConfig } from "@/db/dialect";
import { openExternalDatabase, type ExternalDatabase } from "@/db/external";
import { openB2Bucket, presignPutUrl } from "@/lib/storage/b2-bucket";
import type { B2Config } from "@/lib/storage/b2-types";
import { openSupabaseStorageBucket, type SupabaseStorageBucket } from "@/lib/storage/supabase-bucket";
import { SESSION_COOKIE } from "@/lib/auth/session";
import { getMasterSecret, isMultiTenantEnabled, TENANT_COOKIE, TENANT_HEADER } from "./config";
import { extractTenantIdFromToken, verifyTenantCookie } from "./crypto";
import { getTenantByDomain, getTenantById, getTenantBySlug } from "./registry";
import type { TenantConfig, TenantStorageConfig } from "./types";

const globalKey = "__mailstormTenantStorage" as const;
const tenantStorage: AsyncLocalStorage<TenantConfig> =
	((globalThis as Record<string, unknown>)[globalKey] as AsyncLocalStorage<TenantConfig> | undefined) ??
	((globalThis as Record<string, unknown>)[globalKey] = new AsyncLocalStorage<TenantConfig>());

export class NoTenantContextError extends Error {
	constructor(message = "No workspace is selected for this request.") {
		super(message);
		this.name = "NoTenantContextError";
	}
}

export function runWithTenant<T>(tenant: TenantConfig | null | undefined, run: () => T): T {
	return tenant ? tenantStorage.run(tenant, run) : run();
}

export function getTenantContext(): TenantConfig | undefined {
	return tenantStorage.getStore();
}

const TENANT_POOL_CACHE_LIMIT = 300;
const tenantDbCacheKey = "__mailstormTenantDbCache" as const;
const tenantBucketCacheKey = "__mailstormTenantBucketCache" as const;
const tenantDbCache: Map<string, ExternalDatabase> =
	((globalThis as Record<string, unknown>)[tenantDbCacheKey] as Map<string, ExternalDatabase> | undefined) ??
	((globalThis as Record<string, unknown>)[tenantDbCacheKey] = new Map<string, ExternalDatabase>());
const tenantBucketCache: Map<string, R2Bucket> =
	((globalThis as Record<string, unknown>)[tenantBucketCacheKey] as Map<string, R2Bucket> | undefined) ??
	((globalThis as Record<string, unknown>)[tenantBucketCacheKey] = new Map<string, R2Bucket>());

function tenantCacheKey(tenant: TenantConfig): string {
	return `${tenant.id}:${tenant.updatedAt}`;
}

export function normalizeTenantDatabaseUrl(rawUrl: string): string {
	const trimmed = rawUrl.trim();
	try {
		const parsed = new URL(trimmed.replace(/^postgres(ql)?:/i, "https:"));
		if (parsed.hostname.endsWith(".supabase.co") || parsed.hostname.endsWith(".pooler.supabase.com")) {
			if (!parsed.searchParams.has("uselibpqcompat")) {
				parsed.searchParams.set("uselibpqcompat", "true");
			}
			if (!parsed.searchParams.has("sslmode")) {
				parsed.searchParams.set("sslmode", "require");
			}
			const schemeMatch = /^(postgres(?:ql)?):/i.exec(trimmed);
			const scheme = schemeMatch ? schemeMatch[1] : "postgresql";
			return parsed.toString().replace(/^https:/i, `${scheme}:`);
		}
	} catch {
		// Leave malformed/custom URLs unchanged for resolveDatabaseConfig to validate.
	}
	return trimmed;
}

export function openTenantDatabase(baseEnv: CloudflareEnv, tenant: TenantConfig): ExternalDatabase {
	const key = tenantCacheKey(tenant);
	const existing = tenantDbCache.get(key);
	if (existing) {
		tenantDbCache.delete(key);
		tenantDbCache.set(key, existing);
		return existing;
	}
	if (tenantDbCache.size >= TENANT_POOL_CACHE_LIMIT) {
		const oldestKey = tenantDbCache.keys().next().value;
		if (oldestKey !== undefined) {
			const evicted = tenantDbCache.get(oldestKey);
			tenantDbCache.delete(oldestKey);
			void evicted?.sqlExecutor.close?.().catch(() => undefined);
		}
	}
	const config = resolveDatabaseConfig({
		DATABASE_URL: normalizeTenantDatabaseUrl(tenant.databaseUrl),
		DATABASE_DRIVER: tenant.databaseDriver,
		DATABASE_AUTH_TOKEN: tenant.databaseAuthToken,
	});
	const procEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
	const runtime = baseEnv.MAILSTORM_RUNTIME ?? procEnv?.MAILSTORM_RUNTIME ?? (procEnv?.VERCEL ? "vercel" : undefined);
	const shared = runtime === "node" || runtime === "vercel";
	const db = openExternalDatabase(config, shared);
	tenantDbCache.set(key, db);
	return db;
}

function toB2Config(storage: Extract<TenantStorageConfig, { provider: "s3" | "backblaze" | "r2-s3" }>): B2Config {
	return {
		bucket: storage.bucket,
		endpoint: storage.endpoint.trim().replace(/^https?:\/\//i, "").replace(/\/+$/, ""),
		region: storage.region,
		keyId: storage.keyId,
		applicationKey: storage.applicationKey,
	};
}

function openLazyBucket(loader: () => Promise<R2Bucket>): R2Bucket {
	let instancePromise: Promise<R2Bucket> | null = null;
	const load = () => {
		if (!instancePromise) instancePromise = loader();
		return instancePromise;
	};
	return {
		async get(key: string, options?: R2GetOptions) {
			return (await load()).get(key, options);
		},
		async head(key: string) {
			return (await load()).head(key);
		},
		async put(key: string, value: ReadableStream | ArrayBuffer | ArrayBufferView | string | null | Blob, options?: R2PutOptions) {
			return (await load()).put(key, value, options);
		},
		async delete(keys: string | string[]) {
			return (await load()).delete(keys);
		},
		async list(options?: R2ListOptions) {
			return (await load()).list(options);
		},
		async createMultipartUpload(key: string, options?: R2MultipartOptions) {
			return (await load()).createMultipartUpload(key, options);
		},
		resumeMultipartUpload(key: string, uploadId: string) {
			return {
				key,
				uploadId,
				async uploadPart(partNumber: number, value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob) {
					return (await load()).resumeMultipartUpload(key, uploadId).uploadPart(partNumber, value);
				},
				async abort() {
					return (await load()).resumeMultipartUpload(key, uploadId).abort();
				},
				async complete(uploadedParts: R2UploadedPart[]) {
					return (await load()).resumeMultipartUpload(key, uploadId).complete(uploadedParts);
				},
			};
		},
	} as unknown as R2Bucket;
}

export function openTenantBucket(tenant: TenantConfig): R2Bucket {
	const key = tenantCacheKey(tenant);
	const existing = tenantBucketCache.get(key);
	if (existing) {
		tenantBucketCache.delete(key);
		tenantBucketCache.set(key, existing);
		return existing;
	}
	if (tenantBucketCache.size >= TENANT_POOL_CACHE_LIMIT) {
		const oldestKey = tenantBucketCache.keys().next().value;
		if (oldestKey !== undefined) tenantBucketCache.delete(oldestKey);
	}
	let bucket: R2Bucket;
	if (tenant.storage.provider === "vercel-blob") {
		const token = tenant.storage.token;
		bucket = openLazyBucket(() =>
			import("../../../server/runtime/vercel-blob").then((mod) => new mod.VercelBlobBucket({ token }) as unknown as R2Bucket),
		);
	} else if (tenant.storage.provider === "supabase-storage") {
		bucket = openSupabaseStorageBucket(tenant.storage);
	} else if (tenant.storage.provider === "local-files") {
		const directory = tenant.storage.directory;
		bucket = openLazyBucket(() =>
			import("../../../server/runtime/file-bucket").then((mod) => mod.openFileBucket(directory) as unknown as R2Bucket),
		);
	} else {
		bucket = openB2Bucket(toB2Config(tenant.storage));
	}
	tenantBucketCache.set(key, bucket);
	return bucket;
}

function tenantStorageOverrides(tenant: TenantConfig): Record<string, unknown> {
	if (tenant.storage.provider === "supabase-storage") {
		return {
			MAILSTORM_STORAGE: "supabase-storage",
		};
	}
	if (tenant.storage.provider === "local-files") {
		return {
			MAILSTORM_STORAGE: "files",
		};
	}
	if (tenant.storage.provider === "vercel-blob") {
		return {
			MAILSTORM_STORAGE: "vercel-blob",
			BLOB_READ_WRITE_TOKEN: tenant.storage.token,
			B2_KEY_ID: undefined,
			B2_APPLICATION_KEY: undefined,
			B2_BUCKET: undefined,
			B2_ENDPOINT: undefined,
			S3_BUCKET: undefined,
			S3_REGION: undefined,
			S3_ACCESS_KEY_ID: undefined,
			S3_SECRET_ACCESS_KEY: undefined,
		};
	}
	if (tenant.storage.provider === "backblaze") {
		return {
			MAILSTORM_STORAGE: "backblaze",
			B2_KEY_ID: tenant.storage.keyId,
			B2_APPLICATION_KEY: tenant.storage.applicationKey,
			B2_BUCKET: tenant.storage.bucket,
			B2_ENDPOINT: tenant.storage.endpoint,
		};
	}
	return {
		MAILSTORM_STORAGE: "s3",
		S3_BUCKET: tenant.storage.bucket,
		S3_REGION: tenant.storage.region,
		S3_ACCESS_KEY_ID: tenant.storage.keyId,
		S3_SECRET_ACCESS_KEY: tenant.storage.applicationKey,
	};
}

/** Build a tenant-scoped CloudflareEnv proxy with the tenant's DB, Bucket, and direct upload presigner. */
export function withTenantEnv(baseEnv: CloudflareEnv, tenant: TenantConfig): CloudflareEnv {
	const db = openTenantDatabase(baseEnv, tenant);
	const bucket = openTenantBucket(tenant);
	const uploadPresigner =
		tenant.storage.provider === "supabase-storage"
			? (key: string) => (bucket as unknown as SupabaseStorageBucket).createSignedUploadUrl(key)
			: tenant.storage.provider === "vercel-blob" ||
				tenant.storage.provider === "local-files"
				? undefined
				: (key: string, size: number, expiresSeconds: number) =>
						presignPutUrl(toB2Config(tenant.storage as Extract<TenantStorageConfig, { provider: "s3" | "backblaze" | "r2-s3" }>), key, size, expiresSeconds);

	const overrides: Record<string, unknown> = {
		MAILSTORM_TENANT_ID: tenant.id,
		MAILSTORM_TENANT_SLUG: tenant.slug,
		DATABASE_URL: tenant.databaseUrl,
		DATABASE_DRIVER: tenant.databaseDriver,
		DATABASE_AUTH_TOKEN: tenant.databaseAuthToken,
		DB: db,
		DB_PRIMARY: db,
		BUCKET: bucket,
		UPLOAD_PRESIGNER: uploadPresigner,
		...tenantStorageOverrides(tenant),
	};

	return new Proxy(baseEnv, {
		get: (target, property) => {
			if (typeof property === "string" && property in overrides) return overrides[property];
			return Reflect.get(target, property);
		},
	});
}

function platformHostname(baseEnv: CloudflareEnv): string | null {
	const raw = baseEnv.APP_URL?.trim();
	if (!raw) return null;
	try {
		return new URL(raw).hostname.toLowerCase();
	} catch {
		return null;
	}
}

function extractBearerOrBasicToken(authorization: string | null): string | null {
	if (!authorization) return null;
	if (authorization.startsWith("Bearer ")) return authorization.slice(7).trim() || null;
	if (authorization.startsWith("Basic ")) {
		try {
			const decoded = atob(authorization.slice(6).trim());
			const sep = decoded.indexOf(":");
			return (sep >= 0 ? decoded.slice(sep + 1) : decoded).trim() || null;
		} catch {
			return null;
		}
	}
	return null;
}

function parseCookieHeader(header: string | null, name: string): string | undefined {
	if (!header) return undefined;
	for (const part of header.split(";")) {
		const eq = part.indexOf("=");
		if (eq < 0) continue;
		if (part.slice(0, eq).trim() === name) {
			try {
				return decodeURIComponent(part.slice(eq + 1).trim());
			} catch {
				return part.slice(eq + 1).trim();
			}
		}
	}
	return undefined;
}

async function resolveFromSignals(
	baseEnv: CloudflareEnv,
	signals: {
		authorization: string | null;
		tenantHeader: string | null;
		hostHeader: string | null;
		tenantCookie: string | undefined;
		sessionCookie: string | undefined;
	},
): Promise<TenantConfig | null> {
	const token = extractBearerOrBasicToken(signals.authorization);
	const tokenTenantId = extractTenantIdFromToken(token);
	if (tokenTenantId) {
		const tenant = await getTenantById(baseEnv, tokenTenantId);
		if (tenant?.status === "active") return tenant;
	}

	const headerVal = signals.tenantHeader?.trim();
	if (headerVal) {
		const tenant = headerVal.startsWith("tnt_")
			? await getTenantById(baseEnv, headerVal)
			: await getTenantBySlug(baseEnv, headerVal);
		if (tenant?.status === "active") return tenant;
	}

	const sessionTenantId = extractTenantIdFromToken(signals.sessionCookie);
	if (sessionTenantId) {
		const tenant = await getTenantById(baseEnv, sessionTenantId);
		if (tenant?.status === "active") return tenant;
	}

	if (signals.tenantCookie) {
		const verifiedId = await verifyTenantCookie(signals.tenantCookie, getMasterSecret(baseEnv));
		if (verifiedId) {
			const tenant = await getTenantById(baseEnv, verifiedId);
			if (tenant?.status === "active") return tenant;
		}
	}

	const host = signals.hostHeader?.split(",")[0]?.trim().split(":")[0]?.toLowerCase();
	const platformHost = platformHostname(baseEnv);
	if (host && host !== "localhost" && host !== "127.0.0.1" && host !== platformHost) {
		const tenant = await getTenantByDomain(baseEnv, host);
		if (tenant?.status === "active") return tenant;
	}

	return null;
}

/** Resolve the tenant for a raw HTTP Request (DAV, webhooks, device endpoints). */
export async function resolveTenantFromHttpRequest(baseEnv: CloudflareEnv, request: Request): Promise<TenantConfig | null> {
	const existing = getTenantContext();
	if (existing) return existing;
	if (!isMultiTenantEnabled(baseEnv)) return null;

	const cookieHeader = request.headers.get("cookie");
	return resolveFromSignals(baseEnv, {
		authorization: request.headers.get("authorization"),
		tenantHeader: request.headers.get(TENANT_HEADER),
		hostHeader: request.headers.get("x-forwarded-host") ?? request.headers.get("host"),
		tenantCookie: parseCookieHeader(cookieHeader, TENANT_COOKIE),
		sessionCookie: parseCookieHeader(cookieHeader, SESSION_COOKIE),
	});
}

let nextHeadersPromise: Promise<typeof import("next/headers")> | null = null;
const requestTenantCache = new WeakMap<object, Promise<TenantConfig | null>>();

/** Resolve the tenant inside a Next.js App Router request via `headers()` and `cookies()`. */
export async function resolveTenantFromNextRequest(baseEnv: CloudflareEnv): Promise<TenantConfig | null> {
	const existing = getTenantContext();
	if (existing) return existing;
	if (!isMultiTenantEnabled(baseEnv)) return null;

	try {
		if (!nextHeadersPromise) {
			nextHeadersPromise = import("next/headers").catch((error) => {
				nextHeadersPromise = null;
				throw error;
			});
		}
		const { cookies, headers } = await nextHeadersPromise;
		const headerStore = await headers();
		const cached = requestTenantCache.get(headerStore as object);
		if (cached) return cached;

		const resolution = cookies().then((cookieStore) =>
			resolveFromSignals(baseEnv, {
				authorization: headerStore.get("authorization"),
				tenantHeader: headerStore.get(TENANT_HEADER),
				hostHeader: headerStore.get("x-forwarded-host") ?? headerStore.get("host"),
				tenantCookie: cookieStore.get(TENANT_COOKIE)?.value,
				sessionCookie: cookieStore.get(SESSION_COOKIE)?.value,
			}),
		);
		requestTenantCache.set(headerStore as object, resolution);
		return resolution;
	} catch {
		return null;
	}
}
