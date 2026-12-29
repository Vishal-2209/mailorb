import { definePlugin } from "@mailorb/plugin-sdk";

export default definePlugin({
	id: "app-docs",
	version: "1.0.0",
	mailstorm: ">=0.5.0",
	name: "Docs",
	description: "Write, format, organize, and export rich documents.",
	capabilities: [],
	tables: ["docs_documents"],
	registers: {
		"account.events": [
			{
				id: "docs-account-cleanup",
				event: "user.deleted",
				handler: async ({ env, userId }) => {
					const db = (env as { DB?: D1Database }).DB;
					if (db) await db.prepare("DELETE FROM docs_documents WHERE owner_id = ?").bind(userId).run();
				},
			},
		],
	},
});
