export type ActivityType = {
	type: string;
	label: string;
	description?: string;
	group: string;
	app?: string;
	actions: string[];
	match?: Record<string, string[]>;
	exclude?: string[];
};

export type ActivityPlugin = {
	id: string;
	name: string;
	activities?: readonly { type: string; label: string; description?: string }[];
};

export type ActivityInput = {
	type: string;
	actorUserId?: string | null;
	targetUserId?: string | null;
	mailboxId?: string | null;
	metadata?: Record<string, unknown>;
	request?: Request;
};

export type ActivityFilter = {
	actions: string[];
	prefixes: string[];
	matched: { action: string; match: string[]; exclude: string[] }[];
};
