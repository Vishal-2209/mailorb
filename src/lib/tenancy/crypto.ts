const encoder = new TextEncoder();
const decoder = new TextDecoder();

function timingSafeEqualText(left: string, right: string): boolean {
	const a = encoder.encode(left);
	const b = encoder.encode(right);
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let index = 0; index < a.length; index += 1) diff |= a[index]! ^ b[index]!;
	return diff === 0;
}

function toBase64Url(bytes: Uint8Array): string {
	let binary = "";
	for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]!);
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(input: string): Uint8Array {
	const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
	const binary = atob(padded);
	const out = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
	return out;
}

const KEY_CACHE_LIMIT = 16;
const aesKeyCache = new Map<string, Promise<CryptoKey>>();
const hmacKeyCache = new Map<string, Promise<CryptoKey>>();
const VERIFIED_COOKIE_TTL_MS = 60_000;
const VERIFIED_COOKIE_LIMIT = 500;
const verifiedCookieCache = new Map<string, { tenantId: string; expiresAt: number }>();

function cachedKey(
	cache: Map<string, Promise<CryptoKey>>,
	secret: string,
	factory: () => Promise<CryptoKey>,
): Promise<CryptoKey> {
	const existing = cache.get(secret);
	if (existing) return existing;
	const created = factory().catch((error) => {
		cache.delete(secret);
		throw error;
	});
	if (cache.size >= KEY_CACHE_LIMIT) {
		const oldest = cache.keys().next().value;
		if (oldest !== undefined) cache.delete(oldest);
	}
	cache.set(secret, created);
	return created;
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
	return cachedKey(aesKeyCache, secret, async () => {
		const digest = await crypto.subtle.digest("SHA-256", encoder.encode(`mailstorm-aes:${secret}`));
		return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
	});
}

async function deriveHmacKey(secret: string): Promise<CryptoKey> {
	return cachedKey(hmacKeyCache, secret, async () => {
		const digest = await crypto.subtle.digest("SHA-256", encoder.encode(`mailstorm-hmac:${secret}`));
		return crypto.subtle.importKey("raw", digest, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
	});
}

/** Encrypt tenant credentials with AES-256-GCM. */
export async function encryptSecret(plaintext: string, secret: string): Promise<string> {
	const key = await deriveAesKey(secret);
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(plaintext));
	return `v1:${toBase64Url(iv)}:${toBase64Url(new Uint8Array(encrypted))}`;
}

/** Decrypt tenant credentials produced by `encryptSecret`. */
export async function decryptSecret(ciphertext: string, secret: string): Promise<string> {
	const parts = ciphertext.split(":");
	if (parts.length !== 3 || parts[0] !== "v1") throw new Error("Unsupported encrypted payload format");
	const iv = fromBase64Url(parts[1]!);
	const data = fromBase64Url(parts[2]!);
	const key = await deriveAesKey(secret);
	const decrypted = await crypto.subtle.decrypt(
		{ name: "AES-GCM", iv: iv as BufferSource },
		key,
		data as BufferSource,
	);
	return decoder.decode(decrypted);
}

/** Sign a tenant ID for storage in an HTTP-only browser cookie. */
export async function signTenantCookie(tenantId: string, secret: string): Promise<string> {
	const key = await deriveHmacKey(secret);
	const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(tenantId));
	return `${tenantId}.${toBase64Url(new Uint8Array(sig))}`;
}

/** Verify a signed tenant cookie and return the tenant ID, or null if invalid. */
export async function verifyTenantCookie(cookieValue: string | undefined, secret: string): Promise<string | null> {
	if (!cookieValue) return null;
	const cacheKey = `${secret}\0${cookieValue}`;
	const cached = verifiedCookieCache.get(cacheKey);
	if (cached && cached.expiresAt > Date.now()) {
		verifiedCookieCache.delete(cacheKey);
		verifiedCookieCache.set(cacheKey, cached);
		return cached.tenantId;
	}
	if (cached) verifiedCookieCache.delete(cacheKey);

	const dot = cookieValue.indexOf(".");
	if (dot <= 0) return null;
	const tenantId = cookieValue.slice(0, dot);
	const presentedSig = cookieValue.slice(dot + 1);
	if (!/^[a-z0-9_-]{4,64}$/i.test(tenantId) || !presentedSig) return null;
	const expected = await signTenantCookie(tenantId, secret);
	const expectedSig = expected.slice(tenantId.length + 1);
	if (!timingSafeEqualText(presentedSig, expectedSig)) return null;

	if (verifiedCookieCache.size >= VERIFIED_COOKIE_LIMIT) {
		const oldest = verifiedCookieCache.keys().next().value;
		if (oldest !== undefined) verifiedCookieCache.delete(oldest);
	}
	verifiedCookieCache.set(cacheKey, { tenantId, expiresAt: Date.now() + VERIFIED_COOKIE_TTL_MS });
	return tenantId;
}

const TOKEN_TENANT_PATTERN = /^mt[skc]_([a-zA-Z0-9_-]+)\./;

/** Encode a tenant ID into a multi-tenant session, API/device key, or MFA challenge token. */
export function tagTenantToken(kind: "s" | "k" | "c", tenantId: string, rawToken: string): string {
	return `mt${kind}_${tenantId}.${rawToken}`;
}

/** Extract the embedded tenant ID from a tagged session, API/device key, or MFA challenge token. */
export function extractTenantIdFromToken(token: string | undefined | null): string | null {
	if (!token) return null;
	const match = TOKEN_TENANT_PATTERN.exec(token.trim());
	return match?.[1] ?? null;
}
