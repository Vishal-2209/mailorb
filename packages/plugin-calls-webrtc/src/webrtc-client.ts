"use client";

import type { IceServerConfig } from "./config";

type Listener = (...args: unknown[]) => void;

class SimpleEmitter {
	private listeners = new Map<string, Set<Listener>>();

	on(event: string, listener: Listener) {
		let set = this.listeners.get(event);
		if (!set) {
			set = new Set();
			this.listeners.set(event, set);
		}
		set.add(listener);
		return this;
	}

	off(event: string, listener: Listener) {
		this.listeners.get(event)?.delete(listener);
		return this;
	}

	emit(event: string, ...args: unknown[]) {
		const set = this.listeners.get(event);
		if (!set) return;
		for (const listener of [...set]) listener(...args);
	}
}

export type RemotePeerInfo = {
	id: string;
	name: string;
	audioEnabled: boolean;
	videoEnabled: boolean;
	screenShareEnabled: boolean;
	screenStreamId: string | null;
	raised: boolean;
};

type OutgoingSignal = {
	to: string;
	kind: "offer" | "answer" | "ice" | "chat" | "hand";
	payload: unknown;
};

type IncomingSignal = {
	id: string;
	from: string;
	to: string;
	kind: "offer" | "answer" | "ice" | "chat" | "hand";
	payload: unknown;
};

export type WebRtcChatMessage = {
	id: string;
	type: "text";
	userId: string;
	displayName: string;
	message: string;
	time: Date;
};

class RemoteParticipant extends SimpleEmitter {
	id: string;
	name: string;
	audioEnabled = false;
	videoEnabled = false;
	screenShareEnabled = false;
	screenStreamId: string | null = null;
	private videoStream: MediaStream | null = null;
	private screenStream: MediaStream | null = null;
	private audioEl: HTMLAudioElement | null = null;
	private videoElements = new Set<HTMLVideoElement>();
	private screenElements = new Set<HTMLVideoElement>();

	constructor(info: RemotePeerInfo) {
		super();
		this.id = info.id;
		this.name = info.name;
		this.audioEnabled = info.audioEnabled;
		this.videoEnabled = info.videoEnabled;
		this.screenShareEnabled = info.screenShareEnabled;
		this.screenStreamId = info.screenStreamId;
	}

	updateFromServer(info: RemotePeerInfo) {
		this.name = info.name;
		this.audioEnabled = info.audioEnabled;
		this.videoEnabled = info.videoEnabled;
		this.screenShareEnabled = info.screenShareEnabled;
		this.screenStreamId = info.screenStreamId;
	}

	attachStream(stream: MediaStream) {
		const isScreen = Boolean(this.screenStreamId && stream.id === this.screenStreamId);
		if (isScreen) {
			this.screenStream = stream;
			for (const el of this.screenElements) {
				if (el.srcObject !== stream) el.srcObject = stream;
			}
			return;
		}

		const hasVideo = stream.getVideoTracks().length > 0;
		const hasAudio = stream.getAudioTracks().length > 0;
		if (hasVideo || !this.videoStream) {
			this.videoStream = stream;
			for (const el of this.videoElements) {
				if (el.srcObject !== stream) el.srcObject = stream;
			}
		}
		if (hasAudio && typeof document !== "undefined") {
			if (!this.audioEl) {
				this.audioEl = document.createElement("audio");
				this.audioEl.autoplay = true;
				this.audioEl.setAttribute("playsinline", "");
			}
			if (this.audioEl.srcObject !== stream) this.audioEl.srcObject = stream;
			void this.audioEl.play().catch(() => undefined);
		}
	}

	setSinkId(deviceId: string) {
		const el = this.audioEl as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
		if (el?.setSinkId) void el.setSinkId(deviceId).catch(() => undefined);
	}

	registerVideoElement(element: HTMLVideoElement) {
		this.videoElements.add(element);
		if (this.videoStream) element.srcObject = this.videoStream;
	}

	deregisterVideoElement(element?: HTMLVideoElement) {
		if (element) {
			this.videoElements.delete(element);
			element.srcObject = null;
		}
	}

	registerScreenshareVideoElement(element: HTMLVideoElement) {
		this.screenElements.add(element);
		if (this.screenStream) element.srcObject = this.screenStream;
	}

	deregisterScreenshareVideoElement(element: HTMLVideoElement) {
		this.screenElements.delete(element);
		element.srcObject = null;
	}

	dispose() {
		for (const el of this.videoElements) el.srcObject = null;
		for (const el of this.screenElements) el.srcObject = null;
		this.videoElements.clear();
		this.screenElements.clear();
		if (this.audioEl) {
			this.audioEl.pause();
			this.audioEl.srcObject = null;
			this.audioEl = null;
		}
	}
}

class SelfParticipant extends SimpleEmitter {
	id: string;
	userId: string;
	name: string;
	audioEnabled = false;
	videoEnabled = false;
	screenShareEnabled = false;
	private audioTrack: MediaStreamTrack | null = null;
	private videoTrack: MediaStreamTrack | null = null;
	private cameraStream: MediaStream | null = null;
	private screenStream: MediaStream | null = null;
	private videoElements = new Set<HTMLVideoElement>();
	private screenElements = new Set<HTMLVideoElement>();
	private selectedDevices: { audio?: MediaDeviceInfo; video?: MediaDeviceInfo; speaker?: MediaDeviceInfo } = {};
	private owner: OrbWebRtcClient;

	constructor(owner: OrbWebRtcClient, peerId: string, name: string) {
		super();
		this.owner = owner;
		this.id = peerId;
		this.userId = peerId;
		this.name = name;
	}

	setName(next: string) {
		this.name = next.trim() || "Guest";
		this.emit("participantsUpdate");
	}

	getTracks(): { audio: MediaStreamTrack | null; video: MediaStreamTrack | null; screen: MediaStreamTrack | null; cameraStream: MediaStream | null; screenStream: MediaStream | null } {
		return {
			audio: this.audioTrack,
			video: this.videoTrack,
			screen: this.screenStream?.getVideoTracks()[0] ?? null,
			cameraStream: this.cameraStream,
			screenStream: this.screenStream,
		};
	}

	async enableAudio() {
		if (!this.audioTrack || this.audioTrack.readyState === "ended") {
			const constraints: MediaStreamConstraints = {
				audio: this.selectedDevices.audio?.deviceId ? { deviceId: { exact: this.selectedDevices.audio.deviceId } } : true,
			};
			const stream = await navigator.mediaDevices.getUserMedia(constraints);
			this.audioTrack = stream.getAudioTracks()[0] ?? null;
			await this.owner.syncLocalTracks();
		}
		if (this.audioTrack) this.audioTrack.enabled = true;
		this.audioEnabled = Boolean(this.audioTrack);
		this.emit("audioUpdate");
		this.owner.queueHeartbeat();
	}

	async disableAudio() {
		if (this.audioTrack) this.audioTrack.enabled = false;
		this.audioEnabled = false;
		this.emit("audioUpdate");
		this.owner.queueHeartbeat();
	}

	async enableVideo() {
		if (!this.videoTrack || this.videoTrack.readyState === "ended") {
			const constraints: MediaStreamConstraints = {
				video: this.selectedDevices.video?.deviceId ? { deviceId: { exact: this.selectedDevices.video.deviceId } } : { width: { ideal: 1280 }, height: { ideal: 720 } },
			};
			const stream = await navigator.mediaDevices.getUserMedia(constraints);
			this.videoTrack = stream.getVideoTracks()[0] ?? null;
			this.cameraStream = stream;
			this.attachCameraPreview();
			await this.owner.syncLocalTracks();
		}
		if (this.videoTrack) this.videoTrack.enabled = true;
		this.videoEnabled = Boolean(this.videoTrack);
		this.emit("videoUpdate");
		this.owner.queueHeartbeat();
	}

	async disableVideo() {
		if (this.videoTrack) this.videoTrack.enabled = false;
		this.videoEnabled = false;
		this.emit("videoUpdate");
		this.owner.queueHeartbeat();
	}

	async enableScreenShare() {
		if (this.screenStream) return;
		const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
		const track = stream.getVideoTracks()[0];
		if (!track) return;
		track.onended = () => {
			void this.disableScreenShare();
		};
		this.screenStream = stream;
		this.screenShareEnabled = true;
		for (const el of this.screenElements) el.srcObject = stream;
		await this.owner.syncLocalTracks();
		this.emit("screenShareUpdate");
		this.owner.queueHeartbeat();
	}

	async disableScreenShare() {
		if (this.screenStream) {
			for (const track of this.screenStream.getTracks()) track.stop();
		}
		this.screenStream = null;
		this.screenShareEnabled = false;
		for (const el of this.screenElements) el.srcObject = null;
		await this.owner.syncLocalTracks();
		this.emit("screenShareUpdate");
		this.owner.queueHeartbeat();
	}

	async playAudio() {
		this.owner.resumeRemoteAudio();
	}

	registerVideoElement(element: HTMLVideoElement, _isSelfPreview?: boolean) {
		this.videoElements.add(element);
		if (this.cameraStream) element.srcObject = this.cameraStream;
	}

	deregisterVideoElement(element?: HTMLVideoElement, _isSelfPreview?: boolean) {
		if (element) {
			this.videoElements.delete(element);
			element.srcObject = null;
		}
	}

	registerScreenshareVideoElement(element: HTMLVideoElement) {
		this.screenElements.add(element);
		if (this.screenStream) element.srcObject = this.screenStream;
	}

	deregisterScreenshareVideoElement(element: HTMLVideoElement) {
		this.screenElements.delete(element);
		element.srcObject = null;
	}

	async getAudioDevices(): Promise<MediaDeviceInfo[]> {
		const list = await navigator.mediaDevices.enumerateDevices();
		return list.filter((d) => d.kind === "audioinput");
	}

	async getVideoDevices(): Promise<MediaDeviceInfo[]> {
		const list = await navigator.mediaDevices.enumerateDevices();
		return list.filter((d) => d.kind === "videoinput");
	}

	async getSpeakerDevices(): Promise<MediaDeviceInfo[]> {
		const list = await navigator.mediaDevices.enumerateDevices();
		return list.filter((d) => d.kind === "audiooutput");
	}

	getCurrentDevices() {
		return this.selectedDevices;
	}

	async setDevice(device: MediaDeviceInfo) {
		if (device.kind === "audioinput") {
			this.selectedDevices = { ...this.selectedDevices, audio: device };
			if (this.audioTrack) {
				this.audioTrack.stop();
				this.audioTrack = null;
				if (this.audioEnabled) await this.enableAudio();
			}
		} else if (device.kind === "videoinput") {
			this.selectedDevices = { ...this.selectedDevices, video: device };
			if (this.videoTrack) {
				this.videoTrack.stop();
				this.videoTrack = null;
				this.cameraStream = null;
				if (this.videoEnabled) await this.enableVideo();
			}
		} else if (device.kind === "audiooutput") {
			this.selectedDevices = { ...this.selectedDevices, speaker: device };
			this.owner.setOutputDevice(device.deviceId);
		}
		this.emit("deviceUpdate");
	}

	private attachCameraPreview() {
		if (!this.cameraStream) return;
		for (const el of this.videoElements) {
			if (el.srcObject !== this.cameraStream) el.srcObject = this.cameraStream;
		}
	}

	dispose() {
		this.audioTrack?.stop();
		this.videoTrack?.stop();
		if (this.screenStream) for (const t of this.screenStream.getTracks()) t.stop();
		for (const el of this.videoElements) el.srcObject = null;
		for (const el of this.screenElements) el.srcObject = null;
		this.videoElements.clear();
		this.screenElements.clear();
	}
}

class ParticipantsManager extends SimpleEmitter {
	joined = new Map<string, RemoteParticipant>() as Map<string, RemoteParticipant> & SimpleEmitter;
	private emitter = new SimpleEmitter();
	private owner: OrbWebRtcClient;

	constructor(owner: OrbWebRtcClient) {
		super();
		this.owner = owner;
		// Attach SimpleEmitter methods directly onto the Map instance to match RealtimeKit SDK's joined Map+Emitter shape.
		const mapObj = this.joined as Map<string, RemoteParticipant> & { on?: (e: string, l: Listener) => unknown; off?: (e: string, l: Listener) => unknown; emit?: (e: string, ...a: unknown[]) => void };
		mapObj.on = (e, l) => {
			this.emitter.on(e, l);
			return mapObj;
		};
		mapObj.off = (e, l) => {
			this.emitter.off(e, l);
			return mapObj;
		};
		mapObj.emit = (e, ...a) => this.emitter.emit(e, ...a);
	}

	emitJoinedEvent(event: string, ...args: unknown[]) {
		this.emitter.emit(event, ...args);
	}

	async broadcastMessage(type: string, payload: unknown) {
		await this.owner.sendBroadcast(type, payload);
	}
}

class ChatManager extends SimpleEmitter {
	messages: WebRtcChatMessage[] = [];
	private owner: OrbWebRtcClient;

	constructor(owner: OrbWebRtcClient) {
		super();
		this.owner = owner;
	}

	pushIncoming(msg: WebRtcChatMessage) {
		if (this.messages.some((m) => m.id === msg.id)) return;
		this.messages = [...this.messages, msg];
		this.emit("chatUpdate");
	}

	async sendTextMessage(text: string) {
		const trimmed = text.trim();
		if (!trimmed) return;
		const msg: WebRtcChatMessage = {
			id: crypto.randomUUID(),
			type: "text",
			userId: this.owner.self.userId,
			displayName: this.owner.self.name || "You",
			message: trimmed,
			time: new Date(),
		};
		this.messages = [...this.messages, msg];
		this.emit("chatUpdate");
		await this.owner.sendChatSignal(msg);
	}
}

export class OrbWebRtcClient {
	self: SelfParticipant;
	participants: ParticipantsManager;
	chat: ChatManager;

	private meetingId: string;
	private mode: string;
	private signature: string;
	private tenantSlug: string | null;
	private iceServers: IceServerConfig[];
	private peers = new Map<string, RTCPeerConnection>();
	private makingOffer = new Map<string, boolean>();
	private ignoreOffer = new Map<string, boolean>();
	private outgoingQueue: OutgoingSignal[] = [];
	private pollTimer: ReturnType<typeof setInterval> | null = null;
	private inFlight = false;
	private pendingFlush = false;
	private closed = false;
	private joinedRoom = false;

	constructor(options: {
		meetingId: string;
		peerId: string;
		name: string;
		mode: string;
		signature: string;
		tenantSlug: string | null;
		iceServers: IceServerConfig[];
		initialPeers: RemotePeerInfo[];
	}) {
		this.meetingId = options.meetingId;
		this.mode = options.mode;
		this.signature = options.signature;
		this.tenantSlug = options.tenantSlug;
		this.iceServers = options.iceServers;
		this.self = new SelfParticipant(this, options.peerId, options.name);
		this.participants = new ParticipantsManager(this);
		this.chat = new ChatManager(this);
		this.reconcilePeers(options.initialPeers);
	}

	private headers(): Record<string, string> {
		return {
			"Content-Type": "application/json",
			...(this.tenantSlug ? { "x-mailstorm-tenant": this.tenantSlug } : {}),
		};
	}

	async join() {
		if (this.closed) return;
		this.joinedRoom = true;
		await this.flushSignals();
		if (!this.pollTimer) {
			this.pollTimer = setInterval(() => {
				void this.flushSignals();
			}, 1200);
		}
		for (const peerId of this.participants.joined.keys()) {
			this.ensurePeerConnection(peerId);
		}
	}

	async leave() {
		if (this.closed) return;
		this.closed = true;
		if (this.pollTimer) {
			clearInterval(this.pollTimer);
			this.pollTimer = null;
		}
		for (const pc of this.peers.values()) pc.close();
		this.peers.clear();
		for (const participant of this.participants.joined.values()) participant.dispose();
		this.participants.joined.clear();
		this.participants.emitJoinedEvent("participantsCleared");
		this.self.dispose();
		await fetch("/api/plugins/calls-webrtc/leave", {
			method: "POST",
			headers: this.headers(),
			body: JSON.stringify({
				meetingId: this.meetingId,
				mode: this.mode,
				signature: this.signature,
				peerId: this.self.id,
			}),
			keepalive: true,
		}).catch(() => undefined);
	}

	queueHeartbeat() {
		if (!this.joinedRoom || this.closed) return;
		void this.flushSignals();
	}

	resumeRemoteAudio() {
		for (const p of this.participants.joined.values()) p.attachStream(new MediaStream());
	}

	setOutputDevice(deviceId: string) {
		for (const p of this.participants.joined.values()) p.setSinkId(deviceId);
	}

	async sendBroadcast(type: string, payload: unknown) {
		this.outgoingQueue.push({ to: "*", kind: "hand", payload: { type, payload } });
		await this.flushSignals();
	}

	async sendChatSignal(msg: WebRtcChatMessage) {
		this.outgoingQueue.push({
			to: "*",
			kind: "chat",
			payload: { id: msg.id, userId: msg.userId, displayName: msg.displayName, message: msg.message, time: msg.time.getTime() },
		});
		await this.flushSignals();
	}

	async syncLocalTracks() {
		const { audio, video, screen, cameraStream, screenStream } = this.self.getTracks();
		for (const pc of this.peers.values()) {
			const senders = pc.getSenders();
			const upsert = (track: MediaStreamTrack | null, stream: MediaStream | null, matchKind: "audio" | "video", excludeTrackId?: string | null) => {
				const existing = senders.find((s) => s.track?.kind === matchKind && s.track.id !== excludeTrackId);
				if (track && stream) {
					if (existing) void existing.replaceTrack(track);
					else pc.addTrack(track, stream);
				}
			};
			upsert(audio, audio ? new MediaStream([audio]) : null, "audio");
			upsert(video, cameraStream, "video", screen?.id);
			if (screen && screenStream) {
				const screenSender = senders.find((s) => s.track?.id === screen.id);
				if (!screenSender) pc.addTrack(screen, screenStream);
			} else {
				for (const s of senders) {
					if (s.track?.kind === "video" && s.track.id !== video?.id) {
						pc.removeTrack(s);
					}
				}
			}
		}
	}

	private async flushSignals() {
		if (this.closed) return;
		if (this.inFlight) {
			this.pendingFlush = true;
			return;
		}
		this.inFlight = true;
		const outgoing = this.outgoingQueue.splice(0, 32);
		try {
			const tracks = this.self.getTracks();
			const response = await fetch("/api/plugins/calls-webrtc/signal", {
				method: "POST",
				headers: this.headers(),
				body: JSON.stringify({
					meetingId: this.meetingId,
					mode: this.mode,
					signature: this.signature,
					peerId: this.self.id,
					name: this.self.name,
					audioEnabled: this.self.audioEnabled,
					videoEnabled: this.self.videoEnabled,
					screenShareEnabled: this.self.screenShareEnabled,
					screenStreamId: tracks.screenStream?.id ?? null,
					outgoing,
				}),
			});
			if (!response.ok) return;
			const data = (await response.json()) as { peers?: RemotePeerInfo[]; signals?: IncomingSignal[] };
			if (data.peers) this.reconcilePeers(data.peers);
			if (data.signals) {
				for (const sig of data.signals) await this.handleIncomingSignal(sig);
			}
		} catch {
			// Re-queue dropped signals except stale ICE noise so next poll retries.
		} finally {
			this.inFlight = false;
			if (this.pendingFlush && !this.closed) {
				this.pendingFlush = false;
				void this.flushSignals();
			}
		}
	}

	private reconcilePeers(serverPeers: RemotePeerInfo[]) {
		const nextIds = new Set(serverPeers.map((p) => p.id));
		let changed = false;

		for (const [id, participant] of this.participants.joined.entries()) {
			if (!nextIds.has(id)) {
				this.participants.joined.delete(id);
				participant.dispose();
				this.peers.get(id)?.close();
				this.peers.delete(id);
				this.participants.emitJoinedEvent("participantLeft", participant);
				changed = true;
			}
		}

		for (const info of serverPeers) {
			let participant = this.participants.joined.get(info.id);
			if (!participant) {
				participant = new RemoteParticipant(info);
				this.participants.joined.set(info.id, participant);
				this.participants.emitJoinedEvent("participantJoined", participant);
				changed = true;
			} else {
				participant.updateFromServer(info);
				changed = true;
			}
			if (this.joinedRoom) this.ensurePeerConnection(info.id);
		}

		if (changed) this.participants.emitJoinedEvent("participantsUpdate");
	}

	private ensurePeerConnection(remoteId: string): RTCPeerConnection {
		const existing = this.peers.get(remoteId);
		if (existing) return existing;

		const pc = new RTCPeerConnection({ iceServers: this.iceServers });
		this.peers.set(remoteId, pc);
		this.makingOffer.set(remoteId, false);
		this.ignoreOffer.set(remoteId, false);

		const { audio, video, cameraStream, screen, screenStream } = this.self.getTracks();
		if (audio) pc.addTrack(audio, new MediaStream([audio]));
		if (video && cameraStream) pc.addTrack(video, cameraStream);
		if (screen && screenStream) pc.addTrack(screen, screenStream);

		pc.onicecandidate = (event) => {
			if (event.candidate) {
				this.outgoingQueue.push({ to: remoteId, kind: "ice", payload: event.candidate.toJSON() });
				this.queueHeartbeat();
			}
		};

		pc.ontrack = (event) => {
			const stream = event.streams[0] ?? new MediaStream([event.track]);
			const participant = this.participants.joined.get(remoteId);
			if (participant) {
				participant.attachStream(stream);
				if (this.self.getCurrentDevices().speaker?.deviceId) {
					participant.setSinkId(this.self.getCurrentDevices().speaker!.deviceId);
				}
				this.participants.emitJoinedEvent("participantsUpdate");
			}
		};

		pc.onnegotiationneeded = async () => {
			try {
				this.makingOffer.set(remoteId, true);
				await pc.setLocalDescription();
				this.outgoingQueue.push({ to: remoteId, kind: "offer", payload: pc.localDescription });
				this.queueHeartbeat();
			} catch {
				// Ignore transient negotiation race; polite-peer resolves cleanly.
			} finally {
				this.makingOffer.set(remoteId, false);
			}
		};

		return pc;
	}

	private async handleIncomingSignal(sig: IncomingSignal) {
		if (sig.kind === "chat") {
			const p = sig.payload as { id?: string; userId?: string; displayName?: string; message?: string; time?: number } | null;
			if (p?.id && p.message) {
				this.chat.pushIncoming({
					id: p.id,
					type: "text",
					userId: p.userId ?? sig.from,
					displayName: p.displayName ?? "Guest",
					message: p.message,
					time: new Date(p.time ?? Date.now()),
				});
			}
			return;
		}
		if (sig.kind === "hand") {
			const p = sig.payload as { type?: string; payload?: unknown } | null;
			if (p?.type) {
				this.participants.emit("broadcastedMessage", { type: p.type, payload: p.payload, peerId: sig.from });
			}
			return;
		}

		const pc = this.ensurePeerConnection(sig.from);
		if (sig.kind === "ice") {
			try {
				await pc.addIceCandidate(sig.payload as RTCIceCandidateInit);
			} catch {
				// Ignore late ICE candidates after remote offer rollback.
			}
			return;
		}

		const desc = sig.payload as RTCSessionDescriptionInit;
		const polite = this.self.id > sig.from;
		const offerCollision = desc.type === "offer" && (this.makingOffer.get(sig.from) || pc.signalingState !== "stable");
		const ignore = !polite && offerCollision;
		this.ignoreOffer.set(sig.from, ignore);
		if (ignore) return;

		await pc.setRemoteDescription(desc);
		if (desc.type === "offer") {
			await pc.setLocalDescription();
			this.outgoingQueue.push({ to: sig.from, kind: "answer", payload: pc.localDescription });
			this.queueHeartbeat();
		}
	}
}
