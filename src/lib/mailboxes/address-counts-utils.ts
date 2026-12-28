import { normalizeEmailAddress, splitEmailAddressList } from "@/lib/email/address";
import type {
	MailboxAddressBreakdown,
	MailboxAddressCount,
	MailboxAddressCountsTotals,
	MailboxAddressKind,
} from "./address-counts-types";

export type ConfiguredAddressInput = {
	mailboxId: string;
	address: string;
	label: string | null;
	kind: Exclude<MailboxAddressKind, "catchall">;
	enabled: boolean;
	masked: boolean;
};

export type AddressMessageRow = {
	mailboxId: string | null;
	toAddr: string | null;
	status: string;
	folderId: string | null;
	read: boolean;
	createdAt: Date | string | number | null;
};

export type MailboxDescriptor = {
	id: string;
	name: string;
	primaryEmail: string;
	domainHostnames: string[];
};

const INACTIVE_STATUSES = new Set(["trash", "spam", "draft", "template"]);
const KIND_PRIORITY: Record<MailboxAddressKind, number> = {
	primary: 0,
	alias: 1,
	domain: 2,
	catchall: 3,
};

function toIsoString(value: Date | string | number | null): string | null {
	if (!value) return null;
	const date = value instanceof Date ? value : new Date(value);
	return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function pickRecipientTargets(
	rawTo: string | null,
	configuredSet: Set<string>,
	mailboxDomains: Set<string>,
	fallbackPrimary: string,
): string[] {
	const parsed = splitEmailAddressList(rawTo)
		.map((entry) => normalizeEmailAddress(entry))
		.filter((addr) => addr.includes("@"));
	const uniqueParsed = [...new Set(parsed)];
	if (uniqueParsed.length === 0) {
		return fallbackPrimary ? [fallbackPrimary] : [];
	}

	const configuredMatches = uniqueParsed.filter((addr) => configuredSet.has(addr));
	if (configuredMatches.length > 0) return configuredMatches;

	const domainMatches = uniqueParsed.filter((addr) => mailboxDomains.has(addr.slice(addr.indexOf("@") + 1)));
	if (domainMatches.length > 0) return domainMatches;

	return fallbackPrimary ? [fallbackPrimary] : [uniqueParsed[0]];
}

/**
 * Aggregates per-mailbox and per-address inbound email counts from configured addresses,
 * aliases, and inbound message rows.
 */
export function aggregateMailboxAddressCounts(
	mailboxes: MailboxDescriptor[],
	configured: ConfiguredAddressInput[],
	rows: AddressMessageRow[],
): { mailboxes: MailboxAddressBreakdown[]; totals: MailboxAddressCountsTotals } {
	const perMailboxAddresses = new Map<string, Map<string, MailboxAddressCount>>();
	const configuredSets = new Map<string, Set<string>>();
	const domainSets = new Map<string, Set<string>>();
	const descriptorsById = new Map<string, MailboxDescriptor>();
	const statsByMailbox = new Map<string, { inboxTotal: number; inboxUnread: number; totalInbound: number; unreadInbound: number }>();

	for (const mb of mailboxes) {
		descriptorsById.set(mb.id, mb);
		perMailboxAddresses.set(mb.id, new Map());
		configuredSets.set(mb.id, new Set());
		domainSets.set(mb.id, new Set(mb.domainHostnames.map((h) => h.trim().toLowerCase()).filter(Boolean)));
		statsByMailbox.set(mb.id, { inboxTotal: 0, inboxUnread: 0, totalInbound: 0, unreadInbound: 0 });
	}

	for (const item of configured) {
		const map = perMailboxAddresses.get(item.mailboxId);
		const set = configuredSets.get(item.mailboxId);
		if (!map || !set) continue;
		const normalized = item.address.trim().toLowerCase();
		if (!normalized) continue;
		set.add(normalized);
		const domain = normalized.slice(normalized.indexOf("@") + 1);
		if (domain) domainSets.get(item.mailboxId)?.add(domain);

		const existing = map.get(normalized);
		if (!existing || KIND_PRIORITY[item.kind] < KIND_PRIORITY[existing.kind]) {
			map.set(normalized, {
				address: normalized,
				label: item.label ?? existing?.label ?? null,
				kind: item.kind,
				enabled: item.enabled,
				masked: item.masked,
				inboxTotal: existing?.inboxTotal ?? 0,
				inboxUnread: existing?.inboxUnread ?? 0,
				total: existing?.total ?? 0,
				unread: existing?.unread ?? 0,
				latestAt: existing?.latestAt ?? null,
			});
		}
	}

	for (const row of rows) {
		if (!row.mailboxId) continue;
		const descriptor = descriptorsById.get(row.mailboxId);
		const addressMap = perMailboxAddresses.get(row.mailboxId);
		const mbStats = statsByMailbox.get(row.mailboxId);
		if (!descriptor || !addressMap || !mbStats) continue;

		if (INACTIVE_STATUSES.has(row.status)) continue;

		const isInbox = row.status === "received" && !row.folderId;
		const isUnread = !row.read;
		const createdIso = toIsoString(row.createdAt);

		mbStats.totalInbound += 1;
		if (isUnread) mbStats.unreadInbound += 1;
		if (isInbox) {
			mbStats.inboxTotal += 1;
			if (isUnread) mbStats.inboxUnread += 1;
		}

		const targets = pickRecipientTargets(
			row.toAddr,
			configuredSets.get(row.mailboxId)!,
			domainSets.get(row.mailboxId)!,
			descriptor.primaryEmail,
		);
		for (const target of targets) {
			let entry = addressMap.get(target);
			if (!entry) {
				entry = {
					address: target,
					label: null,
					kind: "catchall",
					enabled: true,
					masked: false,
					inboxTotal: 0,
					inboxUnread: 0,
					total: 0,
					unread: 0,
					latestAt: null,
				};
				addressMap.set(target, entry);
			}
			entry.total += 1;
			if (isUnread) entry.unread += 1;
			if (isInbox) {
				entry.inboxTotal += 1;
				if (isUnread) entry.inboxUnread += 1;
			}
			if (createdIso && (!entry.latestAt || createdIso > entry.latestAt)) {
				entry.latestAt = createdIso;
			}
		}
	}

	const totals: MailboxAddressCountsTotals = {
		inboxTotal: 0,
		inboxUnread: 0,
		totalInbound: 0,
		unreadInbound: 0,
	};

	const breakdown: MailboxAddressBreakdown[] = mailboxes.map((mb) => {
		const mbStats = statsByMailbox.get(mb.id)!;
		totals.inboxTotal += mbStats.inboxTotal;
		totals.inboxUnread += mbStats.inboxUnread;
		totals.totalInbound += mbStats.totalInbound;
		totals.unreadInbound += mbStats.unreadInbound;

		const addresses = [...(perMailboxAddresses.get(mb.id)?.values() ?? [])]
			.filter((entry) => entry.kind === "primary" || (entry.kind === "alias" && entry.enabled) || entry.total > 0)
			.sort((a, b) => {
				if (KIND_PRIORITY[a.kind] !== KIND_PRIORITY[b.kind]) {
					return KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind];
				}
				if (a.inboxUnread !== b.inboxUnread) return b.inboxUnread - a.inboxUnread;
				if (a.total !== b.total) return b.total - a.total;
				return a.address.localeCompare(b.address);
			});

		return {
			mailboxId: mb.id,
			name: mb.name,
			primaryEmail: mb.primaryEmail,
			inboxTotal: mbStats.inboxTotal,
			inboxUnread: mbStats.inboxUnread,
			totalInbound: mbStats.totalInbound,
			unreadInbound: mbStats.unreadInbound,
			addresses,
		};
	});

	return { mailboxes: breakdown, totals };
}
