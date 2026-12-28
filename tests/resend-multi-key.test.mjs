import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(tmpdir(), "mailstorm-resend-multi-"));
after(() => rmSync(outDir, { recursive: true, force: true }));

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
	});
	return import(pathToFileURL(join(outDir, outfile)).href);
}

const keyMod = await bundle("packages/plugin-email-resend/src/key.ts", "key.mjs");
const eventsMod = await bundle("packages/plugin-email-resend/src/events.ts", "events.mjs");
const inboundMod = await bundle("packages/plugin-email-resend/src/inbound.ts", "inbound.mjs");

function makeMemoryHost(initialSettings = {}) {
	const settings = { ...initialSettings };
	const store = new Map(); // collection -> Map(id -> { id, data, sort })
	const bucket = new Map();
	const intakeCalls = [];
	const suppressions = [];

	const storage = {
		async get(collection, id) {
			const row = store.get(collection)?.get(id);
			return row ? { ...row } : null;
		},
		async list(collection) {
			const rows = [...(store.get(collection)?.values() ?? [])];
			return rows.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
		},
		async put(collection, id, data, options = {}) {
			if (!store.has(collection)) store.set(collection, new Map());
			store.get(collection).set(id, { id, data, sort: options.sort ?? 0 });
		},
		async delete(collection, id) {
			store.get(collection)?.delete(id);
		},
	};

	const host = {
		env: {},
		storage,
		settings: {
			async get(...keys) {
				const out = {};
				for (const key of keys) out[key] = settings[key] ?? null;
				return out;
			},
			async set(patch) {
				Object.assign(settings, patch);
			},
		},
		bucket: {
			async head(key) { return bucket.has(key) ? { key } : null; },
			async put(key, value) { bucket.set(key, value); },
		},
		suppressions: {
			async mode() { return "block"; },
			async record(entry) { suppressions.push(entry); return entry.entries.length; },
		},
		async intake(message) {
			intakeCalls.push(message);
			return { accepted: true };
		},
	};

	return { host, settings, intakeCalls, suppressions };
}

function signSvix(secret, id, timestamp, body) {
	const rawSecret = secret.startsWith("whsec_") ? Buffer.from(secret.slice(6), "base64") : Buffer.from(secret);
	return `v1,${createHmac("sha256", rawSecret).update(`${id}.${timestamp}.${body}`).digest("base64")}`;
}

test("multi-key Resend preserves legacy account and binds per-domain accounts independently", async () => {
	const { host, settings } = makeMemoryHost({
		resendApiKey: "re_old_account_1234567890",
		resendWebhookId: "wh_old",
		resendWebhookSecret: "whsec_b2xkLXNlY3JldA==",
	});

	const domOld = { id: "dom_old", hostname: "va9.me" };
	const domNew = { id: "dom_new", hostname: "va7.dev" };

	// Legacy domain resolves to auto-migrated default account.
	const initial = await keyMod.resolveResendAccount(host, domOld);
	assert.equal(initial.id, "default");
	assert.equal(initial.apiKey, "re_old_account_1234567890");
	assert.equal(initial.webhookSecret, "whsec_b2xkLXNlY3JldA==");

	// Adding a second key for domNew keeps "default" intact and binds only domNew.
	const savedNew = await keyMod.saveResendAccount(host, {
		apiKey: "re_new_account_0987654321",
		domain: domNew,
	});
	assert.notEqual(savedNew.id, "default");
	assert.equal(settings.resendApiKey, "re_old_account_1234567890");

	const resolvedOld = await keyMod.resolveResendAccount(host, domOld);
	const resolvedNew = await keyMod.resolveResendAccount(host, domNew);
	assert.equal(resolvedOld.apiKey, "re_old_account_1234567890");
	assert.equal(resolvedNew.apiKey, "re_new_account_0987654321");

	// Deleting the second account preserves the default account and falls back domNew to default.
	await keyMod.deleteResendAccountOrBinding(host, { accountId: savedNew.id, domain: domNew });
	const status = await keyMod.getResendKeyStatus(host, domOld);
	assert.equal(status.accounts.length, 1);
	assert.equal(status.selectedAccountId, "default");
});

test("Resend events and inbound webhooks verify Svix signatures across multiple accounts", async () => {
	const secret1 = `whsec_${Buffer.from("account-one-secret-key").toString("base64")}`;
	const secret2 = `whsec_${Buffer.from("account-two-secret-key").toString("base64")}`;
	const eventsSecret2 = `whsec_${Buffer.from("account-two-events-secret").toString("base64")}`;

	const { host, intakeCalls, suppressions } = makeMemoryHost({
		resendApiKey: "re_account_one_1111111111",
		resendWebhookSecret: secret1,
	});

	const dom2 = { id: "dom_2", hostname: "va7.dev" };
	const acc2 = await keyMod.saveResendAccount(host, {
		apiKey: "re_account_two_2222222222",
		domain: dom2,
	});
	await keyMod.updateResendAccountWebhooks(host, acc2.id, {
		webhookId: "wh_2",
		webhookSecret: secret2,
		eventsWebhookId: "wh_ev_2",
		eventsWebhookSecret: eventsSecret2,
	});

	// 1) Event signed by account 2's eventsWebhookSecret verifies even though account 1 is default.
	const ts = String(Math.floor(Date.now() / 1000));
	const bounceBody = JSON.stringify({
		type: "email.bounced",
		data: { from: "noreply@va7.dev", to: ["bounced@example.com"] },
	});
	const evResult = await eventsMod.processResendEvent(host, {
		body: bounceBody,
		headers: {
			id: "msg_ev_2",
			timestamp: ts,
			signature: signSvix(eventsSecret2, "msg_ev_2", ts, bounceBody),
		},
	});
	assert.equal(evResult.status, 200);
	assert.equal(suppressions.length, 1);

	// Wrong secret is rejected with 401.
	const badResult = await eventsMod.processResendEvent(host, {
		body: bounceBody,
		headers: {
			id: "msg_ev_bad",
			timestamp: ts,
			signature: signSvix(secret1, "msg_ev_bad", ts, bounceBody),
		},
	});
	assert.equal(badResult.status, 401);

	// 2) Inbound webhook signed by account 2 fetches the email with account 2's API key.
	const seenAuthHeaders = [];
	const originalFetch = globalThis.fetch;
	globalThis.fetch = async (url, init) => {
		const target = String(url);
		if (target.endsWith("/emails/receiving/em_inbound_2")) {
			seenAuthHeaders.push(init?.headers?.Authorization ?? init?.headers?.authorization ?? "");
			return new Response(
				JSON.stringify({
					from: "sender@example.com",
					to: ["hi@va7.dev"],
					raw: { download_url: "https://mock-resend-download.local/raw.eml" },
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		}
		if (target === "https://mock-resend-download.local/raw.eml") {
			return new Response("From: sender@example.com\r\nTo: hi@va7.dev\r\n\r\nHello!", { status: 200 });
		}
		throw new Error(`Unexpected fetch URL: ${target}`);
	};

	try {
		const inboundBody = JSON.stringify({ type: "email.received", data: { email_id: "em_inbound_2" } });
		const request = new Request("https://mail.example/api/inbound/resend", {
			method: "POST",
			body: inboundBody,
			headers: {
				"svix-id": "msg_in_2",
				"svix-timestamp": ts,
				"svix-signature": signSvix(secret2, "msg_in_2", ts, inboundBody),
			},
		});
		const response = await inboundMod.handleResendInbound(host, request);
		assert.equal(response.status, 200);
		assert.deepEqual(seenAuthHeaders, ["Bearer re_account_two_2222222222"]);
		assert.equal(intakeCalls.length, 1);
		assert.deepEqual(intakeCalls[0].recipients, ["hi@va7.dev"]);
	} finally {
		globalThis.fetch = originalFetch;
	}
});
