/*
 * Configuration, URL builder, ICE server resolution, and HMAC link signing for Orb WebRTC.
 * Zero external API keys or credit cards needed.
 */

export type WebRtcEnv = Readonly<Record<string, string | undefined>>;

export type SavedTurnSettings = {
	turnUrls?: unknown;
	turnUsername?: unknown;
	turnCredential?: unknown;
} | null | undefined;

export type IceServerConfig = {
	urls: string | string[];
	username?: string;
	credential?: string;
};

export type CallMode = "video" | "audio";

export const WEBRTC_ENV = [
	"APP_URL",
	"CRON_SECRET",
	"MAILSTORM_MASTER_KEY",
	"MAILSTORM_TENANT_SLUG",
	"WEBRTC_ICE_URLS",
	"WEBRTC_TURN_USERNAME",
	"WEBRTC_TURN_CREDENTIAL",
];

export const DEFAULT_STUN_URLS = [
	"stun:stun.cloudflare.com:3478",
	"stun:stun.l.google.com:19302",
	"stun:stun1.l.google.com:19302",
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const encoder = new TextEncoder();

const clean = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

export function isMeetingId(value: unknown): value is string {
	return typeof value === "string" && UUID.test(value);
}

export function originOf(value: string | undefined): string | null {
	const text = clean(value);
	if (!text) return null;
	try {
		const url = new URL(text);
		const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
		if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return null;
		return url.origin;
	} catch {
		return null;
	}
}

export function signingSecret(env: WebRtcEnv): string {
	return clean(env.CRON_SECRET) || clean(env.MAILSTORM_MASTER_KEY) || "orb-webrtc-default-signing-secret";
}

export function modeFromParam(value: string | null | undefined): CallMode {
	return value === "v" ? "video" : "audio";
}

export function cleanGuestName(value: unknown): string {
	const text = typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim() : "";
	return (text || "Guest").slice(0, 60);
}

export function joinUrlFor(origin: string, meetingId: string, mode: CallMode, signature: string, tenantSlug?: string | null): string {
	const params = new URLSearchParams({
		m: mode === "video" ? "v" : "a",
		p: "webrtc",
		s: signature,
	});
	const cleanTenant = clean(tenantSlug);
	if (cleanTenant) params.set("t", cleanTenant);
	return `${origin}/calls/${meetingId.toLowerCase()}?${params.toString()}`;
}

function base64url(bytes: Uint8Array): string {
	let text = "";
	for (const byte of bytes) text += String.fromCharCode(byte);
	return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** 22 URL-safe chars of HMAC-SHA-256 over the meeting id and call mode. */
export async function signJoin(secret: string, meetingId: string, mode: CallMode): Promise<string> {
	const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
	const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(`webrtc-join:${meetingId.toLowerCase()}:${mode}`)));
	return base64url(digest.slice(0, 16));
}

export async function verifyJoin(secret: string, meetingId: string, mode: CallMode, signature: unknown): Promise<boolean> {
	if (typeof signature !== "string" || signature.length !== 22) return false;
	const expected = await signJoin(secret, meetingId, mode);
	let difference = 0;
	for (let i = 0; i < expected.length; i++) difference |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
	return difference === 0;
}

export function parseIceUrls(raw: unknown): string[] {
	if (typeof raw !== "string") return [];
	return raw
		.split(",")
		.map((part) => part.trim())
		.filter((part) => /^(stuns?|turns?):[^\s]+$/i.test(part))
		.slice(0, 8);
}

/** Builds ICE servers combining always-on free public STUN plus optional admin or env TURN servers. */
export function buildIceServers(env: WebRtcEnv, saved?: SavedTurnSettings): IceServerConfig[] {
	const servers: IceServerConfig[] = [{ urls: DEFAULT_STUN_URLS }];
	const turnUrls = parseIceUrls(saved?.turnUrls).length ? parseIceUrls(saved?.turnUrls) : parseIceUrls(env.WEBRTC_ICE_URLS);
	if (turnUrls.length > 0) {
		const username = clean(saved?.turnUsername) || clean(env.WEBRTC_TURN_USERNAME);
		const credential = clean(saved?.turnCredential) || clean(env.WEBRTC_TURN_CREDENTIAL);
		servers.push({
			urls: turnUrls,
			...(username ? { username } : {}),
			...(credential ? { credential } : {}),
		});
	}
	return servers;
}
