"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { Panel, Section, SectionGroup, SectionHeading, Skeleton, SwitchRow } from "@/design-system";
import { useCurrentUser } from "@/hooks/use-current-user";
import type { ActivitySwitchChange, ActivitySwitchItem } from "./types";
import { fetchActivitySwitches, groupActivitySwitches, saveActivitySwitch } from "./utils";

const KEY = ["activity-settings"];

export function ActivitySwitches({ app }: { app?: string }) {
	const user = useCurrentUser();
	const queryClient = useQueryClient();
	const allowed = !!user?.isPrimaryAdmin;
	const query = useQuery({ queryKey: KEY, queryFn: fetchActivitySwitches, enabled: allowed });
	const save = useMutation({
		mutationFn: saveActivitySwitch,
		scope: { id: "activity-switches" },
		onMutate: async (change: ActivitySwitchChange) => {
			await queryClient.cancelQueries({ queryKey: KEY });
			setOn(change);
		},
		onError: (error, change) => {
			setOn({ type: change.type, on: !change.on });
			toast.error(error instanceof Error ? error.message : "Could not save activity switch");
		},
		onSuccess: (_saved, change) => {
			const label = query.data?.find((item) => item.type === change.type)?.label ?? change.type;
			toast.success(`${label} ${change.on ? "enabled" : "disabled"}`, { id: `activity-${change.type}` });
			return queryClient.invalidateQueries({ queryKey: ["activity"] });
		},
	});

	function setOn(change: ActivitySwitchChange) {
		queryClient.setQueryData<ActivitySwitchItem[]>(KEY, (items) =>
			items?.map((item) => (item.type === change.type ? { ...item, on: change.on } : item)),
		);
	}

	if (!allowed) return null;
	if (query.isError) return app ? null : <p role="alert" className="text-sm text-fg-muted">Could not load activity settings.</p>;
	if (query.isLoading) return app ? null : <Skeleton className="h-24 w-full" />;
	const items = (query.data ?? []).filter((item) => !app || item.app === app);
	if (!items.length) return null;

	const rows = (list: ActivitySwitchItem[]) => (
		<div className="divide-y divide-line-subtle">
			{list.map((item) => (
				<SwitchRow
					key={item.type}
					id={`activity-${item.type}`}
					label={item.label}
					info={item.description}
					checked={item.on}
					onCheckedChange={(on) => save.mutate({ type: item.type, on })}
				/>
			))}
		</div>
	);

	const groups = groupActivitySwitches(items);
	return (
		<div className="space-y-2">
			{app && groups.length === 1 ? (
				<section className="space-y-4">
					<SectionHeading title="Activity log" />
					<Panel>{rows(items)}</Panel>
				</section>
			) : (
				<SectionGroup title={app ? "Activity log" : undefined}>
					{groups.map(([group, list]) => (
						<Section key={group} title={group}>
							{rows(list)}
						</Section>
					))}
				</SectionGroup>
			)}
			<p className="text-sm text-fg-muted">Recorded events appear in Admin → Activity.</p>
		</div>
	);
}
