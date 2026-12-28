import { getEnv } from "@/lib/cloudflare";
import { connectorRoute, findMailConnector } from "@/lib/mail-connectors/registry";
import { isMultiTenantEnabled } from "@/lib/tenancy/config";
import { resolveInboundTenant, withOptionalTenant } from "@/lib/tenancy/resolve-request";

export const dynamic = "force-dynamic";

/**
 * The webhook of a mail connector plugin that receives by being called (`routes.inbound`). Public: the connector
 * checks the provider's signature itself. Resend and Amazon SES keep their own addresses, which must not change.
 */
export async function POST(request: Request, { params }: { params: Promise<{ provider: string }> }) {
	const { provider } = await params;
	if (!/^[a-z][a-z0-9-]{0,40}$/.test(provider) || !findMailConnector(provider)?.routes.inbound) return Response.json({ error: "Not found" }, { status: 404 });
	const baseEnv = getEnv();
	if (!isMultiTenantEnabled(baseEnv)) {
		return connectorRoute(baseEnv, provider, "inbound", { request });
	}
	const tenant = await resolveInboundTenant(baseEnv, request);
	if (!tenant) return Response.json({ error: "Workspace not found for inbound recipient" }, { status: 404 });
	return withOptionalTenant(baseEnv, tenant, (env) => connectorRoute(env, provider, "inbound", { request }));
}
