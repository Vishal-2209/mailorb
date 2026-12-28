import { getEnv } from "@/lib/cloudflare";
import { connectorRoute } from "@/lib/mail-connectors/registry";
import { isMultiTenantEnabled } from "@/lib/tenancy/config";
import { resolveInboundTenant, withOptionalTenant } from "@/lib/tenancy/resolve-request";

export const dynamic = "force-dynamic";

/** Resend's `email.received` webhook, registered with Resend: the address must not change. */
export async function POST(request: Request) {
	const baseEnv = getEnv();
	if (!isMultiTenantEnabled(baseEnv)) {
		return connectorRoute(baseEnv, "resend", "inbound", { request });
	}
	const tenant = await resolveInboundTenant(baseEnv, request);
	if (!tenant) return Response.json({ error: "Workspace not found for inbound recipient" }, { status: 404 });
	return withOptionalTenant(baseEnv, tenant, (env) => connectorRoute(env, "resend", "inbound", { request }));
}
