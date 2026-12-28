import type { AwsConfigStatus } from "@/lib/aws/aws-types";
import type { SavedProviderStates } from "@/lib/domains/provider-state-types";

export type ResendAccountSummary = {
	id: string;
	label: string;
	keyHint: string;
	source: "environment" | "settings";
	isDefault: boolean;
};

/** What the provider setup sections can show before their own requests answer. */
export type DomainSetupSnapshot = {
	states: SavedProviderStates;
	resendKey: {
		configured: boolean;
		source: "environment" | "settings" | null;
		selectedAccountId?: string | null;
		accounts?: ResendAccountSummary[];
	};
	/** Null unless the viewer may manage the AWS credentials. */
	aws: { status: AwsConfigStatus; policy: unknown } | null;
};
