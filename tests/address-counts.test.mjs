import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(root, "tests", ".tmp-address-counts-"));
after(() => rmSync(outDir, { recursive: true, force: true }));
await build({
	stdin: {
		contents: 'export { aggregateMailboxAddressCounts } from "./src/lib/mailboxes/address-counts-utils";',
		resolveDir: root,
		loader: "ts",
	},
	outfile: join(outDir, "address-counts.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node22",
	logLevel: "silent",
	alias: { "@": join(root, "src") },
});
const { aggregateMailboxAddressCounts } = await import(pathToFileURL(join(outDir, "address-counts.mjs")).href);

test("aggregates per-address inbox, total, and unread counts per mailbox and keeps primary & alias entries", () => {
	const result = aggregateMailboxAddressCounts(
		[
			{ id: "mb-1", name: "Main", primaryEmail: "vishal@va7.dev", domainHostnames: ["va7.dev"] },
			{ id: "mb-2", name: "Support", primaryEmail: "support@va7.dev", domainHostnames: ["va7.dev"] },
		],
		[
			{ mailboxId: "mb-1", address: "vishal@va7.dev", label: "Primary", kind: "primary", enabled: true, masked: false },
			{ mailboxId: "mb-1", address: "billing@va7.dev", label: "Billing", kind: "alias", enabled: true, masked: false },
			{ mailboxId: "mb-1", address: "unused@va7.dev", label: "Unused", kind: "alias", enabled: true, masked: false },
			{ mailboxId: "mb-2", address: "support@va7.dev", label: "Support", kind: "primary", enabled: true, masked: false },
		],
		[
			{ mailboxId: "mb-1", toAddr: "Vishal <vishal@va7.dev>", status: "received", folderId: null, read: false, createdAt: "2026-12-28T01:00:00Z" },
			{ mailboxId: "mb-1", toAddr: "billing@va7.dev, partner@gmail.com", status: "received", folderId: null, read: false, createdAt: "2026-12-28T02:00:00Z" },
			{ mailboxId: "mb-1", toAddr: "billing@va7.dev", status: "archived", folderId: null, read: true, createdAt: "2026-12-27T12:00:00Z" },
			{ mailboxId: "mb-1", toAddr: "catchall@va7.dev", status: "received", folderId: null, read: true, createdAt: "2026-12-28T03:00:00Z" },
			{ mailboxId: "mb-1", toAddr: "vishal@va7.dev", status: "spam", folderId: null, read: false, createdAt: "2026-12-28T04:00:00Z" },
			{ mailboxId: "mb-2", toAddr: "support@va7.dev", status: "received", folderId: null, read: true, createdAt: "2026-12-28T00:30:00Z" },
		],
	);

	assert.equal(result.totals.inboxTotal, 4);
	assert.equal(result.totals.inboxUnread, 2);
	assert.equal(result.totals.totalInbound, 5);
	assert.equal(result.totals.unreadInbound, 2);

	const mb1 = result.mailboxes.find((m) => m.mailboxId === "mb-1");
	assert.ok(mb1);
	assert.equal(mb1.inboxUnread, 2);
	assert.equal(mb1.totalInbound, 4);

	const primary = mb1.addresses.find((a) => a.address === "vishal@va7.dev");
	assert.deepEqual({ inboxTotal: primary.inboxTotal, inboxUnread: primary.inboxUnread, total: primary.total }, { inboxTotal: 1, inboxUnread: 1, total: 1 });

	const billing = mb1.addresses.find((a) => a.address === "billing@va7.dev");
	assert.deepEqual({ inboxTotal: billing.inboxTotal, inboxUnread: billing.inboxUnread, total: billing.total }, { inboxTotal: 1, inboxUnread: 1, total: 2 });

	// External To partner@gmail.com was excluded because billing@va7.dev matched on mb-1
	assert.equal(mb1.addresses.some((a) => a.address === "partner@gmail.com"), false);

	const catchall = mb1.addresses.find((a) => a.address === "catchall@va7.dev");
	assert.ok(catchall);
	assert.equal(catchall.kind, "catchall");
	assert.equal(catchall.inboxTotal, 1);

	const unused = mb1.addresses.find((a) => a.address === "unused@va7.dev");
	assert.ok(unused);
	assert.equal(unused.total, 0);
});

test("hides uncreated synthetic domain combinations and disabled aliases with zero mail", () => {
	const result = aggregateMailboxAddressCounts(
		[{ id: "mb-1", name: "Vishal", primaryEmail: "vishal@va7.dev", domainHostnames: ["va7.dev", "extra.example"] }],
		[
			{ mailboxId: "mb-1", address: "vishal@va7.dev", label: "Primary", kind: "primary", enabled: true, masked: false },
			{ mailboxId: "mb-1", address: "vishal@extra.example", label: null, kind: "domain", enabled: true, masked: false },
			{ mailboxId: "mb-1", address: "vishal@used.example", label: null, kind: "domain", enabled: true, masked: false },
			{ mailboxId: "mb-1", address: "old@va7.dev", label: "Old", kind: "alias", enabled: false, masked: false },
		],
		[
			{ mailboxId: "mb-1", toAddr: "vishal@used.example", status: "received", folderId: null, read: false, createdAt: "2026-12-28T05:00:00Z" },
		],
	);

	const mb1 = result.mailboxes[0];
	assert.deepEqual(
		mb1.addresses.map((a) => a.address),
		["vishal@va7.dev", "vishal@used.example"],
	);
});
