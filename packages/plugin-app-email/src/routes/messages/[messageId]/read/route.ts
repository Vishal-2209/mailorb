import { NextResponse } from "next/server";
import { getEnv } from "@mailorb/plugin-sdk/host/lib/cloudflare";
import { getCurrentUser } from "@mailorb/plugin-sdk/host/lib/auth/cookies";
import { markMessageAsReadForUser } from "@mailorb/plugin-sdk/host/lib/user";
import { appGate } from "@mailorb/plugin-sdk/host/lib/apps/gate";

async function postHandler(
	request: Request,
	{ params }: { params: Promise<{ messageId: string }> },
) {
	const { messageId } = await params;
	const env = getEnv();
	const user = await getCurrentUser(env, request);
	if (!user) {
		return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
	}

	const success = await markMessageAsReadForUser(env, user, messageId);
	if (!success) {
		return NextResponse.json({ error: "Message not found" }, { status: 404 });
	}

	return NextResponse.json({ success: true });
}

export const POST = appGate("app-email", postHandler);
