import { readRawBody, RequestBodyTooLargeError, type ConnectorRouteInput, type MailConnector, type MailHost } from "@mailorb/plugin-sdk/mail";
import { checkResendKey, resendClient, ResendRestrictedKeyError } from "./api";
import { getResendDomainView, setupResendDomain, verifyResendDomainView } from "./domain";
import { MAX_EVENT_BYTES, processResendEvent } from "./events";
import { removeResendFeed, setupResendFeed } from "./feed";
import { handleResendInbound } from "./inbound";
import {
	bindDomainToResendAccount,
	deleteResendAccountOrBinding,
	getResendKeyStatus,
	saveResendAccount,
} from "./key";

const noStore = { "Cache-Control": "no-store" };

async function keyStatus(host: MailHost, domain?: ConnectorRouteInput["domain"]) {
	return getResendKeyStatus(host, domain);
}

async function saveKey(host: MailHost, { request, domain }: ConnectorRouteInput) {
	const body = (await request!.json().catch(() => null)) as {
		apiKey?: unknown;
		accountId?: unknown;
		label?: unknown;
	} | null;

	// Switch an existing saved key for this domain without touching other domains.
	const accountId = typeof body?.accountId === "string" ? body.accountId.trim() : "";
	if (accountId && domain) {
		try {
			await bindDomainToResendAccount(host, domain, accountId);
		} catch (error) {
			return Response.json({ error: error instanceof Error ? error.message : "Resend key not found" }, { status: 400 });
		}
		await host.states.clear(domain.id);
		return Response.json(await keyStatus(host, domain), { headers: noStore });
	}

	const apiKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";
	if (!apiKey || apiKey.length > 500) return Response.json({ error: "Enter a Resend API key" }, { status: 400 });
	if (!domain && (await getResendKeyStatus(host)).source === "environment") {
		return Response.json({ error: "The default Resend API key is set by RESEND_API_KEY" }, { status: 409 });
	}
	const check = await checkResendKey(resendClient(host.env, apiKey)).catch(() => null);
	if (!check) return Response.json({ error: "Could not reach Resend to check the key" }, { status: 502 });
	if (!check.valid) return Response.json({ error: "Resend rejected this API key" }, { status: 400 });

	const label = typeof body?.label === "string" ? body.label.trim().slice(0, 80) : undefined;
	await saveResendAccount(host, { apiKey, label, domain });
	await host.states.clear(domain?.id);
	return Response.json({ ...(await keyStatus(host, domain)), canManageDomains: check.canManageDomains }, { headers: noStore });
}

async function deleteKey(host: MailHost, { request, domain }: ConnectorRouteInput) {
	const accountIdParam = request ? new URL(request.url).searchParams.get("accountId") : null;
	const body = request ? ((await request.json().catch(() => null)) as { accountId?: unknown } | null) : null;
	const accountId = accountIdParam || (typeof body?.accountId === "string" ? body.accountId.trim() : null);
	await deleteResendAccountOrBinding(host, { accountId, domain });
	await host.states.clear(accountId ? undefined : domain?.id);
	return Response.json(await keyStatus(host, domain), { headers: noStore });
}

async function viewDomain(host: MailHost, { domain }: ConnectorRouteInput) {
	if (domain!.sendingProvider !== "resend") return Response.json({ error: "Resend is not selected for this domain" }, { status: 400 });
	const key = await getResendKeyStatus(host, domain);
	if (!key.configured) return Response.json({ keyConfigured: false, ...key, resend: null }, { headers: noStore });
	try {
		return Response.json({
			keyConfigured: true,
			...key,
			resend: await host.states.read(domain!, "resend-sending-view", () => getResendDomainView(host, domain!)),
		}, { headers: noStore });
	} catch (error) {
		// A send-only key is valid; it just cannot look at domains.
		if (error instanceof ResendRestrictedKeyError) {
			return Response.json({ keyConfigured: true, ...key, canManageDomains: false, resend: null }, { headers: noStore });
		}
		return Response.json({ error: error instanceof Error ? error.message : "Could not reach Resend" }, { status: 502 });
	}
}

async function changeDomain(host: MailHost, { request, domain, userEmail }: ConnectorRouteInput) {
	const body = (await request!.json().catch(() => ({}))) as { action?: string };
	if (body.action !== "setup" && body.action !== "verify" && body.action !== "test") return Response.json({ error: "Unknown action" }, { status: 400 });
	try {
		if (body.action === "test") {
			const sent = await host.sendSystemEmail({
				to: userEmail!,
				subject: "Mailstorm test email",
				text: `This message confirms ${domain!.hostname} can send mail through Resend.`,
				hostname: domain!.hostname,
			});
			if (!sent) return Response.json({ error: `Create a mailbox on ${domain!.hostname} to send the test from.` }, { status: 400 });
			return Response.json({ ok: true, to: userEmail });
		}
		const resend = body.action === "setup" ? await setupResendDomain(host, domain!) : await verifyResendDomainView(host, domain!);
		await host.states.clear(domain!.id);
		await host.states.save(domain!, "resend-sending-view", resend);
		return Response.json({ resend }, { headers: noStore });
	} catch (error) {
		await host.states.clear(domain!.id);
		return Response.json({ error: error instanceof Error ? error.message : "Resend request failed" }, { status: 502 });
	}
}

/** Bounce and complaint events; public, authenticated by the Svix signature of any saved account's events webhook. */
async function events(host: MailHost, { request }: ConnectorRouteInput) {
	let body: string;
	try {
		// Capped while reading: a chunked body declares no length.
		body = new TextDecoder().decode(await readRawBody(request!, MAX_EVENT_BYTES));
	} catch (error) {
		if (error instanceof RequestBodyTooLargeError) return Response.json({ error: "Body too large" }, { status: 413 });
		throw error;
	}
	const result = await processResendEvent(host, {
		body,
		headers: {
			id: request!.headers.get("svix-id"),
			timestamp: request!.headers.get("svix-timestamp"),
			signature: request!.headers.get("svix-signature"),
		},
	});
	return Response.json(result.body, { status: result.status });
}

export const resendRoutes: MailConnector["routes"] = {
	"key.get": async (host, { domain }) => Response.json(await keyStatus(host, domain), { headers: noStore }),
	"key.put": saveKey,
	"key.delete": deleteKey,
	"domain.get": viewDomain,
	"domain.post": changeDomain,
	inbound: (host, { request }) => handleResendInbound(host, request!),
	events,
	"feed.setup": async (host, { origin }) => {
		await setupResendFeed(host, origin!);
		return Response.json({ enabled: true });
	},
	"feed.delete": async (host) => {
		await removeResendFeed(host);
		return Response.json({ enabled: false });
	},
};
