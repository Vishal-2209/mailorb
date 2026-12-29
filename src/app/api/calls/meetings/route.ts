import { and, desc, eq, ne } from "drizzle-orm";
import { getDb } from "@/db";
import { meetingLinks } from "@/db/schema";
import { appGate } from "@/lib/apps/gate";
import { getCurrentUser } from "@/lib/auth/cookies";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import { getEnv } from "@/lib/cloudflare";
import { newId } from "@/lib/ids";
import { deleteGuestMeeting, deleteMeeting, ensureGuestMeetingLink, ensureMeetingLink, expireInstantRooms, listGuestMeetings } from "@/lib/meetings/service";
import { MeetingError } from "@/lib/meetings/utils";
import { createPluginStorage } from "@/lib/plugins/storage";

const TOKEN_REGEX = /^[A-Za-z0-9_-]{16,128}$/;

function readCookie(request: Request, name: string): string | null {
	const raw = request.headers.get("cookie");
	if (!raw) return null;
	for (const part of raw.split(";")) {
		const idx = part.indexOf("=");
		if (idx <= 0) continue;
		if (part.slice(0, idx).trim() === name) {
			const val = decodeURIComponent(part.slice(idx + 1).trim());
			return TOKEN_REGEX.test(val) ? val : null;
		}
	}
	return null;
}

type CallsActor =
	| { kind: "user"; userId: string; hasHeaderAuth: boolean }
	| { kind: "guest"; guestId: string; hasHeaderAuth: boolean };

async function resolveCallsActor(env: CloudflareEnv, request: Request): Promise<CallsActor | { error: Response }> {
	const user = await getCurrentUser(env, request);
	if (user) {
		return { kind: "user", userId: user.id, hasHeaderAuth: !!request.headers.get("authorization") };
	}
	const headerToken = request.headers.get("x-callorb-guest")?.trim();
	const token = (headerToken && TOKEN_REGEX.test(headerToken) ? headerToken : null) ?? readCookie(request, "callorb_guest");
	if (token) {
		const entry = await createPluginStorage(env, "app-calls").get<{ id: string }>("guest-devices", token).catch(() => null);
		if (entry?.data) {
			return { kind: "guest", guestId: entry.data.id, hasHeaderAuth: !!headerToken };
		}
	}
	return { error: Response.json({ error: "Enter your name in Callorb to continue" }, { status: 401 }) };
}

/** The calls of the signed-in account or entered Callorb guest: newest first. */
async function getHandler(request: Request) {
	const env = getEnv();
	const actor = await resolveCallsActor(env, request);
	if ("error" in actor) return actor.error;

	if (actor.kind === "guest") {
		const meetings = await listGuestMeetings(env, actor.guestId);
		return Response.json({ meetings }, { headers: { "Cache-Control": "no-store" } });
	}

	// Old rooms of calls started "now" are closed here, when their owner looks at the list.
	await expireInstantRooms(env, actor.userId).catch((error) => console.error("Expiring old call rooms failed", error));
	const rows = await getDb(env)
		.select({ id: meetingLinks.id, eventId: meetingLinks.eventId, joinUrl: meetingLinks.joinUrl, startsAt: meetingLinks.startsAt, endsAt: meetingLinks.endsAt })
		.from(meetingLinks)
		.where(and(eq(meetingLinks.userId, actor.userId), eq(meetingLinks.status, "ready"), ne(meetingLinks.joinUrl, "")))
		.orderBy(desc(meetingLinks.startsAt))
		.limit(50);
	// Whether a room has video is part of its address (`m=v`), which the provider signed when the room was made.
	const meetings = rows.map((row) => ({ id: row.id, joinUrl: row.joinUrl as string, startsAt: row.startsAt.getTime(), endsAt: row.endsAt.getTime(), instant: row.eventId.startsWith("instant:"), video: !row.joinUrl?.includes("m=a") }));
	return Response.json({ meetings }, { headers: { "Cache-Control": "no-store" } });
}

/** Starts a call now, without a calendar event: `{ video: true }` for a video call, `{ video: false }` for voice only. */
async function postHandler(request: Request) {
	const env = getEnv();
	const actor = await resolveCallsActor(env, request);
	if ("error" in actor) return actor.error;
	if (!actor.hasHeaderAuth && !hasValidSessionMutationOrigin(request)) return Response.json({ error: "Invalid origin" }, { status: 403 });
	const body = (await request.json().catch(() => null)) as { video?: unknown } | null;
	const requestId = newId("instant");
	const now = new Date();
	try {
		const link = actor.kind === "guest"
			? await ensureGuestMeetingLink(env, actor.guestId, { title: body?.video === false ? "Call" : "Video call", video: body?.video !== false })
			: await ensureMeetingLink(env, { userId: actor.userId, eventRef: `instant:${requestId}`, requestId, title: body?.video === false ? "Call" : "Video call", startsAt: now, endsAt: new Date(now.getTime() + 60 * 60 * 1000), video: body?.video !== false });
		return Response.json({ meetingId: link.meetingId, joinUrl: link.joinUrl }, { status: 201 });
	} catch (error) {
		if (error instanceof MeetingError) return Response.json({ error: error.message, code: error.code }, { status: error.code === "provider_failed" ? 502 : error.code === "bad_request" ? 400 : 409 });
		throw error;
	}
}

/** Deletes one of the caller's rooms: `DELETE ?id=<meeting id>`. Everyone inside leaves and the link stops working. */
async function deleteHandler(request: Request) {
	const env = getEnv();
	const actor = await resolveCallsActor(env, request);
	if ("error" in actor) return actor.error;
	if (!actor.hasHeaderAuth && !hasValidSessionMutationOrigin(request)) return Response.json({ error: "Invalid origin" }, { status: 403 });
	const id = new URL(request.url).searchParams.get("id");
	if (!id) return Response.json({ error: "id is required" }, { status: 400 });
	const deleted = actor.kind === "guest"
		? await deleteGuestMeeting(env, actor.guestId, id)
		: await deleteMeeting(env, actor.userId, id);
	if (!deleted) return Response.json({ error: "Call not found" }, { status: 404 });
	return new Response(null, { status: 204 });
}

export const GET = appGate("app-calls", getHandler);
export const POST = appGate("app-calls", postHandler);
export const DELETE = appGate("app-calls", deleteHandler);
