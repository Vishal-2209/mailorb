"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Alert, Button, Field, Input, Panel, apiFetch, translate, useLanguage } from "@mailorb/plugin-sdk/ui";
import strings from "./strings.json";

type TurnSettingsState = {
	turnUrls: string;
	turnUsername: string;
	hasTurnCredential: boolean;
};

const ROUTE = "/api/plugins/calls-webrtc/settings";

export default function WebRtcSettingsScreen() {
	const { locale } = useLanguage();
	const text = useCallback((key: string) => translate(strings, locale, key), [locale]);
	const [turnUrls, setTurnUrls] = useState("");
	const [turnUsername, setTurnUsername] = useState("");
	const [turnCredential, setTurnCredential] = useState("");
	const [hasCredential, setHasCredential] = useState(false);
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [saved, setSaved] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let live = true;
		apiFetch(ROUTE)
			.then(async (res) => {
				if (!res.ok) throw new Error(`HTTP ${res.status}`);
				return (await res.json()) as TurnSettingsState;
			})
			.then((data) => {
				if (!live) return;
				setTurnUrls(data.turnUrls ?? "");
				setTurnUsername(data.turnUsername ?? "");
				setHasCredential(Boolean(data.hasTurnCredential));
			})
			.catch((err) => {
				if (live) setError(err instanceof Error ? err.message : "Failed to load settings");
			})
			.finally(() => {
				if (live) setLoading(false);
			});
		return () => {
			live = false;
		};
	}, []);

	async function save(event: FormEvent) {
		event.preventDefault();
		setSaving(true);
		setSaved(false);
		setError(null);
		try {
			const res = await apiFetch(ROUTE, {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					turnUrls,
					turnUsername,
					...(turnCredential.trim() ? { turnCredential } : {}),
				}),
			});
			const data = (await res.json().catch(() => null)) as (TurnSettingsState & { error?: string }) | null;
			if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
			setTurnUrls(data?.turnUrls ?? "");
			setTurnUsername(data?.turnUsername ?? "");
			setHasCredential(Boolean(data?.hasTurnCredential));
			setTurnCredential("");
			setSaved(true);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to save settings");
		} finally {
			setSaving(false);
		}
	}

	async function clearTurn() {
		setSaving(true);
		setSaved(false);
		setError(null);
		try {
			const res = await apiFetch(ROUTE, {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ clear: true }),
			});
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			setTurnUrls("");
			setTurnUsername("");
			setTurnCredential("");
			setHasCredential(false);
			setSaved(true);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to clear TURN settings");
		} finally {
			setSaving(false);
		}
	}

	return (
		<Panel className="space-y-4">
			<div>
				<h2 className="font-medium text-fg">{text("settings.title")}</h2>
				<p className="text-sm text-fg-muted">{text("settings.help")}</p>
			</div>
			<Alert tone="success">{text("settings.ready")}</Alert>
			{error && <Alert tone="danger" role="alert">{error}</Alert>}
			{saved && <Alert tone="success" role="status">{text("settings.saved")}</Alert>}
			{!loading && (
				<form className="space-y-3" onSubmit={(e) => void save(e)}>
					<Field label={text("settings.turnUrls")} htmlFor="webrtc-turn-urls">
						<Input
							id="webrtc-turn-urls"
							value={turnUrls}
							placeholder={text("settings.turnUrlsPlaceholder")}
							onChange={(event) => setTurnUrls(event.target.value)}
						/>
					</Field>
					<div className="grid gap-3 sm:grid-cols-2">
						<Field label={text("settings.turnUsername")} htmlFor="webrtc-turn-username">
							<Input id="webrtc-turn-username" value={turnUsername} onChange={(event) => setTurnUsername(event.target.value)} />
						</Field>
						<Field label={text("settings.turnCredential")} htmlFor="webrtc-turn-cred">
							<Input
								id="webrtc-turn-cred"
								type="password"
								value={turnCredential}
								placeholder={hasCredential ? text("settings.turnCredentialPlaceholder") : ""}
								onChange={(event) => setTurnCredential(event.target.value)}
							/>
						</Field>
					</div>
					<div className="flex flex-wrap gap-2">
						<Button type="submit" disabled={saving}>{saving ? text("settings.saving") : text("settings.save")}</Button>
						{(turnUrls || turnUsername || hasCredential) && (
							<Button type="button" variant="outline" disabled={saving} onClick={() => void clearTurn()}>
								{text("settings.clearTurn")}
							</Button>
						)}
					</div>
				</form>
			)}
		</Panel>
	);
}
