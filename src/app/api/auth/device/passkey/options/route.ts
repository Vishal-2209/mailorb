import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getEnv } from "@/lib/cloudflare";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { allowDeviceLoginAttempt } from "@/lib/auth/rate-limit";
import { readJsonBody } from "@/lib/http/request";
import { RequestBodyTooLargeError } from "@/lib/http/errors";
import { devicePasskeyOptionsSchema } from "@/lib/validators";
import { listPasskeys } from "@/lib/auth/webauthn/credentials";
import { createAuthenticationOptions } from "@/lib/auth/webauthn/service";
import {
	createCeremonyBinding,
	createControlWebAuthnChallenge,
	createWebAuthnChallenge,
	readCeremonyBindings,
	setCeremonyCookie,
} from "@/lib/auth/webauthn/challenges";
import { webAuthnUnavailableCode } from "@/lib/auth/webauthn/errors";
import { authError } from "@/lib/http/auth-error";
import { getMasterSecret, isMultiTenantEnabled, TENANT_COOKIE } from "@/lib/tenancy/config";
import { signTenantCookie } from "@/lib/tenancy/crypto";
import { resolveAuthTenant, withOptionalTenant } from "@/lib/tenancy/resolve-request";

/**
 * Starts a native mobile passkey sign-in (`CredentialManager` on Android).
 * Supports both email/workspace-hinted sign-in AND 1-tap discoverable passkeys.
 */
export async function POST(request: Request) {
	const baseEnv = getEnv();
	let body: unknown;
	try {
		body = await readJsonBody(request, 16 * 1024);
	} catch (error) {
		return authError("invalid_request", error instanceof RequestBodyTooLargeError ? 413 : 400);
	}
	const parsed = devicePasskeyOptionsSchema.safeParse(body ?? {});
	if (!parsed.success) return authError("invalid_request", 400);

	const multiTenant = isMultiTenantEnabled(baseEnv);
	const tenant = multiTenant
		? await resolveAuthTenant(baseEnv, request, {
				email: parsed.data.email,
				workspace: parsed.data.workspace,
			})
		: null;

	return withOptionalTenant(baseEnv, tenant, async (env) => {
		try {
			if (tenant || !multiTenant) {
				if (!(await allowDeviceLoginAttempt(env, request))) {
					return authError("rate_limited", 429, { "Retry-After": "60" });
				}
				let allowPasskeys: Awaited<ReturnType<typeof listPasskeys>> | null = null;
				if (parsed.data.email) {
					const [user] = await getDb(env).select().from(users).where(eq(users.email, parsed.data.email.toLowerCase())).limit(1);
					if (user && !user.disabled && !user.deletedAt) {
						const userKeys = await listPasskeys(env, user.id);
						if (userKeys.length > 0) allowPasskeys = userKeys;
					}
				}
				const { options } = await createAuthenticationOptions(
					env,
					request,
					allowPasskeys,
					allowPasskeys ? { discoverable: false, ignoreTransports: true } : { discoverable: true },
				);
				const binding = createCeremonyBinding();
				const { ceremonyToken } = await createWebAuthnChallenge(env, {
					challenge: options.challenge,
					purpose: "login",
					binding,
				});
				const response = NextResponse.json({
					options,
					ceremonyToken,
					...(tenant ? { workspace: { id: tenant.id, slug: tenant.slug, name: tenant.name } } : {}),
				});
				response.headers.set("Cache-Control", "no-store");
				// Set NextResponse cookies before appending raw Set-Cookie headers so ep_webauthn is not overwritten.
				if (tenant) {
					const signedTenant = await signTenantCookie(tenant.id, getMasterSecret(baseEnv));
					response.cookies.set(TENANT_COOKIE, signedTenant, {
						httpOnly: true,
						secure: process.env.NODE_ENV === "production",
						sameSite: "lax",
						path: "/",
						maxAge: 60 * 10,
					});
				}
				setCeremonyCookie(response.headers, binding, readCeremonyBindings(request));
				return response;
			}

			// Discoverable passkey on Android before email/workspace is entered
			const { options } = await createAuthenticationOptions(baseEnv, request, null, { discoverable: true });
			const binding = createCeremonyBinding();
			const { ceremonyToken } = await createControlWebAuthnChallenge(baseEnv, {
				challenge: options.challenge,
				purpose: "login",
				binding,
			});
			const response = NextResponse.json({ options, ceremonyToken });
			response.headers.set("Cache-Control", "no-store");
			setCeremonyCookie(response.headers, binding, readCeremonyBindings(request));
			return response;
		} catch (error) {
			return authError(webAuthnUnavailableCode(error), 503);
		}
	});
}
