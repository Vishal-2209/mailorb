import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { apiKeys, pushDevices } from "@/db/schema";
import { generateApiKey, scopesToJson } from "@/lib/api-keys";
import { ADMIN_API_KEY_SCOPES } from "@/lib/api/scopes";
import { newId } from "@/lib/ids";

/**
 * Device keys: what the mobile app receives from `/api/auth/device` or
 * `/api/auth/device/pair`. Paired admin devices carry admin & settings scopes
 * alongside `jmap` so admins can manage their workspace from the phone;
 * non-admin members stay scoped to `jmap`. All device keys are revoked with
 * the user's sessions or from Settings -> Devices.
 */
export async function createDeviceKey(
	env: CloudflareEnv,
	userId: string,
	deviceName: string,
	role: string = "user",
): Promise<{ id: string; key: string }> {
	const { fullKey, prefix, hash, sha256 } = await generateApiKey();
	const id = newId("key");
	const grantedScopes = role === "admin" ? ["jmap", ...ADMIN_API_KEY_SCOPES] : ["jmap"];
	await getDb(env).insert(apiKeys).values({
		id,
		kind: "device",
		userId,
		name: deviceName.slice(0, 100),
		prefix,
		keyHash: hash,
		keySha256: sha256,
		scopes: scopesToJson(grantedScopes),
		mailboxScopeEnabled: false,
	});
	return { id, key: fullKey };
}

export async function listDeviceKeys(env: CloudflareEnv, userId: string) {
	const db = getDb(env);
	const keys = await db
		.select({ id: apiKeys.id, name: apiKeys.name, createdAt: apiKeys.createdAt, lastUsedAt: apiKeys.lastUsedAt })
		.from(apiKeys)
		.where(and(eq(apiKeys.userId, userId), eq(apiKeys.kind, "device")))
		.orderBy(desc(apiKeys.createdAt));
	const push = await db.select({ apiKeyId: pushDevices.apiKeyId }).from(pushDevices).where(eq(pushDevices.userId, userId));
	const withPush = new Set(push.map((row) => row.apiKeyId));
	return keys.map((key) => ({ ...key, pushEnabled: withPush.has(key.id) }));
}

/** Returns whether a key was removed. Its push registrations cascade. */
export async function revokeDeviceKey(env: CloudflareEnv, userId: string, keyId: string): Promise<boolean> {
	const db = getDb(env);
	const removed = await db
		.delete(apiKeys)
		.where(and(eq(apiKeys.id, keyId), eq(apiKeys.userId, userId), eq(apiKeys.kind, "device")))
		.returning({ id: apiKeys.id });
	return removed.length > 0;
}
