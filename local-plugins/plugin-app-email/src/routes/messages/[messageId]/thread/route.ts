import { NextResponse } from "next/server";
import { getCurrentUser } from "@mailorb/plugin-sdk/host/lib/auth/cookies";
import { getEnv } from "@mailorb/plugin-sdk/host/lib/cloudflare";
import { getMessageThreadForUser } from "@mailorb/plugin-sdk/host/lib/email/thread-view";
import { appGate } from "@mailorb/plugin-sdk/host/lib/apps/gate";

type MessageRouteParams = {
	params: Promise<{ messageId: string }>;
};

/** Every message in the same conversation as `messageId`, oldest first, with bodies. */
async function getHandler(request: Request, { params }: MessageRouteParams) {
	const env = getEnv();
	const user = await getCurrentUser(env, request);
	if (!user) {
		return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
	}

	const { messageId } = await params;
	const data = await getMessageThreadForUser(env, user, messageId);
	if (!data) {
		return NextResponse.json({ error: "Not found" }, { status: 404 });
	}

	return NextResponse.json(data);
}

export const GET = appGate("app-email", getHandler);
