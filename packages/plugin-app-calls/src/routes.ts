import type { PluginContext, PluginRoute, PluginUser } from "@mailorb/plugin-sdk";

export const CALLORB_GUEST_COOKIE = "callorb_guest";
export const CALLORB_GUEST_COLLECTION = "guest-devices";
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;
const TOKEN_REGEX = /^[A-Za-z0-9_-]{16,128}$/;

export type CallorbDeviceEntry = {
	id: string;
	name: string;
	deviceId: string;
	ip: string | null;
	userAgent: string | null;
	platform: string | null;
	deviceModel: string | null;
	language: string | null;
	timezone: string | null;
	screen: string | null;
	userId: string | null;
	userEmail: string | null;
	createdAt: number;
	lastSeenAt: number;
};

const noStore = { "Cache-Control": "no-store" };

function fail(error: string, status: number): Response {
	return Response.json({ error }, { status, headers: noStore });
}

function resolveClientIp(request: Request): string | null {
	const header = (name: string) => request.headers.get(name)?.trim() || null;
	return (
		header("cf-connecting-ip") ||
		header("x-mailstorm-client-ip") ||
		header("x-vercel-forwarded-for")?.split(",")[0]?.trim() ||
		header("x-real-ip") ||
		header("x-forwarded-for")?.split(",").at(-1)?.trim() ||
		null
	);
}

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

export function extractGuestToken(request: Request): string | null {
	const headerToken = request.headers.get("x-callorb-guest")?.trim();
	if (headerToken && TOKEN_REGEX.test(headerToken)) return headerToken;
	return readCookie(request, CALLORB_GUEST_COOKIE);
}

function isSecureRequest(request: Request): boolean {
	if (request.headers.get("x-forwarded-proto") === "https") return true;
	return request.url.startsWith("https://");
}

function buildCookieHeader(request: Request, value: string, maxAge: number): string {
	const parts = [
		`${CALLORB_GUEST_COOKIE}=${encodeURIComponent(value)}`,
		"Path=/",
		"HttpOnly",
		"SameSite=Lax",
		`Max-Age=${maxAge}`,
	];
	if (isSecureRequest(request)) parts.push("Secure");
	return parts.join("; ");
}

function cleanText(raw: unknown, max: number): string | null {
	if (typeof raw !== "string") return null;
	const trimmed = raw.replace(/[\r\n\t]+/g, " ").trim();
	return trimmed ? trimmed.slice(0, max) : null;
}

function publicEntry(entry: CallorbDeviceEntry) {
	return {
		id: entry.id,
		name: entry.name,
		deviceId: entry.deviceId,
		ip: entry.ip,
		platform: entry.platform,
		createdAt: entry.createdAt,
		lastSeenAt: entry.lastSeenAt,
	};
}

/** `GET /api/plugins/app-calls/entry`: returns whether this device already entered Callorb with a name. */
async function getEntry({ request }: { request: Request }, ctx: PluginContext): Promise<Response> {
	if (!ctx.storage) return fail("Storage unavailable", 503);
	const token = extractGuestToken(request);
	if (!token) return Response.json({ entered: false, entry: null }, { headers: noStore });
	const existing = await ctx.storage.get<CallorbDeviceEntry>(CALLORB_GUEST_COLLECTION, token).catch(() => null);
	if (!existing?.data) return Response.json({ entered: false, entry: null }, { headers: noStore });
	const now = Date.now();
	const currentIp = resolveClientIp(request);
	const updated: CallorbDeviceEntry = {
		...existing.data,
		ip: currentIp ?? existing.data.ip,
		lastSeenAt: now,
	};
	await ctx.storage.put(CALLORB_GUEST_COLLECTION, token, updated, { key: updated.ip ?? "unknown", sort: now }).catch(() => undefined);
	return Response.json({ entered: true, entry: publicEntry(updated) }, { headers: noStore });
}

/**
 * `POST /api/plugins/app-calls/entry`: allows any user (signed in or not) to enter Callorb by providing a name,
 * storing the device identity (IP, user agent, device id, platform, timezone, language) and issuing a session token.
 */
async function postEntry({ request, user }: { request: Request; user: PluginUser | null }, ctx: PluginContext): Promise<Response> {
	if (!ctx.storage) return fail("Storage unavailable", 503);
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	const name = cleanText(body?.name, 60);
	if (!name) return fail("Please enter your name to continue", 400);

	const now = Date.now();
	const existingToken = extractGuestToken(request);
	const existing = existingToken
		? await ctx.storage.get<CallorbDeviceEntry>(CALLORB_GUEST_COLLECTION, existingToken).catch(() => null)
		: null;
	const token = existing?.data ? existingToken! : crypto.randomUUID();
	const ip = resolveClientIp(request);
	const deviceId = cleanText(body?.deviceId, 120) ?? existing?.data.deviceId ?? crypto.randomUUID();

	const entry: CallorbDeviceEntry = {
		id: token,
		name,
		deviceId,
		ip: ip ?? existing?.data.ip ?? null,
		userAgent: cleanText(request.headers.get("user-agent"), 300) ?? existing?.data.userAgent ?? null,
		platform: cleanText(body?.platform, 80) ?? existing?.data.platform ?? null,
		deviceModel: cleanText(body?.deviceModel, 100) ?? existing?.data.deviceModel ?? null,
		language: cleanText(body?.language, 40) ?? cleanText(request.headers.get("accept-language")?.split(",")[0], 40) ?? existing?.data.language ?? null,
		timezone: cleanText(body?.timezone, 80) ?? existing?.data.timezone ?? null,
		screen: cleanText(body?.screen, 40) ?? existing?.data.screen ?? null,
		userId: user?.id ?? existing?.data.userId ?? null,
		userEmail: user?.email ?? existing?.data.userEmail ?? null,
		createdAt: existing?.data.createdAt ?? now,
		lastSeenAt: now,
	};

	await ctx.storage.put(CALLORB_GUEST_COLLECTION, token, entry, { key: entry.ip ?? "unknown", sort: now });

	return Response.json(
		{ ok: true, token, entry: publicEntry(entry) },
		{
			headers: {
				...noStore,
				"Set-Cookie": buildCookieHeader(request, token, COOKIE_MAX_AGE_SECONDS),
			},
		},
	);
}

/** `DELETE /api/plugins/app-calls/entry`: clears the saved Callorb entry cookie so the user can change name. */
async function deleteEntry({ request }: { request: Request }): Promise<Response> {
	return Response.json(
		{ ok: true },
		{
			headers: {
				...noStore,
				"Set-Cookie": buildCookieHeader(request, "", 0),
			},
		},
	);
}

export const routes: PluginRoute[] = [
	{ path: "entry", method: "GET", public: true, rateLimit: 60, handler: getEntry },
	{ path: "entry", method: "POST", public: true, rateLimit: 30, handler: postEntry },
	{ path: "entry", method: "DELETE", public: true, rateLimit: 30, handler: deleteEntry },
];
