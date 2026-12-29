import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getEnv } from "@/lib/cloudflare";
import { completeLogin } from "@/lib/auth/login-response";
import { isForeignBrowserRequest } from "@/lib/auth/origin";
import { readJsonBody } from "@/lib/http/request";
import { RequestBodyTooLargeError } from "@/lib/http/errors";
import { getMasterSecret, isMultiTenantEnabled, TENANT_COOKIE } from "@/lib/tenancy/config";
import { resolveTenantFromHttpRequest, runWithTenant, withTenantEnv } from "@/lib/tenancy/context";
import { signTenantCookie } from "@/lib/tenancy/crypto";
import { getOAuthAvailability, OAUTH_DB_COOKIE, unsealOAuthDb, waitForSupabaseProvisioned } from "@/lib/tenancy/oauth";
import { provisionTenantWorkspace, workspaceConnectSchema, WorkspaceProvisionError } from "@/lib/tenancy/provision";
import { getTenantSummary } from "@/lib/tenancy/registry";

export const dynamic = "force-dynamic";

function getSelfHostRepoUrl(env: unknown): string | null {
	const rec = typeof env === "object" && env !== null ? (env as Record<string, unknown>) : undefined;
	const raw =
		(typeof rec?.MAILSTORM_DEPLOY_REPO_URL === "string" ? rec.MAILSTORM_DEPLOY_REPO_URL : undefined) ??
		process.env.MAILSTORM_DEPLOY_REPO_URL ??
		(typeof rec?.GITHUB_UPDATE_REPO === "string" ? rec.GITHUB_UPDATE_REPO : undefined) ??
		process.env.GITHUB_UPDATE_REPO;
	const trimmed = raw?.trim();
	if (!trimmed) return null;
	if (/^https?:\/\//i.test(trimmed)) return trimmed;
	if (/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(trimmed)) return `https://github.com/${trimmed}`;
	return null;
}

export async function GET(request: Request) {
	const baseEnv = getEnv();
	const oauth = getOAuthAvailability(baseEnv);
	const deployRepoUrl = getSelfHostRepoUrl(baseEnv);
	if (!isMultiTenantEnabled(baseEnv)) {
		return NextResponse.json({ multiTenant: false, oauth, oauthDb: null, deployRepoUrl, activeWorkspace: null });
	}
	const jar = await cookies();
	const sealedOAuth = await unsealOAuthDb(baseEnv, jar.get(OAUTH_DB_COOKIE)?.value);
	const tenant = await resolveTenantFromHttpRequest(baseEnv, request);
	return NextResponse.json({
		multiTenant: true,
		oauth,
		oauthDb: sealedOAuth
			? {
					provider: sealedOAuth.provider,
					projectName: sealedOAuth.projectName,
					hasStorage: !!sealedOAuth.storage,
					ready: sealedOAuth.ready ?? true,
				}
			: null,
		deployRepoUrl,
		activeWorkspace: tenant ? await getTenantSummary(baseEnv, tenant) : null,
	});
}

export async function POST(request: Request) {
	const baseEnv = getEnv();
	if (!isMultiTenantEnabled(baseEnv)) {
		return NextResponse.json({ error: "Multi-tenant workspaces are not enabled on this server" }, { status: 404 });
	}
	if (isForeignBrowserRequest(request)) {
		return NextResponse.json({ error: "Forbidden" }, { status: 403 });
	}

	let body: unknown;
	try {
		body = await readJsonBody(request, 32 * 1024);
	} catch (error) {
		return NextResponse.json({ error: "Invalid request body" }, { status: error instanceof RequestBodyTooLargeError ? 413 : 400 });
	}

	const parsed = workspaceConnectSchema.safeParse(body);
	if (!parsed.success) {
		return NextResponse.json({ error: "Invalid workspace configuration", details: parsed.error.flatten() }, { status: 400 });
	}

	const input = { ...parsed.data };
	if (input.useOAuthDb || input.useOAuthStorage) {
		const jar = await cookies();
		let oauthDb = await unsealOAuthDb(baseEnv, jar.get(OAUTH_DB_COOKIE)?.value);
		if (!oauthDb) {
			return NextResponse.json({ error: "Your Supabase OAuth session expired. Please reconnect or paste a connection string." }, { status: 400 });
		}
		if (oauthDb.provider === "supabase" && (!oauthDb.ready || !oauthDb.storage)) {
			oauthDb = await waitForSupabaseProvisioned(oauthDb);
		}
		if (input.useOAuthDb && !input.databaseUrl) {
			input.databaseUrl = oauthDb.databaseUrl;
			input.databaseDriver = oauthDb.databaseDriver;
		}
		if (input.useOAuthStorage && !input.storage) {
			if (!oauthDb.storage) {
				return NextResponse.json({ error: "Supabase Storage is still finishing setup. Please try again in a few seconds." }, { status: 503 });
			}
			input.storage = oauthDb.storage;
		}
	}
	if (!input.databaseUrl) {
		return NextResponse.json({ error: "Please connect Supabase/Neon or provide a database connection string." }, { status: 400 });
	}
	if (!input.storage) {
		return NextResponse.json({ error: "Please configure object storage." }, { status: 400 });
	}

	try {
		const { tenant, userId, linkedDomains } = await provisionTenantWorkspace(baseEnv, input);
		const tenantEnv = withTenantEnv(baseEnv, tenant);
		const response = await runWithTenant(tenant, () =>
			completeLogin(tenantEnv, request, userId, {
				body: {
					redirect: input.mode === "existing" ? "/inbox" : "/domains",
					workspace: { id: tenant.id, slug: tenant.slug, name: tenant.name, linkedDomains },
				},
			}),
		);
		const signedTenant = await signTenantCookie(tenant.id, getMasterSecret(baseEnv));
		response.cookies.set(TENANT_COOKIE, signedTenant, {
			httpOnly: true,
			secure: process.env.NODE_ENV === "production",
			sameSite: "lax",
			path: "/",
			maxAge: 60 * 60 * 24 * 30,
		});
		if (input.useOAuthDb || input.useOAuthStorage) {
			response.cookies.set(OAUTH_DB_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
		}
		return response;
	} catch (error) {
		if (error instanceof WorkspaceProvisionError) {
			return NextResponse.json({ error: error.message }, { status: error.status });
		}
		return NextResponse.json({ error: error instanceof Error ? error.message : "Could not connect workspace" }, { status: 500 });
	}
}
