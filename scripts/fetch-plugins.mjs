#!/usr/bin/env node
/**
 * Ensures vendored plugins under `packages/plugin-<id>` and `local-plugins/` are linked into `node_modules/@mailorb/*`,
 * and downloads any external community plugins named in `mailorb.config.json` (or `mailstorm.config.json`).
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchPinnedPlugins, linkPlugins } from "./fetch-plugins-utils.mjs";
import { DEFAULT_PLUGINS, parseListFile, pluginDownloads, requiredDownloads } from "./resolve-plugins-utils.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const mailorbListPath = join(root, "mailorb.config.json");
const legacyListPath = join(root, "mailstorm.config.json");
const listPath = existsSync(mailorbListPath) ? mailorbListPath : legacyListPath;
let entries = [];
if (existsSync(listPath)) {
	try {
		entries = parseListFile(readFileSync(listPath, "utf8")).entries;
	} catch (error) {
		console.warn(`Plugin config is unreadable, using vendored plugins: ${error.message}`);
	}
}
const packagesDir = join(root, "packages");
const localPluginsDir = join(root, "local-plugins");
// Tracked local overrides (under local-plugins/): copied into packages/ and never replaced by remote clones.
const localOverrides = new Set();
if (existsSync(localPluginsDir)) {
	mkdirSync(packagesDir, { recursive: true });
	for (const directory of readdirSync(localPluginsDir)) {
		const srcDir = join(localPluginsDir, directory);
		const manifest = join(srcDir, "package.json");
		if (!existsSync(manifest)) continue;
		const pkg = JSON.parse(readFileSync(manifest, "utf8"));
		if (!pkg.mailstorm?.id) continue;
		const destDir = join(packagesDir, directory);
		rmSync(destDir, { recursive: true, force: true });
		cpSync(srcDir, destDir, { recursive: true });
		localOverrides.add(pkg.mailstorm.id);
	}
}
// Vendored in-repo plugins (and folders with `.git`): used directly without remote GitHub clones.
const local = new Map();
for (const directory of existsSync(packagesDir) ? readdirSync(packagesDir) : []) {
	const manifest = join(packagesDir, directory, "package.json");
	if (!existsSync(manifest)) continue;
	const pkg = JSON.parse(readFileSync(manifest, "utf8"));
	const id = pkg.mailstorm?.id;
	if (!id) continue;
	const repo = pkg.mailstorm?.repository;
	const isVendoredMonorepo = !repo || repo.toLowerCase() === "vishal-2209/mailorb";
	if (existsSync(join(packagesDir, directory, ".git")) || localOverrides.has(id) || isVendoredMonorepo) {
		local.set(id, pkg.version);
	}
}
let pins;
try {
	pins = pluginDownloads(entries, local, DEFAULT_PLUGINS, undefined, requiredDownloads(process.env));
	for (const id of localOverrides) delete pins[id];
} catch (error) {
	console.error(error.message);
	process.exit(1);
}
let changed = { added: [], updated: [] };
if (Object.keys(pins).length > 0) {
	try {
		changed = fetchPinnedPlugins({ root, pins });
	} catch (error) {
		const wanted = Object.entries(pins).map(([id, pin]) => `${id} ${pin.version} (${pin.repo})`).join(", ");
		console.error(`Could not download external plugins: ${wanted}. ${error.message.split("\n")[0]}`);
		process.exit(1);
	}
}
for (const [what, ids] of Object.entries(changed)) if (ids.length) console.log(`Plugins ${what}: ${ids.join(", ")}`);

const missing = Object.keys(pins).flatMap((id) => {
	const manifest = join(packagesDir, `plugin-${id}`, "package.json");
	if (!existsSync(manifest)) return [];
	return Object.entries(JSON.parse(readFileSync(manifest, "utf8")).dependencies ?? {})
		.filter(([name]) => !name.startsWith("@mailorb/") && !name.startsWith("@mailstorm/") && !existsSync(join(root, "node_modules", name)))
		.map(([name, range]) => `${name}@${range}`);
});
if (missing.length) {
	console.log(`Installing what the downloaded plugins need: ${missing.join(", ")}`);
	execFileSync(process.platform === "win32" ? "npm.cmd" : "npm", ["install", "--no-save", "--ignore-scripts", "--no-audit", "--no-fund", ...new Set(missing)], { cwd: root, stdio: "inherit" });
}
linkPlugins(root);
