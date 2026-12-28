import { env } from "cloudflare:workers";
import { getNodeEnv } from "@/lib/runtime";
import { getD1Session, withD1Session } from "@/lib/d1-session-context";
import { withDatabase } from "@/db/with-database";
import { withStorage } from "@/lib/storage";
import { withMultiTenancy } from "@/lib/tenancy/router";

export function getEnv(): CloudflareEnv {
	const base = getNodeEnv() ?? (env as CloudflareEnv);
	const session = getD1Session();
	const resolved = withDatabase(withStorage(session ? withD1Session(base, session) : base));
	return withMultiTenancy(resolved);
}

export async function getEnvAsync(): Promise<CloudflareEnv> {
	return getEnv();
}
