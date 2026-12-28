import { definePlugin } from "@mailorb/plugin-sdk";
import { originOf, WEBRTC_ENV } from "./config";
import { routes } from "./routes";

export default definePlugin({
	id: "calls-webrtc",
	version: "1.0.0",
	mailstorm: ">=0.5.0",
	name: "Orb WebRTC (Built-in Free)",
	capabilities: ["storage", "settings", "env"],
	settingsSchema: {
		turnUrls: { type: "string", label: "Optional TURN server URLs" },
		turnUsername: { type: "string", label: "Optional TURN username" },
		turnCredential: { type: "secret", label: "Optional TURN credential" },
	},
	env: WEBRTC_ENV,
	routes,
	registers: {
		"setup.checks": [
			{
				id: "webrtc",
				title: "Orb WebRTC (Built-in Free)",
				run: (ctx) => {
					const origin = originOf(ctx.env?.APP_URL);
					if (!origin) {
						return {
							status: "missing",
							message: "APP_URL must be https:// (or http://localhost in dev).",
							fix: "Set APP_URL in your deployment environment variables.",
						};
					}
					return {
						status: "ok",
						message: `Ready on ${origin} (zero external keys or billing required).`,
					};
				},
			},
		],
	},
});
