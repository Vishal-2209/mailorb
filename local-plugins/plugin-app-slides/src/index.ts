import { definePlugin } from "@mailorb/plugin-sdk";

export default definePlugin({
	id: "app-slides",
	version: "1.0.0",
	mailstorm: ">=0.5.0",
	name: "Slides",
	description: "Design presentations with slide layouts, speaker notes, and full-screen present mode.",
	capabilities: [],
	tables: ["slides_decks"],
	registers: {
		"account.events": [
			{
				id: "slides-account-cleanup",
				event: "user.deleted",
				handler: async ({ env, userId }) => {
					const db = (env as { DB?: D1Database }).DB;
					if (db) await db.prepare("DELETE FROM slides_decks WHERE owner_id = ?").bind(userId).run();
				},
			},
		],
	},
});
