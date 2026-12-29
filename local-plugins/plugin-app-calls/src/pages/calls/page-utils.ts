export type Meeting = { id: string; joinUrl: string; startsAt: number; endsAt: number; instant: boolean; video: boolean };

export type CallorbEntry = {
	id: string;
	name: string;
	deviceId: string;
	ip: string | null;
	platform: string | null;
	createdAt: number;
	lastSeenAt: number;
};

const DEVICE_ID_STORAGE_KEY = "callorb:device-id";

export function getOrCreateCallorbDeviceId(): string {
	if (typeof window === "undefined") return "server";
	try {
		const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
		if (existing && existing.length >= 8) return existing;
		const generated = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
			? crypto.randomUUID()
			: `dev_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
		window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, generated);
		return generated;
	} catch {
		return `dev_${Date.now()}`;
	}
}

function browserDeviceMetadata() {
	if (typeof window === "undefined") return {};
	let timezone: string | undefined;
	try {
		timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	} catch {
		timezone = undefined;
	}
	return {
		deviceId: getOrCreateCallorbDeviceId(),
		platform: typeof navigator !== "undefined" ? (navigator.platform || "web") : "web",
		language: typeof navigator !== "undefined" ? navigator.language : undefined,
		timezone,
		screen: typeof window.screen !== "undefined" ? `${window.screen.width}x${window.screen.height}` : undefined,
	};
}

async function failure(response: Response): Promise<never> {
	const body = (await response.json().catch(() => ({}))) as { error?: unknown };
	throw new Error(typeof body.error === "string" ? body.error : `HTTP ${response.status}`);
}

export async function fetchCallorbEntry(): Promise<{ entered: boolean; entry: CallorbEntry | null }> {
	const response = await fetch("/api/plugins/app-calls/entry", { cache: "no-store" });
	if (!response.ok) return { entered: false, entry: null };
	return (await response.json()) as { entered: boolean; entry: CallorbEntry | null };
}

export async function submitCallorbEntry(name: string): Promise<CallorbEntry> {
	const response = await fetch("/api/plugins/app-calls/entry", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ name: name.trim(), ...browserDeviceMetadata() }),
	});
	if (!response.ok) return failure(response);
	return ((await response.json()) as { entry: CallorbEntry }).entry;
}

export async function clearCallorbEntry(): Promise<void> {
	await fetch("/api/plugins/app-calls/entry", { method: "DELETE" });
}

export async function fetchMeetings(): Promise<Meeting[]> {
	const response = await fetch("/api/calls/meetings", { cache: "no-store" });
	if (!response.ok) return failure(response);
	return ((await response.json()) as { meetings: Meeting[] }).meetings;
}

/** Starts a call now, with video or voice only; the answer is the address to open. */
export async function startCall(video: boolean): Promise<{ joinUrl: string }> {
	const response = await fetch("/api/calls/meetings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ video }) });
	if (!response.ok) return failure(response);
	return (await response.json()) as { joinUrl: string };
}

/** Deletes one of your rooms: everyone inside leaves and the link stops working. */
export async function deleteCall(id: string): Promise<void> {
	const response = await fetch(`/api/calls/meetings?id=${encodeURIComponent(id)}`, { method: "DELETE" });
	if (!response.ok) return failure(response);
}
