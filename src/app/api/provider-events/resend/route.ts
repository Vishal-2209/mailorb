import { getEnv } from "@/lib/cloudflare";
import { connectorRoute } from "@/lib/mail-connectors/registry";
import { isMultiTenantEnabled } from "@/lib/tenancy/config";
import { resolveInboundTenant, withOptionalTenant } from "@/lib/tenancy/resolve-request";

export const dynamic = "force-dynamic";

/** Resend `email.bounced` and `email.complained`. Public; the connector checks the Svix signature. */
export async function POST(request: Request) {
	const baseEnv = getEnv();
	if (!isMultiTenantEnabled(baseEnv)) {
		return connectorRoute(baseEnv, "resend", "events", { request });
	}
	const tenant = await resolveInboundTenant(baseEnv, request, undefined, { includeFrom: true });
	if (!tenant) return Response.json({ error: "Workspace not found for event" }, { status: 404 });
	return withOptionalTenant(baseEnv, tenant, (env) => connectorRoute(env, "resend", "events", { request }));
}
