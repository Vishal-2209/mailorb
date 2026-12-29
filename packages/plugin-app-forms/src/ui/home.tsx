"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Button, confirmDestructive, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, EmptyState, Field, IconButton, Input, SkeletonRows, Table, apiFetch, cn, zLayer } from "@mailorb/plugin-sdk/ui";
import { useAssistantPanel } from "@mailorb/plugin-sdk/host/components/agent/use-assistant-panel";
import { AppToaster } from "@mailorb/plugin-sdk/host/components/app-toaster";
import { ComposeProvider } from "@mailorb/plugin-sdk/host/components/compose/compose-context";
import { FloatingComposer } from "@mailorb/plugin-sdk/host/components/compose/floating-composer";
import { HeaderSearch } from "@mailorb/plugin-sdk/host/components/header-search";
import { Check, ChevronDown, Clock, Copy, ExternalLink, ListChecks, MoreVertical, Pencil, Plus, RotateCcw, Trash2, UserRound, Users, X } from "@mailorb/plugin-sdk/host/components/icons";
import { LicenseIndicator } from "@mailorb/plugin-sdk/host/components/license-indicator";
import { MailboxProvider } from "@mailorb/plugin-sdk/host/components/mailbox-provider";
import { MailboxSelector } from "@mailorb/plugin-sdk/host/components/mailbox-selector";
import { OrbWordmark } from "@mailorb/plugin-sdk/host/components/orb-wordmark";

type FormSummary = {
	id: string;
	shareToken: string;
	title: string;
	description: string;
	accepting: boolean;
	trashed: boolean;
	responseCount: number;
	updatedAt: number;
};

type FormView = "active" | "owned" | "trash";

const FORM_TEMPLATES = [
	{
		id: "blank",
		name: "Blank form",
		subtitle: "",
		title: "Untitled form",
		description: "Form description",
		accent: "#673AB7",
		questions: [{ id: "q1", kind: "choice", label: "Untitled Question", required: false, options: ["Option 1"] }],
	},
	{
		id: "contact",
		name: "Contact information",
		subtitle: "Name, email, phone",
		title: "Contact Information",
		description: "Share your contact details below.",
		accent: "#009688",
		questions: [
			{ id: "q1", kind: "short", label: "Name", required: true },
			{ id: "q2", kind: "short", label: "Email", required: true },
			{ id: "q3", kind: "long", label: "Address", required: false },
			{ id: "q4", kind: "short", label: "Phone number", required: false },
		],
	},
	{
		id: "rsvp",
		name: "RSVP",
		subtitle: "Event attendance",
		title: "Event RSVP",
		description: "Can you attend? Let us know below.",
		accent: "#7C3AED",
		questions: [
			{ id: "q1", kind: "short", label: "Full name", required: true },
			{ id: "q2", kind: "choice", label: "Can you attend?", required: true, options: ["Yes, I'll be there", "Joining remotely", "Sorry, can't make it"] },
			{ id: "q3", kind: "checkbox", label: "Sessions of interest", required: false, options: ["Keynote", "Product Demo", "Q&A"] },
		],
	},
	{
		id: "feedback",
		name: "Customer feedback",
		subtitle: "Ratings & comments",
		title: "Customer Feedback",
		description: "Tell us what worked well and what we can improve.",
		accent: "#1A73E8",
		questions: [
			{ id: "q1", kind: "rating", label: "Overall experience (1-5)", required: true },
			{ id: "q2", kind: "choice", label: "Would you recommend us?", required: true, options: ["Yes", "Maybe", "No"] },
			{ id: "q3", kind: "long", label: "Comments or suggestions", required: false },
		],
	},
	{
		id: "quiz",
		name: "Blank Quiz",
		subtitle: "Auto-graded scores",
		title: "Quick Assessment Quiz",
		description: "Answer each question carefully. Results are scored automatically on submit.",
		accent: "#1A73E8",
		settings: { isQuiz: true, progressBar: true, themeColor: "#1A73E8", bgColor: "#E8F0FE" },
		questions: [
			{
				id: "q1",
				kind: "choice",
				label: "Which protocol secures modern email transport?",
				required: true,
				options: ["TLS / STARTTLS", "FTP", "Telnet"],
				points: 5,
				correctAnswer: "TLS / STARTTLS",
				feedback: "STARTTLS and TLS encrypt SMTP/IMAP/JMAP connections in transit.",
			},
			{
				id: "q2",
				kind: "checkbox",
				label: "Select apps included in the Mailorb workspace suite",
				required: true,
				options: ["Docorb", "Sheetorb", "Slideorb", "Formorb"],
				points: 5,
				correctAnswer: ["Docorb", "Sheetorb", "Slideorb", "Formorb"],
				feedback: "All four productivity apps are built natively into Mailorb!",
			},
		],
	},
	{
		id: "registration",
		name: "Event registration",
		subtitle: "Workshop & sessions",
		title: "Event Registration",
		description: "Reserve your spot for our upcoming session.",
		accent: "#C2317A",
		questions: [
			{ id: "q1", kind: "short", label: "Name", required: true },
			{ id: "q2", kind: "dropdown", label: "Dietary preference", required: false, options: ["None", "Vegetarian", "Vegan", "Gluten-free"] },
			{ id: "q3", kind: "date", label: "Preferred date", required: true },
		],
	},
] as const;

export function FormsHome() {
	return (
		<MailboxProvider>
			<ComposeProvider>
				<FormsHomeScreen />
				<FloatingComposer />
			</ComposeProvider>
		</MailboxProvider>
	);
}

function FormsHomeScreen() {
	const assistant = useAssistantPanel(`max-md:fixed max-md:inset-y-0 max-md:right-0 ${zLayer.menu}`);
	const [forms, setForms] = useState<FormSummary[] | null>(null);
	const [hasMore, setHasMore] = useState(false);
	const [loadingMore, setLoadingMore] = useState(false);
	const [search, setSearch] = useState("");
	const [view, setView] = useState<FormView>("active");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const [copiedId, setCopiedId] = useState<string | null>(null);
	const [renameTarget, setRenameTarget] = useState<{ mode: "rename" | "duplicate"; form: FormSummary } | null>(null);
	const [modalTitle, setModalTitle] = useState("");

	const load = useCallback(async (offset = 0) => {
		try {
			const res = await apiFetch(`/api/forms?limit=40&offset=${offset}`, { cache: "no-store" });
			const body = (await res.json()) as { forms?: FormSummary[]; hasMore?: boolean; error?: string };
			if (!res.ok) throw new Error(body.error ?? "Failed to load forms");
			setHasMore(Boolean(body.hasMore));
			setForms((cur) => (offset > 0 && cur ? [...cur, ...(body.forms ?? [])] : (body.forms ?? [])));
			setError("");
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to load forms");
			if (offset === 0) setForms([]);
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const openForm = (id: string) => {
		window.location.href = `/forms/${encodeURIComponent(id)}`;
	};

	async function createForm(tpl: (typeof FORM_TEMPLATES)[number]) {
		if (busy) return;
		setBusy(true);
		setError("");
		try {
			const res = await apiFetch("/api/forms", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					title: tpl.title,
					description: tpl.description,
					questions: tpl.questions,
					settings: "settings" in tpl ? tpl.settings : undefined,
				}),
			});
			const body = (await res.json()) as { form?: { id: string }; error?: string };
			if (!res.ok || !body.form) throw new Error(body.error ?? "Failed to create form");
			openForm(body.form.id);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to create form");
			setBusy(false);
		}
	}

	async function patchForm(id: string, patch: { title?: string; trashed?: boolean }) {
		const prev = forms;
		setForms((cur) => (cur ? cur.map((f) => (f.id === id ? { ...f, ...patch, updatedAt: Date.now() } : f)) : cur));
		setError("");
		try {
			const res = await apiFetch(`/api/forms/${encodeURIComponent(id)}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(patch),
			});
			if (!res.ok) throw new Error("Failed to update form");
		} catch (err) {
			setForms(prev);
			setError(err instanceof Error ? err.message : "Update failed");
		}
	}

	async function duplicateForm(form: FormSummary, nextTitle: string) {
		setBusy(true);
		try {
			const fullRes = await apiFetch(`/api/forms/${encodeURIComponent(form.id)}`, { cache: "no-store" });
			const fullBody = (await fullRes.json()) as { form?: { description: string; questions: unknown[] } };
			const res = await apiFetch("/api/forms", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					title: nextTitle,
					description: fullBody.form?.description ?? form.description,
					questions: fullBody.form?.questions,
				}),
			});
			const created = (await res.json()) as { form?: FormSummary; error?: string };
			if (!res.ok || !created.form) throw new Error(created.error ?? "Failed to duplicate");
			setForms((cur) => (cur ? [created.form!, ...cur] : [created.form!]));
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not duplicate");
		} finally {
			setBusy(false);
		}
	}

	async function deleteForever(form: FormSummary) {
		if (!(await confirmDestructive(`Delete “${form.title}” for good? All collected responses will be permanently deleted.`))) return;
		const prev = forms;
		setForms((cur) => (cur ? cur.filter((f) => f.id !== form.id) : cur));
		try {
			const res = await apiFetch(`/api/forms/${encodeURIComponent(form.id)}`, { method: "DELETE" });
			if (!res.ok) throw new Error("Delete failed");
		} catch (err) {
			setForms(prev);
			setError(err instanceof Error ? err.message : "Delete failed");
		}
	}

	function copyLink(form: FormSummary) {
		const url = `${window.location.origin}/f/${form.shareToken}`;
		void navigator.clipboard?.writeText(url);
		setCopiedId(form.id);
		window.setTimeout(() => setCopiedId(null), 1500);
	}

	const visible = useMemo(() => {
		const q = search.trim().toLowerCase();
		return (forms ?? []).filter((f) => {
			if (view === "trash" ? !f.trashed : f.trashed) return false;
			if (!q) return true;
			return f.title.toLowerCase().includes(q) || f.description.toLowerCase().includes(q);
		});
	}, [forms, search, view]);

	const viewLabel = view === "trash" ? "Trash" : view === "owned" ? "Owned by me" : "Recent forms";

	return (
		<div className="flex h-dvh flex-col bg-surface text-sm text-fg">
			<AppToaster />
			<header className="flex h-16 shrink-0 items-center justify-between gap-2 px-3 sm:grid sm:grid-cols-[max(max-content,var(--forms-gutter))_minmax(0,1fr)_minmax(max-content,var(--forms-gutter))] sm:gap-0 sm:px-0 [--forms-gutter:max(0px,calc((100%_-_var(--container-4xl))_/_2))]">
				<div className="col-start-1 row-start-1 shrink-0 sm:pl-4">
					<a href="/forms" aria-label="Formorb" className="flex h-9 w-fit items-center">
						<OrbWordmark app="formorb" className="h-7 sm:h-8" alt="Formorb" />
					</a>
				</div>
				<div className="col-start-2 row-start-1 flex min-w-0 flex-1 max-w-4xl sm:px-4">
					<HeaderSearch
						value={search}
						onChange={setSearch}
						label="Search forms"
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

					<section aria-label="Start a new form" className="bg-canvas py-5">
						<div className="mx-auto max-w-4xl px-4">
							<div className="mb-4 flex items-center justify-between">
								<h2 className="text-base">Start a new form</h2>
							</div>
							<ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 md:grid-cols-5">
								{FORM_TEMPLATES.map((tpl) => (
									<li key={tpl.id} className="min-w-0">
										<Button
											variant="ghost"
											disabled={busy}
											onClick={() => void createForm(tpl)}
											className="group block h-auto w-full whitespace-normal rounded-md p-0 text-left font-normal hover:bg-transparent focus-visible:ring-[#673AB7]"
										>
											<div className="flex h-28 items-center justify-center overflow-hidden rounded-md border border-line bg-surface p-2 transition group-hover:border-[#673AB7]">
												{tpl.id === "blank" ? (
													<Plus className="size-10 text-[#673AB7]" />
												) : (
													<div className="flex h-full w-full flex-col gap-1.5 rounded-xs border border-line-subtle bg-white p-2 shadow-2xs" style={{ borderTopWidth: 5, borderTopColor: tpl.accent }}>
														<div className="truncate text-[10px] font-bold text-neutral-900">{tpl.name}</div>
														<div className="h-1.5 w-3/4 rounded-full bg-neutral-200" />
														<div className="mt-1 flex items-center gap-1">
															<span className="size-2 rounded-full border border-neutral-400" />
															<span className="h-1 w-12 rounded-full bg-neutral-200" />
														</div>
														<div className="flex items-center gap-1">
															<span className="size-2 rounded-full border border-neutral-400" />
															<span className="h-1 w-9 rounded-full bg-neutral-200" />
														</div>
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
						{forms === null ? (
							<SkeletonRows />
						) : (
							<Table
								stickyHeader
								aria-label={viewLabel}
								className="border-spacing-y-0 text-fg [&_td]:rounded-none! [&_td]:border-b [&_td]:border-line-subtle [&_td]:py-2 [&_th]:border-b [&_th]:border-line [&_th]:text-sm [&_th]:normal-case! [&_tbody_tr:hover>td]:bg-[#F0EBF8]/70 dark:[&_tbody_tr:hover>td]:bg-accent-tint/30"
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
													<DropdownMenuCheckboxItem icon={<UserRound className="size-4" />} checked={view === "owned"} onCheckedChange={(c) => setView(c ? "owned" : "active")}>
														Owned by me
													</DropdownMenuCheckboxItem>
													<DropdownMenuCheckboxItem icon={<Users className="size-4" />} checked={view === "active"} onCheckedChange={() => setView("active")}>
														Owned by anyone
													</DropdownMenuCheckboxItem>
												</DropdownMenuContent>
											</DropdownMenu>
										</th>
										<th scope="col">Last opened by me</th>
										<th scope="col" className="hidden whitespace-nowrap md:table-cell">
											Responses
										</th>
										<th scope="col" className="text-right">
											<DropdownMenu>
												<DropdownMenuTrigger asChild>
													<IconButton aria-label="Form views">
														<MoreVertical className="size-5" aria-hidden />
													</IconButton>
												</DropdownMenuTrigger>
												<DropdownMenuContent>
													<DropdownMenuCheckboxItem icon={<Clock className="size-4" />} checked={view === "active"} onCheckedChange={() => setView("active")}>
														Recent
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
														? "No forms match your search."
														: view === "trash"
															? "The trash is empty"
															: "No forms yet. Start with a blank form or a template above."}
												</td>
											</EmptyState>
										</tr>
									)}
									{visible.map((form) => (
										<tr
											key={form.id}
											className={form.trashed ? undefined : "cursor-pointer"}
											onClick={
												form.trashed
													? undefined
													: (e) => {
															if ((e.target as HTMLElement).closest("button, a, [role=menuitem]")) return;
															openForm(form.id);
														}
											}
										>
											<td>
												<div className="flex items-center gap-3">
													<ListChecks className="size-5 shrink-0 text-[#673AB7]" aria-hidden />
													<span className="max-w-48 truncate font-medium sm:max-w-xs" title={form.title}>
														{form.title}
													</span>
													<span
														className={cn(
															"rounded-full px-2 py-0.5 text-[11px] font-medium",
															form.accepting ? "bg-success-tint text-success" : "bg-surface-muted text-fg-muted",
														)}
													>
														{form.accepting ? "Accepting" : "Closed"}
													</span>
												</div>
											</td>
											<td className="hidden sm:table-cell">me</td>
											<td className="whitespace-nowrap text-fg-muted">{new Date(form.updatedAt).toLocaleDateString()}</td>
											<td className="hidden whitespace-nowrap tabular-nums text-fg-muted md:table-cell">{form.responseCount}</td>
											<td className="text-right">
												<DropdownMenu modal={false}>
													<DropdownMenuTrigger asChild>
														<IconButton aria-label={`Actions for ${form.title}`} disabled={busy}>
															<MoreVertical className="size-5" aria-hidden />
														</IconButton>
													</DropdownMenuTrigger>
													<DropdownMenuContent>
														{form.trashed ? (
															<>
																<DropdownMenuItem icon={<RotateCcw className="size-4" />} onSelect={() => void patchForm(form.id, { trashed: false })}>
																	Restore
																</DropdownMenuItem>
																<DropdownMenuItem icon={<Trash2 className="size-4" />} destructive onSelect={() => void deleteForever(form)}>
																	Delete for good
																</DropdownMenuItem>
															</>
														) : (
															<>
																<DropdownMenuItem
																	icon={<Pencil className="size-4" />}
																	onSelect={() => {
																		setModalTitle(form.title);
																		setRenameTarget({ mode: "rename", form });
																	}}
																>
																	Rename
																</DropdownMenuItem>
																<DropdownMenuItem
																	icon={<Copy className="size-4" />}
																	onSelect={() => {
																		setModalTitle(`Copy of ${form.title}`.slice(0, 160));
																		setRenameTarget({ mode: "duplicate", form });
																	}}
																>
																	Make a copy
																</DropdownMenuItem>
																<DropdownMenuItem icon={copiedId === form.id ? <Check className="size-4" /> : <Copy className="size-4" />} onSelect={() => copyLink(form)}>
																	Copy responder link
																</DropdownMenuItem>
																<DropdownMenuItem asChild>
																	<a href={`/f/${form.shareToken}`} target="_blank" rel="noopener noreferrer">
																		<ExternalLink className="size-4 shrink-0" aria-hidden />
																		Open live form
																	</a>
																</DropdownMenuItem>
																<DropdownMenuSeparator />
																<DropdownMenuItem icon={<Trash2 className="size-4" />} destructive onSelect={() => void patchForm(form.id, { trashed: true })}>
																	Remove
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
										await load(forms?.length ?? 0);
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
						<DialogDescription className="sr-only">Enter form name</DialogDescription>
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
							if (target.mode === "duplicate") void duplicateForm(target.form, next);
							else void patchForm(target.form.id, { title: next });
						}}
					>
						<Field label="Name" htmlFor="form-rename-input">
							<Input id="form-rename-input" value={modalTitle} onChange={(e) => setModalTitle(e.target.value)} maxLength={200} required autoFocus />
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
