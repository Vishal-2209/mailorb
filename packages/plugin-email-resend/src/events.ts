import { mapResendEvent, type MailHost } from "@mailorb/plugin-sdk/mail";
import { listResendAccounts } from "./key";
import { verifySvixSignature } from "./svix";

/** Bounce and complaint events are a few KB; anything bigger is not from Resend. */
export const MAX_EVENT_BYTES = 256 * 1024;

export type ResendEventRequest = { body: string; headers: { id: string | null; timestamp: string | null; signature: string | null } };
export type EventResult = { status: number; body: Record<string, unknown> };

const bytes = (text: string) => new TextEncoder().encode(text).byteLength;
const markerKey = (id: string) => `provider-events/resend/${id.replace(/[^A-Za-z0-9_-]/g, "")}`;

export async function getResendEventsSecrets(host: MailHost): Promise<string[]> {
	try {
		const secrets = new Set<string>();
		for (const account of await listResendAccounts(host)) {
			if (account.eventsWebhookSecret) secrets.add(account.eventsWebhookSecret);
		}
		const legacy = (await host.settings.get("resendEventsWebhookSecret")).resendEventsWebhookSecret;
		if (legacy) secrets.add(legacy);
		return [...secrets];
	} catch {
		return [];
	}
}

export async function getResendEventsSecret(host: MailHost): Promise<string | null> {
	return (await getResendEventsSecrets(host))[0] ?? null;
}

/**
 * Resend `email.bounced` / `email.complained`, signed with any saved account's events webhook secret.
 */
export async function processResendEvent(host: MailHost, request: ResendEventRequest): Promise<EventResult> {
	const secrets = await getResendEventsSecrets(host);
	if (secrets.length === 0) return { status: 503, body: { error: "Resend bounce events are not set up" } };
	if (bytes(request.body) > MAX_EVENT_BYTES) return { status: 413, body: { error: "Body too large" } };

	let verified = false;
	for (const secret of secrets) {
		if (await verifySvixSignature(secret, request.headers, request.body)) {
			verified = true;
			break;
		}
	}
	if (!verified) return { status: 401, body: { error: "Invalid signature" } };

	if (await host.suppressions.mode() === "off") return { status: 200, body: { recorded: 0 } };

	const seen = request.headers.id ? markerKey(request.headers.id) : null;
	if (seen && await host.bucket.head(seen)) return { status: 200, body: { ignored: "Already processed" } };

	let event: unknown;
	try { event = JSON.parse(request.body); } catch { return { status: 400, body: { error: "Invalid body" } }; }
	const mapped = mapResendEvent(event);
	const recorded = mapped ? await host.suppressions.record({ sender: mapped.sender, source: "resend", entries: mapped.entries }) : 0;
	if (seen) await host.bucket.put(seen, new Uint8Array(0));
	return { status: 200, body: { recorded } };
}
