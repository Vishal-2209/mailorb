import { and, eq, inArray, ne } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { domains, mailboxAliases, mailboxes, messages } from "@/db/schema";
import { normalizeRecipientLocalPart } from "@/lib/email/recipient-address";
import {
	aggregateMailboxAddressCounts,
	type ConfiguredAddressInput,
	type MailboxDescriptor,
} from "./address-counts-utils";
import type { MailboxAddressCountsResponse } from "./address-counts-types";

export type AccessibleMailboxSummary = {
	id: string;
	userId?: string;
	domainId: string;
	localPart: string;
	hostname: string;
	displayName: string | null;
	useAllDomains?: boolean;
};

/**
 * Loads per-mailbox and per-email-address inbound counts across explicitly created
 * primary addresses and aliases, plus any active use-all-domains or catch-all addresses
 * that have actually received inbound mail.
 */
export async function getMailboxAddressCounts(
	db: AppDatabase,
	accessibleMailboxes: AccessibleMailboxSummary[],
): Promise<MailboxAddressCountsResponse> {
	if (accessibleMailboxes.length === 0) {
		return {
			mailboxes: [],
			totals: { inboxTotal: 0, inboxUnread: 0, totalInbound: 0, unreadInbound: 0 },
			generatedAt: new Date().toISOString(),
		};
	}

	const mailboxIds = accessibleMailboxes.map((m) => m.id);
	const ownerIds = [...new Set(accessibleMailboxes.map((m) => m.userId).filter((v): v is string => !!v))];
	const allDomainsEnabled = accessibleMailboxes.some((m) => m.useAllDomains);

	const [aliasRows, ownerDomainRows, collisionMailboxRows, collisionAliasRows, messageRows] = await Promise.all([
		db
			.select({
				mailboxId: mailboxAliases.mailboxId,
				localPart: mailboxAliases.localPart,
				hostname: domains.hostname,
				label: mailboxAliases.label,
				enabled: mailboxAliases.enabled,
				masked: mailboxAliases.masked,
			})
			.from(mailboxAliases)
			.innerJoin(domains, eq(mailboxAliases.domainId, domains.id))
			.where(inArray(mailboxAliases.mailboxId, mailboxIds)),
		allDomainsEnabled && ownerIds.length > 0
			? db
				.select({ userId: domains.userId, hostname: domains.hostname })
				.from(domains)
				.where(and(inArray(domains.userId, ownerIds), eq(domains.status, "active")))
			: Promise.resolve([] as Array<{ userId: string; hostname: string }>),
		allDomainsEnabled
			? db
				.select({
					id: mailboxes.id,
					localPart: mailboxes.localPart,
					hostname: domains.hostname,
				})
				.from(mailboxes)
				.innerJoin(domains, eq(mailboxes.domainId, domains.id))
			: Promise.resolve([] as Array<{ id: string; localPart: string; hostname: string }>),
		allDomainsEnabled
			? db
				.select({
					mailboxId: mailboxAliases.mailboxId,
					localPart: mailboxAliases.localPart,
					hostname: domains.hostname,
					enabled: mailboxAliases.enabled,
				})
				.from(mailboxAliases)
				.innerJoin(domains, eq(mailboxAliases.domainId, domains.id))
			: Promise.resolve([] as Array<{ mailboxId: string; localPart: string; hostname: string; enabled: boolean }>),
		db
			.select({
				mailboxId: messages.mailboxId,
				toAddr: messages.toAddr,
				status: messages.status,
				folderId: messages.folderId,
				read: messages.read,
				createdAt: messages.createdAt,
			})
			.from(messages)
			.where(and(inArray(messages.mailboxId, mailboxIds), eq(messages.direction, "inbound"), ne(messages.status, "template"))),
	]);

	const ownerDomainsByUser = new Map<string, string[]>();
	for (const d of ownerDomainRows) {
		const list = ownerDomainsByUser.get(d.userId) ?? [];
		list.push(d.hostname.toLowerCase());
		ownerDomainsByUser.set(d.userId, list);
	}

	const mailboxOwnersByKey = new Map<string, Set<string>>();
	for (const row of collisionMailboxRows) {
		const key = `${normalizeRecipientLocalPart(row.localPart)}@${row.hostname.toLowerCase()}`;
		const set = mailboxOwnersByKey.get(key) ?? new Set<string>();
		set.add(row.id);
		mailboxOwnersByKey.set(key, set);
	}

	const aliasBlockersByKey = new Map<string, Set<string>>();
	const disabledAliasesForSelf = new Set<string>();
	for (const row of collisionAliasRows) {
		const key = `${normalizeRecipientLocalPart(row.localPart)}@${row.hostname.toLowerCase()}`;
		if (!row.enabled) {
			disabledAliasesForSelf.add(`${row.mailboxId}\0${key}`);
		}
		const set = aliasBlockersByKey.get(key) ?? new Set<string>();
		set.add(row.mailboxId);
		aliasBlockersByKey.set(key, set);
	}

	const descriptors: MailboxDescriptor[] = [];
	const configured: ConfiguredAddressInput[] = [];

	for (const mb of accessibleMailboxes) {
		const primaryEmail = `${mb.localPart}@${mb.hostname}`.toLowerCase();
		const primaryKey = `${normalizeRecipientLocalPart(mb.localPart)}@${mb.hostname.toLowerCase()}`;
		const normalizedLocal = normalizeRecipientLocalPart(mb.localPart);
		const domainHostnames = new Set<string>([mb.hostname.toLowerCase()]);

		if (mb.useAllDomains && mb.userId) {
			for (const h of ownerDomainsByUser.get(mb.userId) ?? []) {
				const candidateKey = `${normalizedLocal}@${h}`;
				const candidateAddress = `${mb.localPart}@${h}`.toLowerCase();
				if (h !== mb.hostname.toLowerCase() && candidateKey !== primaryKey) {
					const owningMailboxes = mailboxOwnersByKey.get(candidateKey);
					const aliasMailboxes = aliasBlockersByKey.get(candidateKey);
					const blockedByOtherMailbox = owningMailboxes ? [...owningMailboxes].some((id) => id !== mb.id) : false;
					const blockedByOtherAlias = aliasMailboxes ? [...aliasMailboxes].some((id) => id !== mb.id) : false;
					const blockedByOwnDisabledAlias = disabledAliasesForSelf.has(`${mb.id}\0${candidateKey}`);
					if (!blockedByOtherMailbox && !blockedByOtherAlias && !blockedByOwnDisabledAlias) {
						domainHostnames.add(h);
						configured.push({
							mailboxId: mb.id,
							address: candidateAddress,
							label: null,
							kind: "domain",
							enabled: true,
							masked: false,
						});
					}
				} else {
					domainHostnames.add(h);
				}
			}
		}

		configured.push({
			mailboxId: mb.id,
			address: primaryEmail,
			label: mb.displayName?.trim() || "Primary",
			kind: "primary",
			enabled: true,
			masked: false,
		});

		for (const alias of aliasRows) {
			if (alias.mailboxId !== mb.id) continue;
			const aliasHostname = alias.hostname.toLowerCase();
			if (alias.enabled) domainHostnames.add(aliasHostname);
			configured.push({
				mailboxId: mb.id,
				address: `${alias.localPart}@${aliasHostname}`.toLowerCase(),
				label: alias.label ?? null,
				kind: "alias",
				enabled: alias.enabled,
				masked: alias.masked,
			});
		}

		descriptors.push({
			id: mb.id,
			name: mb.displayName?.trim() || primaryEmail,
			primaryEmail,
			domainHostnames: [...domainHostnames],
		});
	}

	const aggregated = aggregateMailboxAddressCounts(descriptors, configured, messageRows);
	return {
		...aggregated,
		generatedAt: new Date().toISOString(),
	};
}
