export type MobileDevice = {
	id: string;
	name: string;
	createdAt: string;
	lastUsedAt: string | null;
	pushEnabled: boolean;
};

export type DevicePairingSession = {
	code: string;
	token: string;
	qrPayload: string;
	serverUrl: string;
	expiresAt: string;
	expiresInSeconds: number;
	workspace?: { id: string; slug: string; name: string };
};
