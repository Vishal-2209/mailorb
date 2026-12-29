"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Button, Panel, translate, useLanguage } from "@mailorb/plugin-sdk/ui";
import { Spinner } from "@mailorb/plugin-sdk/host/design-system";
import { Brand } from "./call/brand";
import { CallScreen } from "./call/call-screen";
import { Prejoin } from "./call/prejoin";
import { useCall } from "./call/use-call";
import { isMeetingId, type IceServerConfig } from "./config";
import strings from "./strings.json";
import { OrbWebRtcClient, type RemotePeerInfo } from "./webrtc-client";

type Phase = "loading" | "prejoin" | "joining" | "call" | "left" | "deleting" | "error";

function meetingIdFromAddress(): string | null {
	const last = window.location.pathname.split("/").filter(Boolean).pop();
	return isMeetingId(last) ? last.toLowerCase() : null;
}

export default function JoinScreen() {
	const { locale } = useLanguage();
	const text = useCallback((key: string) => translate(strings, locale, key), [locale]);
	const [phase, setPhase] = useState<Phase>("loading");
	const [client, setClient] = useState<OrbWebRtcClient | null>(null);
	const [video, setVideo] = useState(false);
	const [name, setName] = useState("");
	const [failure, setFailure] = useState("");
	const [signedIn, setSignedIn] = useState(false);
	const [ownedRoom, setOwnedRoom] = useState<string | null>(null);
	const started = useRef(false);
	const current = useRef<OrbWebRtcClient | null>(null);
	const call = useCall(client);
	const me = call.people.find((person) => person.self);

	useEffect(() => {
		const meetingId = meetingIdFromAddress();
		void (async () => {
			try {
				const [meRes, entryRes] = await Promise.all([
					fetch("/api/auth/me", { cache: "no-store" }),
					fetch("/api/plugins/app-calls/entry", { cache: "no-store" }).catch(() => null),
				]);
				if (entryRes?.ok) {
					const entryBody = (await entryRes.json().catch(() => null)) as { entered?: boolean; entry?: { name?: string } | null } | null;
					const savedName = entryBody?.entry?.name?.trim();
					if (savedName) setName((typed) => typed || savedName.slice(0, 60));
				}
				if (!meRes.ok) return;
				const body = (await meRes.json()) as { user?: { name?: string | null; email?: string | null } };
				const account = body.user?.name?.trim() || body.user?.email?.split("@")[0] || "";
				setSignedIn(true);
				if (account) setName((typed) => typed || account.slice(0, 60));
				const rooms = await fetch("/api/calls/meetings", { cache: "no-store" });
				if (!rooms.ok || !meetingId) return;
				const list = ((await rooms.json()) as { meetings?: { id: string; joinUrl: string }[] }).meetings ?? [];
				setOwnedRoom(list.find((room) => room.joinUrl.toLowerCase().includes(`/calls/${meetingId}`))?.id ?? null);
			} catch {
				// Guest session: ignore unauthenticated profile lookup errors.
			}
		})();
	}, []);

	useEffect(() => {
		if (started.current) return;
		started.current = true;
		const meetingId = meetingIdFromAddress();
		if (!meetingId) {
			setFailure(text("join.invalid"));
			setPhase("error");
			return;
		}
		const params = new URLSearchParams(window.location.search);
		const mode = params.get("m") ?? "v";
		const signature = params.get("s") ?? "";
		const tenantSlug = params.get("t");
		void (async () => {
			try {
				const response = await fetch("/api/plugins/calls-webrtc/join", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						...(tenantSlug ? { "x-mailstorm-tenant": tenantSlug } : {}),
					},
					body: JSON.stringify({ meetingId, name: "Guest", mode, signature }),
				});
				const body = (await response.json().catch(() => null)) as {
					peerId?: string;
					video?: boolean;
					iceServers?: IceServerConfig[];
					peers?: RemotePeerInfo[];
					error?: string;
				} | null;
				if (!response.ok || !body?.peerId) {
					throw new Error(body?.error ?? text("join.failed"));
				}
				const created = new OrbWebRtcClient({
					meetingId,
					peerId: body.peerId,
					name: "Guest",
					mode,
					signature,
					tenantSlug,
					iceServers: body.iceServers ?? [],
					initialPeers: body.peers ?? [],
				});
				current.current = created;
				setVideo(body.video === true);
				setClient(created);
				setPhase("prejoin");
			} catch (caught) {
				setFailure(caught instanceof Error ? caught.message : text("join.failed"));
				setPhase("error");
			}
		})();
	}, [text]);

	useEffect(() => {
		const leaveRoom = () => {
			if (current.current) void current.current.leave().catch(() => undefined);
		};
		const restart = (event: PageTransitionEvent) => {
			if (event.persisted) window.location.reload();
		};
		window.addEventListener("pagehide", leaveRoom);
		window.addEventListener("pageshow", restart);
		return () => {
			window.removeEventListener("pagehide", leaveRoom);
			window.removeEventListener("pageshow", restart);
			leaveRoom();
		};
	}, []);

	async function join() {
		setPhase("joining");
		const displayName = name.trim() || "Guest";
		call.setName(displayName);
		void fetch("/api/plugins/app-calls/entry", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ name: displayName, platform: navigator.platform || "web", language: navigator.language }),
		}).catch(() => undefined);
		await call.join();
		setPhase("call");
	}

	async function leave() {
		const last = call.people.filter((person) => !person.self).length === 0;
		if (ownedRoom && last) {
			setPhase("deleting");
			await call.leave().catch(() => undefined);
			try {
				await Promise.all([removeRoom(), new Promise((resolve) => setTimeout(resolve, 1200))]);
				window.location.assign("/calls");
			} catch (caught) {
				setFailure(caught instanceof Error ? caught.message : text("join.failed"));
				setPhase("error");
			}
			return;
		}
		await call.leave();
		if (signedIn) window.location.assign("/calls");
		else setPhase("left");
	}

	async function removeRoom() {
		if (!ownedRoom) return;
		const response = await fetch(`/api/calls/meetings?id=${encodeURIComponent(ownedRoom)}`, { method: "DELETE" });
		if (!response.ok) {
			const body = (await response.json().catch(() => null)) as { error?: string } | null;
			throw new Error(body?.error ?? text("join.failed"));
		}
	}

	async function deleteRoom() {
		await removeRoom();
		await call.leave().catch(() => undefined);
		window.location.assign("/calls");
	}

	if (phase === "call" && client) {
		return <CallScreen call={call} video={video} link={window.location.href} onLeave={() => void leave()} onDelete={ownedRoom ? deleteRoom : undefined} />;
	}
	if (phase === "loading" || phase === "joining" || phase === "deleting") {
		return (
			<main className="relative flex min-h-dvh flex-col items-center justify-center gap-3 bg-surface p-4 text-center text-fg-muted" role="status" aria-live="polite">
				<div className="absolute left-4 top-3"><Brand /></div>
				<Spinner />
				<p>{text("join.joining")}</p>
			</main>
		);
	}
	if (phase === "prejoin" && client) {
		return <Prejoin client={client} video={video} name={name} onName={setName} micOn={!!me?.audioEnabled} cameraOn={!!me?.videoEnabled} onMic={() => void call.toggleMic()} onCamera={() => void call.toggleCamera()} onJoin={() => void join()} busy={false} error={call.error} />;
	}

	return (
		<main className="relative flex min-h-dvh items-center justify-center bg-surface p-4">
			<div className="absolute left-4 top-3"><Brand /></div>
			<Panel className="w-full max-w-sm space-y-4">
				{phase === "error" && <Alert tone="danger" role="alert">{failure}</Alert>}
				{phase === "left" && (
					<>
						<h1 className="text-lg font-semibold text-fg">{text("join.left")}</h1>
						<Button className="w-full" onClick={() => window.location.reload()}>{text("join.rejoin")}</Button>
					</>
				)}
			</Panel>
		</main>
	);
}
