"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert, Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Field, IconButton, Input, Spinner, Switch, Textarea, apiFetch, cn } from "@mailorb/plugin-sdk/ui";
import { Check, CheckCircle2, Clock, Copy, ExternalLink, LockKeyhole, MessageCircle, Plus, RotateCcw, Send, Share2, Trash2, X } from "@mailorb/plugin-sdk/host/components/icons";

export type DocSettings = {
	pageSize?: "letter" | "a4" | "pageless";
	orientation?: "portrait" | "landscape";
	margins?: "normal" | "narrow" | "wide";
	pageColor?: string;
};

export type DocVersion = {
	id: string;
	docId: string;
	label: string;
	content: string;
	createdBy: string;
	createdAt: number;
};

export type DocComment = {
	id: string;
	docId: string;
	authorId: string;
	authorName: string;
	quote: string;
	body: string;
	resolved: boolean;
	createdAt: number;
};

const PAGE_COLORS = ["#FFFFFF", "#FFFDF7", "#F8F9FA", "#E8F0FE", "#E6F4EA", "#FEF7E0", "#F3E8FD", "#202124"];

function stripTags(html: string): string {
	return html.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export function VersionHistoryDrawer({
	docId,
	open,
	onClose,
	onRestored,
	onBeforeCreate,
}: {
	docId: string;
	open: boolean;
	onClose: () => void;
	onRestored: (content: string, updatedAt: number) => void;
	onBeforeCreate: () => Promise<void>;
}) {
	const [versions, setVersions] = useState<DocVersion[]>([]);
	const [loading, setLoading] = useState(false);
	const [busy, setBusy] = useState(false);
	const [label, setLabel] = useState("");
	const [previewId, setPreviewId] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	const load = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const res = await apiFetch(`/api/docs/${encodeURIComponent(docId)}/versions`, { cache: "no-store" });
			const body = (await res.json()) as { versions?: DocVersion[]; error?: string };
			if (!res.ok) throw new Error(body.error ?? "Failed to load version history");
			setVersions(body.versions ?? []);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to load version history");
		} finally {
			setLoading(false);
		}
	}, [docId]);

	useEffect(() => {
		if (open) void load();
	}, [open, load]);

	async function createSnapshot() {
		setBusy(true);
		setError(null);
		try {
			await onBeforeCreate();
			const res = await apiFetch(`/api/docs/${encodeURIComponent(docId)}/versions`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ label: label.trim() || `Version ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` }),
			});
			const body = (await res.json()) as { version?: DocVersion; error?: string };
			if (!res.ok || !body.version) throw new Error(body.error ?? "Could not save snapshot");
			setLabel("");
			setVersions((prev) => [body.version!, ...prev]);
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
			const res = await apiFetch(`/api/docs/${encodeURIComponent(docId)}/versions/${encodeURIComponent(vid)}/restore`, { method: "POST" });
			const body = (await res.json()) as { document?: { content: string; updatedAt: number }; error?: string };
			if (!res.ok || !body.document) throw new Error(body.error ?? "Could not restore version");
			onRestored(body.document.content, body.document.updatedAt);
			onClose();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not restore version");
		} finally {
			setBusy(false);
		}
	}

	if (!open) return null;

	return (
		<aside className="flex h-full w-80 shrink-0 flex-col border-l border-line bg-surface print:hidden max-md:fixed max-md:inset-y-0 max-md:right-0 max-md:z-40 max-md:shadow-xl">
			<div className="flex items-center justify-between border-b border-line px-4 py-3">
				<div className="flex items-center gap-2">
					<Clock className="size-4 text-accent" />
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
						placeholder="Name current version..."
						className="h-8 flex-1 text-xs"
						onKeyDown={(e) => {
							if (e.key === "Enter") {
								e.preventDefault();
								void createSnapshot();
							}
						}}
					/>
					<Button size="sm" disabled={busy} onClick={() => void createSnapshot()}>
						<Plus className="size-3.5" />
						Save
					</Button>
				</div>
				{error ? <Alert tone="danger">{error}</Alert> : null}
			</div>
			<div className="flex-1 overflow-y-auto p-3 space-y-2">
				{loading ? (
					<div className="flex justify-center py-8">
						<Spinner />
					</div>
				) : versions.length === 0 ? (
					<div className="rounded-lg border border-dashed border-line p-4 text-center text-xs text-fg-muted">
						No saved versions yet. Save a named checkpoint to restore anytime.
					</div>
				) : (
					versions.map((v) => {
						const expanded = previewId === v.id;
						return (
							<div key={v.id} className="rounded-lg border border-line-subtle bg-canvas p-3">
								<div className="flex items-start justify-between gap-2">
									<div className="min-w-0">
										<p className="truncate text-sm font-medium text-fg">{v.label}</p>
										<p className="text-[11px] text-fg-muted">
											{new Date(v.createdAt).toLocaleString()} · {v.createdBy}
										</p>
									</div>
								</div>
								{expanded ? (
									<p className="mt-2 line-clamp-4 rounded bg-surface p-2 text-xs text-fg-body">
										{stripTags(v.content) || "(Empty document)"}
									</p>
								) : null}
								<div className="mt-2.5 flex items-center gap-2">
									<Button size="sm" variant="secondary" disabled={busy} onClick={() => void restore(v.id)} className="h-7 px-2.5 text-xs">
										<RotateCcw className="size-3" />
										Restore
									</Button>
									<button
										type="button"
										onClick={() => setPreviewId(expanded ? null : v.id)}
										className="text-xs text-accent hover:underline"
									>
										{expanded ? "Hide preview" : "Preview"}
									</button>
								</div>
							</div>
						);
					})
				)}
			</div>
		</aside>
	);
}

export function CommentsDrawer({
	docId,
	open,
	selectedQuote,
	onClose,
	onOpenCountChange,
}: {
	docId: string;
	open: boolean;
	selectedQuote: string;
	onClose: () => void;
	onOpenCountChange?: (count: number) => void;
}) {
	const [comments, setComments] = useState<DocComment[]>([]);
	const [loading, setLoading] = useState(false);
	const [body, setBody] = useState("");
	const [showResolved, setShowResolved] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const load = useCallback(async () => {
		setLoading(true);
		try {
			const res = await apiFetch(`/api/docs/${encodeURIComponent(docId)}/comments`, { cache: "no-store" });
			const data = (await res.json()) as { comments?: DocComment[]; error?: string };
			if (!res.ok) throw new Error(data.error ?? "Failed to load comments");
			const list = data.comments ?? [];
			setComments(list);
			onOpenCountChange?.(list.filter((c) => !c.resolved).length);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to load comments");
		} finally {
			setLoading(false);
		}
	}, [docId, onOpenCountChange]);

	useEffect(() => {
		void load();
	}, [load]);

	async function addComment() {
		if (!body.trim()) return;
		setBusy(true);
		setError(null);
		try {
			const res = await apiFetch(`/api/docs/${encodeURIComponent(docId)}/comments`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ quote: selectedQuote.slice(0, 240), body: body.trim() }),
			});
			const data = (await res.json()) as { comment?: DocComment; error?: string };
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

	async function toggleResolve(c: DocComment) {
		try {
			const res = await apiFetch(`/api/docs/${encodeURIComponent(docId)}/comments/${encodeURIComponent(c.id)}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ resolved: !c.resolved }),
			});
			if (!res.ok) return;
			const next = comments.map((item) => (item.id === c.id ? { ...item, resolved: !item.resolved } : item));
			setComments(next);
			onOpenCountChange?.(next.filter((item) => !item.resolved).length);
		} catch {
			/* ignore */
		}
	}

	async function removeComment(cid: string) {
		try {
			const res = await apiFetch(`/api/docs/${encodeURIComponent(docId)}/comments/${encodeURIComponent(cid)}`, { method: "DELETE" });
			if (!res.ok) return;
			const next = comments.filter((item) => item.id !== cid);
			setComments(next);
			onOpenCountChange?.(next.filter((item) => !item.resolved).length);
		} catch {
			/* ignore */
		}
	}

	if (!open) return null;

	const visible = showResolved ? comments : comments.filter((c) => !c.resolved);

	return (
		<aside className="flex h-full w-80 shrink-0 flex-col border-l border-line bg-surface print:hidden max-md:fixed max-md:inset-y-0 max-md:right-0 max-md:z-40 max-md:shadow-xl">
			<div className="flex items-center justify-between border-b border-line px-4 py-3">
				<div className="flex items-center gap-2">
					<MessageCircle className="size-4 text-accent" />
					<span className="text-sm font-medium text-fg">Comments</span>
				</div>
				<div className="flex items-center gap-2">
					<button type="button" onClick={() => setShowResolved((v) => !v)} className="text-xs text-fg-muted hover:text-fg">
						{showResolved ? "Hide resolved" : "Show resolved"}
					</button>
					<IconButton aria-label="Close comments" onClick={onClose}>
						<X className="size-4" />
					</IconButton>
				</div>
			</div>
			<div className="border-b border-line-subtle p-3 space-y-2">
				{selectedQuote ? (
					<div className="rounded border-l-2 border-[#F4B400] bg-[#FEF7E0] px-2.5 py-1.5 text-xs text-[#3C4043] dark:bg-amber-500/10 dark:text-amber-200">
						“{selectedQuote.slice(0, 140)}{selectedQuote.length > 140 ? "…" : ""}”
					</div>
				) : null}
				<Textarea
					rows={2}
					value={body}
					onChange={(e) => setBody(e.target.value)}
					placeholder="Add a comment..."
					className="text-xs"
				/>
				<div className="flex justify-end">
					<Button size="sm" disabled={busy || !body.trim()} onClick={() => void addComment()}>
						<Send className="size-3.5" />
						Comment
					</Button>
				</div>
				{error ? <Alert tone="danger">{error}</Alert> : null}
			</div>
			<div className="flex-1 overflow-y-auto p-3 space-y-2.5">
				{loading ? (
					<div className="flex justify-center py-8">
						<Spinner />
					</div>
				) : visible.length === 0 ? (
					<div className="rounded-lg border border-dashed border-line p-4 text-center text-xs text-fg-muted">
						Select text in the document and add a comment for reviewers.
					</div>
				) : (
					visible.map((c) => (
						<div key={c.id} className={cn("rounded-lg border border-line-subtle bg-canvas p-3", c.resolved && "opacity-60")}>
							<div className="flex items-start justify-between gap-2">
								<div className="min-w-0">
									<p className="text-xs font-medium text-fg">{c.authorName}</p>
									<p className="text-[10px] text-fg-muted">{new Date(c.createdAt).toLocaleString()}</p>
								</div>
								<div className="flex items-center gap-0.5">
									<IconButton title={c.resolved ? "Reopen" : "Resolve"} aria-label={c.resolved ? "Reopen comment" : "Resolve comment"} onClick={() => void toggleResolve(c)}>
										<CheckCircle2 className={cn("size-3.5", c.resolved ? "text-success" : "text-fg-muted")} />
									</IconButton>
									<IconButton title="Delete comment" aria-label="Delete comment" onClick={() => void removeComment(c.id)}>
										<Trash2 className="size-3.5 text-fg-muted" />
									</IconButton>
								</div>
							</div>
							{c.quote ? (
								<p className="mt-1.5 border-l-2 border-[#F4B400] pl-2 text-[11px] italic text-fg-muted">
									“{c.quote}”
								</p>
							) : null}
							<p className="mt-1.5 whitespace-pre-wrap text-xs text-fg-body">{c.body}</p>
						</div>
					))
				)}
			</div>
		</aside>
	);
}

export function ShareDocDialog({
	docId,
	title,
	shareToken,
	open,
	onClose,
	onShareTokenChange,
}: {
	docId: string;
	title: string;
	shareToken: string | null;
	open: boolean;
	onClose: () => void;
	onShareTokenChange: (token: string | null) => void;
}) {
	const [busy, setBusy] = useState(false);
	const [copied, setCopied] = useState(false);
	const publicUrl = shareToken && typeof window !== "undefined" ? `${window.location.origin}/doc/${shareToken}` : "";

	async function updateShare(payload: { enabled?: boolean; regenerate?: boolean }) {
		setBusy(true);
		try {
			const res = await apiFetch(`/api/docs/${encodeURIComponent(docId)}/share`, {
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

	function copyLink() {
		if (!publicUrl) return;
		void navigator.clipboard.writeText(publicUrl);
		setCopied(true);
		window.setTimeout(() => setCopied(false), 1800);
	}

	return (
		<Dialog open={open} onOpenChange={(o) => !o && onClose()}>
			<DialogContent className="max-w-md">
				<DialogHeader>
					<DialogTitle className="flex items-center gap-2">
						<Share2 className="size-4 text-accent" />
						Share “{title}”
					</DialogTitle>
					<DialogDescription>Publish a read-only web link anyone can view without signing in.</DialogDescription>
				</DialogHeader>
				<div className="mt-4 space-y-4">
					<div className="flex items-center justify-between rounded-lg border border-line bg-surface-subtle px-3.5 py-2.5">
						<div className="flex items-center gap-2.5">
							<LockKeyhole className={cn("size-4", shareToken ? "text-success" : "text-fg-muted")} />
							<div>
								<p className="text-sm font-medium text-fg">{shareToken ? "Public read-only link active" : "Restricted to you"}</p>
								<p className="text-xs text-fg-muted">{shareToken ? "Anyone with the link can view" : "Enable link sharing below"}</p>
							</div>
						</div>
						<Switch checked={Boolean(shareToken)} disabled={busy} onCheckedChange={(checked) => void updateShare({ enabled: checked })} />
					</div>
					{shareToken ? (
						<div className="space-y-2">
							<div className="flex items-center gap-2">
								<Input readOnly value={publicUrl} className="font-mono text-xs" />
								<Button size="sm" variant="secondary" onClick={copyLink}>
									{copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
									{copied ? "Copied" : "Copy"}
								</Button>
							</div>
							<div className="flex items-center justify-between text-xs">
								<button type="button" disabled={busy} onClick={() => void updateShare({ regenerate: true })} className="text-fg-muted hover:text-fg">
									Reset link token
								</button>
								<a href={publicUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
									Open published view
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

export function PageSetupDialog({
	open,
	settings,
	onClose,
	onApply,
}: {
	open: boolean;
	settings: DocSettings;
	onClose: () => void;
	onApply: (next: DocSettings) => void;
}) {
	const [draft, setDraft] = useState<DocSettings>(settings);
	useEffect(() => {
		if (open) setDraft(settings);
	}, [open, settings]);

	return (
		<Dialog open={open} onOpenChange={(o) => !o && onClose()}>
			<DialogContent className="max-w-md">
				<DialogHeader>
					<DialogTitle>Page setup</DialogTitle>
					<DialogDescription>Configure paper size, orientation, margins, and page color.</DialogDescription>
				</DialogHeader>
				<div className="mt-4 space-y-4">
					<Field label="Format" htmlFor="doc-page-format">
						<div id="doc-page-format" className="grid grid-cols-3 gap-2">
							{(["letter", "a4", "pageless"] as const).map((sz) => (
								<button
									key={sz}
									type="button"
									onClick={() => setDraft((d) => ({ ...d, pageSize: sz }))}
									className={cn(
										"rounded-md border px-3 py-2 text-xs font-medium capitalize",
										(draft.pageSize ?? "letter") === sz ? "border-primary bg-primary/10 text-accent" : "border-line text-fg-body hover:bg-surface-hover",
									)}
								>
									{sz === "a4" ? "A4" : sz}
								</button>
							))}
						</div>
					</Field>
					{(draft.pageSize ?? "letter") !== "pageless" ? (
						<div className="grid grid-cols-2 gap-3">
							<Field label="Orientation" htmlFor="doc-page-orientation">
								<div id="doc-page-orientation" className="flex gap-1.5">
									{(["portrait", "landscape"] as const).map((ori) => (
										<button
											key={ori}
											type="button"
											onClick={() => setDraft((d) => ({ ...d, orientation: ori }))}
											className={cn(
												"flex-1 rounded-md border px-2 py-1.5 text-xs capitalize",
												(draft.orientation ?? "portrait") === ori ? "border-primary bg-primary/10 text-accent" : "border-line text-fg-body",
											)}
										>
											{ori}
										</button>
									))}
								</div>
							</Field>
							<Field label="Margins" htmlFor="doc-page-margins">
								<div id="doc-page-margins" className="flex gap-1.5">
									{(["narrow", "normal", "wide"] as const).map((m) => (
										<button
											key={m}
											type="button"
											onClick={() => setDraft((d) => ({ ...d, margins: m }))}
											className={cn(
												"flex-1 rounded-md border px-2 py-1.5 text-xs capitalize",
												(draft.margins ?? "normal") === m ? "border-primary bg-primary/10 text-accent" : "border-line text-fg-body",
											)}
										>
											{m}
										</button>
									))}
								</div>
							</Field>
						</div>
					) : null}
					<Field label="Page color" htmlFor="doc-page-color">
						<div id="doc-page-color" className="flex flex-wrap gap-2">
							{PAGE_COLORS.map((hex) => (
								<button
									key={hex}
									type="button"
									onClick={() => setDraft((d) => ({ ...d, pageColor: hex }))}
									className={cn("size-7 rounded-full border border-line", (draft.pageColor ?? "#FFFFFF") === hex && "ring-2 ring-primary ring-offset-2")}
									style={{ backgroundColor: hex }}
									aria-label={`Page color ${hex}`}
								/>
							))}
						</div>
					</Field>
					<div className="flex justify-end gap-2 pt-2">
						<Button variant="ghost" onClick={onClose}>
							Cancel
						</Button>
						<Button
							onClick={() => {
								onApply(draft);
								onClose();
							}}
						>
							OK
						</Button>
					</div>
				</div>
			</DialogContent>
		</Dialog>
	);
}
