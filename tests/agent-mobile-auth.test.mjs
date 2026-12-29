import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = mkdtempSync(join(root, "tests", ".tmp-agent-mobile-auth-"));
after(() => rmSync(outDir, { recursive: true, force: true }));

const mocks = {
	"@/lib/api/key-auth": "export const authenticateApiRequest = async () => null; export function hasScope(scopes, required) { return scopes.includes(required) || scopes.includes('*'); }",
	"@/lib/auth/cookies": "export const getCurrentUser = async () => null;",
	"@/lib/auth/origin": "export const hasValidSessionMutationOrigin = () => true;",
};

await build({
	stdin: { contents: "export { evaluateAgentAuth } from './src/lib/agent/request-auth';", resolveDir: root, loader: "ts" },
	outfile: join(outDir, "auth.mjs"),
	bundle: true,
	platform: "node",
	format: "esm",
	packages: "external",
	alias: { "@": join(root, "src") },
	plugins: [{
		name: "mock-deps",
		setup(builder) {
			const names = Object.keys(mocks).map((name) => name.replace(/[/.-]/g, "\\$&")).join("|");
			builder.onResolve({ filter: new RegExp(`^(${names})$`) }, (args) => ({ path: args.path, namespace: "mock" }));
			builder.onLoad({ filter: /.*/, namespace: "mock" }, (args) => ({ contents: mocks[args.path], loader: "js" }));
		},
	}],
	logLevel: "silent",
});

const { evaluateAgentAuth } = await import(pathToFileURL(join(outDir, "auth.mjs")).href);

const sampleUser = { id: "user-1", email: "vishal@va7.dev" };

test("allows cookie session when origin check passes", () => {
	const result = evaluateAgentAuth({
		cookieUser: sampleUser,
		hasValidOrigin: true,
		checkOriginOnCookieMutation: true,
		apiAuth: null,
		mailboxId: "mb-1",
	});
	assert.equal("user" in result, true);
	if ("user" in result) {
		assert.equal(result.isApiKey, false);
		assert.equal(result.scopedMailboxIds, null);
	}
});

test("rejects cookie mutation on invalid origin with 403", () => {
	const result = evaluateAgentAuth({
		cookieUser: sampleUser,
		hasValidOrigin: false,
		checkOriginOnCookieMutation: true,
		apiAuth: null,
	});
	assert.equal("error" in result, true);
	if ("error" in result) assert.equal(result.error.status, 403);
});

test("allows mobile Bearer key with jmap scope on permitted mailbox", () => {
	const result = evaluateAgentAuth({
		cookieUser: null,
		hasValidOrigin: false,
		checkOriginOnCookieMutation: true,
		apiAuth: { user: sampleUser, scopes: ["jmap", "caldav"], mailboxIds: ["mb-1", "mb-2"] },
		mailboxId: "mb-1",
	});
	assert.equal("user" in result, true);
	if ("user" in result) {
		assert.equal(result.isApiKey, true);
		assert.deepEqual(result.scopedMailboxIds, ["mb-1", "mb-2"]);
	}
});

test("rejects Bearer key missing jmap or read scope with 403", () => {
	const result = evaluateAgentAuth({
		cookieUser: null,
		hasValidOrigin: true,
		apiAuth: { user: sampleUser, scopes: ["contacts"], mailboxIds: null },
		mailboxId: "mb-1",
	});
	assert.equal("error" in result, true);
	if ("error" in result) assert.equal(result.error.status, 403);
});

test("rejects Bearer key accessing unpermitted mailbox with 404", () => {
	const result = evaluateAgentAuth({
		cookieUser: null,
		hasValidOrigin: true,
		apiAuth: { user: sampleUser, scopes: ["jmap"], mailboxIds: ["mb-1"] },
		mailboxId: "mb-other",
	});
	assert.equal("error" in result, true);
	if ("error" in result) assert.equal(result.error.status, 404);
});
