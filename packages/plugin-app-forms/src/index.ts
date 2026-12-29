import { definePlugin } from "@mailorb/plugin-sdk";

export default definePlugin({
	id: "app-forms",
	version: "1.0.0",
	mailstorm: ">=0.5.0",
	name: "Forms",
	description: "Build surveys, intake forms, and polls with public sharing.",
	capabilities: [],
	tables: ["forms_definitions", "forms_responses"],
	registers: {
		"account.events": [
			{
				id: "forms-account-cleanup",
				event: "user.deleted",
				handler: async ({ env, userId }) => {
					const db = (env as { DB?: D1Database }).DB;
					if (!db) return;
					await db.prepare("DELETE FROM forms_responses WHERE form_id IN (SELECT id FROM forms_definitions WHERE owner_id = ?)").bind(userId).run();
					await db.prepare("DELETE FROM forms_definitions WHERE owner_id = ?").bind(userId).run();
				},
			},
		],
	},
});
