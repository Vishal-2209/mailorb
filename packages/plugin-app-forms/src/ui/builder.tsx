"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, IconButton, Input, Panel, Select, Spinner, Switch, Textarea, ToolbarButton, ToolbarDivider, apiFetch, cn, zLayer } from "@mailorb/plugin-sdk/ui";
import { useAssistantPanel } from "@mailorb/plugin-sdk/host/components/agent/use-assistant-panel";
import { AppToaster } from "@mailorb/plugin-sdk/host/components/app-toaster";
import { ComposeProvider } from "@mailorb/plugin-sdk/host/components/compose/compose-context";
import { FloatingComposer } from "@mailorb/plugin-sdk/host/components/compose/floating-composer";
import { ArrowLeft, ArrowRight, Check, ChevronDown, ChevronUp, Cloud, Copy, Download, ExternalLink, Eye, FileText, Image as ImageIcon, ListChecks, Palette, Plus, Redo2, Send, Star, Table as TableIcon, Trash2, Undo2, X } from "@mailorb/plugin-sdk/host/components/icons";
import { LicenseIndicator } from "@mailorb/plugin-sdk/host/components/license-indicator";
import { MailboxProvider } from "@mailorb/plugin-sdk/host/components/mailbox-provider";
import { MailboxSelector } from "@mailorb/plugin-sdk/host/components/mailbox-selector";
import { OrbWordmark } from "@mailorb/plugin-sdk/host/components/orb-wordmark";
import { KIND_LABELS, OPTION_KINDS, THEME_PALETTES, formFontFamily, type FormQuestion, type FormSettings, type QuestionKind } from "./form-types";

type FormRecord = {
	id: string;
	shareToken: string;
	title: string;
	description: string;
	questions: FormQuestion[];
	settings?: FormSettings;
	accepting: boolean;
	responseCount?: number;
	updatedAt?: number;
};

type AnswerValue = string | string[] | number | Record<string, string>;

type FormResponseItem = {
	id: string;
	respondentName: string | null;
	respondentEmail: string | null;
	answers: Record<string, AnswerValue>;
	score?: number | null;
	maxScore?: number | null;
	submittedAt: number;
};

function csvCell(value: unknown): string {
	const raw = Array.isArray(value)
		? value.join("; ")
		: value && typeof value === "object"
			? JSON.stringify(value)
			: value === undefined || value === null
				? ""
				: String(value);
	const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
	return `"${safe.replace(/"/g, '""')}"`;
}

function formatAnswer(value: AnswerValue | undefined): string {
	if (value === undefined || value === null) return "—";
	if (Array.isArray(value)) return value.join(", ") || "—";
	if (typeof value === "object") {
		return Object.entries(value)
			.map(([k, v]) => `${k}: ${v}`)
			.join(" · ") || "—";
	}
	return String(value) || "—";
}

function uid(prefix: string) {
	return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function FormBuilder({ params }: { params: Record<string, string> }) {
	return (
		<MailboxProvider>
			<ComposeProvider>
				<FormBuilderScreen id={params.id} />
				<FloatingComposer />
			</ComposeProvider>
		</MailboxProvider>
	);
}

function FormBuilderScreen({ id }: { id: string }) {
	const assistant = useAssistantPanel(`max-md:fixed max-md:inset-y-0 max-md:right-0 ${zLayer.menu} bg-surface-subtle pt-3`);
	const [form, setForm] = useState<FormRecord | null>(null);
	const [history, setHistory] = useState<FormRecord[]>([]);
	const [redoStack, setRedoStack] = useState<FormRecord[]>([]);
	const [responses, setResponses] = useState<FormResponseItem[]>([]);
	const [respHasMore, setRespHasMore] = useState(false);
	const [respTotal, setRespTotal] = useState<number | null>(null);
	const [respLoading, setRespLoading] = useState(false);

	const [tab, setTab] = useState<"questions" | "responses" | "settings">("questions");
	const [respSubTab, setRespSubTab] = useState<"summary" | "question" | "individual">("summary");
	const [indivIdx, setIndivIdx] = useState(0);
	const [focusQId, setFocusQId] = useState<string>("");
	const [activeQId, setActiveQId] = useState<string | null>(null);
	const [answerKeyQId, setAnswerKeyQId] = useState<string | null>(null);
	const [branchingQId, setBranchingQId] = useState<string | null>(null);

	const [showThemeDrawer, setShowThemeDrawer] = useState(false);
	const [sendOpen, setSendOpen] = useState(false);
	const [saving, setSaving] = useState(false);
	const [dirty, setDirty] = useState(false);
	const [sheetBusy, setSheetBusy] = useState(false);
	const [copied, setCopied] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const dirtyRef = useRef(false);
	const saveTimerRef = useRef<number | null>(null);
	const latestFormRef = useRef<FormRecord | null>(null);
	latestFormRef.current = form;
	const draftKey = useMemo(() => `mailorb:form_draft:${id}`, [id]);

	const persist = useCallback(
		async (next: FormRecord) => {
			setSaving(true);
			try {
				const res = await apiFetch(`/api/forms/${encodeURIComponent(id)}`, {
					method: "PATCH",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						title: next.title,
						description: next.description,
						questions: next.questions,
						settings: next.settings ?? {},
						accepting: next.accepting,
					}),
				});
				const body = (await res.json()) as { error?: string };
				if (!res.ok) throw new Error(body.error ?? "Failed to save form");
				dirtyRef.current = false;
				setDirty(false);
				setError(null);
				try {
					localStorage.removeItem(draftKey);
				} catch {
					/* ignore */
				}
			} catch (err) {
				setError(err instanceof Error ? err.message : "Could not save form");
			} finally {
				setSaving(false);
			}
		},
		[id, draftKey],
	);

	const load = useCallback(async () => {
		try {
			const res = await apiFetch(`/api/forms/${encodeURIComponent(id)}`, { cache: "no-store" });
			const body = (await res.json()) as { form?: FormRecord; error?: string };
			if (!res.ok || !body.form) throw new Error(body.error ?? "Form not found");
			let loaded = body.form;
			try {
				const raw = localStorage.getItem(draftKey);
				if (raw) {
					const draft = JSON.parse(raw) as FormRecord & { ts?: number };
					if (draft.ts && draft.ts > (loaded.updatedAt ?? 0) && Array.isArray(draft.questions)) {
						loaded = { ...loaded, ...draft };
						dirtyRef.current = true;
						setDirty(true);
					}
				}
			} catch {
				/* ignore */
			}
			setForm(loaded);
			setActiveQId(loaded.questions[0]?.id ?? null);
			setFocusQId(loaded.questions.find((q) => q.kind !== "section" && q.kind !== "info" && q.kind !== "image")?.id ?? "");
			document.title = `${loaded.title} · Formorb`;
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to load form");
		}
	}, [id, draftKey]);

	const loadResponses = useCallback(
		async (offset = 0) => {
			setRespLoading(true);
			try {
				const res = await apiFetch(`/api/forms/${encodeURIComponent(id)}/responses?limit=50&offset=${offset}`, { cache: "no-store" });
				const body = (await res.json()) as { responses?: FormResponseItem[]; hasMore?: boolean; total?: number };
				if (res.ok) {
					setRespHasMore(Boolean(body.hasMore));
					setRespTotal(body.total ?? null);
					setResponses((cur) => (offset > 0 ? [...cur, ...(body.responses ?? [])] : (body.responses ?? [])));
				}
			} finally {
				setRespLoading(false);
			}
		},
		[id],
	);

	useEffect(() => {
		void load();
		void loadResponses(0);
	}, [load, loadResponses]);

	const commit = useCallback(
		(updater: (prev: FormRecord) => FormRecord, recordHistory = true) => {
			setForm((prev) => {
				if (!prev) return prev;
				if (recordHistory) {
					setHistory((h) => [...h.slice(-29), JSON.parse(JSON.stringify(prev)) as FormRecord]);
					setRedoStack([]);
				}
				const next = updater(prev);
				latestFormRef.current = next;
				try {
					localStorage.setItem(draftKey, JSON.stringify({ ...next, ts: Date.now() }));
				} catch {
					/* ignore */
				}
				dirtyRef.current = true;
				setDirty(true);
				if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
				saveTimerRef.current = window.setTimeout(() => {
					if (latestFormRef.current) void persist(latestFormRef.current);
				}, 700);
				return next;
			});
		},
		[draftKey, persist],
	);

	useEffect(() => {
		const flush = () => {
			if (!dirtyRef.current || !latestFormRef.current) return;
			const f = latestFormRef.current;
			void fetch(`/api/forms/${encodeURIComponent(id)}`, {
				method: "PATCH",
				keepalive: true,
				credentials: "include",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					title: f.title,
					description: f.description,
					questions: f.questions,
					settings: f.settings ?? {},
					accepting: f.accepting,
				}),
			});
		};
		window.addEventListener("beforeunload", flush);
		window.addEventListener("pagehide", flush);
		return () => {
			window.removeEventListener("beforeunload", flush);
			window.removeEventListener("pagehide", flush);
			if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
		};
	}, [id]);

	function undo() {
		if (!form || history.length === 0) return;
		const snap = history[history.length - 1];
		setHistory((h) => h.slice(0, -1));
		setRedoStack((r) => [...r, JSON.parse(JSON.stringify(form)) as FormRecord]);
		commit(() => snap, false);
	}

	function redo() {
		if (!form || redoStack.length === 0) return;
		const snap = redoStack[redoStack.length - 1];
		setRedoStack((r) => r.slice(0, -1));
		setHistory((h) => [...h, JSON.parse(JSON.stringify(form)) as FormRecord]);
		commit(() => snap, false);
	}

	function addQuestion(kind: QuestionKind = "choice", insertAfterId?: string) {
		const newQ: FormQuestion = {
			id: uid("q"),
			kind,
			label:
				kind === "section"
					? "Untitled section"
					: kind === "info"
						? "Section title & description"
						: kind === "image"
							? "Image title"
							: "Untitled Question",
			required: false,
			options: OPTION_KINDS.has(kind) ? ["Option 1"] : undefined,
			rows: kind === "grid" ? ["Row 1", "Row 2"] : undefined,
			columns: kind === "grid" ? ["Column 1", "Column 2", "Column 3"] : undefined,
			scaleMin: kind === "scale" ? 1 : undefined,
			scaleMax: kind === "scale" ? 5 : undefined,
		};
		commit((prev) => {
			const list = [...prev.questions];
			const idx = insertAfterId ? list.findIndex((q) => q.id === insertAfterId) : -1;
			if (idx >= 0) list.splice(idx + 1, 0, newQ);
			else list.push(newQ);
			return { ...prev, questions: list };
		});
		setActiveQId(newQ.id);
	}

	function updateQuestion(qid: string, patch: Partial<FormQuestion>) {
		commit((prev) => ({
			...prev,
			questions: prev.questions.map((q) => (q.id === qid ? { ...q, ...patch } : q)),
		}));
	}

	function duplicateQuestion(qid: string) {
		commit((prev) => {
			const idx = prev.questions.findIndex((q) => q.id === qid);
			if (idx === -1) return prev;
			const src = prev.questions[idx];
			const copy: FormQuestion = { ...JSON.parse(JSON.stringify(src)), id: uid("q") };
			const list = [...prev.questions];
			list.splice(idx + 1, 0, copy);
			setActiveQId(copy.id);
			return { ...prev, questions: list };
		});
	}

	function moveQuestion(qid: string, dir: -1 | 1) {
		commit((prev) => {
			const idx = prev.questions.findIndex((q) => q.id === qid);
			const nextIdx = idx + dir;
			if (idx === -1 || nextIdx < 0 || nextIdx >= prev.questions.length) return prev;
			const list = [...prev.questions];
			const [item] = list.splice(idx, 1);
			list.splice(nextIdx, 0, item);
			return { ...prev, questions: list };
		});
	}

	function deleteQuestion(qid: string) {
		commit((prev) => ({
			...prev,
			questions: prev.questions.filter((q) => q.id !== qid),
		}));
	}

	async function deleteResponse(rid: string) {
		const res = await apiFetch(`/api/forms/${encodeURIComponent(id)}/responses/${encodeURIComponent(rid)}`, { method: "DELETE" });
		if (!res.ok) return;
		setResponses((cur) => cur.filter((r) => r.id !== rid));
		setRespTotal((t) => (t !== null && t > 0 ? t - 1 : t));
		setIndivIdx((i) => Math.max(0, Math.min(i, responses.length - 2)));
	}

	function exportCsv() {
		if (!form) return;
		const qs = form.questions.filter((q) => q.kind !== "section" && q.kind !== "info" && q.kind !== "image");
		const headers = ["Timestamp", "Name", "Email", ...(form.settings?.isQuiz ? ["Score"] : []), ...qs.map((q) => q.label)];
		const rows = responses.map((r) => [
			new Date(r.submittedAt).toISOString(),
			r.respondentName ?? "",
			r.respondentEmail ?? "",
			...(form.settings?.isQuiz ? [`${r.score ?? 0}/${r.maxScore ?? 0}`] : []),
			...qs.map((q) => r.answers[q.id] ?? ""),
		]);
		const csv = [headers.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\r\n");
		const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = `${form.title || "form"}-responses.csv`;
		a.click();
		URL.revokeObjectURL(url);
	}

	async function exportToSheetorb() {
		if (!form || sheetBusy) return;
		setSheetBusy(true);
		setError(null);
		try {
			const qs = form.questions.filter((q) => q.kind !== "section" && q.kind !== "info" && q.kind !== "image");
			const headers = ["Timestamp", "Name", "Email", ...(form.settings?.isQuiz ? ["Score"] : []), ...qs.map((q) => q.label)];
			const cells: Record<string, { value: string; bold?: boolean; bg?: string }> = {};
			headers.forEach((h, colIdx) => {
				const colLetter = String.fromCharCode(65 + (colIdx % 26));
				cells[`${colLetter}1`] = { value: h, bold: true, bg: "#E8F0FE" };
			});
			responses.forEach((r, rowIdx) => {
				const rowNum = rowIdx + 2;
				const rowVals = [
					new Date(r.submittedAt).toLocaleString(),
					r.respondentName ?? "",
					r.respondentEmail ?? "",
					...(form.settings?.isQuiz ? [`${r.score ?? 0}/${r.maxScore ?? 0}`] : []),
					...qs.map((q) => formatAnswer(r.answers[q.id])),
				];
				rowVals.forEach((val, colIdx) => {
					const colLetter = String.fromCharCode(65 + (colIdx % 26));
					cells[`${colLetter}${rowNum}`] = { value: val };
				});
			});
			const res = await apiFetch("/api/sheets", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					title: `${form.title || "Form"} (Responses)`,
					sheets: [{ id: "responses", name: "Form Responses 1", cells }],
				}),
			});
			const data = (await res.json()) as { workbook?: { id: string }; error?: string };
			if (!res.ok || !data.workbook) throw new Error(data.error ?? "Enable Sheetorb in Apps to export directly to a spreadsheet");
			window.location.href = `/sheets/${encodeURIComponent(data.workbook.id)}`;
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not export to Sheetorb");
			setSheetBusy(false);
		}
	}

	if (!form && !error) {
		return (
			<div className="flex h-dvh items-center justify-center bg-[#F0EBF8] dark:bg-canvas">
				<Spinner size="lg" />
			</div>
		);
	}

	if (!form) {
		return (
			<div className="mx-auto max-w-xl px-4 py-16"><Alert tone="danger">{error ?? "Form not found"}</Alert></div>
		);
	}

	const settings = form.settings ?? {};
	const accent = settings.themeColor || "#673AB7";
	const pageBg = settings.bgColor || "#F0EBF8";
	const fontFamily = formFontFamily(settings.fontStyle);
	const shareUrl = typeof window !== "undefined" ? `${window.location.origin}/f/${form.shareToken}` : `/f/${form.shareToken}`;
	const sections = form.questions.filter((q) => q.kind === "section");
	const answerableQs = form.questions.filter((q) => q.kind !== "section" && q.kind !== "info" && q.kind !== "image");
	const totalPoints = answerableQs.reduce((sum, q) => sum + (q.points ?? 0), 0);

	return (
		<div className="flex h-dvh flex-col overflow-hidden dark:bg-canvas" style={{ backgroundColor: pageBg, fontFamily }}>
			<AppToaster />

			{/* Top Header */}
			<header className="shrink-0 border-b border-line-subtle bg-surface px-3 pt-2.5">
				<div className="flex items-center justify-between gap-2 pb-2">
					<div className="flex min-w-0 items-center gap-2.5">
						<Link href="/forms" className="shrink-0 rounded-md p-1 hover:bg-surface-hover" title="Formorb home">
							<OrbWordmark app="formorb" iconOnly className="size-8 sm:size-9" alt="Formorb" />
						</Link>
						<Input
							value={form.title}
							onChange={(e) => {
								document.title = `${e.target.value || "Untitled form"} · Formorb`;
								commit((p) => ({ ...p, title: e.target.value }));
							}}
							className="h-8 max-w-[240px] border-transparent bg-transparent px-1.5 text-[16px] font-medium hover:border-line focus:border-primary"
						/>
						<span className="hidden sm:inline-flex items-center gap-1 text-xs text-fg-muted" aria-live="polite">
							<Cloud className={cn("size-3.5", saving ? "animate-pulse" : "")} />
							{saving ? "Saving…" : dirty ? "Unsaved…" : "All changes saved"}
						</span>
					</div>

					<div className="flex shrink-0 items-center gap-1">
						<ToolbarButton className="size-8" label="Undo" icon={<Undo2 className="size-4" />} disabled={history.length === 0} onClick={undo} />
						<ToolbarButton className="size-8" label="Redo" icon={<Redo2 className="size-4" />} disabled={redoStack.length === 0} onClick={redo} />
						<ToolbarButton className={cn("size-8", showThemeDrawer && "bg-surface-active text-accent")} label="Customize theme" icon={<Palette className="size-4" />} onClick={() => setShowThemeDrawer((v) => !v)} />
						<ToolbarButton className="size-8" label="Preview public form" icon={<Eye className="size-4" />} onClick={() => window.open(shareUrl, "_blank")} />
						<Button size="sm" onClick={() => setSendOpen(true)} style={{ backgroundColor: accent }} className="ml-1 rounded-md text-white hover:opacity-90">
							<Send className="size-3.5" />
							Send
						</Button>
						<div className="hidden md:flex items-center gap-1.5 ml-1">
							{assistant.button}
							<MailboxSelector />
							<LicenseIndicator />
						</div>
					</div>
				</div>

				{/* Centered Tabs */}
				<div className="flex justify-center gap-6">
					{(
						[
							["questions", "Questions"],
							["responses", `Responses${respTotal !== null ? ` (${respTotal})` : responses.length ? ` (${responses.length})` : ""}`],
							["settings", "Settings"],
						] as const
					).map(([key, label]) => (
						<button
							key={key}
							type="button"
							onClick={() => {
								setTab(key);
								if (key === "responses") void loadResponses(0);
							}}
							className={cn(
								"border-b-[3px] px-2 pb-2 text-sm font-medium transition-colors",
								tab === key ? "text-fg" : "border-transparent text-fg-muted hover:text-fg",
							)}
							style={tab === key ? { borderBottomColor: accent, color: accent } : undefined}
						>
							{label}
						</button>
					))}
				</div>
			</header>

			{error ? <div className="shrink-0 px-4 pt-2"><Alert tone="danger">{error}</Alert></div> : null}

			<div className="flex min-h-0 flex-1 overflow-hidden">
				<div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
					<div className="mx-auto max-w-[740px]">
						{tab === "questions" ? (
							<div className="relative space-y-3 pb-16">
								{settings.isQuiz ? (
									<div className="flex items-center justify-between rounded-xl border border-line bg-surface px-5 py-2.5 text-xs shadow-xs">
										<span className="font-medium text-fg">Quiz mode active · Total points: <strong>{totalPoints}</strong></span>
										<span className="text-fg-muted">Click “Answer key” on any question to grade</span>
									</div>
								) : null}

								{/* Form Title Card */}
								<div className="rounded-xl border border-line bg-surface p-6 shadow-xs" style={{ borderTopWidth: 10, borderTopColor: accent }}>
									<Input
										value={form.title}
										onChange={(e) => commit((p) => ({ ...p, title: e.target.value }))}
										className="border-transparent bg-transparent px-0 text-3xl font-normal focus:border-b-primary"
										placeholder="Form title"
									/>
									<Textarea
										rows={2}
										value={form.description}
										onChange={(e) => commit((p) => ({ ...p, description: e.target.value }))}
										placeholder="Form description"
										className="mt-2 resize-none border-transparent bg-transparent px-0 text-sm focus:border-b-primary"
									/>
								</div>

								{/* Floating Action Dock (Desktop) */}
								<div className="hidden lg:flex fixed right-8 top-44 z-20 flex-col gap-1.5 rounded-xl border border-line bg-surface p-1.5 shadow-md">
									<ToolbarButton className="size-9" label="Add question" icon={<Plus className="size-4" />} onClick={() => addQuestion("choice", activeQId ?? undefined)} />
									<ToolbarButton className="size-9" label="Add title & description" icon={<FileText className="size-4" />} onClick={() => addQuestion("info", activeQId ?? undefined)} />
									<ToolbarButton className="size-9" label="Add image block" icon={<ImageIcon className="size-4" />} onClick={() => addQuestion("image", activeQId ?? undefined)} />
									<ToolbarButton className="size-9" label="Add section break" icon={<ListChecks className="size-4" />} onClick={() => addQuestion("section", activeQId ?? undefined)} />
								</div>

								{/* Question Cards */}
								{form.questions.map((q, qIdx) => {
									const isActive = q.id === activeQId;
									const isKeyOpen = answerKeyQId === q.id;
									const isBranchOpen = branchingQId === q.id;
									const isStructural = q.kind === "section" || q.kind === "info" || q.kind === "image";

									return (
										<div
											key={q.id}
											onClick={() => setActiveQId(q.id)}
											className={cn(
												"rounded-xl border border-line bg-surface p-5 shadow-xs transition-all",
												isActive && "border-l-[6px]",
											)}
											style={isActive ? { borderLeftColor: accent } : undefined}
										>
											{q.kind === "section" ? (
												<div className="mb-3 rounded-md px-3 py-1.5 text-xs font-semibold text-white" style={{ backgroundColor: accent }}>
													Section break (starts a new page)
												</div>
											) : null}

											<div className="flex flex-col gap-3 sm:flex-row sm:items-center">
												<Input
													value={q.label}
													onChange={(e) => updateQuestion(q.id, { label: e.target.value })}
													placeholder={q.kind === "section" ? "Section title" : "Question"}
													className="flex-1 bg-surface-subtle font-medium"
												/>
												<Select
													value={q.kind}
													onChange={(e) => {
														const nextKind = e.target.value as QuestionKind;
														updateQuestion(q.id, {
															kind: nextKind,
															options: OPTION_KINDS.has(nextKind) && !q.options?.length ? ["Option 1"] : q.options,
															rows: nextKind === "grid" && !q.rows?.length ? ["Row 1", "Row 2"] : q.rows,
															columns: nextKind === "grid" && !q.columns?.length ? ["Column 1", "Column 2", "Column 3"] : q.columns,
															scaleMin: nextKind === "scale" ? (q.scaleMin ?? 1) : q.scaleMin,
															scaleMax: nextKind === "scale" ? (q.scaleMax ?? 5) : q.scaleMax,
														});
													}}
													className="sm:w-52"
												>
													{(Object.entries(KIND_LABELS) as [QuestionKind, string][]).map(([k, lbl]) => (
														<option key={k} value={k}>{lbl}</option>
													))}
												</Select>
											</div>

											{isActive ? (
												<Input
													value={q.description ?? ""}
													onChange={(e) => updateQuestion(q.id, { description: e.target.value })}
													placeholder="Helper description (optional)"
													className="mt-2 h-8 text-xs text-fg-muted"
												/>
											) : null}

											{/* Type-Specific Body */}
											<div className="mt-3 space-y-2">
												{OPTION_KINDS.has(q.kind) ? (
													<>
														{(q.options ?? ["Option 1"]).map((opt, oIdx) => (
															<div key={oIdx} className="flex items-center gap-2">
																<span className="size-4 shrink-0 rounded-full border border-line" />
																<Input
																	value={opt}
																	onChange={(e) => {
																		const nextOpts = [...(q.options ?? [])];
																		nextOpts[oIdx] = e.target.value;
																		updateQuestion(q.id, { options: nextOpts });
																	}}
																	className="h-8 flex-1 text-sm"
																/>
																{isBranchOpen && q.kind !== "checkbox" && sections.length > 0 ? (
																	<Select
																		value={q.branching?.[opt] ?? ""}
																		onChange={(e) =>
																			updateQuestion(q.id, {
																				branching: { ...(q.branching ?? {}), [opt]: e.target.value },
																			})
																		}
																		className="h-8 w-40 text-xs"
																	>
																		<option value="">Continue to next</option>
																		{sections.map((sec) => (
																			<option key={sec.id} value={`section:${sec.id}`}>Go to: {sec.label}</option>
																		))}
																		<option value="submit">Submit form</option>
																	</Select>
																) : null}
																{(q.options?.length ?? 1) > 1 ? (
																	<IconButton
																		aria-label="Remove option"
																		onClick={() => updateQuestion(q.id, { options: (q.options ?? []).filter((_, i) => i !== oIdx) })}
																	>
																		<X className="size-3.5" />
																	</IconButton>
																) : null}
															</div>
														))}
														<div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
															<button
																type="button"
																onClick={() => updateQuestion(q.id, { options: [...(q.options ?? []), `Option ${(q.options?.length ?? 0) + 1}`] })}
																className="font-medium hover:underline"
																style={{ color: accent }}
															>
																+ Add option
															</button>
															{q.kind !== "dropdown" ? (
																<button
																	type="button"
																	onClick={() => updateQuestion(q.id, { allowOther: !q.allowOther })}
																	className="text-fg-muted hover:text-fg"
																>
																	{q.allowOther ? "Remove “Other”" : "Add “Other”"}
																</button>
															) : null}
															{q.kind !== "checkbox" && sections.length > 0 ? (
																<button
																	type="button"
																	onClick={() => setBranchingQId(isBranchOpen ? null : q.id)}
																	className="text-fg-muted hover:text-fg"
																>
																	{isBranchOpen ? "Hide section branching" : "Go to section based on answer"}
																</button>
															) : null}
														</div>
													</>
												) : q.kind === "short" ? (
													<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-muted">
														<span className="border-b border-dashed border-line pb-1">Short answer text</span>
														<div className="flex items-center gap-2">
															<span>Validation:</span>
															<Select
																value={q.validation ?? "none"}
																onChange={(e) => updateQuestion(q.id, { validation: e.target.value as FormQuestion["validation"] })}
																className="h-7 w-28 text-xs"
															>
																<option value="none">None</option>
																<option value="email">Email</option>
																<option value="url">URL</option>
																<option value="number">Number</option>
															</Select>
														</div>
													</div>
												) : q.kind === "scale" ? (
													<div className="space-y-2 rounded-lg bg-surface-subtle p-3 text-xs">
														<div className="flex items-center gap-2">
															<Select value={String(q.scaleMin ?? 1)} onChange={(e) => updateQuestion(q.id, { scaleMin: Number(e.target.value) })} className="h-7 w-16 text-xs">
																<option value="0">0</option>
																<option value="1">1</option>
															</Select>
															<span>to</span>
															<Select value={String(q.scaleMax ?? 5)} onChange={(e) => updateQuestion(q.id, { scaleMax: Number(e.target.value) })} className="h-7 w-16 text-xs">
																{[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
																	<option key={n} value={String(n)}>{n}</option>
																))}
															</Select>
														</div>
														<div className="grid grid-cols-2 gap-2">
															<Input value={q.minLabel ?? ""} onChange={(e) => updateQuestion(q.id, { minLabel: e.target.value })} placeholder="Min label (optional)" className="h-7 text-xs" />
															<Input value={q.maxLabel ?? ""} onChange={(e) => updateQuestion(q.id, { maxLabel: e.target.value })} placeholder="Max label (optional)" className="h-7 text-xs" />
														</div>
													</div>
												) : q.kind === "grid" ? (
													<div className="grid gap-3 rounded-lg bg-surface-subtle p-3 sm:grid-cols-2 text-xs">
														<div className="space-y-1.5">
															<p className="font-medium text-fg">Rows</p>
															{(q.rows ?? []).map((r, ri) => (
																<div key={ri} className="flex gap-1">
																	<Input
																		value={r}
																		onChange={(e) => {
																			const next = [...(q.rows ?? [])];
																			next[ri] = e.target.value;
																			updateQuestion(q.id, { rows: next });
																		}}
																		className="h-7 text-xs"
																	/>
																	{(q.rows?.length ?? 1) > 1 ? (
																		<IconButton onClick={() => updateQuestion(q.id, { rows: (q.rows ?? []).filter((_, i) => i !== ri) })} aria-label="Remove row">
																			<X className="size-3" />
																		</IconButton>
																	) : null}
																</div>
															))}
															<button type="button" onClick={() => updateQuestion(q.id, { rows: [...(q.rows ?? []), `Row ${(q.rows?.length ?? 0) + 1}`] })} className="text-accent hover:underline">
																+ Add row
															</button>
														</div>
														<div className="space-y-1.5">
															<p className="font-medium text-fg">Columns</p>
															{(q.columns ?? []).map((c, ci) => (
																<div key={ci} className="flex gap-1">
																	<Input
																		value={c}
																		onChange={(e) => {
																			const next = [...(q.columns ?? [])];
																			next[ci] = e.target.value;
																			updateQuestion(q.id, { columns: next });
																		}}
																		className="h-7 text-xs"
																	/>
																	{(q.columns?.length ?? 1) > 1 ? (
																		<IconButton onClick={() => updateQuestion(q.id, { columns: (q.columns ?? []).filter((_, i) => i !== ci) })} aria-label="Remove column">
																			<X className="size-3" />
																		</IconButton>
																	) : null}
																</div>
															))}
															<button type="button" onClick={() => updateQuestion(q.id, { columns: [...(q.columns ?? []), `Column ${(q.columns?.length ?? 0) + 1}`] })} className="text-accent hover:underline">
																+ Add column
															</button>
														</div>
													</div>
												) : q.kind === "image" ? (
													<div className="space-y-2">
														<Input
															value={q.imageUrl ?? ""}
															onChange={(e) => updateQuestion(q.id, { imageUrl: e.target.value })}
															placeholder="Paste image URL (https://...) or upload below"
															className="h-8 text-xs"
														/>
														<input
															type="file"
															accept="image/*"
															className="text-xs"
															onChange={(e) => {
																const file = e.target.files?.[0];
																if (!file) return;
																const reader = new FileReader();
																reader.onload = () => {
																	if (typeof reader.result === "string") updateQuestion(q.id, { imageUrl: reader.result });
																};
																reader.readAsDataURL(file);
															}}
														/>
														{q.imageUrl ? <img src={q.imageUrl} alt={q.label} className="max-h-56 rounded border border-line object-contain" /> : null}
													</div>
												) : null}
											</div>

											{/* Inline Answer Key Editor (Quiz Mode) */}
											{settings.isQuiz && !isStructural && isKeyOpen ? (
												<div className="mt-4 space-y-2.5 rounded-lg border border-primary/30 bg-primary/5 p-3.5 text-xs">
													<div className="flex items-center justify-between gap-2">
														<span className="font-semibold text-fg">Answer key &amp; grading</span>
														<div className="flex items-center gap-1.5">
															<span>Points:</span>
															<Input
																type="number"
																min={0}
																max={1000}
																value={String(q.points ?? 1)}
																onChange={(e) => updateQuestion(q.id, { points: Math.max(0, Number(e.target.value) || 0) })}
																className="h-7 w-16 text-xs"
															/>
														</div>
													</div>
													{OPTION_KINDS.has(q.kind) ? (
														<div className="space-y-1">
															<p className="text-fg-muted">Select correct answer{q.kind === "checkbox" ? "(s)" : ""}:</p>
															{(q.options ?? []).map((opt) => {
																const isChecked = q.kind === "checkbox"
																	? Array.isArray(q.correctAnswer) && q.correctAnswer.includes(opt)
																	: q.correctAnswer === opt;
																return (
																	<label key={opt} className="flex cursor-pointer items-center gap-2">
																		<input
																			type={q.kind === "checkbox" ? "checkbox" : "radio"}
																			name={`key-${q.id}`}
																			checked={isChecked}
																			onChange={() => {
																				if (q.kind === "checkbox") {
																					const cur = Array.isArray(q.correctAnswer) ? q.correctAnswer : [];
																					const next = cur.includes(opt) ? cur.filter((x) => x !== opt) : [...cur, opt];
																					updateQuestion(q.id, { correctAnswer: next });
																				} else {
																					updateQuestion(q.id, { correctAnswer: opt });
																				}
																			}}
																		/>
																		<span>{opt}</span>
																	</label>
																);
															})}
														</div>
													) : (
														<Input
															value={typeof q.correctAnswer === "string" ? q.correctAnswer : ""}
															onChange={(e) => updateQuestion(q.id, { correctAnswer: e.target.value })}
															placeholder="Expected exact answer"
															className="h-8 text-xs"
														/>
													)}
													<Input
														value={q.feedback ?? ""}
														onChange={(e) => updateQuestion(q.id, { feedback: e.target.value })}
														placeholder="Answer feedback shown after submission (optional)"
														className="h-8 text-xs"
													/>
												</div>
											) : null}

											{/* Card Footer */}
											<div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle pt-3">
												<div className="flex items-center gap-2">
													{settings.isQuiz && !isStructural ? (
														<button
															type="button"
															onClick={() => setAnswerKeyQId(isKeyOpen ? null : q.id)}
															className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium hover:bg-surface-hover"
															style={{ color: accent }}
														>
															<Check className="size-3.5" />
															Answer key ({q.points ?? 0} pts)
														</button>
													) : null}
												</div>
												<div className="flex items-center gap-1">
													<IconButton disabled={qIdx === 0} onClick={() => moveQuestion(q.id, -1)} aria-label="Move up"><ChevronUp className="size-4" /></IconButton>
													<IconButton disabled={qIdx === form.questions.length - 1} onClick={() => moveQuestion(q.id, 1)} aria-label="Move down"><ChevronDown className="size-4" /></IconButton>
													<IconButton onClick={() => duplicateQuestion(q.id)} aria-label="Duplicate item"><Copy className="size-4" /></IconButton>
													<IconButton onClick={() => deleteQuestion(q.id)} aria-label="Delete item"><Trash2 className="size-4 text-danger" /></IconButton>
													{!isStructural ? (
														<>
															<ToolbarDivider />
															<label className="flex items-center gap-2 pl-2 text-xs text-fg-body">
																<span>Required</span>
																<Switch checked={q.required} onCheckedChange={(c) => updateQuestion(q.id, { required: c })} />
															</label>
														</>
													) : null}
												</div>
											</div>
										</div>
									);
								})}

								{/* Mobile Add Action Row */}
								<div className="flex lg:hidden flex-wrap justify-center gap-2 pt-2">
									<Button size="sm" variant="secondary" onClick={() => addQuestion("choice")}><Plus className="size-3.5" /> Question</Button>
									<Button size="sm" variant="secondary" onClick={() => addQuestion("section")}><ListChecks className="size-3.5" /> Section</Button>
									<Button size="sm" variant="secondary" onClick={() => addQuestion("image")}><ImageIcon className="size-3.5" /> Image</Button>
								</div>
							</div>
						) : tab === "responses" ? (
							<div className="space-y-4 pb-16">
								{/* Responses Summary Header */}
								<div className="rounded-xl border border-line bg-surface p-6 shadow-xs" style={{ borderTopWidth: 8, borderTopColor: accent }}>
									<div className="flex flex-wrap items-center justify-between gap-3">
										<div>
											<h2 className="text-2xl font-normal text-fg">{respTotal ?? responses.length} responses</h2>
											{settings.isQuiz && responses.some((r) => r.maxScore) ? (
												<p className="text-xs text-fg-muted">
													Average quiz score:{" "}
													{(
														responses.reduce((s, r) => s + (r.score ?? 0), 0) /
														Math.max(1, responses.filter((r) => r.maxScore).length)
													).toFixed(1)}{" "}
													pts
												</p>
											) : null}
										</div>
										<div className="flex flex-wrap items-center gap-2">
											<Button size="sm" variant="secondary" disabled={sheetBusy} onClick={() => void exportToSheetorb()}>
												<TableIcon className="size-3.5 text-[#0F9D58]" />
												{sheetBusy ? "Creating sheet…" : "Open in Sheetorb"}
											</Button>
											<Button size="sm" variant="secondary" onClick={exportCsv}>
												<Download className="size-3.5" />
												CSV
											</Button>
											<label className="flex items-center gap-2 pl-2 text-xs font-medium text-fg">
												<span>Accepting</span>
												<Switch checked={form.accepting} onCheckedChange={(c) => commit((p) => ({ ...p, accepting: c }))} />
											</label>
										</div>
									</div>

									<div className="mt-5 flex gap-6 border-t border-line-subtle pt-3">
										{(["summary", "question", "individual"] as const).map((sub) => (
											<button
												key={sub}
												type="button"
												onClick={() => setRespSubTab(sub)}
												className={cn(
													"border-b-2 pb-1.5 text-sm font-medium capitalize",
													respSubTab === sub ? "text-fg" : "border-transparent text-fg-muted hover:text-fg",
												)}
												style={respSubTab === sub ? { borderBottomColor: accent, color: accent } : undefined}
											>
												{sub}
											</button>
										))}
									</div>
								</div>

								{respLoading && responses.length === 0 ? (
									<div className="flex justify-center py-10"><Spinner /></div>
								) : responses.length === 0 ? (
									<Panel className="p-8 text-center text-sm text-fg-muted">
										No submissions yet. Share the form link to collect responses.
									</Panel>
								) : respSubTab === "summary" ? (
									<div className="space-y-3">
										{answerableQs.map((q) => {
											const counts = new Map<string, number>();
											const textList: string[] = [];
											for (const r of responses) {
												const val = r.answers[q.id];
												if (val === undefined || val === null) continue;
												if (Array.isArray(val)) val.forEach((v) => counts.set(v, (counts.get(v) ?? 0) + 1));
												else if (typeof val === "object") Object.entries(val).forEach(([rk, rv]) => counts.set(`${rk} → ${rv}`, (counts.get(`${rk} → ${rv}`) ?? 0) + 1));
												else if (OPTION_KINDS.has(q.kind) || q.kind === "rating" || q.kind === "scale") counts.set(String(val), (counts.get(String(val)) ?? 0) + 1);
												else textList.push(String(val));
											}
											return (
												<div key={q.id} className="rounded-xl border border-line bg-surface p-5 shadow-xs space-y-3">
													<p className="text-sm font-medium text-fg">{q.label}</p>
													{counts.size > 0 ? (
														<div className="space-y-2">
															{Array.from(counts.entries())
																.sort((a, b) => b[1] - a[1])
																.map(([label, count]) => {
																	const pct = Math.round((count / responses.length) * 100);
																	return (
																		<div key={label} className="space-y-1 text-xs">
																			<div className="flex justify-between">
																				<span className="text-fg-body">{label}</span>
																				<span className="font-medium text-fg">{count} ({pct}%)</span>
																			</div>
																			<div className="h-2 overflow-hidden rounded-full bg-surface-hover">
																				<div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: accent }} />
																			</div>
																		</div>
																	);
																})}
														</div>
													) : textList.length > 0 ? (
														<ul className="max-h-48 space-y-1 overflow-y-auto text-xs text-fg-body">
															{textList.map((txt, idx) => (
																<li key={idx} className="rounded bg-surface-subtle px-3 py-1.5">{txt}</li>
															))}
														</ul>
													) : (
														<p className="text-xs text-fg-muted">No responses for this question yet.</p>
													)}
												</div>
											);
										})}
									</div>
								) : respSubTab === "question" ? (
									<div className="space-y-3">
										<div className="rounded-xl border border-line bg-surface p-4">
											<Select value={focusQId} onChange={(e) => setFocusQId(e.target.value)}>
												{answerableQs.map((q, i) => (
													<option key={q.id} value={q.id}>{i + 1}. {q.label}</option>
												))}
											</Select>
										</div>
										<div className="space-y-2">
											{responses.map((r) => (
												<div key={r.id} className="flex items-center justify-between rounded-xl border border-line bg-surface px-4 py-3 text-sm">
													<span className="text-fg-body">{formatAnswer(r.answers[focusQId])}</span>
													<span className="text-xs text-fg-muted">{r.respondentName || r.respondentEmail || new Date(r.submittedAt).toLocaleDateString()}</span>
												</div>
											))}
										</div>
									</div>
								) : (
									<div className="space-y-3">
										<div className="flex items-center justify-between rounded-xl border border-line bg-surface px-4 py-2.5">
											<div className="flex items-center gap-2">
												<IconButton className="border border-line bg-surface" disabled={indivIdx === 0} onClick={() => setIndivIdx((i) => Math.max(0, i - 1))} aria-label="Previous response">
													<ArrowLeft className="size-3.5" />
												</IconButton>
												<span className="text-sm font-medium text-fg">
													{indivIdx + 1} of {responses.length}
												</span>
												<IconButton className="border border-line bg-surface" disabled={indivIdx >= responses.length - 1} onClick={() => setIndivIdx((i) => Math.min(responses.length - 1, i + 1))} aria-label="Next response">
													<ArrowRight className="size-3.5" />
												</IconButton>
											</div>
											{responses[indivIdx] ? (
												<Button size="sm" variant="ghost" className="text-danger" onClick={() => void deleteResponse(responses[indivIdx].id)}>
													<Trash2 className="size-3.5" />
													Delete response
												</Button>
											) : null}
										</div>
										{responses[indivIdx] ? (
											<div className="rounded-xl border border-line bg-surface p-5 space-y-3">
												<div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-subtle pb-3 text-xs text-fg-muted">
													<span>
														{responses[indivIdx].respondentName || "Anonymous"}
														{responses[indivIdx].respondentEmail ? ` · ${responses[indivIdx].respondentEmail}` : ""}
													</span>
													<span>
														{responses[indivIdx].maxScore ? `Score: ${responses[indivIdx].score ?? 0}/${responses[indivIdx].maxScore} · ` : ""}
														{new Date(responses[indivIdx].submittedAt).toLocaleString()}
													</span>
												</div>
												{answerableQs.map((q) => (
													<div key={q.id} className="space-y-0.5">
														<p className="text-xs font-medium text-fg-muted">{q.label}</p>
														<p className="text-sm text-fg">{formatAnswer(responses[indivIdx].answers[q.id])}</p>
													</div>
												))}
											</div>
										) : null}
									</div>
								)}
								{respHasMore ? (
									<div className="flex justify-center">
										<Button size="sm" variant="secondary" onClick={() => void loadResponses(responses.length)}>Load more responses</Button>
									</div>
								) : null}
							</div>
						) : (
							/* Settings Tab */
							<div className="rounded-xl border border-line bg-surface p-6 shadow-xs space-y-5">
								<h2 className="text-lg font-medium text-fg">Form settings</h2>
								{(
									[
										["isQuiz", "Make this a quiz", "Assign point values, set answer keys, and show automatic grades"],
										["progressBar", "Show progress bar", "Display page progress on multi-section forms"],
										["collectIdentity", "Collect respondent name & email fields", "Show optional name and email inputs on page 1"],
										["allowResubmit", "Show link to submit another response", "Allow respondents to submit again from the confirmation card"],
									] as const
								).map(([key, title, desc]) => (
									<div key={key} className="flex items-center justify-between gap-4 border-b border-line-subtle pb-4">
										<div>
											<p className="text-sm font-medium text-fg">{title}</p>
											<p className="text-xs text-fg-muted">{desc}</p>
										</div>
										<Switch
											checked={key === "collectIdentity" || key === "allowResubmit" ? settings[key] !== false : Boolean(settings[key])}
											onCheckedChange={(checked) => commit((p) => ({ ...p, settings: { ...(p.settings ?? {}), [key]: checked } }))}
										/>
									</div>
								))}
								<div>
									<p className="mb-1.5 text-sm font-medium text-fg">Confirmation message</p>
									<Input
										value={settings.confirmationMessage ?? ""}
										onChange={(e) => commit((p) => ({ ...p, settings: { ...(p.settings ?? {}), confirmationMessage: e.target.value } }))}
										placeholder="Your response has been recorded."
									/>
								</div>
							</div>
						)}
					</div>
				</div>

				{/* Persisted Theme Customizer Drawer */}
				{showThemeDrawer ? (
					<aside className="w-72 shrink-0 border-l border-line bg-surface p-4 overflow-y-auto">
						<div className="mb-4 flex items-center justify-between">
							<span className="text-sm font-medium text-fg">Theme options</span>
							<IconButton onClick={() => setShowThemeDrawer(false)} aria-label="Close theme options">
								<X className="size-4" />
							</IconButton>
						</div>
						<div className="space-y-5 text-xs">
							<div>
								<p className="mb-2 font-medium text-fg">Color &amp; background</p>
								<div className="grid grid-cols-4 gap-2">
									{THEME_PALETTES.map((p) => (
										<button
											key={p.name}
											type="button"
											onClick={() =>
												commit((f) => ({
													...f,
													settings: { ...(f.settings ?? {}), themeColor: p.accent, bgColor: p.bg },
												}))
											}
											className={cn(
												"flex flex-col items-center gap-1 rounded-lg border p-2 hover:bg-surface-hover",
												accent === p.accent ? "border-fg ring-1 ring-fg" : "border-line",
											)}
										>
											<span className="size-6 rounded-full" style={{ backgroundColor: p.accent }} />
											<span className="text-[10px]">{p.name}</span>
										</button>
									))}
								</div>
							</div>
							<div>
								<p className="mb-2 font-medium text-fg">Font style</p>
								<div className="grid grid-cols-3 gap-2">
									{(["sans", "serif", "mono"] as const).map((fs) => (
										<button
											key={fs}
											type="button"
											onClick={() => commit((f) => ({ ...f, settings: { ...(f.settings ?? {}), fontStyle: fs } }))}
											className={cn(
												"rounded-md border px-2 py-1.5 capitalize",
												(settings.fontStyle ?? "sans") === fs ? "border-primary bg-primary/10 text-accent" : "border-line text-fg-body",
											)}
										>
											{fs}
										</button>
									))}
								</div>
							</div>
						</div>
					</aside>
				) : null}

				{assistant.panel}
			</div>

			{/* Send / Share Dialog */}
			<Dialog open={sendOpen} onOpenChange={setSendOpen}>
				<DialogContent className="max-w-md">
					<DialogHeader>
						<DialogTitle>Send form</DialogTitle>
						<DialogDescription>Anyone with this link can fill out and submit responses.</DialogDescription>
					</DialogHeader>
					<div className="mt-4 space-y-3">
						<div className="flex items-center gap-2">
							<Input readOnly value={shareUrl} className="font-mono text-xs" />
							<Button
								size="sm"
								variant="secondary"
								onClick={() => {
									void navigator.clipboard.writeText(shareUrl);
									setCopied(true);
									window.setTimeout(() => setCopied(false), 1800);
								}}
							>
								{copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
								{copied ? "Copied" : "Copy"}
							</Button>
						</div>
						<a href={shareUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs text-accent hover:underline">
							Open live public form <ExternalLink className="size-3" />
						</a>
					</div>
				</DialogContent>
			</Dialog>
		</div>
	);
}
