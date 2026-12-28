import { eq } from "drizzle-orm";
import { customAlphabet } from "nanoid";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { recordAuthActivity } from "@/lib/auth/activity";
import { createDeviceKey } from "@/lib/auth/device-keys";
import { consumePairingChallenge, createPairingChallenge, isPairingChallengeToken } from "@/lib/auth/login-challenge";
import { expectedRequestOrigin } from "@/lib/auth/origin";
import { allowDeviceLoginAttempt } from "@/lib/auth/rate-limit";
import { hashSessionToken } from "@/lib/auth/session";
import { isMultiTenantEnabled } from "@/lib/tenancy/config";
import { getTenantContext } from "@/lib/tenancy/context";
import { extractTenantIdFromToken } from "@/lib/tenancy/crypto";
import {
	deleteTenantPairingCode,
	getTenantById,
	lookupTenantPairingCode,
	registerTenantPairingCode,
} from "@/lib/tenancy/registry";
import { resolveAuthTenant, withOptionalTenant } from "@/lib/tenancy/resolve-request";
import type { TenantConfig } from "@/lib/tenancy/types";

const PAIRING_CODE_TTL_MS = 5 * 60 * 1000;
const PAIRING_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const generateShortCode = customAlphabet(PAIRING_ALPHABET, 10);

export type CreatedDevicePairing = {
	/** 10-character pairing code formatted as XXXXX-XXXXX for manual phone entry. */
	code: string;
	/** Full token including tenant prefix in multi-tenant mode. */
	token: string;
	/** Deep-link URI encoded in the QR code. */
	qrPayload: string;
	serverUrl: string;
	expiresAt: string;
	expiresInSeconds: number;
};

export function formatPairingCode(raw: string): string {
	const cleaned = raw.trim().toUpperCase().replace(/[^2-9A-Z]/g, "");
	if (cleaned.length <= 5) return cleaned;
	return `${cleaned.slice(0, 5)}-${cleaned.slice(5, 10)}`;
}

function resolvePublicServerOrigin(env: CloudflareEnv, request: Request): string {
	const configured = env.APP_URL?.trim().replace(/\/+$/, "");
	if (configured) {
		try {
			return new URL(configured).origin;
		} catch {
			// Fall through to request origin.
		}
	}
	return expectedRequestOrigin(request);
}

/**
 * Create a single-use 5-minute pairing code + QR payload for linking a mobile app
 * without typing a password, TOTP code, or workspace slug on the phone.
 */
export async function createDevicePairing(
	env: CloudflareEnv,
	baseEnv: CloudflareEnv,
	userId: string,
	request: Request,
	tenant: TenantConfig | null = getTenantContext() ?? null,
): Promise<CreatedDevicePairing> {
	const shortRaw = generateShortCode();
	const formattedCode = formatPairingCode(shortRaw);
	const { token, expiresAt } = await createPairingChallenge(env, userId, shortRaw, PAIRING_CODE_TTL_MS, tenant?.id);

	if (isMultiTenantEnabled(baseEnv) && tenant) {
		const codeHash = await hashSessionToken(shortRaw);
		await registerTenantPairingCode(baseEnv, codeHash, tenant.id, token, Math.floor(expiresAt.getTime() / 1000));
	}

	const serverUrl = resolvePublicServerOrigin(baseEnv, request);
	const params = new URLSearchParams({ server: serverUrl, code: token });
	return {
		code: formattedCode,
		token,
		qrPayload: `mailorb://pair?${params.toString()}`,
		serverUrl,
		expiresAt: expiresAt.toISOString(),
		expiresInSeconds: Math.floor(PAIRING_CODE_TTL_MS / 1000),
	};
}

function extractRawPairingCode(input: string): string {
	const trimmed = input.trim();
	if (/^(mailorb|mailstorm|https?):\/\//i.test(trimmed)) {
		try {
			const parsed = new URL(trimmed);
			const fromParam = parsed.searchParams.get("code")?.trim();
			if (fromParam) return fromParam;
		} catch {
			// Treat malformed URI text as raw input.
		}
	}
	return trimmed;
}

export type RedeemedDevicePairing =
	| { ok: true; status: 200; data: Record<string, unknown> }
	| { ok: false; status: 400 | 401 | 403 | 429; error: string; headers?: Record<string, string> };

/**
 * Redeem a scanned QR payload or manually entered pairing code and issue a
 * revocable `jmap`-scoped device key for the mobile app.
 */
export async function redeemDevicePairing(
	baseEnv: CloudflareEnv,
	request: Request,
	rawCodeInput: string,
	deviceName: string,
): Promise<RedeemedDevicePairing> {
	const rawCode = extractRawPairingCode(rawCodeInput);
	if (!rawCode) return { ok: false, status: 400, error: "Pairing code is required." };

	const multiTenant = isMultiTenantEnabled(baseEnv);
	let tenant: TenantConfig | null = null;
	let candidateToken = rawCode;
	let shortHashToCleanup: string | null = null;

	if (isPairingChallengeToken(rawCode)) {
		if (multiTenant) {
			const tenantId = extractTenantIdFromToken(rawCode);
			tenant = tenantId ? await getTenantById(baseEnv, tenantId) : await resolveAuthTenant(baseEnv, request, { challengeToken: rawCode });
		}
		const dot = rawCode.indexOf(".");
		const rawPart = dot >= 0 ? rawCode.slice(dot + 1) : rawCode;
		if (rawPart.startsWith("pair_")) {
			shortHashToCleanup = await hashSessionToken(rawPart.slice(5));
		}
	} else {
		const normalizedShort = rawCode.toUpperCase().replace(/[^2-9A-Z]/g, "");
		if (normalizedShort.length < 8) {
			return { ok: false, status: 401, error: "Invalid or expired pairing code." };
		}
		if (multiTenant) {
			const codeHash = await hashSessionToken(normalizedShort);
			const match = await lookupTenantPairingCode(baseEnv, codeHash);
			if (!match) return { ok: false, status: 401, error: "Invalid or expired pairing code." };
			tenant = await getTenantById(baseEnv, match.tenantId);
			candidateToken = match.challengeToken;
			shortHashToCleanup = codeHash;
		} else {
			candidateToken = `pair_${normalizedShort}`;
		}
	}

	if (multiTenant && (!tenant || tenant.status !== "active")) {
		return { ok: false, status: 401, error: "Invalid or expired pairing code." };
	}

	return withOptionalTenant(baseEnv, tenant, async (env) => {
		if (!(await allowDeviceLoginAttempt(env, request))) {
			return {
				ok: false,
				status: 429,
				error: "Too many pairing attempts. Try again shortly.",
				headers: { "Retry-After": "60" },
			};
		}

		const userId = await consumePairingChallenge(env, candidateToken);
		if (!userId) {
			if (multiTenant && shortHashToCleanup) {
				await deleteTenantPairingCode(baseEnv, shortHashToCleanup).catch(() => undefined);
			}
			return { ok: false, status: 401, error: "This pairing code is invalid or has expired. Generate a new code." };
		}
		if (multiTenant && shortHashToCleanup) {
			await deleteTenantPairingCode(baseEnv, shortHashToCleanup).catch(() => undefined);
		}

		const db = getDb(env);
		const [user] = await db
			.select({
				id: users.id,
				email: users.email,
				name: users.name,
				role: users.role,
				isPrimaryAdmin: users.isPrimaryAdmin,
				canManageMailboxes: users.canManageMailboxes,
				canManageDomains: users.canManageDomains,
				canManageUsers: users.canManageUsers,
				disabled: users.disabled,
				deletedAt: users.deletedAt,
			})
			.from(users)
			.where(eq(users.id, userId))
			.limit(1);

		if (!user || user.disabled || user.deletedAt) {
			return { ok: false, status: 403, error: "Account disabled" };
		}

		const device = await createDeviceKey(env, user.id, deviceName.trim() || "Android phone", user.role);
		await recordAuthActivity(env, { action: "auth.device_login", userId: user.id, request });

		const serverUrl = resolvePublicServerOrigin(baseEnv, request);
		return {
			ok: true,
			status: 200,
			data: {
				ok: true,
				key: device.key,
				keyId: device.id,
				email: user.email,
				name: user.name,
				userRole: user.role,
				isPrimaryAdmin: user.isPrimaryAdmin,
				canManageMailboxes: user.canManageMailboxes,
				canManageDomains: user.canManageDomains,
				canManageUsers: user.canManageUsers,
				serverUrl,
				sessionUrl: `${serverUrl}/jmap/session`,
				avatarUrl: `${serverUrl}/api/mobile/avatar`,
				...(tenant ? { workspace: { id: tenant.id, slug: tenant.slug, name: tenant.name } } : {}),
			},
		};
	});
}
