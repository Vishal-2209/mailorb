import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const tempDir = mkdtempSync(join(root, "node_modules", "mailstorm-calls-webrtc-test-"));
after(() => rmSync(tempDir, { recursive: true, force: true }));

await build({
	stdin: {
		contents: `
			export * as config from "./packages/plugin-calls-webrtc/src/config.ts";
			export { default as provider } from "./packages/plugin-calls-webrtc/src/video.ts";
			export { default as plugin } from "./packages/plugin-calls-webrtc/src/index.ts";
		`,
		resolveDir: root,
		sourcefile: "calls-webrtc-entry.ts",
	},
	outfile: join(tempDir, "entry.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node22",
	tsconfig: join(root, "tsconfig.json"),
	packages: "external",
	logLevel: "silent",
});
const lib = await import(pathToFileURL(join(tempDir, "entry.mjs")).href);

function memoryStorage() {
	const rows = new Map();
	return {
		async get(collection, id) {
			const hit = rows.get(`${collection}/${id}`);
			return hit ? { id, data: structuredClone(hit.data), key: hit.key, sort: hit.sort } : null;
		},
		async put(collection, id, data, index) {
			rows.set(`${collection}/${id}`, { data: structuredClone(data), key: index?.key ?? null, sort: index?.sort ?? null });
		},
		async delete(collection, id) {
			rows.delete(`${collection}/${id}`);
		},
		async list(collection, options) {
			const prefix = `${collection}/`;
			const list = [];
			for (const [fullKey, row] of rows.entries()) {
				if (!fullKey.startsWith(prefix)) continue;
				if (options?.key !== undefined && row.key !== options.key) continue;
				list.push({ id: fullKey.slice(prefix.length), data: structuredClone(row.data), key: row.key, sort: row.sort });
			}
			return list.sort((a, b) => (b.sort ?? 0) - (a.sort ?? 0)).slice(0, options?.limit ?? 500);
		},
	};
}

function memorySettings() {
	let state = {};
	return {
		async get() {
			return { ...state };
		},
		async set(patch) {
			for (const [k, v] of Object.entries(patch)) {
				if (v === null) delete state[k];
				else state[k] = v;
			}
		},
	};
}

test("provider validates APP_URL and generates signed zero-config WebRTC join links", async () => {
	assert.throws(() => lib.provider.validate({ env: {}, fetch, settings: async () => ({}) }), /APP_URL/);
	assert.doesNotThrow(() => lib.provider.validate({ env: { APP_URL: "https://mail.va7.dev" }, fetch, settings: async () => ({}) }));

	const room = await lib.provider.ensureRoom(
		{ env: { APP_URL: "https://mail.va7.dev", CRON_SECRET: "secret-123", MAILSTORM_TENANT_SLUG: "ws1" }, fetch, settings: async () => ({}) },
		{ requestId: "req-1", title: "Sync", startsAt: new Date(), endsAt: new Date(), video: true },
	);
	assert.ok(lib.config.isMeetingId(room.providerRoomId));
	const url = new URL(room.joinUrl);
	assert.equal(url.origin, "https://mail.va7.dev");
	assert.equal(url.searchParams.get("p"), "webrtc");
	assert.equal(url.searchParams.get("m"), "v");
	assert.equal(url.searchParams.get("t"), "ws1");
	assert.equal(await lib.config.verifyJoin("secret-123", room.providerRoomId, "video", url.searchParams.get("s")), true);
	assert.equal(await lib.config.verifyJoin("secret-123", room.providerRoomId, "video", "tampered"), false);
});

test("join, multi-peer signaling exchange, leave, and TURN settings work end-to-end", async () => {
	const storage = memoryStorage();
	const settings = memorySettings();
	const ctx = { pluginId: "calls-webrtc", log: () => {}, env: { APP_URL: "https://mail.va7.dev", CRON_SECRET: "secret-xyz" }, storage, settings };
	const route = (path, method) => lib.plugin.routes.find((r) => r.path === path && r.method === method);

	const room = await lib.provider.ensureRoom({ env: ctx.env, fetch, settings: async () => ({}) }, { requestId: "req-2", title: "Call", startsAt: new Date(), endsAt: new Date(), video: true });
	const sig = new URL(room.joinUrl).searchParams.get("s");

	// Unauthorized signature rejected
	const badJoin = await route("join", "POST").handler({ request: new Request("https://x/join", { method: "POST", body: JSON.stringify({ meetingId: room.providerRoomId, mode: "v", signature: "wrong" }) }), params: {}, user: null }, ctx);
	assert.equal(badJoin.status, 403);

	// Peer A joins
	const joinA = await (await route("join", "POST").handler({ request: new Request("https://x/join", { method: "POST", body: JSON.stringify({ meetingId: room.providerRoomId, name: "Alice", mode: "v", signature: sig }) }), params: {}, user: null }, ctx)).json();
	assert.ok(joinA.peerId);
	assert.equal(joinA.video, true);
	assert.ok(joinA.iceServers[0].urls.includes("stun:stun.cloudflare.com:3478"));

	// Peer B joins
	const joinB = await (await route("join", "POST").handler({ request: new Request("https://x/join", { method: "POST", body: JSON.stringify({ meetingId: room.providerRoomId, name: "Bob", mode: "v", signature: sig }) }), params: {}, user: null }, ctx)).json();
	assert.equal(joinB.peers.length, 1);
	assert.equal(joinB.peers[0].id, joinA.peerId);

	// Peer A sends offer + chat message to Peer B
	await route("signal", "POST").handler({
		request: new Request("https://x/signal", {
			method: "POST",
			body: JSON.stringify({
				meetingId: room.providerRoomId,
				mode: "v",
				signature: sig,
				peerId: joinA.peerId,
				name: "Alice",
				audioEnabled: true,
				videoEnabled: true,
				outgoing: [
					{ to: joinB.peerId, kind: "offer", payload: { type: "offer", sdp: "v=0" } },
					{ to: "*", kind: "chat", payload: { id: "c1", userId: joinA.peerId, displayName: "Alice", message: "Hello!" } },
				],
			}),
		}),
		params: {},
		user: null,
	}, ctx);

	// Peer B polls and receives both packets once
	const pollB1 = await (await route("signal", "POST").handler({
		request: new Request("https://x/signal", {
			method: "POST",
			body: JSON.stringify({ meetingId: room.providerRoomId, mode: "v", signature: sig, peerId: joinB.peerId, name: "Bob" }),
		}),
		params: {},
		user: null,
	}, ctx)).json();
	assert.equal(pollB1.peers.length, 1);
	assert.equal(pollB1.signals.length, 2);
	assert.equal(pollB1.signals[0].kind, "offer");
	assert.equal(pollB1.signals[1].kind, "chat");

	// Already delivered signals are not returned twice
	const pollB2 = await (await route("signal", "POST").handler({
		request: new Request("https://x/signal", {
			method: "POST",
			body: JSON.stringify({ meetingId: room.providerRoomId, mode: "v", signature: sig, peerId: joinB.peerId, name: "Bob" }),
		}),
		params: {},
		user: null,
	}, ctx)).json();
	assert.equal(pollB2.signals.length, 0);

	// Peer B leaves
	await route("leave", "POST").handler({ request: new Request("https://x/leave", { method: "POST", body: JSON.stringify({ meetingId: room.providerRoomId, mode: "v", signature: sig, peerId: joinB.peerId }) }), params: {}, user: null }, ctx);
	const pollA = await (await route("signal", "POST").handler({
		request: new Request("https://x/signal", {
			method: "POST",
			body: JSON.stringify({ meetingId: room.providerRoomId, mode: "v", signature: sig, peerId: joinA.peerId, name: "Alice" }),
		}),
		params: {},
		user: null,
	}, ctx)).json();
	assert.equal(pollA.peers.length, 0);

	// Optional TURN settings save and appear in /join iceServers
	const putRes = await route("settings", "PUT").handler({
		request: new Request("https://x/settings", { method: "PUT", body: JSON.stringify({ turnUrls: "turns:standard.relay.metered.ca:443", turnUsername: "u", turnCredential: "p" }) }),
		params: {},
		user: { id: "a", email: "admin@va7.dev", role: "admin" },
	}, ctx);
	assert.equal(putRes.status, 200);
	const joinWithTurn = await (await route("join", "POST").handler({ request: new Request("https://x/join", { method: "POST", body: JSON.stringify({ meetingId: room.providerRoomId, name: "Cara", mode: "v", signature: sig }) }), params: {}, user: null }, ctx)).json();
	assert.equal(joinWithTurn.iceServers.length, 2);
	assert.equal(joinWithTurn.iceServers[1].username, "u");
});
