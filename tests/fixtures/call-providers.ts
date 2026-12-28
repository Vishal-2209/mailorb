// Stands in for src/plugins/generated-video.ts in tests: a mock Jitsi provider and one that can be made to fail.
import type { VideoProvider } from "@mailorb/plugin-sdk/video";

export const control = { fail: false, created: 0, cancelled: [] as string[] };

const jitsi: VideoProvider = {
	provider: "jitsi",
	name: "Jitsi Meet",
	env: [],
	ensureRoom: async (_host, request) => ({
		providerRoomId: `jitsi-${request.requestId}`,
		joinUrl: `https://meet.jit.si/mailstorm-${request.requestId.replace(/[^a-z0-9]/gi, "").toLowerCase().padEnd(20, "0").slice(0, 20)}`,
	}),
	cancelRoom: async () => {},
};

const flaky: VideoProvider = {
	provider: "flaky",
	name: "Flaky",
	env: [],
	ensureRoom: async (_host, request) => {
		if (control.fail) throw new Error("The provider is down");
		control.created += 1;
		return { providerRoomId: `room-${request.requestId}`, joinUrl: `https://video.test/${request.requestId}` };
	},
	cancelRoom: async (_host, room) => {
		control.cancelled.push(room.providerRoomId);
	},
};

export const videoProviders: VideoProvider[] = [jitsi, flaky];
(globalThis as { __videoControl?: typeof control }).__videoControl = control;
