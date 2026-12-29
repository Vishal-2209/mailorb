"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import {
	Alert,
	Button,
	confirmDestructive,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	EmptyState,
	Input,
	Label,
	List,
	ListRow,
	Skeleton,
	Spinner,
} from "@/design-system";
import { Bell, Check, Copy, RefreshCw, Smartphone } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { formatUserDate } from "@/lib/time/utils";
import type { DevicePairingSession, MobileDevice } from "./device-settings-types";
import { createDevicePairingSession, loadDevices, signOutDevice } from "./device-settings-utils";

const POLL_INTERVAL_MS = 3000;

function formatRemaining(seconds: number): string {
	const safe = Math.max(0, Math.floor(seconds));
	const mins = Math.floor(safe / 60);
	const secs = safe % 60;
	return `${mins}:${String(secs).padStart(2, "0")}`;
}

type DeviceSettingsProps = {
	pairOpen?: boolean;
	onPairOpenChange?: (open: boolean) => void;
	showInlinePairButton?: boolean;
};

/**
 * Settings > Security / Devices card listing phones and tablets signed in with the
 * Mailstorm mobile app, plus a single-use QR + pairing-key flow for linking a phone.
 */
export function DeviceSettings({ pairOpen, onPairOpenChange, showInlinePairButton = false }: DeviceSettingsProps) {
	const { t } = useLanguage();
	const [devices, setDevices] = useState<MobileDevice[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState<string | null>(null);

	const [internalOpen, setInternalOpen] = useState(false);
	const open = pairOpen ?? internalOpen;
	const setOpen = useCallback((next: boolean) => {
		onPairOpenChange?.(next);
		if (pairOpen === undefined) setInternalOpen(next);
	}, [onPairOpenChange, pairOpen]);

	const [pairing, setPairing] = useState<DevicePairingSession | null>(null);
	const [qrUrl, setQrUrl] = useState<string | null>(null);
	const [pairLoading, setPairLoading] = useState(false);
	const [pairError, setPairError] = useState<string | null>(null);
	const [remainingSec, setRemainingSec] = useState(0);
	const [copiedField, setCopiedField] = useState<"code" | "link" | null>(null);
	const [linkedDeviceName, setLinkedDeviceName] = useState<string | null>(null);
	const knownIdsRef = useRef<Set<string>>(new Set());

	const refresh = useCallback(async () => {
		try {
			const list = await loadDevices();
			setDevices(list);
			setError(null);
			return list;
		} catch (err) {
			setError(err instanceof Error ? err.message : t("devices.loadFailed"));
			return null;
		}
	}, [t]);

	useEffect(() => {
		void refresh();
	}, [refresh]);

	const generatePairing = useCallback(async () => {
		setPairLoading(true);
		setPairError(null);
		setLinkedDeviceName(null);
		try {
			const created = await createDevicePairingSession();
			const url = await QRCode.toDataURL(created.qrPayload, {
				margin: 2,
				width: 220,
				errorCorrectionLevel: "M",
			});
			setPairing(created);
			setQrUrl(url);
			const secs = Math.max(1, Math.round((new Date(created.expiresAt).getTime() - Date.now()) / 1000));
			setRemainingSec(secs);
		} catch (err) {
			setPairError(err instanceof Error ? err.message : t("devices.pairFailed"));
		} finally {
			setPairLoading(false);
		}
	}, [t]);

	useEffect(() => {
		if (!open) {
			setPairing(null);
			setQrUrl(null);
			setPairError(null);
			setLinkedDeviceName(null);
			return;
		}
		knownIdsRef.current = new Set((devices ?? []).map((item) => item.id));
		void generatePairing();
		// Intentionally trigger when `open` transitions to true without resetting on device updates.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open, generatePairing]);

	useEffect(() => {
		if (!open || !pairing) return;
		const tick = setInterval(() => {
			const next = Math.max(0, Math.round((new Date(pairing.expiresAt).getTime() - Date.now()) / 1000));
			setRemainingSec(next);
		}, 1000);
		return () => clearInterval(tick);
	}, [open, pairing]);

	useEffect(() => {
		if (!open || !pairing || linkedDeviceName) return;
		const poll = setInterval(async () => {
			const list = await refresh();
			if (!list) return;
			const added = list.find((item) => !knownIdsRef.current.has(item.id));
			if (added) {
				setLinkedDeviceName(added.name);
				knownIdsRef.current.add(added.id);
			}
		}, POLL_INTERVAL_MS);
		return () => clearInterval(poll);
	}, [open, pairing, linkedDeviceName, refresh]);

	async function copyText(kind: "code" | "link", value: string) {
		try {
			await navigator.clipboard.writeText(value);
			setCopiedField(kind);
			setTimeout(() => setCopiedField((current) => (current === kind ? null : current)), 2000);
		} catch {
			setPairError(t("appPasswords.dav.copyFailed"));
		}
	}

	async function remove(device: MobileDevice) {
		if (!(await confirmDestructive(t("devices.signOutConfirm", { name: device.name })))) return;
		setBusy(device.id);
		try {
			await signOutDevice(device.id);
			setDevices((list) => list?.filter((item) => item.id !== device.id) ?? null);
		} catch (err) {
			setError(err instanceof Error ? err.message : t("devices.loadFailed"));
		} finally {
			setBusy(null);
		}
	}

	return (
		<div className="space-y-4">
			{showInlinePairButton && (
				<div className="flex flex-wrap items-center justify-between gap-3">
					<Button type="button" size="sm" onClick={() => setOpen(true)}>
						<Smartphone className="h-4 w-4" />
						{t("devices.linkPhone")}
					</Button>
				</div>
			)}

			{error && <Alert tone="danger" role="alert">{error}</Alert>}

			{!devices ? (
				<Skeleton className="h-16 w-full rounded-2xl" />
			) : devices.length === 0 ? (
				<EmptyState>{t("devices.empty")}</EmptyState>
			) : (
				<List>
					{devices.map((device) => (
						<ListRow key={device.id}>
							<Smartphone className="h-5 w-5 shrink-0 text-fg-muted" />
							<div className="min-w-0 flex-1">
								<p className="flex items-center gap-2 truncate text-sm font-medium text-fg">
									{device.name}
									{device.pushEnabled ? <Bell className="h-3.5 w-3.5 text-fg-muted" aria-label={t("devices.push")} /> : null}
								</p>
								<p className="truncate text-sm text-fg-muted">
									{t("devices.signedIn", { date: formatUserDate(device.createdAt, { dateStyle: "short" }) })} ·{" "}
									{device.lastUsedAt
										? t("apiKeys.lastUsed", { date: formatUserDate(device.lastUsedAt, { dateStyle: "short" }) })
										: t("apiKeys.neverUsed")}
								</p>
							</div>
							<Button type="button" variant="outline" size="sm" disabled={busy === device.id} onClick={() => remove(device)}>
								{t("devices.signOut")}
							</Button>
						</ListRow>
					))}
				</List>
			)}

			<Dialog open={open} onOpenChange={setOpen}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>{t("devices.pairTitle")}</DialogTitle>
						<DialogDescription>{t("devices.pairDescription")}</DialogDescription>
					</DialogHeader>

					<div className="space-y-4">
						{pairError && <Alert tone="danger" role="alert">{pairError}</Alert>}
						{linkedDeviceName && (
							<Alert tone="success" role="status">
								{t("devices.pairSuccess", { name: linkedDeviceName })}
							</Alert>
						)}

						{pairLoading && !pairing ? (
							<div className="flex flex-col items-center gap-3 py-8">
								<Spinner size="lg" />
								<p className="text-sm text-fg-muted">{t("devices.loading")}</p>
							</div>
						) : pairing ? (
							<>
								{qrUrl && (
									<div className="flex flex-col items-center gap-2 rounded-2xl border border-line-subtle bg-surface-subtle p-4">
										{/* eslint-disable-next-line @next/next/no-img-element */}
										<img src={qrUrl} alt={t("devices.pairQrAlt")} width={220} height={220} className="rounded-xl" />
										<p className="text-center text-xs text-fg-muted">{t("devices.pairQrHint")}</p>
									</div>
								)}

								<div className="space-y-1.5">
									<Label htmlFor="device-pair-code">{t("devices.pairCodeLabel")}</Label>
									<div className="flex items-center gap-2">
										<Input id="device-pair-code" value={pairing.code} readOnly className="font-mono tracking-wider" />
										<Button type="button" variant="outline" size="sm" onClick={() => copyText("code", pairing.code)}>
											{copiedField === "code" ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
											{copiedField === "code" ? t("devices.pairCopied") : t("devices.pairCopyCode")}
										</Button>
									</div>
								</div>

								<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-muted">
									<span>
										{t("devices.pairServerLabel")}: {pairing.serverUrl}
									</span>
									<span>
										{remainingSec > 0
											? t("devices.pairExpiresIn", { time: formatRemaining(remainingSec) })
											: t("devices.pairExpired")}
									</span>
								</div>

								<div className="flex flex-wrap items-center justify-between gap-2 pt-2">
									<div className="flex items-center gap-2">
										<Button type="button" variant="outline" size="sm" disabled={pairLoading} onClick={() => void generatePairing()}>
											<RefreshCw className="h-4 w-4" />
											{t("devices.pairRegenerate")}
										</Button>
										<Button type="button" variant="ghost" size="sm" onClick={() => copyText("link", pairing.qrPayload)}>
											{copiedField === "link" ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
											{copiedField === "link" ? t("devices.pairCopied") : t("devices.pairCopyLink")}
										</Button>
									</div>
									<Button type="button" onClick={() => setOpen(false)}>
										{t("common.done")}
									</Button>
								</div>
							</>
						) : null}
					</div>
				</DialogContent>
			</Dialog>
		</div>
	);
}
