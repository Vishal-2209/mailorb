import { getEnv } from "@/lib/cloudflare";
import { allowLoginAttempt } from "@/lib/auth/rate-limit";
import { readJsonBody } from "@/lib/http/request";
import { RequestBodyTooLargeError } from "@/lib/http/errors";
import { passkeyCeremonySchema } from "@/lib/validators";
import {
	consumeControlWebAuthnChallenge,
	consumeWebAuthnChallenge,
	readCeremonyBindings,
	removeCeremonyCookie,
} from "@/lib/auth/webauthn/challenges";
import { findTenantByPasskeyAssertion } from "@/lib/auth/webauthn/credentials";
import { isAuthenticationResponseJSON, verifyPasskeyAuthentication } from "@/lib/auth/webauthn/service";
import { completeLogin } from "@/lib/auth/login-response";
import { recordAuthActivity } from "@/lib/auth/activity";
import { authError } from "@/lib/http/auth-error";
import { PasskeyVerificationError } from "@/lib/auth/webauthn/errors";
import { isMultiTenantEnabled } from "@/lib/tenancy/config";
import { resolveAuthTenant, withOptionalTenant } from "@/lib/tenancy/resolve-request";

/** Completes a discoverable or hinted passkey sign-in across single and multi-tenant hosts. */
export async function POST(request: Request) {
	const baseEnv = getEnv();
	let body: unknown;
	try {
		body = await readJsonBody(request, 64 * 1024);
	} catch (error) {
		const status = error instanceof RequestBodyTooLargeError ? 413 : 400;
		return authError("invalid_request", status);
	}
	const parsed = passkeyCeremonySchema.safeParse(body);
	if (!parsed.success || !isAuthenticationResponseJSON(parsed.data.response)) {
		return authError("passkey_invalid", 400);
	}
	const assertion = parsed.data.response;
	const bindings = readCeremonyBindings(request);
	if (bindings.length === 0) return authError("passkey_expired", 401);

	const multiTenant = isMultiTenantEnabled(baseEnv);
	const bodyRecord = typeof body === "object" && body !== null ? (body as { email?: string; workspace?: string }) : {};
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
				email: typeof bodyRecord.email === "string" ? bodyRecord.email : undefined,
				workspace: typeof bodyRecord.workspace === "string" ? bodyRecord.workspace : undefined,
			}));
		if (!tenant) {
			const response = authError("passkey_not_found", 401);
			removeCeremonyCookie(response.headers, request, controlChallenge.binding);
			return response;
		}

		return withOptionalTenant(baseEnv, tenant, async (env) => {
			if (!(await allowLoginAttempt(env, request))) {
				return authError("rate_limited", 429, { "Retry-After": "60" });
			}
			try {
				const { passkey } = await verifyPasskeyAuthentication(
					env,
					request,
					assertion,
					controlChallenge.challenge,
					{ requireUserHandle: true },
				);
				const response = await completeLogin(env, request, passkey.userId, {
					activity: "auth.passkey_verified",
					body: { method: "passkey" },
				});
				await recordAuthActivity(env, { action: "auth.login", userId: passkey.userId, request });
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
				email: typeof bodyRecord.email === "string" ? bodyRecord.email : undefined,
				workspace: typeof bodyRecord.workspace === "string" ? bodyRecord.workspace : undefined,
			})) ?? (await findTenantByPasskeyAssertion(baseEnv, assertion.id))
		: null;
	if (multiTenant && !tenant) return authError("passkey_expired", 401);

	return withOptionalTenant(baseEnv, tenant, async (env) => {
		if (!(await allowLoginAttempt(env, request))) {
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
				{ requireUserHandle: true },
			);
			const response = await completeLogin(env, request, passkey.userId, {
				activity: "auth.passkey_verified",
				body: { method: "passkey" },
			});
			await recordAuthActivity(env, { action: "auth.login", userId: passkey.userId, request });
			removeCeremonyCookie(response.headers, request, challenge.binding);
			return response;
		} catch (error) {
			const response = authError(error instanceof PasskeyVerificationError ? error.code : "passkey_invalid", 401);
			removeCeremonyCookie(response.headers, request, challenge.binding);
			return response;
		}
	});
}
