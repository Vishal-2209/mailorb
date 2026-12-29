"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, confirmDestructive, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, EmptyState, Field, IconButton, Input, SkeletonRows, Table, apiFetch, zLayer } from "@mailorb/plugin-sdk/ui";
import { useAssistantPanel } from "@mailorb/plugin-sdk/host/components/agent/use-assistant-panel";
import { AppToaster } from "@mailorb/plugin-sdk/host/components/app-toaster";
import { ComposeProvider } from "@mailorb/plugin-sdk/host/components/compose/compose-context";
import { FloatingComposer } from "@mailorb/plugin-sdk/host/components/compose/floating-composer";
import { HeaderSearch } from "@mailorb/plugin-sdk/host/components/header-search";
import { ChevronDown, Clock, Copy, ExternalLink, MoreVertical, Pencil, Plus, Presentation, RotateCcw, Star, Trash2, Upload, UserRound, Users, X } from "@mailorb/plugin-sdk/host/components/icons";
import { LicenseIndicator } from "@mailorb/plugin-sdk/host/components/license-indicator";
import { MailboxProvider } from "@mailorb/plugin-sdk/host/components/mailbox-provider";
import { MailboxSelector } from "@mailorb/plugin-sdk/host/components/mailbox-selector";
import { OrbWordmark } from "@mailorb/plugin-sdk/host/components/orb-wordmark";

type DeckSummary = {
	id: string;
	title: string;
	theme: string;
	slideCount: number;
	starred: boolean;
	trashed: boolean;
	createdAt?: number;
	updatedAt: number;
};

type DeckView = "recent" | "owned" | "starred" | "trash";

const DECK_TEMPLATES = [
	{
		id: "blank",
		name: "Blank presentation",
		subtitle: "",
		title: "Untitled presentation",
		theme: "blue",
		accent: "#F4B400",
		slides: [{ id: "s1", layout: "title", title: "Click to add title", subtitle: "Click to add subtitle", body: "", notes: "" }],
	},
	{
		id: "pitch",
		name: "Pitch deck",
		subtitle: "Modern Violet",
		title: "Product Pitch",
		theme: "violet",
		accent: "#7C3AED",
		slides: [
			{ id: "s1", layout: "title", title: "Company / Product", subtitle: "Mission in one clear sentence", body: "", notes: "Introduce the vision." },
			{ id: "s2", layout: "bullets", title: "The Problem", body: "Manual fragmented tools\nSlow handoffs between teams\nHigh operational overhead", notes: "" },
			{ id: "s3", layout: "split", title: "Our Solution", body: "Unified Mail, Docs, Sheets & Calls\nFast & self-hostable", rightBody: "Built for modern teams\nEnd-to-end workspace privacy", notes: "" },
			{ id: "s4", layout: "quote", title: "Vision", body: "Workspaces should feel effortless and belong to the people using them.", subtitle: "Team Mailorb", notes: "" },
		],
	},
	{
		id: "idea",
		name: "Your big idea",
		subtitle: "Swiss Emerald",
		title: "Big Idea Proposal",
		theme: "emerald",
		accent: "#0F9D58",
		slides: [
			{ id: "s1", layout: "title", title: "Your Big Idea", subtitle: "Executive proposal overview", body: "", notes: "" },
			{ id: "s2", layout: "bullets", title: "Key Outcomes", body: "3x faster team collaboration\nSingle sign-on across Orb suite\nReal-time sync", notes: "" },
		],
	},
	{
		id: "status",
		name: "Status report",
		subtitle: "Mailorb Blue",
		title: "Weekly Team Sync",
		theme: "blue",
		accent: "#1A73E8",
		slides: [
			{ id: "s1", layout: "title", title: "Weekly Update", subtitle: "Engineering & Product Highlights", body: "", notes: "" },
			{ id: "s2", layout: "bullets", title: "Shipped This Week", body: "Sheets live formulas & charts\nCallOrb guest entry\nDocs, Slides & Forms redesign", notes: "" },
			{ id: "s3", layout: "bullets", title: "Next Week Focus", body: "Performance polish\nCustomer rollout", notes: "" },
		],
	},
	{
		id: "dark",
		name: "Keynote dark",
		subtitle: "Simple Dark",
		title: "Keynote Deck",
		theme: "dark",
		accent: "#3C4043",
		slides: [
			{ id: "s1", layout: "title", title: "Keynote Presentation", subtitle: "Bold minimal dark theme", body: "", notes: "" },
			{ id: "s2", layout: "quote", title: "Highlight", body: "Simplicity is the ultimate sophistication.", subtitle: "Keynote", notes: "" },
		],
	},
] as const;

export function SlidesHome() {
	return (
		<MailboxProvider>
			<ComposeProvider>
				<SlidesHomeScreen />
				<FloatingComposer />
			</ComposeProvider>
		</MailboxProvider>
	);
}

function SlidesHomeScreen() {
	const assistant = useAssistantPanel(`max-md:fixed max-md:inset-y-0 max-md:right-0 ${zLayer.menu}`);
	const [decks, setDecks] = useState<DeckSummary[] | null>(null);
	const [hasMore, setHasMore] = useState(false);
	const [loadingMore, setLoadingMore] = useState(false);
	const [search, setSearch] = useState("");
	const [view, setView] = useState<DeckView>("recent");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const [renameTarget, setRenameTarget] = useState<{ mode: "rename" | "duplicate"; deck: DeckSummary } | null>(null);
	const [modalTitle, setModalTitle] = useState("");
	const fileInput = useRef<HTMLInputElement>(null);

	const load = useCallback(async (offset = 0) => {
		try {
			const res = await apiFetch(`/api/slides?limit=40&offset=${offset}`, { cache: "no-store" });
			const body = (await res.json()) as { decks?: DeckSummary[]; hasMore?: boolean; error?: string };
			if (!res.ok) throw new Error(body.error ?? "Failed to load presentations");
			setHasMore(Boolean(body.hasMore));
			setDecks((cur) => (offset > 0 && cur ? [...cur, ...(body.decks ?? [])] : (body.decks ?? [])));
			setError("");
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to load presentations");
			if (offset === 0) setDecks([]);
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const openDeck = (id: string) => {
		window.location.href = `/slides/${encodeURIComponent(id)}`;
	};

	async function createDeck(tpl: (typeof DECK_TEMPLATES)[number]) {
		if (busy) return;
		setBusy(true);
		setError("");
		try {
			const res = await apiFetch("/api/slides", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ title: tpl.title, theme: tpl.theme, slides: tpl.slides }),
			});
			const body = (await res.json()) as { deck?: { id: string }; error?: string };
			if (!res.ok || !body.deck) throw new Error(body.error ?? "Failed to create presentation");
			openDeck(body.deck.id);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to create presentation");
			setBusy(false);
		}
	}

	async function importJsonDeck(file: File) {
		if (busy) return;
		setBusy(true);
		try {
			const raw = JSON.parse(await file.text()) as { title?: string; theme?: string; slides?: unknown[] };
			const res = await apiFetch("/api/slides", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					title: raw.title || file.name.replace(/\.json$/i, ""),
					theme: raw.theme || "blue",
					slides: Array.isArray(raw.slides) && raw.slides.length ? raw.slides : undefined,
				}),
			});
			const body = (await res.json()) as { deck?: { id: string }; error?: string };
			if (!res.ok || !body.deck) throw new Error(body.error ?? "Import failed");
			openDeck(body.deck.id);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not import presentation");
			setBusy(false);
		}
	}

	async function patchDeck(id: string, patch: { title?: string; starred?: boolean; trashed?: boolean }) {
		const prev = decks;
		setDecks((cur) => (cur ? cur.map((d) => (d.id === id ? { ...d, ...patch, updatedAt: Date.now() } : d)) : cur));
		setError("");
		try {
			const res = await apiFetch(`/api/slides/${encodeURIComponent(id)}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(patch),
			});
			if (!res.ok) throw new Error("Failed to update presentation");
		} catch (err) {
			setDecks(prev);
			setError(err instanceof Error ? err.message : "Update failed");
		}
	}

	async function duplicateDeck(deck: DeckSummary, nextTitle: string) {
		setBusy(true);
		try {
			const fullRes = await apiFetch(`/api/slides/${encodeURIComponent(deck.id)}`, { cache: "no-store" });
			const fullBody = (await fullRes.json()) as { deck?: { theme: string; slides: unknown[] } };
			const res = await apiFetch("/api/slides", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					title: nextTitle,
					theme: fullBody.deck?.theme ?? deck.theme,
					slides: fullBody.deck?.slides,
				}),
			});
			const created = (await res.json()) as { deck?: DeckSummary; error?: string };
			if (!res.ok || !created.deck) throw new Error(created.error ?? "Failed to duplicate");
			setDecks((cur) => (cur ? [created.deck!, ...cur] : [created.deck!]));
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not duplicate");
		} finally {
			setBusy(false);
		}
	}

	async function deleteForever(deck: DeckSummary) {
		if (!(await confirmDestructive(`Delete “${deck.title}” for good? This cannot be undone.`))) return;
		const prev = decks;
		setDecks((cur) => (cur ? cur.filter((d) => d.id !== deck.id) : cur));
		try {
			const res = await apiFetch(`/api/slides/${encodeURIComponent(deck.id)}`, { method: "DELETE" });
			if (!res.ok) throw new Error("Delete failed");
		} catch (err) {
			setDecks(prev);
			setError(err instanceof Error ? err.message : "Delete failed");
		}
	}

	const visible = useMemo(() => {
		const q = search.trim().toLowerCase();
		return (decks ?? []).filter((d) => {
			if (view === "trash") {
				if (!d.trashed) return false;
			} else {
				if (d.trashed) return false;
				if (view === "starred" && !d.starred) return false;
			}
			return !q || d.title.toLowerCase().includes(q);
		});
	}, [decks, search, view]);

	const viewLabel = view === "starred" ? "Starred" : view === "trash" ? "Trash" : view === "owned" ? "Owned by me" : "Recent presentations";

	return (
		<div className="flex h-dvh flex-col bg-surface text-sm text-fg">
			<AppToaster />
			<header className="flex h-16 shrink-0 items-center justify-between gap-2 px-3 sm:grid sm:grid-cols-[max(max-content,var(--slides-gutter))_minmax(0,1fr)_minmax(max-content,var(--slides-gutter))] sm:gap-0 sm:px-0 [--slides-gutter:max(0px,calc((100%_-_var(--container-4xl))_/_2))]">
				<div className="col-start-1 row-start-1 shrink-0 sm:pl-4">
					<a href="/slides" aria-label="Slideorb" className="flex h-9 w-fit items-center">
						<OrbWordmark app="slideorb" className="h-7 sm:h-8" alt="Slideorb" />
					</a>
				</div>
				<div className="col-start-2 row-start-1 flex min-w-0 flex-1 max-w-4xl sm:px-4">
					<HeaderSearch
						value={search}
						onChange={setSearch}
						label="Search slides"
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

					<section aria-label="Start a new presentation" className="bg-canvas py-5">
						<div className="mx-auto max-w-4xl px-4">
							<div className="mb-4 flex items-center justify-between">
								<h2 className="text-base">Start a new presentation</h2>
								<Button size="sm" variant="ghost" className="text-sm" disabled={busy} onClick={() => fileInput.current?.click()}>
									<Upload className="size-4" />
									Import JSON
								</Button>
							</div>
							<input
								ref={fileInput}
								type="file"
								accept=".json,application/json"
								className="hidden"
								onChange={(e) => {
									const chosen = e.target.files?.[0];
									e.target.value = "";
									if (chosen) void importJsonDeck(chosen);
								}}
							/>
							<ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 md:grid-cols-5">
								{DECK_TEMPLATES.map((tpl) => (
									<li key={tpl.id} className="min-w-0">
										<Button
											variant="ghost"
											disabled={busy}
											onClick={() => void createDeck(tpl)}
											className="group block h-auto w-full whitespace-normal rounded-md p-0 text-left font-normal hover:bg-transparent focus-visible:ring-warning"
										>
											<div className="flex h-28 items-center justify-center overflow-hidden rounded-md border border-line bg-surface p-2 transition group-hover:border-[#F4B400]">
												{tpl.id === "blank" ? (
													<Plus className="size-10 text-[#F4B400]" />
												) : (
													<div
														className="relative flex aspect-video w-full flex-col justify-center overflow-hidden rounded-xs border border-line-subtle p-2.5 shadow-2xs"
														style={{ backgroundColor: tpl.theme === "dark" ? "#202124" : "#ffffff", color: tpl.theme === "dark" ? "#ffffff" : "#202124" }}
													>
														<div className="absolute inset-x-0 top-0 h-1.5" style={{ backgroundColor: tpl.accent }} />
														<div className="truncate text-[10px] font-bold">{tpl.name}</div>
														<div className="mt-1 h-1 w-2/3 rounded-full bg-current opacity-20" />
													</div>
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
						{decks === null ? (
							<SkeletonRows />
						) : (
							<Table
								stickyHeader
								aria-label={viewLabel}
								className="border-spacing-y-0 text-fg [&_td]:rounded-none! [&_td]:border-b [&_td]:border-line-subtle [&_td]:py-2 [&_th]:border-b [&_th]:border-line [&_th]:text-sm [&_th]:normal-case! [&_tbody_tr:hover>td]:bg-warning-tint/40"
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
											Slides
										</th>
										<th scope="col" className="text-right">
											<DropdownMenu>
												<DropdownMenuTrigger asChild>
													<IconButton aria-label="Presentation views">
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
														? "No presentations match your search."
														: view === "trash"
															? "The trash is empty"
															: "No presentations yet. Start with a blank presentation or a template above."}
												</td>
											</EmptyState>
										</tr>
									)}
									{visible.map((deck) => (
										<tr
											key={deck.id}
											className={deck.trashed ? undefined : "cursor-pointer"}
											onClick={
												deck.trashed
													? undefined
													: (e) => {
															if ((e.target as HTMLElement).closest("button, a, [role=menuitem]")) return;
															openDeck(deck.id);
														}
											}
										>
											<td>
												<div className="flex items-center gap-3">
													<Presentation className="size-5 shrink-0 text-[#F4B400]" aria-hidden />
													<span className="max-w-48 truncate font-medium sm:max-w-xs" title={deck.title}>
														{deck.title}
													</span>
													{deck.starred && !deck.trashed && <Star className="size-3.5 shrink-0 fill-current text-warning" />}
												</div>
											</td>
											<td className="hidden sm:table-cell">me</td>
											<td className="whitespace-nowrap text-fg-muted">{new Date(deck.updatedAt).toLocaleDateString()}</td>
											<td className="hidden whitespace-nowrap tabular-nums text-fg-muted md:table-cell">{deck.slideCount}</td>
											<td className="text-right">
												<DropdownMenu modal={false}>
													<DropdownMenuTrigger asChild>
														<IconButton aria-label={`Actions for ${deck.title}`} disabled={busy}>
															<MoreVertical className="size-5" aria-hidden />
														</IconButton>
													</DropdownMenuTrigger>
													<DropdownMenuContent>
														{deck.trashed ? (
															<>
																<DropdownMenuItem icon={<RotateCcw className="size-4" />} onSelect={() => void patchDeck(deck.id, { trashed: false })}>
																	Restore
																</DropdownMenuItem>
																<DropdownMenuItem icon={<Trash2 className="size-4" />} destructive onSelect={() => void deleteForever(deck)}>
																	Delete for good
																</DropdownMenuItem>
															</>
														) : (
															<>
																<DropdownMenuItem
																	icon={<Pencil className="size-4" />}
																	onSelect={() => {
																		setModalTitle(deck.title);
																		setRenameTarget({ mode: "rename", deck });
																	}}
																>
																	Rename
																</DropdownMenuItem>
																<DropdownMenuItem
																	icon={<Copy className="size-4" />}
																	onSelect={() => {
																		setModalTitle(`Copy of ${deck.title}`.slice(0, 160));
																		setRenameTarget({ mode: "duplicate", deck });
																	}}
																>
																	Make a copy
																</DropdownMenuItem>
																<DropdownMenuItem icon={<Trash2 className="size-4" />} destructive onSelect={() => void patchDeck(deck.id, { trashed: true })}>
																	Remove
																</DropdownMenuItem>
																<DropdownMenuItem asChild>
																	<a href={`/slides/${encodeURIComponent(deck.id)}`} target="_blank" rel="noopener noreferrer">
																		<ExternalLink className="size-4 shrink-0" aria-hidden />
																		Open in new tab
																	</a>
																</DropdownMenuItem>
																<DropdownMenuSeparator />
																<DropdownMenuItem
																	icon={<Star className={deck.starred ? "size-4 fill-current text-warning" : "size-4"} />}
																	onSelect={() => void patchDeck(deck.id, { starred: !deck.starred })}
																>
																	{deck.starred ? "Remove star" : "Add to Starred"}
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
										await load(decks?.length ?? 0);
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
						<DialogDescription className="sr-only">Enter presentation name</DialogDescription>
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
							if (target.mode === "duplicate") void duplicateDeck(target.deck, next);
							else void patchDeck(target.deck.id, { title: next });
						}}
					>
						<Field label="Name" htmlFor="deck-rename-input">
							<Input id="deck-rename-input" value={modalTitle} onChange={(e) => setModalTitle(e.target.value)} maxLength={200} required autoFocus />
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
		</div>
	);
}
