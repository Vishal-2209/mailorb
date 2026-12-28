import { defineVideoProvider } from "@mailorb/plugin-sdk/video";
import { joinUrlFor, originOf, signingSecret, signJoin, WEBRTC_ENV } from "./config";

/**
 * Built-in free peer-to-peer WebRTC provider: generates signed room links immediately
 * using APP_URL and Mailorb's serverless signaling endpoints. Zero cards or API keys needed.
 */
export default defineVideoProvider({
	provider: "webrtc",
	pluginId: "calls-webrtc",
	name: "Orb WebRTC (Built-in Free)",
	env: WEBRTC_ENV,
	validate: (host) => {
		if (!originOf(host.env.APP_URL)) {
			throw new Error("APP_URL must be an https:// (or localhost http://) origin so browsers permit camera and microphone access.");
		}
	},
	ensureRoom: async (host, request) => {
		const origin = originOf(host.env.APP_URL) ?? "https://mail.va7.dev";
		const meetingId = crypto.randomUUID();
		const mode = request.video ? "video" : "audio";
		const tenantSlug = host.env.MAILSTORM_TENANT_SLUG ?? null;
		const signature = await signJoin(signingSecret(host.env), meetingId, mode);
		return {
			providerRoomId: meetingId,
			joinUrl: joinUrlFor(origin, meetingId, mode, signature, tenantSlug),
		};
	},
});
