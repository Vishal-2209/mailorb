export type MailboxAddressKind = "primary" | "alias" | "domain" | "catchall";

export type MailboxAddressCount = {
	address: string;
	label: string | null;
	kind: MailboxAddressKind;
	enabled: boolean;
	masked: boolean;
	inboxTotal: number;
	inboxUnread: number;
	total: number;
	unread: number;
	latestAt: string | null;
};

export type MailboxAddressBreakdown = {
	mailboxId: string;
	name: string;
	primaryEmail: string;
	inboxTotal: number;
	inboxUnread: number;
	totalInbound: number;
	unreadInbound: number;
	addresses: MailboxAddressCount[];
};

export type MailboxAddressCountsTotals = {
	inboxTotal: number;
	inboxUnread: number;
	totalInbound: number;
	unreadInbound: number;
};

export type MailboxAddressCountsResponse = {
	mailboxes: MailboxAddressBreakdown[];
	totals: MailboxAddressCountsTotals;
	generatedAt: string;
};
