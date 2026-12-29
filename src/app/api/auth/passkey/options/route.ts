import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getEnv } from "@/lib/cloudflare";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { allowLoginAttempt } from "@/lib/auth/rate-limit";
import { createAuthenticationOptions } from "@/lib/auth/webauthn/service";
import { listPasskeys } from "@/lib/auth/webauthn/credentials";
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
 * Starts a passkey sign-in.
 * In multi-tenant mode, works both when a workspace/email hint resolves a tenant
 * AND as a true 1-tap discoverable login when neither cookie nor email is present yet.
 */
export async function POST(request: Request) {
	const baseEnv = getEnv();
	const rawBody = await request.json().catch(() => null);
	const body = typeof rawBody === "object" && rawBody !== null ? (rawBody as { email?: string; workspace?: string }) : {};
	const emailHint = typeof body.email === "string" && body.email.trim() ? body.email.trim() : undefined;
	const workspaceHint = typeof body.workspace === "string" && body.workspace.trim() ? body.workspace.trim() : undefined;

	const multiTenant = isMultiTenantEnabled(baseEnv);
	const tenant = multiTenant
		? await resolveAuthTenant(baseEnv, request, { email: emailHint, workspace: workspaceHint })
		: null;

	return withOptionalTenant(baseEnv, tenant, async (env) => {
		try {
			if (tenant || !multiTenant) {
				if (!(await allowLoginAttempt(env, request))) {
					return authError("rate_limited", 429, { "Retry-After": "60" });
				}
				let allowPasskeys: Awaited<ReturnType<typeof listPasskeys>> | null = null;
				if (emailHint) {
					const [user] = await getDb(env).select().from(users).where(eq(users.email, emailHint.toLowerCase())).limit(1);
					if (user && !user.disabled && !user.deletedAt) {
						const keys = await listPasskeys(env, user.id);
						if (keys.length > 0) allowPasskeys = keys;
					}
				}
				const { options } = await createAuthenticationOptions(
					env,
					request,
					allowPasskeys,
					allowPasskeys ? { discoverable: false } : { discoverable: true },
				);
				const binding = createCeremonyBinding();
				const { ceremonyToken } = await createWebAuthnChallenge(env, {
					challenge: options.challenge,
					purpose: "login",
					binding,
				});
				const response = NextResponse.json({ options, ceremonyToken });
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

			// Multi-tenant true discoverable login before a workspace is known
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
