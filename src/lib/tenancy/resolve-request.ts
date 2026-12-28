import type { TenantConfig } from "./types";

export async function resolveAuthTenant(
	_baseEnv: CloudflareEnv,
	_request: Request,
	_hints: { email?: string; challengeToken?: string; workspace?: string } = {},
): Promise<TenantConfig | null> {
	return null;
}

export async function resolveInboundTenant(
	_baseEnv: CloudflareEnv,
	_request: Request,
	_explicitRecipient?: string,
	_options: { includeFrom?: boolean } = {},
): Promise<TenantConfig | null> {
	return null;
}

export async function withOptionalTenant<T>(
	baseEnv: CloudflareEnv,
	_tenant: TenantConfig | null,
	handler: (env: CloudflareEnv) => Promise<T>,
): Promise<T> {
	return handler(baseEnv);
}
