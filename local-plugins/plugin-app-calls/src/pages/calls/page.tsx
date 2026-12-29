"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Alert, Button, confirmDestructive, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, Field, Input, List, ListRow, Panel, SkeletonRows, Spinner } from "@mailorb/plugin-sdk/host/design-system";
import { ChevronDown, Phone } from "@mailorb/plugin-sdk/host/components/icons";
import { useLanguage } from "@mailorb/plugin-sdk/host/components/language-provider";
import { clearCallorbEntry, deleteCall, fetchCallorbEntry, fetchMeetings, startCall, submitCallorbEntry, type CallorbEntry } from "./page-utils";
import { saveVideoProvider } from "../settings-utils";

const noChanges = () => () => undefined;

function resolveJoinTarget(raw: string): string | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	if (/^https?:\/\//i.test(trimmed)) return trimmed;
	if (trimmed.startsWith("/calls/")) return trimmed;
	if (/^[A-Za-z0-9-]{8,100}$/.test(trimmed)) return `/calls/${trimmed}`;
	return null;
}

/** The Calls page: any user (signed in or guest) enters a display name, stores device identity, and enters Callorb. */
export default function VideoCallsPage() {
	const { t } = useLanguage();
	const queryClient = useQueryClient();
	const [copied, setCopied] = useState<string | null>(null);
	const [lastVideoMode, setLastVideoMode] = useState(true);
	const [entry, setEntry] = useState<CallorbEntry | null>(null);
	const [entryChecked, setEntryChecked] = useState(false);
	const [nameInput, setNameInput] = useState("");
	const [joinCodeInput, setJoinCodeInput] = useState("");
	const [joinCodeError, setJoinCodeError] = useState<string | null>(null);
	const [signedInUser, setSignedInUser] = useState<{ name?: string | null; email?: string | null } | null>(null);

	// The top bar belongs to the layout, so the start button is sent there once entered.
	const headerSlot = useSyncExternalStore(noChanges, () => document.getElementById("calls-header-slot"), () => null);

	useEffect(() => {
		let cancelled = false;
		void (async () => {
			const [entryRes, meRes] = await Promise.all([
				fetchCallorbEntry().catch(() => ({ entered: false, entry: null })),
				fetch("/api/auth/me", { cache: "no-store" })
					.then(async (res) => (res.ok ? ((await res.json()) as { user?: { name?: string | null; email?: string | null } }).user ?? null : null))
					.catch(() => null),
			]);
			if (cancelled) return;
			setSignedInUser(meRes);
			if (entryRes.entered && entryRes.entry) {
				setEntry(entryRes.entry);
				setNameInput(entryRes.entry.name);
			} else if (meRes) {
				const fallbackName = meRes.name?.trim() || meRes.email?.split("@")[0] || "";
				if (fallbackName) setNameInput(fallbackName.slice(0, 60));
			}
			setEntryChecked(true);
		})();
		return () => {
			cancelled = true;
		};
	}, []);

	const enter = useMutation({
		mutationFn: (name: string) => submitCallorbEntry(name),
		onSuccess: (saved) => {
			setEntry(saved);
			void queryClient.invalidateQueries({ queryKey: ["calls"] });
		},
	});

	const leaveIdentity = useMutation({
		mutationFn: clearCallorbEntry,
		onSuccess: () => {
			setEntry(null);
			void queryClient.removeQueries({ queryKey: ["calls"] });
		},
	});

	const meetings = useQuery({
		queryKey: ["calls", entry?.id ?? "none"],
		queryFn: fetchMeetings,
		enabled: entryChecked && entry !== null,
	});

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

	function handleJoinByLink(event: React.FormEvent) {
		event.preventDefault();
		const target = resolveJoinTarget(joinCodeInput);
		if (!target) {
			setJoinCodeError("Paste a valid Callorb link or meeting ID");
			return;
		}
		setJoinCodeError(null);
		window.open(target, "_blank", "noopener");
	}

	if (!entryChecked) {
		return (
			<div className="mx-auto flex max-w-md flex-col items-center justify-center py-20 text-center">
				<Spinner />
			</div>
		);
	}

	if (!entry) {
		return (
			<div className="mx-auto max-w-md pt-10">
				<Panel className="space-y-5 p-6">
					<div className="space-y-1.5">
						<h1 className="text-xl font-semibold text-fg">Enter Callorb</h1>
						<p className="text-sm text-fg-muted">
							Enter your display name to join or start Callorb meetings. Your device identity is stored so you can enter without signing in again.
						</p>
					</div>
					{enter.error && <Alert tone="danger" role="alert">{enter.error.message}</Alert>}
					<form
						className="space-y-4"
						onSubmit={(event) => {
							event.preventDefault();
							if (nameInput.trim()) enter.mutate(nameInput);
						}}
					>
						<Field label="Your name" htmlFor="callorb-entry-name">
							<Input
								id="callorb-entry-name"
								value={nameInput}
								maxLength={60}
								autoComplete="name"
								autoFocus
								placeholder="e.g. Alex Sharma"
								onChange={(event) => setNameInput(event.target.value)}
							/>
						</Field>
						<Button type="submit" className="w-full" disabled={enter.isPending || !nameInput.trim()}>
							{enter.isPending ? "Entering..." : "Enter Callorb"}
						</Button>
					</form>
				</Panel>
			</div>
		);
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

			<Panel className="flex flex-wrap items-center justify-between gap-3 p-4">
				<div className="min-w-0">
					<p className="text-sm font-medium text-fg">
						Entered as <span className="font-semibold">{entry.name}</span>
						{signedInUser?.email ? <span className="ml-2 text-xs text-fg-muted">({signedInUser.email})</span> : <span className="ml-2 text-xs text-fg-muted">(Guest access)</span>}
					</p>
					<p className="text-xs text-fg-muted">
						Device saved{entry.ip ? ` · IP ${entry.ip}` : ""}
					</p>
				</div>
				<Button variant="outline" size="sm" disabled={leaveIdentity.isPending} onClick={() => leaveIdentity.mutate()}>
					Change name
				</Button>
			</Panel>

			<Panel className="p-4">
				<form onSubmit={handleJoinByLink} className="flex flex-wrap items-end gap-2">
					<div className="min-w-[200px] flex-1">
						<Field label="Join with a meeting link or ID" htmlFor="callorb-join-link">
							<Input
								id="callorb-join-link"
								value={joinCodeInput}
								placeholder="Paste /calls/... link or meeting ID"
								onChange={(event) => {
									setJoinCodeInput(event.target.value);
									if (joinCodeError) setJoinCodeError(null);
								}}
							/>
						</Field>
					</div>
					<Button type="submit" variant="outline" disabled={!joinCodeInput.trim()}>
						Join meeting
					</Button>
				</form>
				{joinCodeError && <p className="mt-2 text-xs text-danger">{joinCodeError}</p>}
			</Panel>

			{error && (
				<Alert tone="danger" role="alert">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<span>{error}</span>
						{signedInUser && /provider|Cloudflare|CF_|not set up|Admin/i.test(error) && (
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
