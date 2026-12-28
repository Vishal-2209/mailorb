import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getEnv } from "@/lib/cloudflare";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { allowDeviceLoginAttempt } from "@/lib/auth/rate-limit";
import { readJsonBody } from "@/lib/http/request";
import { RequestBodyTooLargeError } from "@/lib/http/errors";
import { devicePasskeyVerifySchema } from "@/lib/validators";
import {
	consumeControlWebAuthnChallenge,
	consumeWebAuthnChallenge,
	readCeremonyBindings,
	removeCeremonyCookie,
} from "@/lib/auth/webauthn/challenges";
import { findTenantByPasskeyAssertion } from "@/lib/auth/webauthn/credentials";
import { isAuthenticationResponseJSON, verifyPasskeyAuthentication } from "@/lib/auth/webauthn/service";
import { createDeviceKey } from "@/lib/auth/device-keys";
import { recordAuthActivity } from "@/lib/auth/activity";
import { authError } from "@/lib/http/auth-error";
import { PasskeyVerificationError } from "@/lib/auth/webauthn/errors";
import { expectedRequestOrigin } from "@/lib/auth/origin";
import { isMultiTenantEnabled } from "@/lib/tenancy/config";
import { resolveAuthTenant, withOptionalTenant } from "@/lib/tenancy/resolve-request";

/** Completes native mobile passkey sign-in and issues a revocable device key. */
export async function POST(request: Request) {
	const baseEnv = getEnv();
	let body: unknown;
	try {
		body = await readJsonBody(request, 64 * 1024);
	} catch (error) {
		return authError("invalid_request", error instanceof RequestBodyTooLargeError ? 413 : 400);
	}
	const parsed = devicePasskeyVerifySchema.safeParse(body);
	if (!parsed.success) return authError("passkey_invalid", 400);
	const assertion = parsed.data.response;
	if (!isAuthenticationResponseJSON(assertion)) return authError("passkey_invalid", 400);
	const bindings = readCeremonyBindings(request);
	if (bindings.length === 0) return authError("passkey_expired", 401);

	const multiTenant = isMultiTenantEnabled(baseEnv);
	const isControlChallenge = parsed.data.ceremonyToken.startsWith("ctl_");

	if (multiTenant && isControlChallenge) {
		const controlChallenge = await consumeControlWebAuthnChallenge(baseEnv, {
			ceremonyToken: parsed.data.ceremonyToken,
			purpose: "login",
			bindings,
		});
		if (!controlChallenge) return authError("passkey_expired", 401);

		const tenant =
			(await findTenantByPasskeyAssertion(baseEnv, assertion.id)) ??
			(await resolveAuthTenant(baseEnv, request, {
				email: parsed.data.email,
				workspace: parsed.data.workspace,
			}));
		if (!tenant) {
			const response = authError("passkey_not_found", 401);
			removeCeremonyCookie(response.headers, request, controlChallenge.binding);
			return response;
		}

		return withOptionalTenant(baseEnv, tenant, async (env) => {
			if (!(await allowDeviceLoginAttempt(env, request))) {
				return authError("rate_limited", 429, { "Retry-After": "60" });
			}
			try {
				const { passkey } = await verifyPasskeyAuthentication(
					env,
					request,
					assertion,
					controlChallenge.challenge,
					{ requireUserHandle: !parsed.data.email },
				);
				const [account] = await getDb(env)
					.select({
						email: users.email,
						name: users.name,
						role: users.role,
						isPrimaryAdmin: users.isPrimaryAdmin,
						canManageMailboxes: users.canManageMailboxes,
						canManageDomains: users.canManageDomains,
						canManageUsers: users.canManageUsers,
					})
					.from(users)
					.where(eq(users.id, passkey.userId))
					.limit(1);
				const device = await createDeviceKey(env, passkey.userId, parsed.data.deviceName, account?.role);
				await recordAuthActivity(env, { action: "auth.passkey_verified", userId: passkey.userId, request });
				await recordAuthActivity(env, { action: "auth.device_login", userId: passkey.userId, request });

				const serverUrl = baseEnv.APP_URL?.trim().replace(/\/+$/, "") || expectedRequestOrigin(request);
				const response = NextResponse.json({
					ok: true,
					key: device.key,
					keyId: device.id,
					email: account?.email ?? passkey.user.email,
					name: account?.name ?? passkey.user.name,
					userRole: account?.role ?? "user",
					isPrimaryAdmin: account?.isPrimaryAdmin ?? false,
					canManageMailboxes: account?.canManageMailboxes ?? false,
					canManageDomains: account?.canManageDomains ?? false,
					canManageUsers: account?.canManageUsers ?? false,
					serverUrl,
					sessionUrl: `${serverUrl}/jmap/session`,
					avatarUrl: `${serverUrl}/api/mobile/avatar`,
					workspace: { id: tenant.id, slug: tenant.slug, name: tenant.name },
				});
				response.headers.set("Cache-Control", "no-store");
				removeCeremonyCookie(response.headers, request, controlChallenge.binding);
				return response;
			} catch (error) {
				const response = authError(error instanceof PasskeyVerificationError ? error.code : "passkey_invalid", 401);
				removeCeremonyCookie(response.headers, request, controlChallenge.binding);
				return response;
			}
		});
	}

	const tenant = multiTenant
		? (await resolveAuthTenant(baseEnv, request, {
				email: parsed.data.email,
				workspace: parsed.data.workspace,
			})) ?? (await findTenantByPasskeyAssertion(baseEnv, assertion.id))
		: null;
	if (multiTenant && !tenant) return authError("passkey_expired", 401);

	return withOptionalTenant(baseEnv, tenant, async (env) => {
		if (!(await allowDeviceLoginAttempt(env, request))) {
			return authError("rate_limited", 429, { "Retry-After": "60" });
		}
		const challenge = await consumeWebAuthnChallenge(env, {
			ceremonyToken: parsed.data.ceremonyToken,
			purpose: "login",
			bindings,
		});
		if (!challenge) return authError("passkey_expired", 401);

		try {
			const { passkey } = await verifyPasskeyAuthentication(
				env,
				request,
				assertion,
				challenge.challenge,
				{ requireUserHandle: !parsed.data.email },
			);
			const [account] = await getDb(env)
				.select({
					email: users.email,
					name: users.name,
					role: users.role,
					isPrimaryAdmin: users.isPrimaryAdmin,
					canManageMailboxes: users.canManageMailboxes,
					canManageDomains: users.canManageDomains,
					canManageUsers: users.canManageUsers,
				})
				.from(users)
				.where(eq(users.id, passkey.userId))
				.limit(1);
			const device = await createDeviceKey(env, passkey.userId, parsed.data.deviceName, account?.role);
			await recordAuthActivity(env, { action: "auth.passkey_verified", userId: passkey.userId, request });
			await recordAuthActivity(env, { action: "auth.device_login", userId: passkey.userId, request });

			const serverUrl = baseEnv.APP_URL?.trim().replace(/\/+$/, "") || expectedRequestOrigin(request);
			const response = NextResponse.json({
				ok: true,
				key: device.key,
				keyId: device.id,
				email: account?.email ?? passkey.user.email,
				name: account?.name ?? passkey.user.name,
				userRole: account?.role ?? "user",
				isPrimaryAdmin: account?.isPrimaryAdmin ?? false,
				canManageMailboxes: account?.canManageMailboxes ?? false,
				canManageDomains: account?.canManageDomains ?? false,
				canManageUsers: account?.canManageUsers ?? false,
				serverUrl,
				sessionUrl: `${serverUrl}/jmap/session`,
				avatarUrl: `${serverUrl}/api/mobile/avatar`,
				...(tenant ? { workspace: { id: tenant.id, slug: tenant.slug, name: tenant.name } } : {}),
			});
			response.headers.set("Cache-Control", "no-store");
			removeCeremonyCookie(response.headers, request, challenge.binding);
			return response;
		} catch (error) {
			const response = authError(error instanceof PasskeyVerificationError ? error.code : "passkey_invalid", 401);
			removeCeremonyCookie(response.headers, request, challenge.binding);
			return response;
		}
	});
}
