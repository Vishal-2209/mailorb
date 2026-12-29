"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { confirmDestructive, Alert, Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, EmptyState, Field, IconButton, Input, Panel, SkeletonRows, Table, apiFetch, zLayer } from "@mailorb/plugin-sdk/ui";
import { useAssistantPanel } from "@mailorb/plugin-sdk/host/components/agent/use-assistant-panel";
import { AppToaster } from "@mailorb/plugin-sdk/host/components/app-toaster";
import { ComposeProvider } from "@mailorb/plugin-sdk/host/components/compose/compose-context";
import { FloatingComposer } from "@mailorb/plugin-sdk/host/components/compose/floating-composer";
import { HeaderSearch } from "@mailorb/plugin-sdk/host/components/header-search";
import { ChevronDown, Clock, Copy, ExternalLink, FileText, MoreVertical, Pencil, Plus, RotateCcw, Star, Trash2, Upload, UserRound, Users, X } from "@mailorb/plugin-sdk/host/components/icons";
import { LicenseIndicator } from "@mailorb/plugin-sdk/host/components/license-indicator";
import { MailboxProvider } from "@mailorb/plugin-sdk/host/components/mailbox-provider";
import { MailboxSelector } from "@mailorb/plugin-sdk/host/components/mailbox-selector";
import { OrbWordmark } from "@mailorb/plugin-sdk/host/components/orb-wordmark";

type DocSummary = {
	id: string;
	title: string;
	folder: string;
	excerpt: string;
	wordCount: number;
	starred: boolean;
	trashed: boolean;
	createdAt: number;
	updatedAt: number;
};

type DocView = "recent" | "owned" | "starred" | "trash";

const TEMPLATES = [
	{
		id: "blank",
		name: "Blank document",
		subtitle: "",
		title: "Untitled document",
		folder: "General",
		content: "<p></p>",
	},
	{
		id: "resume",
		name: "Resume",
		subtitle: "Serif",
		title: "Resume",
		folder: "Personal",
		content:
			`<!--orbdoc:v1--><h1><strong>Your Name</strong></h1><p style="color:#5f6368">123 Main Street, City · (555) 123-4567 · you@example.com</p><hr/><h2 style="color:#1a73e8">EXPERIENCE</h2><p><strong>Senior Product Engineer</strong> — Mailorb · 2024 – Present</p><ul><li>Led architecture for collaborative workspace apps across Web &amp; Android.</li><li>Improved reliability and performance across core messaging workflows.</li></ul><h2 style="color:#1a73e8">EDUCATION</h2><p><strong>B.S. Computer Science</strong> — University · 2020</p><h2 style="color:#1a73e8">SKILLS</h2><p>TypeScript, React, Next.js, Postgres, Kotlin, Jetpack Compose</p>`,
	},
	{
		id: "meeting",
		name: "Meeting notes",
		subtitle: "Team sync",
		title: "Meeting notes",
		folder: "Meetings",
		content:
			`<!--orbdoc:v1--><h1>Meeting Notes</h1><p style="color:#5f6368">Date: ${new Date().toLocaleDateString()} · Attendees: Team</p><h2>Agenda</h2><ul><li>Review weekly sprint priorities</li><li>Unblock release dependencies</li></ul><h2>Notes &amp; Decisions</h2><p>Capture key discussion points here.</p><h2>Action Items</h2><ul data-checklist="true"><li>☐ Confirm rollout checklist</li><li>☐ Share summary notes via Mailorb</li></ul>`,
	},
	{
		id: "proposal",
		name: "Project proposal",
		subtitle: "Modern",
		title: "Project Proposal",
		folder: "Projects",
		content:
			`<!--orbdoc:v1--><h1 style="color:#1a73e8">Project Proposal</h1><p style="color:#5f6368">Overview, milestones &amp; key deliverables</p><hr/><h2>1. Executive Summary</h2><p>Describe the opportunity, target audience, and expected measurable outcomes.</p><h2>2. Goals &amp; Scope</h2><ol><li>Deliver clean, intuitive UX matching workspace standards.</li><li>Ensure zero-downtime database migrations and offline safety.</li></ol><h2>3. Timeline</h2><table><tbody><tr><th><strong>Phase</strong></th><th><strong>Owner</strong></th><th><strong>Target</strong></th></tr><tr><td>Discovery</td><td>Product</td><td>Week 1</td></tr><tr><td>Implementation</td><td>Engineering</td><td>Week 2–3</td></tr></tbody></table>`,
	},
	{
		id: "letter",
		name: "Letter",
		subtitle: "Spearmint",
		title: "Formal Letter",
		folder: "General",
		content:
			`<!--orbdoc:v1--><p><strong>Your Name</strong><br/>Mailorb Workspace</p><p>${new Date().toLocaleDateString()}</p><p><strong>Recipient Name</strong><br/>Company</p><p>Dear Recipient,</p><p>Thank you for your continued partnership. I am writing to share an update regarding our upcoming milestones.</p><p>Sincerely,<br/><strong>Your Name</strong></p>`,
	},
] as const;

export function DocsHome() {
	return (
		<MailboxProvider>
			<ComposeProvider>
				<DocsHomeScreen />
				<FloatingComposer />
			</ComposeProvider>
		</MailboxProvider>
	);
}

function DocsHomeScreen() {
	const assistant = useAssistantPanel(`max-md:fixed max-md:inset-y-0 max-md:right-0 ${zLayer.menu}`);
	const [docs, setDocs] = useState<DocSummary[] | null>(null);
	const [hasMore, setHasMore] = useState(false);
	const [loadingMore, setLoadingMore] = useState(false);
	const [search, setSearch] = useState("");
	const [view, setView] = useState<DocView>("recent");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const [dragging, setDragging] = useState(false);
	const [renameTarget, setRenameTarget] = useState<{ mode: "rename" | "duplicate"; doc: DocSummary } | null>(null);
	const [modalTitle, setModalTitle] = useState("");
	const fileInput = useRef<HTMLInputElement>(null);

	const load = useCallback(async (offset = 0) => {
		try {
			const res = await apiFetch(`/api/docs?limit=40&offset=${offset}`, { cache: "no-store" });
			const body = (await res.json()) as { documents?: DocSummary[]; hasMore?: boolean; error?: string };
			if (!res.ok) throw new Error(body.error ?? "Could not load documents");
			setHasMore(Boolean(body.hasMore));
			setDocs((cur) => (offset > 0 && cur ? [...cur, ...(body.documents ?? [])] : (body.documents ?? [])));
			setError("");
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not load documents");
			if (offset === 0) setDocs([]);
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const openDoc = (id: string) => {
		window.location.href = `/docs/${encodeURIComponent(id)}`;
	};

	const createFromTemplate = async (tpl: (typeof TEMPLATES)[number]) => {
		if (busy) return;
		setBusy(true);
		setError("");
		try {
			const res = await apiFetch("/api/docs", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ title: tpl.title, folder: tpl.folder, content: tpl.content }),
			});
			const body = (await res.json()) as { document?: { id: string }; error?: string };
			if (!res.ok || !body.document) throw new Error(body.error ?? "Failed to create document");
			openDoc(body.document.id);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to create document");
			setBusy(false);
		}
	};

	const importFile = useCallback(
		async (file: File) => {
			if (busy) return;
			setBusy(true);
			setError("");
			try {
				const baseName = file.name.replace(/\.[^.]+$/, "").trim() || "Imported document";
				let content: string;
				if (/\.docx$/i.test(file.name)) {
					const mammoth = await import("mammoth");
					const buffer = await file.arrayBuffer();
					const result = await mammoth.convertToHtml({ arrayBuffer: buffer });
					content = `<!--orbdoc:v1-->${result.value || "<p></p>"}`;
				} else {
					const text = await file.text();
					content = /\.html?$/i.test(file.name) ? `<!--orbdoc:v1-->${text}` : text;
				}
				const res = await apiFetch("/api/docs", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ title: baseName, folder: "Imported", content }),
				});
				const body = (await res.json()) as { document?: { id: string }; error?: string };
				if (!res.ok || !body.document) throw new Error(body.error ?? "Import failed");
				openDoc(body.document.id);
			} catch (err) {
				setError(err instanceof Error ? err.message : "Could not import document");
				setBusy(false);
			}
		},
		[busy],
	);

	async function patchDoc(id: string, patch: { title?: string; starred?: boolean; trashed?: boolean }) {
		const prev = docs;
		setDocs((cur) => (cur ? cur.map((d) => (d.id === id ? { ...d, ...patch, updatedAt: Date.now() } : d)) : cur));
		setError("");
		try {
			const res = await apiFetch(`/api/docs/${encodeURIComponent(id)}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(patch),
			});
			if (!res.ok) throw new Error("Failed to update document");
		} catch (err) {
			setDocs(prev);
			setError(err instanceof Error ? err.message : "Update failed");
		}
	}

	async function duplicateDoc(doc: DocSummary, nextTitle: string) {
		setBusy(true);
		try {
			const fullRes = await apiFetch(`/api/docs/${encodeURIComponent(doc.id)}`, { cache: "no-store" });
			const fullBody = (await fullRes.json()) as { document?: { folder: string; content: string }; error?: string };
			const res = await apiFetch("/api/docs", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					title: nextTitle,
					folder: fullBody.document?.folder ?? doc.folder,
					content: fullBody.document?.content ?? doc.excerpt,
				}),
			});
			const created = (await res.json()) as { document?: DocSummary; error?: string };
			if (!res.ok || !created.document) throw new Error(created.error ?? "Failed to duplicate document");
			setDocs((cur) => (cur ? [created.document!, ...cur] : [created.document!]));
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not duplicate document");
		} finally {
			setBusy(false);
		}
	}

	async function deleteForever(doc: DocSummary) {
		if (!(await confirmDestructive(`Delete “${doc.title}” for good? This cannot be undone.`))) return;
		const prev = docs;
		setDocs((cur) => (cur ? cur.filter((d) => d.id !== doc.id) : cur));
		try {
			const res = await apiFetch(`/api/docs/${encodeURIComponent(doc.id)}`, { method: "DELETE" });
			if (!res.ok) throw new Error("Could not delete document");
		} catch (err) {
			setDocs(prev);
			setError(err instanceof Error ? err.message : "Delete failed");
		}
	}

	const visible = useMemo(() => {
		const q = search.trim().toLowerCase();
		return (docs ?? []).filter((doc) => {
			if (view === "trash") {
				if (!doc.trashed) return false;
			} else {
				if (doc.trashed) return false;
				if (view === "starred" && !doc.starred) return false;
			}
			if (!q) return true;
			return doc.title.toLowerCase().includes(q) || doc.folder.toLowerCase().includes(q) || doc.excerpt.toLowerCase().includes(q);
		});
	}, [docs, search, view]);

	const viewLabel = view === "starred" ? "Starred" : view === "trash" ? "Trash" : view === "owned" ? "Owned by me" : "Recent documents";

	return (
		<div
			className="flex h-dvh flex-col bg-surface text-sm text-fg"
			onDragOver={(e) => {
				e.preventDefault();
				setDragging(true);
			}}
			onDragLeave={() => setDragging(false)}
			onDrop={(e) => {
				e.preventDefault();
				setDragging(false);
				const chosen = e.dataTransfer.files?.[0];
				if (chosen) void importFile(chosen);
			}}
		>
			<AppToaster />
			<header className="flex h-16 shrink-0 items-center justify-between gap-2 px-3 sm:grid sm:grid-cols-[max(max-content,var(--docs-gutter))_minmax(0,1fr)_minmax(max-content,var(--docs-gutter))] sm:gap-0 sm:px-0 [--docs-gutter:max(0px,calc((100%_-_var(--container-4xl))_/_2))]">
				<div className="col-start-1 row-start-1 shrink-0 sm:pl-4">
					<a href="/docs" aria-label="Docorb" className="flex h-9 w-fit items-center">
						<OrbWordmark app="docorb" className="h-7 sm:h-8" alt="Docorb" />
					</a>
				</div>
				<div className="col-start-2 row-start-1 flex min-w-0 flex-1 max-w-4xl sm:px-4">
					<HeaderSearch
						value={search}
						onChange={setSearch}
						label="Search docs"
						placeholder="Search"
						mobileEnd
						trailing={
							search && (
								<IconButton className="max-sm:p-1" aria-label="Clear search" onMouseDown={(e) => e.preventDefault()} onClick={() => setSearch("")}>
									<X className="size-4" aria-hidden />
								</IconButton>
							)
						}
					/>
				</div>
				<div className="col-start-3 row-start-1 flex shrink-0 items-center justify-self-end gap-0.5 sm:mr-4 sm:gap-1">
					<span className="hidden sm:inline-flex"><LicenseIndicator /></span>
					{assistant.button}
					<MailboxSelector />
				</div>
			</header>

			<div className="flex min-h-0 min-w-0 flex-1">
				<div className={assistant.covering ? "hidden" : "min-w-0 flex-1 overflow-y-auto"}>
					{error && (
						<Alert tone="danger" role="alert" className="mx-4 my-2">
							{error}
						</Alert>
					)}

					<section aria-label="Start a new document" className="bg-canvas py-5">
						<div className="mx-auto max-w-4xl px-4">
							<div className="mb-4 flex items-center justify-between">
								<h2 className="text-base">Start a new document</h2>
								<div className="flex items-center gap-2">
									<Button size="sm" variant="ghost" className="text-sm" disabled={busy} onClick={() => fileInput.current?.click()}>
										<Upload className="size-4" />
										Import a file
									</Button>
								</div>
							</div>
							<input
								ref={fileInput}
								type="file"
								accept=".docx,.md,.txt,.html,.htm,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown,text/html"
								className="hidden"
								onChange={(e) => {
									const chosen = e.target.files?.[0];
									e.target.value = "";
									if (chosen) void importFile(chosen);
								}}
							/>
							<ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 md:grid-cols-5">
								{TEMPLATES.map((tpl) => (
									<li key={tpl.id} className="min-w-0">
										<Button
											variant="ghost"
											disabled={busy}
											onClick={() => void createFromTemplate(tpl)}
											className="group block h-auto w-full whitespace-normal rounded-md p-0 text-left font-normal hover:bg-transparent focus-visible:ring-primary"
										>
											<div className="flex h-32 items-center justify-center overflow-hidden rounded-md border border-line bg-surface transition group-hover:border-[#3B5BDB]">
												{tpl.id === "blank" ? (
													<Plus className="size-10 text-[#3B5BDB]" />
												) : (
													<DocTemplateThumb kind={tpl.id} />
												)}
											</div>
											<div className="mt-2 truncate text-sm font-medium text-fg">{tpl.name}</div>
											{tpl.subtitle && <div className="truncate text-xs text-fg-muted">{tpl.subtitle}</div>}
										</Button>
									</li>
								))}
							</ul>
						</div>
					</section>

					<main className="mx-auto w-full max-w-4xl flex-1 px-4 py-4">
						{docs === null ? (
							<SkeletonRows />
						) : (
							<Table
								stickyHeader
								aria-label={viewLabel}
								className="border-spacing-y-0 text-fg [&_td]:rounded-none! [&_td]:border-b [&_td]:border-line-subtle [&_td]:py-2 [&_th]:border-b [&_th]:border-line [&_th]:text-sm [&_th]:normal-case! [&_tbody_tr:hover>td]:bg-accent-tint/50"
							>
								<thead>
									<tr>
										<th scope="col" className="w-1/2">
											{viewLabel}
										</th>
										<th scope="col" className="hidden sm:table-cell">
											<DropdownMenu>
												<DropdownMenuTrigger asChild>
													<Button variant="ghost" size="icon" className="gap-1 border-0 p-0 text-sm hover:bg-transparent hover:text-fg">
														Owner
														<ChevronDown className="size-4" aria-hidden />
													</Button>
												</DropdownMenuTrigger>
												<DropdownMenuContent align="start">
													<DropdownMenuCheckboxItem icon={<UserRound className="size-4" />} checked={view === "owned"} onCheckedChange={(c) => setView(c ? "owned" : "recent")}>
														Owned by me
													</DropdownMenuCheckboxItem>
													<DropdownMenuCheckboxItem icon={<Users className="size-4" />} checked={view === "recent"} onCheckedChange={() => setView("recent")}>
														Owned by anyone
													</DropdownMenuCheckboxItem>
												</DropdownMenuContent>
											</DropdownMenu>
										</th>
										<th scope="col">Last opened by me</th>
										<th scope="col" className="hidden whitespace-nowrap md:table-cell">
											Words
										</th>
										<th scope="col" className="text-right">
											<DropdownMenu>
												<DropdownMenuTrigger asChild>
													<IconButton aria-label="Document views">
														<MoreVertical className="size-5" aria-hidden />
													</IconButton>
												</DropdownMenuTrigger>
												<DropdownMenuContent>
													<DropdownMenuCheckboxItem icon={<Clock className="size-4" />} checked={view === "recent"} onCheckedChange={() => setView("recent")}>
														Recent
													</DropdownMenuCheckboxItem>
													<DropdownMenuCheckboxItem icon={<Star className="size-4" />} checked={view === "starred"} onCheckedChange={() => setView("starred")}>
														Starred
													</DropdownMenuCheckboxItem>
													<DropdownMenuCheckboxItem icon={<Trash2 className="size-4" />} checked={view === "trash"} onCheckedChange={() => setView("trash")}>
														Trash
													</DropdownMenuCheckboxItem>
												</DropdownMenuContent>
											</DropdownMenu>
										</th>
									</tr>
								</thead>
								<tbody>
									{visible.length === 0 && (
										<tr>
											<EmptyState asChild>
												<td colSpan={5}>
													{search
														? "No documents match your search."
														: view === "trash"
															? "The trash is empty"
															: "No documents yet. Start with a blank document or a template above."}
												</td>
											</EmptyState>
										</tr>
									)}
									{visible.map((doc) => (
										<tr
											key={doc.id}
											className={doc.trashed ? undefined : "cursor-pointer"}
											onClick={
												doc.trashed
													? undefined
													: (e) => {
															if ((e.target as HTMLElement).closest("button, a, [role=menuitem]")) return;
															openDoc(doc.id);
														}
											}
										>
											<td>
												<div className="flex items-center gap-3">
													<FileText className="size-5 shrink-0 text-[#3B5BDB]" aria-hidden />
													<span className="max-w-48 truncate font-medium sm:max-w-xs" title={doc.title}>
														{doc.title}
													</span>
													{doc.starred && !doc.trashed && <Star className="size-3.5 shrink-0 fill-current text-warning" />}
												</div>
											</td>
											<td className="hidden sm:table-cell">me</td>
											<td className="whitespace-nowrap text-fg-muted">{new Date(doc.updatedAt).toLocaleDateString()}</td>
											<td className="hidden whitespace-nowrap tabular-nums text-fg-muted md:table-cell">{doc.wordCount}</td>
											<td className="text-right">
												<DropdownMenu modal={false}>
													<DropdownMenuTrigger asChild>
														<IconButton aria-label={`Actions for ${doc.title}`} disabled={busy}>
															<MoreVertical className="size-5" aria-hidden />
														</IconButton>
													</DropdownMenuTrigger>
													<DropdownMenuContent>
														{doc.trashed ? (
															<>
																<DropdownMenuItem icon={<RotateCcw className="size-4" />} onSelect={() => void patchDoc(doc.id, { trashed: false })}>
																	Restore
																</DropdownMenuItem>
																<DropdownMenuItem icon={<Trash2 className="size-4" />} destructive onSelect={() => void deleteForever(doc)}>
																	Delete for good
																</DropdownMenuItem>
															</>
														) : (
															<>
																<DropdownMenuItem
																	icon={<Pencil className="size-4" />}
																	onSelect={() => {
																		setModalTitle(doc.title);
																		setRenameTarget({ mode: "rename", doc });
																	}}
																>
																	Rename
																</DropdownMenuItem>
																<DropdownMenuItem
																	icon={<Copy className="size-4" />}
																	onSelect={() => {
																		setModalTitle(`Copy of ${doc.title}`.slice(0, 160));
																		setRenameTarget({ mode: "duplicate", doc });
																	}}
																>
																	Make a copy
																</DropdownMenuItem>
																<DropdownMenuItem icon={<Trash2 className="size-4" />} destructive onSelect={() => void patchDoc(doc.id, { trashed: true })}>
																	Remove
																</DropdownMenuItem>
																<DropdownMenuItem asChild>
																	<a href={`/docs/${encodeURIComponent(doc.id)}`} target="_blank" rel="noopener noreferrer">
																		<ExternalLink className="size-4 shrink-0" aria-hidden />
																		Open in new tab
																	</a>
																</DropdownMenuItem>
																<DropdownMenuSeparator />
																<DropdownMenuItem
																	icon={<Star className={doc.starred ? "size-4 fill-current text-warning" : "size-4"} />}
																	onSelect={() => void patchDoc(doc.id, { starred: !doc.starred })}
																>
																	{doc.starred ? "Remove star" : "Add to Starred"}
																</DropdownMenuItem>
															</>
														)}
													</DropdownMenuContent>
												</DropdownMenu>
											</td>
										</tr>
									))}
								</tbody>
							</Table>
						)}
						{hasMore && (
							<div className="mt-4 flex justify-center">
								<Button
									variant="outline"
									size="sm"
									disabled={loadingMore}
									onClick={async () => {
										setLoadingMore(true);
										await load(docs?.length ?? 0);
										setLoadingMore(false);
									}}
								>
									{loadingMore ? "Loading…" : "Load more"}
								</Button>
							</div>
						)}
					</main>
				</div>
				{assistant.panel}
			</div>

			<Dialog open={renameTarget !== null} onOpenChange={(o) => !o && !busy && setRenameTarget(null)}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>{renameTarget?.mode === "duplicate" ? "Make a copy" : "Rename"}</DialogTitle>
						<DialogDescription className="sr-only">Enter a document name</DialogDescription>
					</DialogHeader>
					<form
						className="space-y-4"
						onSubmit={(e) => {
							e.preventDefault();
							if (!renameTarget) return;
							const next = modalTitle.trim();
							if (!next) return;
							const target = renameTarget;
							setRenameTarget(null);
							if (target.mode === "duplicate") void duplicateDoc(target.doc, next);
							else void patchDoc(target.doc.id, { title: next });
						}}
					>
						<Field label="Name" htmlFor="doc-rename-input">
							<Input id="doc-rename-input" value={modalTitle} onChange={(e) => setModalTitle(e.target.value)} maxLength={200} required autoFocus />
						</Field>
						<div className="flex justify-end gap-2">
							<Button type="button" variant="outline" onClick={() => setRenameTarget(null)}>
								Cancel
							</Button>
							<Button type="submit">OK</Button>
						</div>
					</form>
				</DialogContent>
			</Dialog>

			{dragging && !busy && (
				<div className={`pointer-events-none fixed inset-0 grid place-items-center bg-canvas/80 ${zLayer.menuRaised}`}>
					<Panel role="status" className="flex items-center gap-3 border border-dashed border-primary font-medium">
						<Upload className="size-5 text-accent" aria-hidden />
						Drop a Word (.docx), Markdown, HTML, or text file to open it in Docorb
					</Panel>
				</div>
			)}
		</div>
	);
}

function DocTemplateThumb({ kind }: { kind: string }) {
	const accent = kind === "resume" ? "bg-[#E05252]" : kind === "proposal" ? "bg-[#1A73E8]" : kind === "letter" ? "bg-[#238636]" : "bg-[#3B5BDB]";
	return (
		<div className="flex h-24 w-20 flex-col gap-1.5 rounded-xs border border-line-subtle bg-white p-2 shadow-2xs" aria-hidden>
			<div className={`h-1.5 w-12 rounded-full ${accent}`} />
			<div className="h-1 w-8 rounded-full bg-neutral-300" />
			<div className="mt-1 space-y-1">
				<div className="h-1 w-full rounded-full bg-neutral-200" />
				<div className="h-1 w-11/12 rounded-full bg-neutral-200" />
				<div className="h-1 w-4/5 rounded-full bg-neutral-200" />
			</div>
			<div className={`mt-1 h-1 w-7 rounded-full ${accent} opacity-80`} />
			<div className="space-y-1">
				<div className="h-1 w-full rounded-full bg-neutral-200" />
				<div className="h-1 w-3/4 rounded-full bg-neutral-200" />
			</div>
		</div>
	);
}
