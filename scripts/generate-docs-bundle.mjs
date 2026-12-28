import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const skipped = new Set(["README.md"]);

const pages = ["docs/", "docs/usage/"].flatMap((directory) => {
	const dirUrl = new URL(directory, root);
	if (!existsSync(dirUrl)) return [];
	return readdirSync(dirUrl)
		.filter((name) => name.endsWith(".md") && !skipped.has(name))
		.sort()
		.map((name) => {
			const content = readFileSync(new URL(`${directory}${name}`, root), "utf8").trim();
			return { page: `${directory.slice("docs/".length)}${name.slice(0, -3)}`, title: /^# (.+)$/m.exec(content)?.[1] ?? name, content };
		});
});

writeFileSync(new URL("src/lib/agent/docs-bundle.json", root), `${JSON.stringify({ pages })}\n`);
