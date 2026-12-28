import { getEmailAddress, getEmailAddressList, readRawBody, RequestBodyTooLargeError, type MailHost } from "@mailorb/plugin-sdk/mail";
import { getReceivedEmail, resendClient } from "./api";
import { listResendAccounts } from "./key";
import { verifySvixSignature } from "./svix";

type ReceivedEvent = { type?: string; data?: { email_id?: string; id?: string } };

/**
 * Resend's `email.received` webhook. Supports multiple Resend accounts by verifying the Svix signature
 * against every saved account's webhook secret, then fetching the raw MIME with the matching account's key.
 */
export async function handleResendInbound(host: MailHost, request: Request): Promise<Response> {
	const accounts = await listResendAccounts(host);
	const legacySecret = (await host.settings.get("resendWebhookSecret")).resendWebhookSecret;
	const candidates: { apiKey: string; secret: string }[] = [];
	const seen = new Set<string>();

	for (const account of accounts) {
		if (account.webhookSecret && !seen.has(`${account.apiKey}:${account.webhookSecret}`)) {
			seen.add(`${account.apiKey}:${account.webhookSecret}`);
			candidates.push({ apiKey: account.apiKey, secret: account.webhookSecret });
		}
	}
	if (legacySecret && accounts[0]) {
		const fallback = accounts.find((account) => account.isDefault) ?? accounts[0];
		if (!seen.has(`${fallback.apiKey}:${legacySecret}`)) {
			candidates.push({ apiKey: fallback.apiKey, secret: legacySecret });
		}
	}

	if (candidates.length === 0) return Response.json({ error: "Resend receiving is not set up" }, { status: 503 });

	let body: string;
	try {
		body = new TextDecoder().decode(await readRawBody(request, 256 * 1024));
	} catch (error) {
		if (error instanceof RequestBodyTooLargeError) return Response.json({ error: "Request body is too large" }, { status: 413 });
		throw error;
	}

	const headers = {
		id: request.headers.get("svix-id"),
		timestamp: request.headers.get("svix-timestamp"),
		signature: request.headers.get("svix-signature"),
	};

	let matched: { apiKey: string; secret: string } | null = null;
	for (const candidate of candidates) {
		if (await verifySvixSignature(candidate.secret, headers, body)) {
			matched = candidate;
			break;
		}
	}
	if (!matched) return Response.json({ error: "Invalid signature" }, { status: 401 });

	let event: ReceivedEvent;
	try { event = JSON.parse(body) as ReceivedEvent; } catch { return Response.json({ error: "Invalid body" }, { status: 400 }); }
	if (event.type !== "email.received") return Response.json({ ignored: true });
	const emailId = event.data?.email_id ?? event.data?.id;
	if (!emailId) return Response.json({ error: "Missing email id" }, { status: 400 });

	const client = resendClient(host.env, matched.apiKey);
	const email = await getReceivedEmail(client, emailId);
	const download = email.raw?.download_url;
	if (!download) return Response.json({ error: "Resend did not provide the raw message" }, { status: 502 });
	const rawResponse = await fetch(download);
	if (!rawResponse.ok) return Response.json({ error: "Could not download the raw message" }, { status: 502 });

	const recipients = [...(email.to ?? []), ...(email.cc ?? []), ...(email.bcc ?? [])].flatMap((value) => getEmailAddressList(value));
	const result = await host.intake({ from: getEmailAddress(email.from), recipients, raw: await rawResponse.arrayBuffer() });
	return Response.json(result);
}
