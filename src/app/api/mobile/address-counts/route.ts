import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { authenticateApiRequest, hasScope } from "@/lib/api/key-auth";
import { getCurrentUser } from "@/lib/auth/cookies";
import { getEnv } from "@/lib/cloudflare";
import { listAccessibleMailboxes } from "@/lib/mailboxes/access";
import { getMailboxAddressCounts } from "@/lib/mailboxes/address-counts";

/**
 * Returns per-mailbox and per-email-address inbound/unread counts for both mobile
 * device keys (jmap/read scope) and authenticated web sessions.
 */
export async function GET(request: Request) {
	const env = getEnv();
	let user = await getCurrentUser(env, request);
	let scopedMailboxIds: string[] | null = null;

	if (!user) {
		const apiAuth = await authenticateApiRequest(env, request, "mobile-address-counts");
		if (!apiAuth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
		if (!hasScope(apiAuth.scopes, "jmap") && !hasScope(apiAuth.scopes, "read")) {
			return NextResponse.json({ error: "Forbidden" }, { status: 403 });
		}
		user = apiAuth.user;
		scopedMailboxIds = apiAuth.mailboxIds;
	}

	const url = new URL(request.url);
	const requestedMailboxId = url.searchParams.get("mailboxId")?.trim() || null;

	const db = getDb(env);
	const accessible = await listAccessibleMailboxes(db, user);
	const filtered = accessible.filter((mb) => {
		if (scopedMailboxIds && !scopedMailboxIds.includes(mb.id)) return false;
		if (requestedMailboxId && mb.id !== requestedMailboxId) return false;
		return true;
	});

	if (requestedMailboxId && filtered.length === 0) {
		return NextResponse.json({ error: "Mailbox not found" }, { status: 404 });
	}

	const result = await getMailboxAddressCounts(db, filtered);
	return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
}
