"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert, Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, IconButton, Input, Spinner, Switch, Textarea, apiFetch, cn } from "@mailorb/plugin-sdk/ui";
import { Check, CheckCircle2, Clock, Copy, ExternalLink, LockKeyhole, MessageCircle, Plus, RotateCcw, Send, Share2, Trash2, X } from "@mailorb/plugin-sdk/host/components/icons";
import type { SlideItem, SlideTheme } from "./canvas-types";

export type DeckVersion = {
	id: string;
	deckId: string;
	label: string;
	theme: SlideTheme;
	slides: SlideItem[];
	createdBy: string;
	createdAt: number;
};

export type DeckComment = {
	id: string;
	deckId: string;
	slideId: string;
	authorId: string;
	authorName: string;
	body: string;
	resolved: boolean;
	createdAt: number;
};

export function SlideVersionHistoryDrawer({
	deckId,
	open,
	onClose,
	onBeforeCreate,
	onRestored,
}: {
	deckId: string;
	open: boolean;
	onClose: () => void;
	onBeforeCreate: () => Promise<void>;
	onRestored: (theme: SlideTheme, slides: SlideItem[], updatedAt: number) => void;
}) {
	const [versions, setVersions] = useState<DeckVersion[]>([]);
	const [loading, setLoading] = useState(false);
	const [busy, setBusy] = useState(false);
	const [label, setLabel] = useState("");
	const [error, setError] = useState<string | null>(null);

	const load = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const res = await apiFetch(`/api/slides/${encodeURIComponent(deckId)}/versions`, { cache: "no-store" });
			const data = (await res.json()) as { versions?: DeckVersion[]; error?: string };
			if (!res.ok) throw new Error(data.error ?? "Failed to load version history");
			setVersions(data.versions ?? []);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to load versions");
		} finally {
			setLoading(false);
		}
	}, [deckId]);

	useEffect(() => {
		if (open) void load();
	}, [open, load]);

	async function saveSnapshot() {
		setBusy(true);
		setError(null);
		try {
			await onBeforeCreate();
			const res = await apiFetch(`/api/slides/${encodeURIComponent(deckId)}/versions`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ label: label.trim() || `Checkpoint ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` }),
			});
			const data = (await res.json()) as { version?: DeckVersion; error?: string };
			if (!res.ok || !data.version) throw new Error(data.error ?? "Could not save snapshot");
			setLabel("");
			setVersions((prev) => [data.version!, ...prev]);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not save snapshot");
		} finally {
			setBusy(false);
		}
	}

	async function restore(vid: string) {
		setBusy(true);
		setError(null);
		try {
			const res = await apiFetch(`/api/slides/${encodeURIComponent(deckId)}/versions/${encodeURIComponent(vid)}/restore`, { method: "POST" });
			const data = (await res.json()) as { deck?: { theme: SlideTheme; slides: SlideItem[]; updatedAt: number }; error?: string };
			if (!res.ok || !data.deck) throw new Error(data.error ?? "Restore failed");
			onRestored(data.deck.theme, data.deck.slides, data.deck.updatedAt);
			onClose();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Restore failed");
		} finally {
			setBusy(false);
		}
	}

	if (!open) return null;

	return (
		<aside className="flex h-full w-80 shrink-0 flex-col border-l border-line bg-surface print:hidden max-md:fixed max-md:inset-y-0 max-md:right-0 max-md:z-40 max-md:shadow-xl">
			<div className="flex items-center justify-between border-b border-line px-4 py-3">
				<div className="flex items-center gap-2">
					<Clock className="size-4 text-[#B06000]" />
					<span className="text-sm font-medium text-fg">Version history</span>
				</div>
				<IconButton aria-label="Close version history" onClick={onClose}>
					<X className="size-4" />
				</IconButton>
			</div>
			<div className="border-b border-line-subtle p-3 space-y-2">
				<div className="flex items-center gap-1.5">
					<Input
						value={label}
						onChange={(e) => setLabel(e.target.value)}
						placeholder="Name current version…"
						className="h-8 flex-1 text-xs"
						onKeyDown={(e) => {
							if (e.key === "Enter") {
								e.preventDefault();
								void saveSnapshot();
							}
						}}
					/>
					<Button size="sm" disabled={busy} onClick={() => void saveSnapshot()}>
						<Plus className="size-3.5" />
						Save
					</Button>
				</div>
				{error ? <Alert tone="danger">{error}</Alert> : null}
			</div>
			<div className="flex-1 overflow-y-auto p-3 space-y-2">
				{loading ? (
					<div className="flex justify-center py-8"><Spinner /></div>
				) : versions.length === 0 ? (
					<div className="rounded-lg border border-dashed border-line p-4 text-center text-xs text-fg-muted">
						No saved versions yet. Save checkpoints before major deck edits.
					</div>
				) : (
					versions.map((v) => (
						<div key={v.id} className="rounded-lg border border-line-subtle bg-canvas p-3">
							<p className="truncate text-sm font-medium text-fg">{v.label}</p>
							<p className="text-[11px] text-fg-muted">
								{new Date(v.createdAt).toLocaleString()} · {v.slides.length} slides
							</p>
							<div className="mt-2">
								<Button size="sm" variant="secondary" disabled={busy} onClick={() => void restore(v.id)} className="h-7 px-2.5 text-xs">
									<RotateCcw className="size-3" />
									Restore version
								</Button>
							</div>
						</div>
					))
				)}
			</div>
		</aside>
	);
}

export function SlideCommentsDrawer({
	deckId,
	slideId,
	slideNumber,
	open,
	onClose,
	onOpenCountChange,
}: {
	deckId: string;
	slideId: string;
	slideNumber: number;
	open: boolean;
	onClose: () => void;
	onOpenCountChange?: (count: number) => void;
}) {
	const [comments, setComments] = useState<DeckComment[]>([]);
	const [loading, setLoading] = useState(false);
	const [body, setBody] = useState("");
	const [allSlides, setAllSlides] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const load = useCallback(async () => {
		setLoading(true);
		try {
			const res = await apiFetch(`/api/slides/${encodeURIComponent(deckId)}/comments`, { cache: "no-store" });
			const data = (await res.json()) as { comments?: DeckComment[]; error?: string };
			if (!res.ok) throw new Error(data.error ?? "Failed to load comments");
			const list = data.comments ?? [];
			setComments(list);
			onOpenCountChange?.(list.filter((c) => !c.resolved).length);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to load comments");
		} finally {
			setLoading(false);
		}
	}, [deckId, onOpenCountChange]);

	useEffect(() => {
		void load();
	}, [load]);

	async function addComment() {
		if (!body.trim()) return;
		setBusy(true);
		setError(null);
		try {
			const res = await apiFetch(`/api/slides/${encodeURIComponent(deckId)}/comments`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ slideId, body: body.trim() }),
			});
			const data = (await res.json()) as { comment?: DeckComment; error?: string };
			if (!res.ok || !data.comment) throw new Error(data.error ?? "Could not add comment");
			const next = [data.comment, ...comments];
			setComments(next);
			onOpenCountChange?.(next.filter((c) => !c.resolved).length);
			setBody("");
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not add comment");
		} finally {
			setBusy(false);
		}
	}

	async function toggleResolve(c: DeckComment) {
		const res = await apiFetch(`/api/slides/${encodeURIComponent(deckId)}/comments/${encodeURIComponent(c.id)}`, {
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ resolved: !c.resolved }),
		});
		if (!res.ok) return;
		const next = comments.map((item) => (item.id === c.id ? { ...item, resolved: !item.resolved } : item));
		setComments(next);
		onOpenCountChange?.(next.filter((item) => !item.resolved).length);
	}

	async function removeComment(cid: string) {
		const res = await apiFetch(`/api/slides/${encodeURIComponent(deckId)}/comments/${encodeURIComponent(cid)}`, { method: "DELETE" });
		if (!res.ok) return;
		const next = comments.filter((item) => item.id !== cid);
		setComments(next);
		onOpenCountChange?.(next.filter((item) => !item.resolved).length);
	}

	if (!open) return null;

	const visible = allSlides ? comments : comments.filter((c) => c.slideId === slideId);

	return (
		<aside className="flex h-full w-80 shrink-0 flex-col border-l border-line bg-surface print:hidden max-md:fixed max-md:inset-y-0 max-md:right-0 max-md:z-40 max-md:shadow-xl">
			<div className="flex items-center justify-between border-b border-line px-4 py-3">
				<div className="flex items-center gap-2">
					<MessageCircle className="size-4 text-[#B06000]" />
					<span className="text-sm font-medium text-fg">Slide {slideNumber} comments</span>
				</div>
				<div className="flex items-center gap-2">
					<button type="button" onClick={() => setAllSlides((v) => !v)} className="text-xs text-fg-muted hover:text-fg">
						{allSlides ? "This slide" : "All slides"}
					</button>
					<IconButton aria-label="Close comments" onClick={onClose}>
						<X className="size-4" />
					</IconButton>
				</div>
			</div>
			<div className="border-b border-line-subtle p-3 space-y-2">
				<Textarea rows={2} value={body} onChange={(e) => setBody(e.target.value)} placeholder={`Comment on Slide ${slideNumber}…`} className="text-xs" />
				<div className="flex justify-end">
					<Button size="sm" disabled={busy || !body.trim()} onClick={() => void addComment()}>
						<Send className="size-3.5" />
						Post
					</Button>
				</div>
				{error ? <Alert tone="danger">{error}</Alert> : null}
			</div>
			<div className="flex-1 overflow-y-auto p-3 space-y-2">
				{loading ? (
					<div className="flex justify-center py-8"><Spinner /></div>
				) : visible.length === 0 ? (
					<div className="rounded-lg border border-dashed border-line p-4 text-center text-xs text-fg-muted">
						No comments {allSlides ? "in this deck" : "on this slide"} yet.
					</div>
				) : (
					visible.map((c) => (
						<div key={c.id} className={cn("rounded-lg border border-line-subtle bg-canvas p-3", c.resolved && "opacity-60")}>
							<div className="flex items-start justify-between gap-2">
								<div>
									<p className="text-xs font-medium text-fg">{c.authorName}</p>
									<p className="text-[10px] text-fg-muted">{new Date(c.createdAt).toLocaleString()}</p>
								</div>
								<div className="flex items-center gap-0.5">
									<IconButton onClick={() => void toggleResolve(c)} aria-label="Resolve comment">
										<CheckCircle2 className={cn("size-3.5", c.resolved ? "text-success" : "text-fg-muted")} />
									</IconButton>
									<IconButton onClick={() => void removeComment(c.id)} aria-label="Delete comment">
										<Trash2 className="size-3.5 text-fg-muted" />
									</IconButton>
								</div>
							</div>
							<p className="mt-1.5 whitespace-pre-wrap text-xs text-fg-body">{c.body}</p>
						</div>
					))
				)}
			</div>
		</aside>
	);
}

export function ShareDeckDialog({
	deckId,
	title,
	shareToken,
	open,
	onClose,
	onShareTokenChange,
}: {
	deckId: string;
	title: string;
	shareToken: string | null;
	open: boolean;
	onClose: () => void;
	onShareTokenChange: (token: string | null) => void;
}) {
	const [busy, setBusy] = useState(false);
	const [copied, setCopied] = useState(false);
	const publicUrl = shareToken && typeof window !== "undefined" ? `${window.location.origin}/s/${shareToken}` : "";

	async function updateShare(payload: { enabled?: boolean; regenerate?: boolean }) {
		setBusy(true);
		try {
			const res = await apiFetch(`/api/slides/${encodeURIComponent(deckId)}/share`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(payload),
			});
			const data = (await res.json()) as { shareToken?: string | null };
			if (res.ok) onShareTokenChange(data.shareToken ?? null);
		} finally {
			setBusy(false);
		}
	}

	return (
		<Dialog open={open} onOpenChange={(o) => !o && onClose()}>
			<DialogContent className="max-w-md">
				<DialogHeader>
					<DialogTitle className="flex items-center gap-2">
						<Share2 className="size-4 text-[#B06000]" />
						Share “{title}”
					</DialogTitle>
					<DialogDescription>Share a public slideshow view link with anyone — no login required.</DialogDescription>
				</DialogHeader>
				<div className="mt-4 space-y-4">
					<div className="flex items-center justify-between rounded-lg border border-line bg-surface-subtle px-3.5 py-2.5">
						<div className="flex items-center gap-2.5">
							<LockKeyhole className={cn("size-4", shareToken ? "text-success" : "text-fg-muted")} />
							<div>
								<p className="text-sm font-medium text-fg">{shareToken ? "Public slideshow link active" : "Private presentation"}</p>
								<p className="text-xs text-fg-muted">{shareToken ? "Anyone with the link can view slides" : "Turn on to share"}</p>
							</div>
						</div>
						<Switch checked={Boolean(shareToken)} disabled={busy} onCheckedChange={(checked) => void updateShare({ enabled: checked })} />
					</div>
					{shareToken ? (
						<div className="space-y-2">
							<div className="flex items-center gap-2">
								<Input readOnly value={publicUrl} className="font-mono text-xs" />
								<Button
									size="sm"
									variant="secondary"
									onClick={() => {
										void navigator.clipboard.writeText(publicUrl);
										setCopied(true);
										window.setTimeout(() => setCopied(false), 1800);
									}}
								>
									{copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
									{copied ? "Copied" : "Copy"}
								</Button>
							</div>
							<div className="flex items-center justify-between text-xs">
								<button type="button" disabled={busy} onClick={() => void updateShare({ regenerate: true })} className="text-fg-muted hover:text-fg">
									Reset share link
								</button>
								<a href={publicUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
									Open published deck
									<ExternalLink className="size-3" />
								</a>
							</div>
						</div>
					) : null}
				</div>
			</DialogContent>
		</Dialog>
	);
}
