import { isPublicHttps, type MailHost } from "@mailorb/plugin-sdk/mail";
import { createResendWebhook, deleteResendWebhook, listResendWebhooks, resendClient } from "./api";
import { listResendAccounts, updateResendAccountWebhooks } from "./key";

export const resendEventsUrl = (origin: string) => `${origin.replace(/\/$/, "")}/api/provider-events/resend`;
const EVENTS = ["email.bounced", "email.complained"];

/**
 * Registers the `email.bounced` / `email.complained` webhook on every configured Resend account.
 */
export async function setupResendFeed(host: MailHost, origin: string): Promise<void> {
	if (!isPublicHttps(origin)) {
		throw new Error("Resend delivers events by calling this app over public HTTPS. Set APP_URL to your public address (localhost will not work).");
	}
	const accounts = await listResendAccounts(host);
	if (accounts.length === 0) throw new Error("Resend is selected but no API key is configured");
	const endpoint = resendEventsUrl(origin);

	for (const account of accounts) {
		const client = resendClient(host.env, account.apiKey);
		const existing = (await listResendWebhooks(client)).find((webhook) => webhook.endpoint === endpoint);
		if (existing && account.eventsWebhookSecret) continue;
		if (existing) await deleteResendWebhook(client, existing.id);
		const created = await createResendWebhook(client, endpoint, EVENTS);
		await updateResendAccountWebhooks(host, account.id, {
			eventsWebhookId: created.id,
			eventsWebhookSecret: created.signing_secret,
		});
	}
}

export async function removeResendFeed(host: MailHost): Promise<void> {
	const accounts = await listResendAccounts(host);
	for (const account of accounts) {
		if (account.eventsWebhookId) {
			await deleteResendWebhook(resendClient(host.env, account.apiKey), account.eventsWebhookId).catch(() => undefined);
		}
		await updateResendAccountWebhooks(host, account.id, {
			eventsWebhookId: null,
			eventsWebhookSecret: null,
		});
	}
	await host.settings.set({ resendEventsWebhookId: null, resendEventsWebhookSecret: null });
}
