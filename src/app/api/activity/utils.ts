import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/api/auth";
import { isPrimaryAdmin } from "@/lib/auth/admin";
import { recordAccessDenied } from "@/lib/activity/record";

export async function authorizeActivityAdmin(env: CloudflareEnv, request: Request) {
	const auth = await requireSessionUser(env, request);
	if (auth.error) return { error: auth.error };
	if (!isPrimaryAdmin(auth.user)) {
		await recordAccessDenied(env, auth.user.id, "activity", request);
		return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
	}
	return { error: null, userId: auth.user.id };
}
