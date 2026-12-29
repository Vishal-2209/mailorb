import { getEmailAddressList } from "@/lib/email/address";
import { isMultiTenantEnabled } from "./config";
import { resolveTenantFromHttpRequest, runWithTenant, withTenantEnv } from "./context";
import { extractTenantIdFromToken } from "./crypto";
import { getTenantByEmail, getTenantById, getTenantBySlug } from "./registry";
import type { TenantConfig } from "./types";

/**
 * Resolve the target tenant for auth endpoints (`login`, `device`, `mfa/verify`):
 * checks `challengeToken` first, then explicit `workspace` slug, then `email` domain,
 * then any cookie/header on the request.
 */
export async function resolveAuthTenant(
	baseEnv: CloudflareEnv,
	request: Request,
	hints: { email?: string; challengeToken?: string; workspace?: string } = {},
): Promise<TenantConfig | null> {
	if (!isMultiTenantEnabled(baseEnv)) return null;

	const tokenTenantId = extractTenantIdFromToken(hints.challengeToken);
	if (tokenTenantId) {
		const tenant = await getTenantById(baseEnv, tokenTenantId);
		if (tenant?.status === "active") return tenant;
	}

	if (hints.workspace?.trim()) {
		const tenant = await getTenantBySlug(baseEnv, hints.workspace);
		if (tenant?.status === "active") return tenant;
	}

	if (hints.email?.trim()) {
		const tenant = await getTenantByEmail(baseEnv, hints.email);
		if (tenant?.status === "active") return tenant;
	}

	return resolveTenantFromHttpRequest(baseEnv, request);
}

/** Run `handler` inside `runWithTenant` when multi-tenant mode resolves a tenant. */
export async function withOptionalTenant<T>(
	baseEnv: CloudflareEnv,
	tenant: TenantConfig | null,
	handler: (env: CloudflareEnv) => Promise<T>,
): Promise<T> {
	if (!tenant) return handler(baseEnv);
	const tenantEnv = withTenantEnv(baseEnv, tenant);
	return runWithTenant(tenant, () => handler(tenantEnv));
}

/** Resolve a tenant for inbound mail webhooks (`?tenant=`, header recipient, or JSON payload recipients). */
export async function resolveInboundTenant(
	baseEnv: CloudflareEnv,
	request: Request,
	explicitRecipient?: string,
	options: { includeFrom?: boolean } = {},
): Promise<TenantConfig | null> {
	if (!isMultiTenantEnabled(baseEnv)) return null;

	const url = new URL(request.url);
	const queryTenant = url.searchParams.get("tenant")?.trim();
	if (queryTenant) {
		const tenant = queryTenant.startsWith("tnt_")
			? await getTenantById(baseEnv, queryTenant)
			: await getTenantBySlug(baseEnv, queryTenant);
		if (tenant?.status === "active") return tenant;
	}

	if (explicitRecipient) {
		for (const address of getEmailAddressList(explicitRecipient)) {
			const tenant = await getTenantByEmail(baseEnv, address);
			if (tenant?.status === "active") return tenant;
		}
	}

	try {
		const text = await request.clone().text();
		const parsed = JSON.parse(text) as Record<string, unknown>;
		const candidates: string[] = [];

		// Resend webhook payload: `{ data: { to, cc, bcc, from } }`
		const data = typeof parsed.data === "object" && parsed.data !== null ? (parsed.data as Record<string, unknown>) : null;
		const eventType = typeof parsed.type === "string" ? parsed.type : "";
		const allowFromFallback = options.includeFrom || eventType === "email.bounced" || eventType === "email.complained";
		const fields = allowFromFallback
			? ["to", "cc", "bcc", "recipient", "from"]
			: ["to", "cc", "bcc", "recipient"];
		for (const field of fields) {
			const value = data?.[field] ?? parsed[field];
			if (typeof value === "string") candidates.push(...getEmailAddressList(value));
			else if (Array.isArray(value)) {
				for (const item of value) {
					if (typeof item === "string") candidates.push(...getEmailAddressList(item));
					else if (typeof item === "object" && item !== null && typeof (item as { email?: unknown }).email === "string") {
						candidates.push(...getEmailAddressList((item as { email: string }).email));
					}
				}
			}
		}

		// SNS SES envelope: `{ Message: "{ \"mail\": { \"destination\": [...] } }" }`
		if (typeof parsed.Message === "string") {
			try {
				const inner = JSON.parse(parsed.Message) as { mail?: { destination?: unknown }; receipt?: { recipients?: unknown } };
				for (const list of [inner.mail?.destination, inner.receipt?.recipients]) {
					if (Array.isArray(list)) {
						for (const item of list) {
							if (typeof item === "string") candidates.push(...getEmailAddressList(item));
						}
					}
				}
			} catch {
				// Ignore non-JSON SNS messages (e.g. SubscriptionConfirmation)
			}
		}

		for (const address of candidates) {
			const tenant = await getTenantByEmail(baseEnv, address);
			if (tenant?.status === "active") return tenant;
		}
	} catch {
		// Non-JSON inbound bodies are handled via explicitRecipient or ?tenant=.
	}

	return resolveTenantFromHttpRequest(baseEnv, request);
}
