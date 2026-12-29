import { createPluginStorage } from "@/lib/plugins/storage";

const SWITCHES = "activity-switches";
const store = (env: CloudflareEnv) => createPluginStorage(env, "$core");

const CACHE_MS = 30_000;
let cached: { on: Set<string>; until: number } | null = null;

export async function readActivitySwitches(env: CloudflareEnv): Promise<Set<string>> {
	if (cached && Date.now() < cached.until) return cached.on;
	try {
		const rows = await store(env).list<{ type: string }>(SWITCHES);
		const on = new Set(rows.map((row) => row.id));
		cached = { on, until: Date.now() + CACHE_MS };
		return on;
	} catch {
		return new Set();
	}
}

export async function setActivitySwitch(env: CloudflareEnv, type: string, on: boolean): Promise<void> {
	if (on) await store(env).put(SWITCHES, type, { type });
	else await store(env).delete(SWITCHES, type);
	cached = null;
}
