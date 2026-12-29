import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getEnv } from "@/lib/cloudflare";
import { isMultiTenantEnabled } from "@/lib/tenancy/config";
import {
	createNeonProjectDatabase,
	generatePkceChallenge,
	getOAuthCredentials,
	OAUTH_DB_COOKIE,
	OAUTH_STATE_COOKIE,
	publicOriginForRequest,
	sealOAuthDb,
	sealOAuthState,
	unsealOAuthState,
} from "@/lib/tenancy/oauth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
	const env = getEnv();
	const origin = publicOriginForRequest(env, request);
	if (!isMultiTenantEnabled(env)) {
		return NextResponse.redirect(new URL("/setup", origin));
	}

	const creds = getOAuthCredentials(env, "neon");
	if (!creds) {
		return NextResponse.redirect(new URL("/workspaces?oauth_error=neon_unconfigured", origin));
	}

	const url = new URL(request.url);
	const redirectUri = `${origin}/api/oauth/neon`;
	const code = url.searchParams.get("code");
	const state = url.searchParams.get("state");
	const oauthError = url.searchParams.get("error");

	if (oauthError) {
		return NextResponse.redirect(new URL(`/workspaces?oauth_error=${encodeURIComponent(oauthError)}`, origin));
	}

	if (!code) {
		const { state: nextState, codeVerifier, codeChallenge } = await generatePkceChallenge();
		const workspaceName = url.searchParams.get("workspace") || undefined;
		const sealed = await sealOAuthState(env, { provider: "neon", state: nextState, codeVerifier, workspaceName });
		const authorizeUrl = new URL("https://oauth.neon.tech/oauth2/authorize");
		authorizeUrl.searchParams.set("response_type", "code");
		authorizeUrl.searchParams.set("client_id", creds.clientId);
		authorizeUrl.searchParams.set("redirect_uri", redirectUri);
		authorizeUrl.searchParams.set("scope", "openid offline urn:neon:projects:create urn:neon:projects:read");
		authorizeUrl.searchParams.set("state", nextState);
		authorizeUrl.searchParams.set("code_challenge", codeChallenge);
		authorizeUrl.searchParams.set("code_challenge_method", "S256");

		const response = NextResponse.redirect(authorizeUrl);
		response.cookies.set(OAUTH_STATE_COOKIE, sealed, {
			httpOnly: true,
			secure: process.env.NODE_ENV === "production",
			sameSite: "lax",
			path: "/",
			maxAge: 600,
		});
		return response;
	}

	const jar = await cookies();
	const stored = await unsealOAuthState(env, jar.get(OAUTH_STATE_COOKIE)?.value);
	if (!stored || stored.provider !== "neon" || !state || stored.state !== state) {
		return NextResponse.redirect(new URL("/workspaces?oauth_error=invalid_state", origin));
	}

	try {
		const tokenRes = await fetch("https://oauth.neon.tech/oauth2/token", {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				grant_type: "authorization_code",
				code,
				redirect_uri: redirectUri,
				client_id: creds.clientId,
				client_secret: creds.clientSecret,
				code_verifier: stored.codeVerifier,
			}),
		});
		if (!tokenRes.ok) throw new Error(`Neon token exchange failed (${tokenRes.status})`);
		const tokenJson = (await tokenRes.json()) as { access_token?: string };
		if (!tokenJson.access_token) throw new Error("Neon access token missing");

		const db = await createNeonProjectDatabase(tokenJson.access_token, stored.workspaceName);
		const sealedDb = await sealOAuthDb(env, db);
		const response = NextResponse.redirect(new URL("/workspaces?oauth=neon", origin));
		response.cookies.set(OAUTH_STATE_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
		response.cookies.set(OAUTH_DB_COOKIE, sealedDb, {
			httpOnly: true,
			secure: process.env.NODE_ENV === "production",
			sameSite: "lax",
			path: "/",
			maxAge: 3600,
		});
		return response;
	} catch (error) {
		const msg = error instanceof Error ? error.message : "Neon OAuth failed";
		return NextResponse.redirect(new URL(`/workspaces?oauth_error=${encodeURIComponent(msg)}`, origin));
	}
}
