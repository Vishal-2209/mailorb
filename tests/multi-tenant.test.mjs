import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(tmpdir(), "mailstorm-multi-tenant-"));
after(() => rmSync(outDir, { recursive: true, force: true }));

const stubNextPlugin = {
	name: "stub-next",
	setup(buildCtx) {
		buildCtx.onResolve({ filter: /^(next\/headers|cloudflare:workers|better-sqlite3|.*vercel-blob)$/ }, (args) => ({
			path: args.path,
			namespace: "stub-next",
		}));
		buildCtx.onLoad({ filter: /.*/, namespace: "stub-next" }, (args) => {
			if (args.path === "next/headers") {
				return { contents: "export async function headers() { return new Headers(); } export async function cookies() { return { get: () => undefined }; }", loader: "js" };
			}
			if (args.path.endsWith("vercel-blob")) {
				return { contents: "export class VercelBlobBucket { constructor() {} }", loader: "js" };
			}
			return { contents: "export const env = {}; export default {};", loader: "js" };
		});
	},
};

async function bundle(entry, outfile) {
	await build({
		entryPoints: [join(root, entry)],
		outfile: join(outDir, outfile),
		bundle: true,
		platform: "node",
		format: "esm",
		target: "node22",
		logLevel: "silent",
		tsconfig: join(root, "tsconfig.json"),
		plugins: [stubNextPlugin],
	});
	return import(pathToFileURL(join(outDir, outfile)).href);
}

const cryptoMod = await bundle("src/lib/tenancy/crypto.ts", "crypto.mjs");
const configMod = await bundle("src/lib/tenancy/config.ts", "config.mjs");
const registryMod = await bundle("src/lib/tenancy/registry.ts", "registry.mjs");
const contextMod = await bundle("src/lib/tenancy/context.ts", "context.mjs");
const queueMod = await bundle("server/runtime/vercel-queue.ts", "queue.mjs");

function makeMemoryControlD1() {
	const tenants = new Map();
	const domains = new Map();
	const prepare = (sql) => {
		let params = [];
		const stmt = {
			bind: (...args) => {
				params = args;
				return stmt;
			},
			async run() {
				const s = sql.replace(/\s+/g, " ").trim();
				if (s.startsWith("CREATE TABLE") || s.startsWith("CREATE INDEX")) return { results: [], success: true };
				if (s.startsWith("INSERT INTO mailstorm_tenants")) {
					const [id, slug, name, encrypted_config, status, created_at, updated_at] = params;
					tenants.set(id, { id, slug, name, encrypted_config, status, created_at, updated_at });
					return { results: [], success: true };
				}
				if (s.startsWith("UPDATE mailstorm_tenants")) {
					const [name, encrypted_config, status, updated_at, id] = params;
					const existing = tenants.get(id);
					if (existing) tenants.set(id, { ...existing, name, encrypted_config, status, updated_at });
					return { results: [], success: true };
				}
				if (s.startsWith("INSERT INTO mailstorm_tenant_domains")) {
					const [hostname, tenant_id, is_primary, created_at] = params;
					domains.set(hostname, { hostname, tenant_id, is_primary, created_at });
					return { results: [], success: true };
				}
				if (s.startsWith("DELETE FROM mailstorm_tenant_domains")) {
					const [hostname, tenant_id] = params;
					const row = domains.get(hostname);
					if (row && row.tenant_id === tenant_id) domains.delete(hostname);
					return { results: [], success: true };
				}
				throw new Error(`Unsupported SQL in mock D1 run: ${s}`);
			},
			async first() {
				const s = sql.replace(/\s+/g, " ").trim();
				if (s.includes("FROM mailstorm_tenants WHERE id = ?")) return tenants.get(params[0]) ?? null;
				if (s.includes("FROM mailstorm_tenants WHERE slug = ?")) {
					return [...tenants.values()].find((r) => r.slug === params[0]) ?? null;
				}
				if (s.includes("FROM mailstorm_tenant_domains WHERE hostname = ?")) {
					return domains.get(params[0]) ?? null;
				}
				throw new Error(`Unsupported SQL in mock D1 first: ${s}`);
			},
			async all() {
				const s = sql.replace(/\s+/g, " ").trim();
				if (s.includes("FROM mailstorm_tenants WHERE status = 'active'")) {
					return { results: [...tenants.values()].filter((r) => r.status === "active") };
				}
				if (s.includes("FROM mailstorm_tenant_domains WHERE tenant_id = ?")) {
					return { results: [...domains.values()].filter((r) => r.tenant_id === params[0]) };
				}
				throw new Error(`Unsupported SQL in mock D1 all: ${s}`);
			},
		};
		return stmt;
	};
	return { prepare };
}

test("encryptSecret and decryptSecret round-trip and reject tampering", async () => {
	const secret = "test-master-secret-32-chars-minimum";
	const encrypted = await cryptoMod.encryptSecret("postgres://user:pass@db.supabase.co:5432/postgres", secret);
	assert.ok(encrypted.startsWith("v1:"));
	assert.equal(await cryptoMod.decryptSecret(encrypted, secret), "postgres://user:pass@db.supabase.co:5432/postgres");
	await assert.rejects(() => cryptoMod.decryptSecret(`${encrypted.slice(0, -2)}AA`, secret));
	await assert.rejects(() => cryptoMod.decryptSecret(encrypted, "wrong-secret"));
});

test("signTenantCookie and verifyTenantCookie validate signatures", async () => {
	const secret = "cookie-signing-secret";
	const cookie = await cryptoMod.signTenantCookie("tnt_abc123", secret);
	assert.equal(await cryptoMod.verifyTenantCookie(cookie, secret), "tnt_abc123");
	assert.equal(await cryptoMod.verifyTenantCookie(`${cookie}x`, secret), null);
	assert.equal(await cryptoMod.verifyTenantCookie("tnt_abc123.invalid", secret), null);
});

test("tagTenantToken and extractTenantIdFromToken support session, key, and challenge tokens", () => {
	const s = cryptoMod.tagTenantToken("s", "tnt_acme", "sess_xyz");
	const k = cryptoMod.tagTenantToken("k", "tnt_acme", "key_xyz");
	const c = cryptoMod.tagTenantToken("c", "tnt_acme", "mfa_xyz");
	assert.equal(cryptoMod.extractTenantIdFromToken(s), "tnt_acme");
	assert.equal(cryptoMod.extractTenantIdFromToken(k), "tnt_acme");
	assert.equal(cryptoMod.extractTenantIdFromToken(c), "tnt_acme");
	assert.equal(cryptoMod.extractTenantIdFromToken("ep_legacy_key"), null);
});

test("registry creates, resolves by domain/email/slug, and isolates encrypted credentials", async () => {
	registryMod.clearTenancyCaches();
	const controlDb = makeMemoryControlD1();
	const env = {
		MAILSTORM_MULTI_TENANT: "1",
		MAILSTORM_MASTER_KEY: "unit-test-master-key-1234567890",
		APP_URL: "https://mail.va7.dev",
		DB: controlDb,
	};

	assert.equal(configMod.isMultiTenantEnabled(env), true);

	const created = await registryMod.createTenantRecord(env, {
		id: "tnt_acme01",
		slug: "acme",
		name: "Acme Corp",
		databaseUrl: "postgres://u:p@db.neon.tech/acme",
		databaseDriver: "neon",
		storage: {
			provider: "backblaze",
			bucket: "acme-mail",
			endpoint: "s3.us-west-004.backblazeb2.com",
			region: "us-west-004",
			keyId: "key123",
			applicationKey: "app456",
		},
		primaryDomain: "acme.com",
	});

	assert.equal(created.id, "tnt_acme01");
	assert.equal((await registryMod.getTenantBySlug(env, "acme"))?.databaseUrl, "postgres://u:p@db.neon.tech/acme");
	assert.equal((await registryMod.getTenantByEmail(env, "Rahul@ACME.COM"))?.id, "tnt_acme01");

	await registryMod.syncTenantDomain(env, "tnt_acme01", "acme.io", "add");
	assert.equal((await registryMod.getTenantByDomain(env, "acme.io"))?.id, "tnt_acme01");

	await assert.rejects(() => registryMod.syncTenantDomain(env, "tnt_other", "acme.io", "add"));

	const summary = await registryMod.getTenantSummary(env, created);
	assert.deepEqual(summary.domains, ["acme.com", "acme.io"]);
	assert.equal("databaseUrl" in summary, false);
	assert.equal(summary.bucket, "acme-mail");

	const resolvedViaBearer = await contextMod.resolveTenantFromHttpRequest(
		env,
		new Request("https://mail.va7.dev/jmap/session", {
			headers: { Authorization: `Bearer ${cryptoMod.tagTenantToken("k", "tnt_acme01", "secret")}` },
		}),
	);
	assert.equal(resolvedViaBearer?.id, "tnt_acme01");

	const resolvedViaHeader = await contextMod.resolveTenantFromHttpRequest(
		env,
		new Request("https://mail.va7.dev/api/messages", {
			headers: { "x-mailstorm-tenant": "acme" },
		}),
	);
	assert.equal(resolvedViaHeader?.id, "tnt_acme01");

	const signedCookie = await cryptoMod.signTenantCookie("tnt_acme01", env.MAILSTORM_MASTER_KEY);
	const resolvedViaCookie = await contextMod.resolveTenantFromHttpRequest(
		env,
		new Request("https://mail.va7.dev/api/messages", {
			headers: { cookie: `mailstorm_tenant=${encodeURIComponent(signedCookie)}` },
		}),
	);
	assert.equal(resolvedViaCookie?.id, "tnt_acme01");

	const wrapped = contextMod.runWithTenant(created, () => queueMod.wrapTenantQueuePayload({ kind: "email.scheduled" }));
	assert.deepEqual(wrapped, { __mailstormTenantId: "tnt_acme01", payload: { kind: "email.scheduled" } });
	assert.deepEqual(queueMod.wrapTenantQueuePayload({ kind: "email.scheduled" }), { kind: "email.scheduled" });
});
