import type { ConnectorDomain, MailHost } from "@mailorb/plugin-sdk/mail";
import { findResendDomain, resendClient, type ResendClient } from "./api";

export type ResendAccount = {
	id: string;
	label: string;
	apiKey: string;
	keyHint: string;
	source: "environment" | "settings";
	webhookId: string | null;
	webhookSecret: string | null;
	eventsWebhookId: string | null;
	eventsWebhookSecret: string | null;
	isDefault: boolean;
	createdAt: number;
};

export type ResendAccountSummary = {
	id: string;
	label: string;
	keyHint: string;
	source: "environment" | "settings";
	isDefault: boolean;
};

type DomainKeyBinding = {
	domainId: string;
	hostname: string;
	accountId: string;
};

const ACCOUNTS = "accounts";
const DOMAIN_KEYS = "domain-keys";

export function maskResendKey(apiKey: string): string {
	const trimmed = apiKey.trim();
	if (trimmed.length <= 12) return "••••••••";
	return `${trimmed.slice(0, 7)}…${trimmed.slice(-4)}`;
}

function toSummary(account: ResendAccount): ResendAccountSummary {
	return {
		id: account.id,
		label: account.label,
		keyHint: account.keyHint,
		source: account.source,
		isDefault: account.isDefault,
	};
}

async function listStoredAccounts(host: MailHost): Promise<ResendAccount[]> {
	if (!host.storage) return [];
	const rows = await host.storage.list<ResendAccount>(ACCOUNTS);
	return rows.map((row) => row.data);
}

async function listDomainBindings(host: MailHost): Promise<DomainKeyBinding[]> {
	if (!host.storage) return [];
	const rows = await host.storage.list<DomainKeyBinding>(DOMAIN_KEYS);
	return rows.map((row) => row.data);
}

/**
 * Lists all configured Resend accounts (`RESEND_API_KEY` env if set, plus all keys saved in `plugin_records`).
 * Automatically imports the legacy `app_settings.resendApiKey` into `plugin_records` on first read so existing
 * domains and webhooks continue working seamlessly.
 */
export async function listResendAccounts(host: MailHost): Promise<ResendAccount[]> {
	const stored = await listStoredAccounts(host);
	const settings = await host.settings.get(
		"resendApiKey",
		"resendWebhookId",
		"resendWebhookSecret",
		"resendEventsWebhookId",
		"resendEventsWebhookSecret",
	);
	const legacyKey = settings.resendApiKey?.trim() || null;

	if (legacyKey && !stored.some((account) => account.apiKey === legacyKey)) {
		const migrated: ResendAccount = {
			id: "default",
			label: `Resend (${maskResendKey(legacyKey)})`,
			apiKey: legacyKey,
			keyHint: maskResendKey(legacyKey),
			source: "settings",
			webhookId: settings.resendWebhookId ?? null,
			webhookSecret: settings.resendWebhookSecret ?? null,
			eventsWebhookId: settings.resendEventsWebhookId ?? null,
			eventsWebhookSecret: settings.resendEventsWebhookSecret ?? null,
			isDefault: stored.every((account) => !account.isDefault),
			createdAt: Date.now(),
		};
		if (host.storage) {
			await host.storage.put(ACCOUNTS, migrated.id, migrated, { sort: migrated.createdAt });
		}
		stored.push(migrated);
	}

	const fromEnv = host.env.RESEND_API_KEY?.trim() || null;
	if (fromEnv) {
		const envAccount: ResendAccount = {
			id: "env",
			label: `RESEND_API_KEY (${maskResendKey(fromEnv)})`,
			apiKey: fromEnv,
			keyHint: maskResendKey(fromEnv),
			source: "environment",
			webhookId: settings.resendWebhookId ?? null,
			webhookSecret: settings.resendWebhookSecret ?? null,
			eventsWebhookId: settings.resendEventsWebhookId ?? null,
			eventsWebhookSecret: settings.resendEventsWebhookSecret ?? null,
			isDefault: stored.length === 0,
			createdAt: 0,
		};
		return [envAccount, ...stored];
	}

	return stored;
}

async function getBinding(host: MailHost, domainOrHostname: ConnectorDomain | string): Promise<DomainKeyBinding | null> {
	if (!host.storage) return null;
	if (typeof domainOrHostname !== "string") {
		const byId = await host.storage.get<DomainKeyBinding>(DOMAIN_KEYS, domainOrHostname.id);
		if (byId) return byId.data;
	}
	const hostname = (typeof domainOrHostname === "string" ? domainOrHostname : domainOrHostname.hostname).toLowerCase();
	const all = await listDomainBindings(host);
	return all.find((binding) => binding.hostname.toLowerCase() === hostname) ?? null;
}

export async function bindDomainToResendAccount(host: MailHost, domain: ConnectorDomain, accountId: string): Promise<void> {
	if (!host.storage) return;
	const accounts = await listResendAccounts(host);
	if (!accounts.some((account) => account.id === accountId)) {
		throw new Error("Selected Resend API key was not found");
	}
	const binding: DomainKeyBinding = {
		domainId: domain.id,
		hostname: domain.hostname.toLowerCase(),
		accountId,
	};
	await host.storage.put(DOMAIN_KEYS, domain.id, binding, { key: accountId, sort: Date.now() });
}

export async function resolveResendAccount(host: MailHost, domainOrHostname?: ConnectorDomain | string): Promise<ResendAccount | null> {
	const accounts = await listResendAccounts(host);
	if (accounts.length === 0) return null;

	if (domainOrHostname) {
		const binding = await getBinding(host, domainOrHostname);
		if (binding) {
			const bound = accounts.find((account) => account.id === binding.accountId);
			if (bound) return bound;
		}
		// Auto-discover if multiple accounts exist and the domain hasn't been bound yet.
		if (accounts.length > 1 && typeof domainOrHostname !== "string") {
			const hostname = domainOrHostname.hostname.toLowerCase();
			for (const account of accounts) {
				try {
					const found = await findResendDomain(resendClient(host.env, account.apiKey), hostname);
					if (found) {
						await bindDomainToResendAccount(host, domainOrHostname, account.id).catch(() => undefined);
						return account;
					}
				} catch {
					// Restricted or unreachable key; try the next account.
				}
			}
		}
	}

	return accounts.find((account) => account.isDefault) ?? accounts[0] ?? null;
}

export async function getResendKeyStatus(
	host: MailHost,
	domainOrHostname?: ConnectorDomain | string,
): Promise<{
	configured: boolean;
	source: "settings" | "environment" | null;
	selectedAccountId: string | null;
	accounts: ResendAccountSummary[];
}> {
	const accounts = await listResendAccounts(host);
	const resolved = await resolveResendAccount(host, domainOrHostname);
	return {
		configured: !!resolved,
		source: resolved?.source ?? null,
		selectedAccountId: resolved?.id ?? null,
		accounts: accounts.map(toSummary),
	};
}

export async function getResendClient(host: MailHost, domainOrHostname?: ConnectorDomain | string): Promise<ResendClient> {
	const account = await resolveResendAccount(host, domainOrHostname);
	if (!account) throw new Error("Resend is selected but no API key is configured");
	return resendClient(host.env, account.apiKey);
}

export async function saveResendAccount(
	host: MailHost,
	input: { apiKey: string; label?: string; domain?: ConnectorDomain },
): Promise<ResendAccount> {
	const apiKey = input.apiKey.trim();
	const accounts = await listStoredAccounts(host);
	let target = accounts.find((account) => account.apiKey === apiKey);
	const cleanLabel = input.label?.trim();

	if (target) {
		if (cleanLabel && cleanLabel !== target.label) {
			target = { ...target, label: cleanLabel };
			if (host.storage) await host.storage.put(ACCOUNTS, target.id, target, { sort: target.createdAt });
		}
	} else {
		const isFirst = accounts.length === 0;
		const id = isFirst ? "default" : `rk_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
		const label = cleanLabel || (input.domain ? `Resend (${input.domain.hostname})` : `Resend (${maskResendKey(apiKey)})`);
		target = {
			id,
			label,
			apiKey,
			keyHint: maskResendKey(apiKey),
			source: "settings",
			webhookId: null,
			webhookSecret: null,
			eventsWebhookId: null,
			eventsWebhookSecret: null,
			isDefault: isFirst || !input.domain,
			createdAt: Date.now(),
		};
		if (!input.domain) {
			for (const existing of accounts) {
				if (existing.isDefault && host.storage) {
					await host.storage.put(ACCOUNTS, existing.id, { ...existing, isDefault: false }, { sort: existing.createdAt });
				}
			}
		}
		if (host.storage) {
			await host.storage.put(ACCOUNTS, target.id, target, { sort: target.createdAt });
		}
	}

	// Keep app_settings.resendApiKey synced with the default account (and when no domain was targeted).
	if (target.isDefault || !input.domain) {
		await host.settings.set({ resendApiKey: target.apiKey });
	}
	if (input.domain) {
		await bindDomainToResendAccount(host, input.domain, target.id);
	}
	return target;
}

export async function updateResendAccountWebhooks(
	host: MailHost,
	accountId: string,
	patch: Partial<Pick<ResendAccount, "webhookId" | "webhookSecret" | "eventsWebhookId" | "eventsWebhookSecret">>,
): Promise<void> {
	if (accountId === "env") {
		await host.settings.set({
			...(patch.webhookId !== undefined ? { resendWebhookId: patch.webhookId } : {}),
			...(patch.webhookSecret !== undefined ? { resendWebhookSecret: patch.webhookSecret } : {}),
			...(patch.eventsWebhookId !== undefined ? { resendEventsWebhookId: patch.eventsWebhookId } : {}),
			...(patch.eventsWebhookSecret !== undefined ? { resendEventsWebhookSecret: patch.eventsWebhookSecret } : {}),
		});
		return;
	}
	const accounts = await listResendAccounts(host);
	const account = accounts.find((candidate) => candidate.id === accountId);
	if (!account || account.source === "environment") return;
	const updated: ResendAccount = { ...account, ...patch };
	if (host.storage) {
		await host.storage.put(ACCOUNTS, updated.id, updated, { sort: updated.createdAt });
	}
	if (updated.isDefault) {
		await host.settings.set({
			...(patch.webhookId !== undefined ? { resendWebhookId: patch.webhookId } : {}),
			...(patch.webhookSecret !== undefined ? { resendWebhookSecret: patch.webhookSecret } : {}),
			...(patch.eventsWebhookId !== undefined ? { resendEventsWebhookId: patch.eventsWebhookId } : {}),
			...(patch.eventsWebhookSecret !== undefined ? { resendEventsWebhookSecret: patch.eventsWebhookSecret } : {}),
		});
	}
}

export async function deleteResendAccountOrBinding(
	host: MailHost,
	options: { accountId?: string | null; domain?: ConnectorDomain },
): Promise<void> {
	const accounts = await listStoredAccounts(host);
	const targetId = options.accountId?.trim() || null;

	// If deleting a specific saved account (or default when no domain binding is being removed):
	if (targetId && targetId !== "env") {
		if (host.storage) {
			await host.storage.delete(ACCOUNTS, targetId);
			const bindings = await listDomainBindings(host);
			for (const binding of bindings.filter((entry) => entry.accountId === targetId)) {
				await host.storage.delete(DOMAIN_KEYS, binding.domainId);
			}
		}
		const remaining = accounts.filter((account) => account.id !== targetId);
		if (remaining.length > 0 && !remaining.some((account) => account.isDefault) && host.storage) {
			const nextDefault = { ...remaining[0], isDefault: true };
			await host.storage.put(ACCOUNTS, nextDefault.id, nextDefault, { sort: nextDefault.createdAt });
			await host.settings.set({
				resendApiKey: nextDefault.apiKey,
				resendWebhookId: nextDefault.webhookId,
				resendWebhookSecret: nextDefault.webhookSecret,
				resendEventsWebhookId: nextDefault.eventsWebhookId,
				resendEventsWebhookSecret: nextDefault.eventsWebhookSecret,
			});
		} else if (remaining.length === 0) {
			await host.settings.set({ resendApiKey: null });
		}
		return;
	}

	if (options.domain && host.storage) {
		await host.storage.delete(DOMAIN_KEYS, options.domain.id);
		return;
	}

	// Legacy global delete: remove the default account.
	const defaultAccount = accounts.find((account) => account.isDefault) ?? accounts[0];
	if (defaultAccount) {
		await deleteResendAccountOrBinding(host, { accountId: defaultAccount.id });
	} else {
		await host.settings.set({ resendApiKey: null });
	}
}
