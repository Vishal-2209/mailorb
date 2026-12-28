"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Alert, Button, confirmDestructive, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, List, ListRow, SkeletonRows } from "@mailorb/plugin-sdk/host/design-system";
import { ChevronDown, Phone } from "@mailorb/plugin-sdk/host/components/icons";
import { useLanguage } from "@mailorb/plugin-sdk/host/components/language-provider";
import { deleteCall, fetchMeetings, startCall } from "./page-utils";
import { saveVideoProvider } from "../settings-utils";

const noChanges = () => () => undefined;

/** The Calls page: start a call now, and the calls of your events and ones you started. */
export default function VideoCallsPage() {
	const { t } = useLanguage();
	const queryClient = useQueryClient();
	const [copied, setCopied] = useState<string | null>(null);
	const [lastVideoMode, setLastVideoMode] = useState(true);
	// The top bar belongs to the layout, so the start button is sent there.
	const headerSlot = useSyncExternalStore(noChanges, () => document.getElementById("calls-header-slot"), () => null);
	const meetings = useQuery({ queryKey: ["calls"], queryFn: fetchMeetings });
	const start = useMutation({
		mutationFn: (video: boolean) => {
			setLastVideoMode(video);
			return startCall(video);
		},
		onSuccess: ({ joinUrl }) => {
			window.open(joinUrl, "_blank", "noopener");
			void queryClient.invalidateQueries({ queryKey: ["calls"] });
		},
	});
	const switchToFreeWebRtc = useMutation({
		mutationFn: async () => {
			await saveVideoProvider("webrtc");
			return startCall(lastVideoMode);
		},
		onSuccess: ({ joinUrl }) => {
			start.reset();
			window.open(joinUrl, "_blank", "noopener");
			void queryClient.invalidateQueries({ queryKey: ["calls"] });
			void queryClient.invalidateQueries({ queryKey: ["admin-calls"] });
		},
	});
	const remove = useMutation({
		mutationFn: deleteCall,
		onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["calls"] }),
	});
	const error = switchToFreeWebRtc.error?.message ?? start.error?.message ?? remove.error?.message ?? (meetings.isError ? meetings.error.message : null);

	async function copy(id: string, url: string) {
		await navigator.clipboard.writeText(url).catch(() => undefined);
		setCopied(id);
		setTimeout(() => setCopied((current) => (current === id ? null : current)), 2000);
	}

	async function askDelete(id: string) {
		if (await confirmDestructive({ title: t("videoCalls.page.deleteTitle"), message: t("videoCalls.page.deleteMessage"), confirmLabel: t("videoCalls.page.delete") })) remove.mutate(id);
	}

	return (
		<div className="mx-auto max-w-3xl space-y-6">
			{headerSlot && createPortal(
				<div role="group" className="flex gap-px">
					<Button className="rounded-r-none px-4" disabled={start.isPending || switchToFreeWebRtc.isPending} onClick={() => start.mutate(true)}>{start.isPending ? t("videoCalls.page.starting") : t("videoCalls.page.start")}</Button>
					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<Button className="rounded-l-none px-2" disabled={start.isPending || switchToFreeWebRtc.isPending} aria-label={t("videoCalls.page.startAudio")}><ChevronDown size={16} /></Button>
						</DropdownMenuTrigger>
						<DropdownMenuContent>
							<DropdownMenuItem icon={<Phone size={16} />} onSelect={() => start.mutate(false)}>{t("videoCalls.page.startAudio")}</DropdownMenuItem>
						</DropdownMenuContent>
					</DropdownMenu>
				</div>,
				headerSlot,
			)}
			{error && (
				<Alert tone="danger" role="alert">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<span>{error}</span>
						{/provider|Cloudflare|CF_|not set up|Admin/i.test(error) && (
							<div className="flex flex-wrap items-center gap-2">
								<Button size="sm" disabled={switchToFreeWebRtc.isPending} onClick={() => switchToFreeWebRtc.mutate()}>
									{switchToFreeWebRtc.isPending ? "Switching..." : "Switch to Orb WebRTC (Free)"}
								</Button>
								<Button asChild size="sm" variant="outline">
									<a href="/updates/app-calls/settings">Call settings</a>
								</Button>
							</div>
						)}
					</div>
				</Alert>
			)}
			{meetings.isPending && <SkeletonRows />}
			{meetings.data && meetings.data.length === 0 && <EmptyState>{t("videoCalls.page.empty")}</EmptyState>}
			{meetings.data && meetings.data.length > 0 && (
				<List aria-label={t("videoCalls.page.list")}>
					{meetings.data.map((meeting) => (
						<ListRow key={meeting.id} className="items-center justify-between gap-3">
							<div className="min-w-0">
								<p className="font-medium text-fg">{meeting.instant ? t("videoCalls.page.instant") : t("videoCalls.page.event")} · {meeting.video ? t("videoCalls.page.modeVideo") : t("videoCalls.page.modeAudio")}</p>
								<p className="text-sm text-fg-muted">{new Date(meeting.startsAt).toLocaleString()}</p>
							</div>
							<div className="flex shrink-0 items-center gap-2">
								<Button variant="outline" size="sm" onClick={() => void copy(meeting.id, meeting.joinUrl)}>{copied === meeting.id ? t("videoCalls.page.copied") : t("videoCalls.page.copy")}</Button>
								<Button variant="outline" size="sm" disabled={remove.isPending} onClick={() => void askDelete(meeting.id)}>{t("videoCalls.page.delete")}</Button>
								<Button asChild size="sm"><a href={meeting.joinUrl} target="_blank" rel="noopener noreferrer">{t("videoCalls.page.join")}</a></Button>
							</div>
						</ListRow>
					))}
				</List>
			)}
		</div>
	);
}
