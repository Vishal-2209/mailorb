import { getAuthActivityMetadata } from "@/lib/auth/activity";
import { createAuditLogs } from "@/lib/mailboxes/audit";
import { createPluginStorage } from "@/lib/plugins/storage";
import { readActivitySwitches } from "./settings";
import type { ActivityInput } from "./types";

export async function recordActivities(env: CloudflareEnv, inputs: ActivityInput[]): Promise<void> {
	try {
		if (!inputs.length) return;
		const on = await readActivitySwitches(env);
		await createAuditLogs(
			env,
			inputs
				.filter((input) => on.has(input.type))
				.map((input) => ({
					action: input.type,
					actorUserId: input.actorUserId ?? undefined,
					targetUserId: input.targetUserId ?? undefined,
					mailboxId: input.mailboxId ?? undefined,
					metadata: { ...(input.request ? getAuthActivityMetadata(input.request) : {}), ...input.metadata },
				})),
		);
	} catch (error) {
		console.error("Activity could not be recorded", error);
	}
}

export async function isActivityOn(env: CloudflareEnv, ...types: string[]): Promise<boolean> {
	const on = await readActivitySwitches(env);
	return types.some((type) => on.has(type));
}

export async function recordAccessDenied(env: CloudflareEnv, actorUserId: string, area: string, request?: Request): Promise<void> {
	await recordActivity(env, { type: "security.access_denied", actorUserId, metadata: { kind: area }, request });
}

const EDIT_SESSION_MS = 30 * 60_000;
const EDIT_TOUCH_MS = 60_000;

export async function recordEditSession(env: CloudflareEnv, documentId: string, input: ActivityInput & { actorUserId: string }): Promise<void> {
	try {
		if (!(await isActivityOn(env, input.type))) return;
		const store = createPluginStorage(env, "$core");
		const key = `${input.type}:${documentId}`;
		const last = (await store.get<{ userId: string; at: number }>("edit-sessions", key))?.data;
		const now = Date.now();
		const same = last?.userId === input.actorUserId && now - last.at < EDIT_SESSION_MS;
		if (same && now - last.at < EDIT_TOUCH_MS) return;
		await store.put("edit-sessions", key, { userId: input.actorUserId, at: now });
		if (!same) await recordActivity(env, input);
	} catch (error) {
		console.error("Activity could not be recorded", error);
	}
}

export async function recordActivity(env: CloudflareEnv, input: ActivityInput): Promise<void> {
	await recordActivities(env, [input]);
}
