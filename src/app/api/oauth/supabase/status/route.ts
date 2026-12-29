import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getEnv } from "@/lib/cloudflare";
import { isMultiTenantEnabled } from "@/lib/tenancy/config";
import { checkSupabaseProvisionStatus, OAUTH_DB_COOKIE, sealOAuthDb, unsealOAuthDb } from "@/lib/tenancy/oauth";

export const dynamic = "force-dynamic";

export async function GET() {
	const env = getEnv();
	if (!isMultiTenantEnabled(env)) {
		return NextResponse.json({ ready: false, status: "disabled" }, { status: 404 });
	}
	const jar = await cookies();
	const current = await unsealOAuthDb(env, jar.get(OAUTH_DB_COOKIE)?.value);
	if (!current) {
		return NextResponse.json({ ready: false, status: "missing" }, { status: 404 });
	}

	const checked = await checkSupabaseProvisionStatus(current);
	const response = NextResponse.json({
		ready: checked.ready,
		status: checked.status,
		detail: checked.detail ?? null,
		projectName: checked.db.projectName,
		hasStorage: !!checked.db.storage,
	});
	response.headers.set("Cache-Control", "no-store");
	if (checked.ready || checked.db.storage !== current.storage || checked.db.databaseUrl !== current.databaseUrl) {
		response.cookies.set(OAUTH_DB_COOKIE, await sealOAuthDb(env, checked.db), {
			httpOnly: true,
			secure: process.env.NODE_ENV === "production",
			sameSite: "lax",
			path: "/",
			maxAge: 3600,
		});
	}
	return response;
}
