import { createExternalDatabaseWithExecutor, type ExternalDatabase } from "@/db/external";
import type { SqlExecutor } from "@/db/drivers/types";
import { getControlDatabaseConfig, isMultiTenantEnabled } from "./config";
import {
	getTenantContext,
	NoTenantContextError,
	openTenantBucket,
	openTenantDatabase,
	resolveTenantFromNextRequest,
	withTenantEnv,
} from "./context";
import type { TenantConfig } from "./types";

async function requireActiveTenant(baseEnv: CloudflareEnv): Promise<TenantConfig> {
	const tenant = await resolveTenantFromNextRequest(baseEnv);
	if (!tenant) throw new NoTenantContextError();
	return tenant;
}

/**
 * An `ExternalDatabase` proxy that resolves the current request's tenant asynchronously
 * before executing any SQL query or transaction against that tenant's database.
 */
export function createTenantRouterDatabase(baseEnv: CloudflareEnv): ExternalDatabase {
	const dialect = getControlDatabaseConfig(baseEnv).dialect;
	const executor: SqlExecutor = {
		dialect,
		async query(sql, params, mode) {
			const tenant = await requireActiveTenant(baseEnv);
			return openTenantDatabase(baseEnv, tenant).sqlExecutor.query(sql, params, mode);
		},
		async transaction(run) {
			const tenant = await requireActiveTenant(baseEnv);
			const target = openTenantDatabase(baseEnv, tenant).sqlExecutor;
			return target.transaction ? target.transaction(run) : run(target);
		},
	};
	return createExternalDatabaseWithExecutor({ dialect, driver: "node-postgres", url: "tenant-router://" }, executor);
}

/** An R2Bucket proxy that resolves the current request's tenant before every object storage call. */
export function createTenantRouterBucket(baseEnv: CloudflareEnv): R2Bucket {
	const bucketFor = async () => openTenantBucket(await requireActiveTenant(baseEnv));
	return {
		async get(key: string, options?: R2GetOptions) {
			return (await bucketFor()).get(key, options);
		},
		async head(key: string) {
			return (await bucketFor()).head(key);
		},
		async put(key: string, value: ReadableStream | ArrayBuffer | ArrayBufferView | string | null | Blob, options?: R2PutOptions) {
			return (await bucketFor()).put(key, value, options);
		},
		async delete(keys: string | string[]) {
			return (await bucketFor()).delete(keys);
		},
		async list(options?: R2ListOptions) {
			return (await bucketFor()).list(options);
		},
		async createMultipartUpload(key: string, options?: R2MultipartOptions) {
			return (await bucketFor()).createMultipartUpload(key, options);
		},
		resumeMultipartUpload(key: string, uploadId: string) {
			return {
				key,
				uploadId,
				async uploadPart(partNumber: number, value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob) {
					return (await bucketFor()).resumeMultipartUpload(key, uploadId).uploadPart(partNumber, value);
				},
				async abort() {
					return (await bucketFor()).resumeMultipartUpload(key, uploadId).abort();
				},
				async complete(uploadedParts: R2UploadedPart[]) {
					return (await bucketFor()).resumeMultipartUpload(key, uploadId).complete(uploadedParts);
				},
			};
		},
	} as unknown as R2Bucket;
}

const wrappedMultiTenant = new WeakMap<object, CloudflareEnv>();

/**
 * Wrap `baseEnv` for multi-tenant mode when `MAILSTORM_MULTI_TENANT=1`.
 * When `runWithTenant` is active, returns that tenant's direct DB + storage proxy;
 * otherwise returns a lazy router that resolves the tenant from the active request.
 */
export function withMultiTenancy(baseEnv: CloudflareEnv): CloudflareEnv {
	if (!isMultiTenantEnabled(baseEnv)) return baseEnv;
	const active = getTenantContext();
	if (active) return withTenantEnv(baseEnv, active);
	const cached = wrappedMultiTenant.get(baseEnv);
	if (cached) return cached;

	const routerDb = createTenantRouterDatabase(baseEnv);
	const routerBucket = createTenantRouterBucket(baseEnv);
	const proxy = new Proxy(baseEnv, {
		get: (target, property) => {
			if (property === "DB" || property === "DB_PRIMARY") return routerDb;
			if (property === "BUCKET") return routerBucket;
			return Reflect.get(target, property);
		},
	});
	wrappedMultiTenant.set(baseEnv, proxy);
	return proxy;
}
