import { getEnv } from "@/lib/cloudflare";
import { requireSessionUser } from "@/lib/api/auth";
import { isPrimaryAdmin } from "@/lib/auth/admin";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getDomainForUser } from "@/lib/domains/service";
import { connectorRoute } from "@/lib/mail-connectors/registry";

async function authorize(request: Request, mutation: boolean) {
	const env = getEnv();
	const auth = await requireSessionUser(env, request);
	if (auth.error) return { env, user: null, error: auth.error };
	if (!isPrimaryAdmin(auth.user)) return { env, user: null, error: Response.json({ error: "Only the primary administrator can manage the Resend API key" }, { status: 403 }) };
	if (mutation && !hasValidSessionMutationOrigin(request)) return { env, user: null, error: Response.json({ error: "Invalid origin" }, { status: 403 }) };
	return { env, user: auth.user, error: null };
}

async function handle(request: Request, route: "key.get" | "key.put" | "key.delete") {
	const access = await authorize(request, route !== "key.get");
	if (access.error) return access.error;
	const domainId = new URL(request.url).searchParams.get("domainId");
	const domain = domainId && access.user ? (await getDomainForUser(access.env, access.user.id, domainId)) ?? undefined : undefined;
	return connectorRoute(access.env, "resend", route, { request, domain });
}

export const GET = (request: Request) => handle(request, "key.get");
export const PUT = (request: Request) => handle(request, "key.put");
export const DELETE = (request: Request) => handle(request, "key.delete");
