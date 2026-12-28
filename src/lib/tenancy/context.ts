import type { TenantConfig } from "./types";

export class NoTenantContextError extends Error {
	constructor(message = "Single-workspace mode.") {
		super(message);
		this.name = "NoTenantContextError";
	}
}

export function getTenantContext(): TenantConfig | undefined {
	return undefined;
}

export function runWithTenant<T>(_tenant: TenantConfig | null | undefined, run: () => T): T {
	return run();
}

export function withTenantEnv(baseEnv: CloudflareEnv, _tenant: TenantConfig): CloudflareEnv {
	return baseEnv;
}

export async function resolveTenantFromNextRequest(_baseEnv: CloudflareEnv): Promise<TenantConfig | null> {
	return null;
}

export async function resolveTenantFromHttpRequest(_baseEnv: CloudflareEnv, _request: Request): Promise<TenantConfig | null> {
	return null;
}
