import { getBranding } from "@/lib/branding/service";
import { WebAuthnOriginError } from "./errors";

export const ANDROID_PACKAGE_NAME = "dev.va7.mailorb";
export const DEFAULT_ANDROID_SHA256 = "F2:6A:30:9D:98:2D:EB:EF:8D:14:0E:28:63:71:8A:9A:76:F0:C3:AF:D8:31:9F:67:82:30:46:03:C2:1C:78:22";

export type WebAuthnConfig = {
	origin: string;
	rpID: string;
	rpName: string;
};

function isLocalhost(hostname: string): boolean {
	return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname.endsWith(".localhost");
}

function normalizeSha256Hex(raw: string): string | null {
	const hex = raw.trim().toUpperCase().replace(/[^0-9A-F]/g, "");
	if (hex.length !== 64) return null;
	return hex.match(/.{2}/g)?.join(":") ?? null;
}

/** SHA-256 certificate fingerprints trusted for the native Android app. */
export function getAndroidCertFingerprints(env?: CloudflareEnv): string[] {
	const extra = (env as { MAILSTORM_ANDROID_SHA256?: string } | undefined)?.MAILSTORM_ANDROID_SHA256 ?? "";
	const parsed = [DEFAULT_ANDROID_SHA256, ...extra.split(",")]
		.map(normalizeSha256Hex)
		.filter((item): item is string => !!item);
	return Array.from(new Set(parsed));
}

/** Converts a colon-separated SHA-256 fingerprint into Android's WebAuthn `android:apk-key-hash:` origin. */
export function androidOriginFromSha256(fingerprint: string): string {
	const hex = fingerprint.replace(/[^0-9A-Fa-f]/g, "");
	const bytes = new Uint8Array(hex.length / 2);
	for (let i = 0; i < bytes.length; i += 1) {
		bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	}
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	const b64 = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
	return `android:apk-key-hash:${b64}`;
}

export function getWebAuthnAllowedOrigins(env: CloudflareEnv, webOrigin: string): string[] {
	const androidOrigins = getAndroidCertFingerprints(env).map(androidOriginFromSha256);
	return Array.from(new Set([webOrigin, ...androidOrigins]));
}

/**
 * Credentials are bound to one RP ID and origin. APP_URL is the canonical
 * public origin; without it the request origin is used, which is correct on
 * Workers and on a direct Node deployment, but not behind a proxy. Refuse a
 * non-local HTTP origin because browsers reject WebAuthn there anyway.
 */
export async function getWebAuthnConfig(env: CloudflareEnv, request: Request): Promise<WebAuthnConfig> {
	const configured = env.APP_URL?.trim();
	const url = new URL(configured || request.url);
	if (url.protocol !== "https:" && !isLocalhost(url.hostname)) {
		throw new WebAuthnOriginError();
	}
	const { appName } = await getBranding(env).catch(() => ({ appName: "Mailorb" }));
	return { origin: url.origin, rpID: url.hostname, rpName: appName };
}

/** Where mailed links and admin recovery links should point. */
export function getPublicOrigin(env: CloudflareEnv, request: Request): string {
	const configured = env.APP_URL?.trim();
	return configured ? new URL(configured).origin : new URL(request.url).origin;
}
