import { NextResponse } from "next/server";
import { getEnv } from "@/lib/cloudflare";
import { requireSessionUser } from "@/lib/api/auth";
import { createDevicePairing } from "@/lib/auth/device-pairing";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { isMultiTenantEnabled } from "@/lib/tenancy/config";
import { resolveTenantFromHttpRequest } from "@/lib/tenancy/context";
import { withOptionalTenant } from "@/lib/tenancy/resolve-request";

/**
 * Generate a 5-minute single-use QR + manual pairing code for linking a phone
 * without entering passwords, 2FA, or workspace details on mobile.
 */
export async function POST(request: Request) {
	const baseEnv = getEnv();
	const tenant = isMultiTenantEnabled(baseEnv) ? await resolveTenantFromHttpRequest(baseEnv, request) : null;
	return withOptionalTenant(baseEnv, tenant, async (env) => {
		const { user, error } = await requireSessionUser(env, request);
		if (error) return error;
		if (!hasValidSessionMutationOrigin(request)) {
			return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
		}
		const pairing = await createDevicePairing(env, baseEnv, user.id, request, tenant);
		return NextResponse.json(
			{
				...pairing,
				...(tenant ? { workspace: { id: tenant.id, slug: tenant.slug, name: tenant.name } } : {}),
			},
			{ headers: { "Cache-Control": "no-store" } },
		);
	});
}
