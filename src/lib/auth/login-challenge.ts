import { and, eq, gt } from "drizzle-orm";
import { getDb } from "@/db";
import { loginChallenges } from "@/db/schema";
import { newId } from "@/lib/ids";
import { hashSessionToken } from "@/lib/auth/session";
import { getTenantContext } from "@/lib/tenancy/context";
import { tagTenantToken } from "@/lib/tenancy/crypto";

const CHALLENGE_MINUTES = 5;
const PAIRING_PREFIX = "pair_";

export function isPairingChallengeToken(token: string): boolean {
	const dot = token.indexOf(".");
	const raw = dot >= 0 ? token.slice(dot + 1) : token;
	return raw.startsWith(PAIRING_PREFIX);
}

/** Issued once the password is right; the second factor completes it. */
export async function createLoginChallenge(env: CloudflareEnv, userId: string): Promise<string> {
	const db = getDb(env);
	const raw = newId("mfa");
	const tenant = getTenantContext();
	const token = tenant ? tagTenantToken("c", tenant.id, raw) : raw;
	const expiresAt = new Date(Date.now() + CHALLENGE_MINUTES * 60 * 1000);
	await db.insert(loginChallenges).values({ id: newId(), userId, tokenHash: await hashSessionToken(token), expiresAt });
	return token;
}

/** Look a challenge up without consuming it, so a wrong factor can be retried within the window. */
export async function getLoginChallengeUserId(env: CloudflareEnv, token: string): Promise<string | null> {
	if (isPairingChallengeToken(token)) return null;
	const db = getDb(env);
	const [row] = await db
		.select({ userId: loginChallenges.userId })
		.from(loginChallenges)
		.where(and(eq(loginChallenges.tokenHash, await hashSessionToken(token)), gt(loginChallenges.expiresAt, new Date())))
		.limit(1);
	return row?.userId ?? null;
}

/** Returns false when another request already redeemed this challenge. */
export async function consumeLoginChallenge(env: CloudflareEnv, token: string): Promise<boolean> {
	if (isPairingChallengeToken(token)) return false;
	const db = getDb(env);
	const rows = await db
		.delete(loginChallenges)
		.where(and(eq(loginChallenges.tokenHash, await hashSessionToken(token)), gt(loginChallenges.expiresAt, new Date())))
		.returning({ id: loginChallenges.id });
	return rows.length > 0;
}

/** Create a single-use phone pairing challenge stored in `login_challenges`. */
export async function createPairingChallenge(
	env: CloudflareEnv,
	userId: string,
	shortCode: string,
	ttlMs: number,
	explicitTenantId?: string | null,
): Promise<{ token: string; expiresAt: Date }> {
	const db = getDb(env);
	const raw = `${PAIRING_PREFIX}${shortCode}`;
	const tenantId = explicitTenantId ?? getTenantContext()?.id ?? null;
	const token = tenantId ? tagTenantToken("c", tenantId, raw) : raw;
	const expiresAt = new Date(Date.now() + ttlMs);
	await db.insert(loginChallenges).values({ id: newId(), userId, tokenHash: await hashSessionToken(token), expiresAt });
	return { token, expiresAt };
}

/** Atomically verify and consume a phone pairing challenge, returning the user id on success. */
export async function consumePairingChallenge(env: CloudflareEnv, token: string): Promise<string | null> {
	if (!isPairingChallengeToken(token)) return null;
	const db = getDb(env);
	const rows = await db
		.delete(loginChallenges)
		.where(and(eq(loginChallenges.tokenHash, await hashSessionToken(token)), gt(loginChallenges.expiresAt, new Date())))
		.returning({ userId: loginChallenges.userId });
	return rows[0]?.userId ?? null;
}
