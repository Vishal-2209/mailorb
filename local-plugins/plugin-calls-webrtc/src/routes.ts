import type { PluginContext, PluginRoute } from "@mailorb/plugin-sdk";
import {
	buildIceServers,
	cleanGuestName,
	isMeetingId,
	modeFromParam,
	parseIceUrls,
	signingSecret,
	verifyJoin,
	type SavedTurnSettings,
} from "./config";

const PEER_TTL_MS = 30_000;
const SIGNAL_TTL_MS = 45_000;
const noStore = { "Cache-Control": "no-store" };

const fail = (error: string, status: number) => Response.json({ error }, { status, headers: noStore });

type PeerRecord = {
	id: string;
	name: string;
	audioEnabled: boolean;
	videoEnabled: boolean;
	screenShareEnabled: boolean;
	screenStreamId: string | null;
	raised: boolean;
	lastSeen: number;
};

type SignalPacket = {
	id: string;
	from: string;
	to: string;
	kind: "offer" | "answer" | "ice" | "chat" | "hand";
	payload: unknown;
	createdAt: number;
};

async function authorizedRoomAccess(
	ctx: PluginContext,
	meetingId: unknown,
	modeRaw: unknown,
	signature: unknown,
): Promise<{ meetingId: string; mode: "video" | "audio" } | { error: Response }> {
	if (!isMeetingId(meetingId)) return { error: fail("Invalid call link.", 400) };
	const id = meetingId.toLowerCase();
	const asked = modeFromParam(typeof modeRaw === "string" ? modeRaw : null);
	const secret = signingSecret(ctx.env ?? {});
	const validVideo = asked === "video" && (await verifyJoin(secret, id, "video", signature));
	const validAudio = asked === "audio" && ((await verifyJoin(secret, id, "audio", signature)) || (await verifyJoin(secret, id, "video", signature)));
	if (!validVideo && !validAudio) {
		return { error: fail("This call link is invalid or expired.", 403) };
	}
	const closed = await ctx.storage?.get<{ closedAt: number }>("closed", id).catch(() => null);
	if (closed?.data) {
		return { error: fail("This call has ended or was deleted.", 404) };
	}
	return { meetingId: id, mode: validVideo ? "video" : "audio" };
}

async function listActivePeers(ctx: PluginContext, meetingId: string, now: number): Promise<PeerRecord[]> {
	if (!ctx.storage) return [];
	const rows = await ctx.storage.list<PeerRecord>("peers", { key: meetingId, limit: 50 });
	const active: PeerRecord[] = [];
	const staleIds: string[] = [];
	for (const row of rows) {
		if (now - row.data.lastSeen <= PEER_TTL_MS) active.push(row.data);
		else staleIds.push(row.id);
	}
	if (staleIds.length > 0) {
		await Promise.all(staleIds.map((id) => ctx.storage!.delete("peers", id).catch(() => undefined)));
	}
	return active;
}

/** `POST /api/plugins/calls-webrtc/join` — registers a guest/member peer and returns active peers & ICE servers. */
async function join({ request }: { request: Request }, ctx: PluginContext): Promise<Response> {
	if (!ctx.storage) return fail("Signaling storage is unavailable.", 503);
	const body = (await request.json().catch(() => null)) as {
		meetingId?: unknown;
		name?: unknown;
		mode?: unknown;
		signature?: unknown;
	} | null;
	const check = await authorizedRoomAccess(ctx, body?.meetingId, body?.mode, body?.signature);
	if ("error" in check) return check.error;

	const peerId = crypto.randomUUID();
	const now = Date.now();
	const peer: PeerRecord = {
		id: peerId,
		name: cleanGuestName(body?.name),
		audioEnabled: false,
		videoEnabled: false,
		screenShareEnabled: false,
		screenStreamId: null,
		raised: false,
		lastSeen: now,
	};

	const saved = (await ctx.settings?.get().catch(() => ({}))) as SavedTurnSettings;
	const iceServers = buildIceServers(ctx.env ?? {}, saved);
	const existing = await listActivePeers(ctx, check.meetingId, now);
	await ctx.storage.put("peers", `${check.meetingId}:${peerId}`, peer, { key: check.meetingId, sort: now });

	return Response.json(
		{
			peerId,
			video: check.mode === "video",
			iceServers,
			peers: existing,
		},
		{ headers: noStore },
	);
}

/** `POST /api/plugins/calls-webrtc/signal` — heartbeat + exchange pending SDP/ICE/chat/hand signals. */
async function signal({ request }: { request: Request }, ctx: PluginContext): Promise<Response> {
	if (!ctx.storage) return fail("Signaling storage is unavailable.", 503);
	const body = (await request.json().catch(() => null)) as {
		meetingId?: unknown;
		mode?: unknown;
		signature?: unknown;
		peerId?: unknown;
		name?: unknown;
		audioEnabled?: unknown;
		videoEnabled?: unknown;
		screenShareEnabled?: unknown;
		screenStreamId?: unknown;
		raised?: unknown;
		outgoing?: unknown;
	} | null;

	const check = await authorizedRoomAccess(ctx, body?.meetingId, body?.mode, body?.signature);
	if ("error" in check) return check.error;

	const peerId = typeof body?.peerId === "string" && isMeetingId(body.peerId) ? body.peerId.toLowerCase() : null;
	if (!peerId) return fail("Invalid peer id.", 400);

	const now = Date.now();
	const peer: PeerRecord = {
		id: peerId,
		name: cleanGuestName(body?.name),
		audioEnabled: body?.audioEnabled === true,
		videoEnabled: body?.videoEnabled === true,
		screenShareEnabled: body?.screenShareEnabled === true,
		screenStreamId: typeof body?.screenStreamId === "string" && body.screenStreamId.length <= 120 ? body.screenStreamId : null,
		raised: body?.raised === true,
		lastSeen: now,
	};

	await ctx.storage.put("peers", `${check.meetingId}:${peerId}`, peer, { key: check.meetingId, sort: now });
	const activePeers = await listActivePeers(ctx, check.meetingId, now);

	const outgoingList = Array.isArray(body?.outgoing) ? body.outgoing.slice(0, 32) : [];
	if (outgoingList.length > 0) {
		const targetPeers = new Set(activePeers.map((p) => p.id).filter((id) => id !== peerId));
		const writes: Promise<void>[] = [];
		for (const item of outgoingList) {
			if (!item || typeof item !== "object") continue;
			const record = item as { to?: unknown; kind?: unknown; payload?: unknown };
			const kind = record.kind;
			if (kind !== "offer" && kind !== "answer" && kind !== "ice" && kind !== "chat" && kind !== "hand") continue;
			const recipients =
				record.to === "*"
					? [...targetPeers]
					: typeof record.to === "string" && targetPeers.has(record.to.toLowerCase())
						? [record.to.toLowerCase()]
						: [];
			for (const to of recipients) {
				const msgId = crypto.randomUUID();
				const packet: SignalPacket = { id: msgId, from: peerId, to, kind, payload: record.payload, createdAt: now };
				writes.push(
					ctx.storage.put("signals", `${check.meetingId}:${msgId}`, packet, {
						key: `${check.meetingId}:${to}`,
						sort: now,
					}),
				);
			}
		}
		if (writes.length > 0) await Promise.all(writes);
	}

	const inboxRows = await ctx.storage.list<SignalPacket>("signals", { key: `${check.meetingId}:${peerId}`, limit: 100 });
	const signals: SignalPacket[] = [];
	if (inboxRows.length > 0) {
		await Promise.all(
			inboxRows.map((row) => ctx.storage!.delete("signals", row.id).catch(() => undefined)),
		);
		for (const row of inboxRows) {
			if (now - row.data.createdAt <= SIGNAL_TTL_MS) signals.push(row.data);
		}
		signals.sort((a, b) => a.createdAt - b.createdAt);
	}

	return Response.json(
		{
			peers: activePeers.filter((p) => p.id !== peerId),
			signals,
		},
		{ headers: noStore },
	);
}

/** `POST /api/plugins/calls-webrtc/leave` — removes the peer from the room immediately. */
async function leave({ request }: { request: Request }, ctx: PluginContext): Promise<Response> {
	if (!ctx.storage) return fail("Signaling storage is unavailable.", 503);
	const body = (await request.json().catch(() => null)) as {
		meetingId?: unknown;
		mode?: unknown;
		signature?: unknown;
		peerId?: unknown;
	} | null;
	const check = await authorizedRoomAccess(ctx, body?.meetingId, body?.mode, body?.signature);
	if ("error" in check) return check.error;
	const peerId = typeof body?.peerId === "string" && isMeetingId(body.peerId) ? body.peerId.toLowerCase() : null;
	if (!peerId) return Response.json({ ok: true }, { headers: noStore });

	await ctx.storage.delete("peers", `${check.meetingId}:${peerId}`).catch(() => undefined);
	const leftSignals = await ctx.storage.list("signals", { key: `${check.meetingId}:${peerId}`, limit: 100 }).catch(() => []);
	await Promise.all(leftSignals.map((row) => ctx.storage!.delete("signals", row.id).catch(() => undefined)));
	return Response.json({ ok: true }, { headers: noStore });
}

/** `GET /api/plugins/calls-webrtc/settings` — returns optional TURN configuration (secret masked). */
async function getSettings(_input: { request: Request }, ctx: PluginContext): Promise<Response> {
	const saved = (await ctx.settings?.get().catch(() => ({}))) as SavedTurnSettings;
	const turnUrls = typeof saved?.turnUrls === "string" ? saved.turnUrls : "";
	const turnUsername = typeof saved?.turnUsername === "string" ? saved.turnUsername : "";
	const hasTurnCredential = typeof saved?.turnCredential === "string" && saved.turnCredential.length > 0;
	return Response.json({ turnUrls, turnUsername, hasTurnCredential }, { headers: noStore });
}

/** `PUT /api/plugins/calls-webrtc/settings` — saves optional TURN servers/credentials. */
async function putSettings({ request }: { request: Request }, ctx: PluginContext): Promise<Response> {
	const body = (await request.json().catch(() => null)) as {
		turnUrls?: unknown;
		turnUsername?: unknown;
		turnCredential?: unknown;
		clear?: unknown;
	} | null;
	if (!ctx.settings) return fail("Settings storage is unavailable.", 503);
	if (body?.clear === true) {
		await ctx.settings.set({ turnUrls: null, turnUsername: null, turnCredential: null });
		return Response.json({ turnUrls: "", turnUsername: "", hasTurnCredential: false }, { headers: noStore });
	}
	const rawUrls = typeof body?.turnUrls === "string" ? body.turnUrls.trim() : "";
	const validUrls = parseIceUrls(rawUrls);
	if (rawUrls && validUrls.length === 0) {
		return fail("Enter comma-separated stun: or turn:/turns: URLs (e.g. turns:standard.relay.metered.ca:443).", 400);
	}
	const turnUsername = typeof body?.turnUsername === "string" ? body.turnUsername.trim().slice(0, 200) : "";
	const patch: Record<string, unknown> = {
		turnUrls: validUrls.join(", ") || null,
		turnUsername: turnUsername || null,
	};
	if (typeof body?.turnCredential === "string" && body.turnCredential.trim()) {
		patch.turnCredential = body.turnCredential.trim().slice(0, 300);
	}
	await ctx.settings.set(patch);
	const saved = (await ctx.settings.get().catch(() => ({}))) as SavedTurnSettings;
	return Response.json(
		{
			turnUrls: typeof saved?.turnUrls === "string" ? saved.turnUrls : "",
			turnUsername: typeof saved?.turnUsername === "string" ? saved.turnUsername : "",
			hasTurnCredential: typeof saved?.turnCredential === "string" && saved.turnCredential.length > 0,
		},
		{ headers: noStore },
	);
}

export const routes: PluginRoute[] = [
	{ path: "join", method: "POST", public: true, rateLimit: 60, handler: join },
	{ path: "signal", method: "POST", public: true, rateLimit: 300, handler: signal },
	{ path: "leave", method: "POST", public: true, rateLimit: 120, handler: leave },
	{ path: "settings", method: "GET", permission: "primary", handler: getSettings },
	{ path: "settings", method: "PUT", permission: "primary", handler: putSettings },
];
