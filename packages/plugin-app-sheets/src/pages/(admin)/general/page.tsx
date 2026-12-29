"use client";

import { ActivitySwitches } from "@mailorb/plugin-sdk/host/components/activity/activity-switches";
import { PageHeader } from "@mailorb/plugin-sdk/host/design-system";

export default function SheetsSettingsPage() {
	return <div className="space-y-8">
		<PageHeader title="Sheets" />
		<ActivitySwitches app="app-sheets" />
	</div>;
}
