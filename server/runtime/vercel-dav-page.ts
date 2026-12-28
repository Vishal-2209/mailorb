import type { NextApiRequest, NextApiResponse } from "next";
import { getEnv } from "@/lib/cloudflare";
import { handleDavRequest } from "@/lib/dav/handler";
import { isVercelRuntime } from "@/lib/runtime";
import { isMultiTenantEnabled } from "@/lib/tenancy/config";
import { runWithTenant, withTenantEnv } from "@/lib/tenancy/context";
import { extractTenantIdFromToken } from "@/lib/tenancy/crypto";
import { getTenantByDomain, getTenantById } from "@/lib/tenancy/registry";
import { serveFetch } from "./fetch-adapter";
import { davRequestTarget } from "./vercel-dav";

function extractDavToken(authorization: string | undefined): string | null {
	if (!authorization) return null;
	if (authorization.startsWith("Bearer ")) return authorization.slice(7).trim() || null;
	if (authorization.startsWith("Basic ")) {
		try {
			const decoded = atob(authorization.slice(6).trim());
			const sep = decoded.indexOf(":");
			return (sep >= 0 ? decoded.slice(sep + 1) : decoded).trim() || null;
		} catch {
			return null;
		}
	}
	return null;
}

/**
 * CalDAV/CardDAV on Vercel. PROPFIND and REPORT cannot be App Router route handlers, and there is no server in
 * front of Next, so next.config.ts rewrites the DAV paths to a Pages Router route that exports this handler.
 * scripts/build-vercel.mjs writes that route for the Vercel build only: a `pages` directory in the source tree
 * would change Next's navigation types and add a second router to the Workers and self-hosted builds.
 */
export default async function handler(request: NextApiRequest, response: NextApiResponse) {
	if (!isVercelRuntime()) {
		response.status(404).end("Not found");
		return;
	}
	request.url = davRequestTarget(request.url ?? "/");
	const baseEnv = getEnv();
	if (!isMultiTenantEnabled(baseEnv)) {
		await serveFetch(handleDavRequest, request, response, baseEnv);
		return;
	}
	const token = extractDavToken(typeof request.headers.authorization === "string" ? request.headers.authorization : undefined);
	const tokenTenantId = extractTenantIdFromToken(token);
	const host = typeof request.headers.host === "string" ? request.headers.host.split(":")[0]?.toLowerCase() : "";
	const tenant = tokenTenantId
		? await getTenantById(baseEnv, tokenTenantId)
		: host
			? await getTenantByDomain(baseEnv, host)
			: null;
	if (!tenant || tenant.status !== "active") {
		response.status(401).end("Unauthorized");
		return;
	}
	const tenantEnv = withTenantEnv(baseEnv, tenant);
	await runWithTenant(tenant, () => serveFetch(handleDavRequest, request, response, tenantEnv));
}
