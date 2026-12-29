import { isPublicHttps, isResendInboundMx, type ConnectorDomain, type MailHost, type ReceivingStep, type ResendReceivingView } from "@mailorb/plugin-sdk/mail";
import {
	createResendDomain, createResendWebhook, deleteResendDomain, deleteResendWebhook, findResendDomain, getResendDomain,
	listResendWebhooks, ResendRestrictedKeyError, resendClient, updateResendCapabilities, verifyResendDomain, type ResendClient,
} from "./api";
import type { ResendDomainRecord } from "./api-types";
import { resolveResendAccount, updateResendAccountWebhooks, type ResendAccount } from "./key";

export const resendWebhookUrl = (origin: string) => `${origin.replace(/\/$/, "")}/api/inbound/resend`;

export async function getResendWebhookSecret(host: MailHost, domain?: ConnectorDomain): Promise<string | null> {
	if (domain) {
		const account = await resolveResendAccount(host, domain);
		if (account?.webhookSecret) return account.webhookSecret;
	}
	return (await host.settings.get("resendWebhookSecret")).resendWebhookSecret;
}

function inboundMx(records: ResendDomainRecord[] | undefined) {
	return (records ?? []).find((record) => record.type === "MX" && (record.record === "Receiving" || isResendInboundMx(record.value))) ?? null;
}

/** One webhook per Resend account serves all domains on that account; keep its signing secret per account. */
async function ensureWebhook(host: MailHost, account: ResendAccount, client: ResendClient, origin: string): Promise<void> {
	const endpoint = resendWebhookUrl(origin);
	const existing = (await listResendWebhooks(client)).find((webhook) => webhook.endpoint === endpoint);
	if (existing && account.webhookSecret) return;
	// Resend only shows the secret at creation, so a hook we have no secret for is useless: replace it.
	if (existing) await deleteResendWebhook(client, existing.id);
	const created = await createResendWebhook(client, endpoint);
	await updateResendAccountWebhooks(host, account.id, { webhookId: created.id, webhookSecret: created.signing_secret });
}

/**
 * Receiving through Resend: enable the receiving capability on the domain, point
 * its MX at Resend, register the `email.received` webhook for this domain's Resend account, and ask Resend to verify.
 */
export async function setupResendReceiving(
	host: MailHost,
	domain: ConnectorDomain,
	origin: string,
	options: { replaceMx: boolean },
): Promise<void> {
	if (!isPublicHttps(origin)) {
		throw new Error("Resend delivers mail by calling this app over public HTTPS. Set APP_URL to your public address (localhost will not work).");
	}
	const account = await resolveResendAccount(host, domain);
	if (!account) throw new Error("Resend is selected but no API key is configured");
	const client = resendClient(host.env, account.apiKey);
	let resend = await findResendDomain(client, domain.hostname);
	if (!resend) {
		const created = await createResendDomain(client, domain.hostname, { sending: domain.sendingProvider === "resend", receiving: true });
		resend = await getResendDomain(client, created.id);
	} else if (resend.capabilities?.receiving !== "enabled") {
		await updateResendCapabilities(client, resend.id, { receiving: true });
		resend = await getResendDomain(client, resend.id);
	}
	const mx = inboundMx(resend.records);
	if (!mx) throw new Error("Resend did not return a receiving MX record for this domain.");
	await host.dns.publishMx(domain, mx.value, { replace: options.replaceMx, priority: mx.priority });
	await ensureWebhook(host, account, client, origin);
	await verifyResendDomain(client, resend.id).catch(() => undefined);
}

export async function getResendReceivingView(host: MailHost, domain: ConnectorDomain, origin: string): Promise<ResendReceivingView> {
	const base = { dnsManaged: host.dns.isManaged(domain) };
	const account = await resolveResendAccount(host, domain);
	const steps: ReceivingStep[] = [{ key: "key", label: "Resend API key", ok: !!account, detail: account ? undefined : "Add a key under Sending or here" }];
	if (!account) return { ...base, steps, ready: false, mx: null, restrictedKey: false };
	const client = resendClient(host.env, account.apiKey);
	try {
		const resend = await findResendDomain(client, domain.hostname);
		const enabled = resend?.capabilities?.receiving === "enabled";
		steps.push({ key: "domain", label: "Receiving enabled", ok: enabled, detail: !resend ? "Domain is not in Resend yet" : undefined });
		const mx = inboundMx(resend?.records);
		// A record Resend itself verified needs no second opinion. When Resend
		// names no inbound MX, any published Resend inbound target proves the record.
		const mxOk = mx?.status === "verified"
			? true
			: mx
				? await host.dns.hasMx(domain, mx.value)
				: await host.dns.hasMxMatching(domain, isResendInboundMx);
		steps.push({ key: "mx", label: "MX record points to Resend", ok: mxOk === true, detail: mxOk === null ? "Could not check DNS from here" : mx?.value ?? undefined });
		steps.push({ key: "verified", label: "Domain verified", ok: resend?.status === "verified", detail: resend ? resend.status.replace(/_/g, " ") : undefined });
		const hooks = await listResendWebhooks(client);
		const hookOk = hooks.some((webhook) => webhook.endpoint === resendWebhookUrl(origin)) && !!account.webhookSecret;
		steps.push({ key: "webhook", label: "Webhook delivering mail to Mailstorm", ok: hookOk });
		return { ...base, steps, ready: steps.every((step) => step.ok), mx: mx?.value ?? null, restrictedKey: false };
	} catch (error) {
		if (error instanceof ResendRestrictedKeyError) return { ...base, steps, ready: false, mx: null, restrictedKey: true };
		throw error;
	}
}

export async function hasResendReceivingConfig(host: MailHost, domain: ConnectorDomain): Promise<boolean | null> {
	const account = await resolveResendAccount(host, domain);
	if (!account) return null;
	try { return (await findResendDomain(resendClient(host.env, account.apiKey), domain.hostname))?.capabilities?.receiving === "enabled"; }
	catch { return null; }
}

/** Switches receiving off for the domain and removes the MX. The account's webhook stays for other domains. */
export async function removeResendReceiving(host: MailHost, domain: ConnectorDomain): Promise<void> {
	const account = await resolveResendAccount(host, domain);
	await host.dns.removeMx(domain, isResendInboundMx);
	if (!account) return;
	const client = resendClient(host.env, account.apiKey);
	const resend = await findResendDomain(client, domain.hostname);
	if (!resend) return;
	if (domain.sendingProvider === "resend") await updateResendCapabilities(client, resend.id, { receiving: false });
	else await deleteResendDomain(client, resend.id);
}
