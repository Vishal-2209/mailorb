import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { resolveDatabaseConfig } from "@/db/dialect";
import { openExternalDatabase } from "@/db/external";
import { domains, users } from "@/db/schema";
import { hashPassword } from "@/lib/auth/password";
import { applyPendingMigrations } from "@/lib/migrations/service";
import { seedDemoData } from "@/lib/seed";
import { openFileBucket } from "../server/runtime/file-bucket";

async function main() {
	const dbDir = resolve("./data/demo-existing-pg");
	const blobDir = resolve("./data/demo-existing-blobs");
	mkdirSync(dbDir, { recursive: true });
	mkdirSync(blobDir, { recursive: true });

	const dbConfig = resolveDatabaseConfig({ DATABASE_URL: "pglite://./data/demo-existing-pg", DATABASE_DRIVER: "pglite" });
	const extDb = openExternalDatabase(dbConfig, true);
	const d1 = extDb as unknown as D1Database;
	await applyPendingMigrations(d1);

	const bucket = openFileBucket(blobDir);
	const env = { DB: d1, DB_PRIMARY: d1, BUCKET: bucket, MAILSTORM_RUNTIME: "node" } as unknown as CloudflareEnv;
	const { messageCount } = await seedDemoData(env);

	const drizzleDb = getDb(env);
	await drizzleDb
		.update(users)
		.set({ email: "vishal@demo.va7.dev", name: "Vishal Aidasani", passwordHash: hashPassword("DemoPass123!") })
		.where(eq(users.email, "admin@example.com"));
	await drizzleDb.update(domains).set({ hostname: "demo.va7.dev" }).where(eq(domains.hostname, "example.com"));

	console.log(`Seeded local existing demo DB at ./data/demo-existing-pg (${messageCount} messages) for vishal@demo.va7.dev / DemoPass123!`);
	process.exit(0);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
