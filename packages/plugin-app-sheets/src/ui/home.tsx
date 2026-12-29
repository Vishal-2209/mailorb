"use client";
/* eslint-disable react-hooks/set-state-in-effect -- these effects load data or reset a form when a dialog opens */
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppIcon, Button, IconButton, Input, Panel, zLayer } from "@mailorb/plugin-sdk/ui";
import { useAssistantPanel } from "@mailorb/plugin-sdk/host/components/agent/use-assistant-panel";
import { ComposeProvider } from "@mailorb/plugin-sdk/host/components/compose/compose-context";
import { FloatingComposer } from "@mailorb/plugin-sdk/host/components/compose/floating-composer";
import { HeaderSearch } from "@mailorb/plugin-sdk/host/components/header-search";
import { Plus, Upload, X } from "@mailorb/plugin-sdk/host/components/icons";
import { OrbWordmark } from "@mailorb/plugin-sdk/host/components/orb-wordmark";
import { LicenseIndicator } from "@mailorb/plugin-sdk/host/components/license-indicator";
import { MailboxProvider } from "@mailorb/plugin-sdk/host/components/mailbox-provider";
import { MailboxSelector } from "@mailorb/plugin-sdk/host/components/mailbox-selector";
import { IMPORT_ACCEPT } from "../formats/accept";
import type { WorkbookSummary } from "../server/types";
import { issueText, sheetsApi, useT } from "./api";
import type { WorkbookImport } from "./import-types";
import { saveImportNotice, uploadWorkbook } from "./import-utils";
import { MailImport } from "./mail-import";
import { workbookHref } from "./recent-utils";
import { RecentWorkbooks } from "./recent-workbooks";
import { useFileDrop } from "./use-file-drop";

export const SHEETS_ICON = "/app-icons/app-sheets.webp";
const TEMPLATES = ["blank", "quotes", "invoices", "leads", "budget"] as const;

export function SheetsHome() {
	return (
		<MailboxProvider>
			<ComposeProvider>
				<SheetsHomeScreen />
				<FloatingComposer />
			</ComposeProvider>
		</MailboxProvider>
	);
}

function SheetsHomeScreen() {
	const t = useT();
	const assistant = useAssistantPanel(`max-md:fixed max-md:inset-y-0 max-md:right-0 ${zLayer.menu}`);
	const [books, setBooks] = useState<WorkbookSummary[] | null>(null);
	const [search, setSearch] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const [mail, setMail] = useState<string[]>([]);
	const file = useRef<HTMLInputElement>(null);
	const loadVersion = useRef(0);
	const creating = useRef(false);

	const load = useCallback(async () => {
		const version = ++loadVersion.current;
		try {
			const next = await sheetsApi<WorkbookSummary[]>("");
			if (version === loadVersion.current) setBooks(next);
		} catch (failure) {
			if (version !== loadVersion.current) return;
			setError(issueText(failure));
			setBooks([]);
		}
	}, []);
	useEffect(() => {
		void load();
	}, [load]);
	useEffect(() => {
		// The address is only known in the browser, so it is read after the first render.
		// eslint-disable-next-line react-hooks/set-state-in-effect
		setMail(new URLSearchParams(window.location.search).getAll("mail").slice(0, 25));
	}, []);

	const open = (id: string) => { window.location.href = workbookHref(id); };
	function beginCreation() {
		if (creating.current) return false;
		creating.current = true;
		setBusy(true);
		setError("");
		return true;
	}
	function endCreation() {
		creating.current = false;
		setBusy(false);
	}
	const create = async (body: Record<string, unknown>) => {
		if (!beginCreation()) return;
		try {
			open((await sheetsApi<{ id: string }>("", "POST", body)).id);
		} catch (failure) {
			setError(issueText(failure));
			endCreation();
		}
	};

	const [notice, setNotice] = useState<WorkbookImport | null>(null);
	const finishImport = (result: WorkbookImport) => (result.notes.length ? (endCreation(), setNotice(result)) : open(result.id));

	const importFile = async (chosen: File, openImmediately = false) => {
		if (!beginCreation()) return;
		setNotice(null);
		try {
			const result = await uploadWorkbook(chosen, t("This file could not be imported."));
			if (openImmediately) {
				saveImportNotice(result);
				open(result.id);
			} else {
				finishImport(result);
			}
		} catch (failure) {
			setError(issueText(failure));
			endCreation();
		}
	};
	const dragging = useFileDrop((files) => {
		if (creating.current) return;
		if (files.length === 1) void importFile(files[0], true);
		else setError(t("Drop one file at a time."));
	});

	const label = (item: (typeof TEMPLATES)[number]) => t(item === "blank" ? "Blank sheet" : item === "quotes" ? "Compare quotes" : item === "invoices" ? "Invoice" : item === "leads" ? "Leads" : "Project budget");
	return (
		<div className="flex h-dvh flex-col bg-surface text-sm text-fg">
			<header className="flex h-16 shrink-0 items-center justify-between gap-2 px-3 sm:grid sm:grid-cols-[max(max-content,var(--sheets-gutter))_minmax(0,1fr)_minmax(max-content,var(--sheets-gutter))] sm:gap-0 sm:px-0 [--sheets-gutter:max(0px,calc((100%_-_var(--container-4xl))_/_2))]">
				<div className="col-start-1 row-start-1 shrink-0 sm:pl-4">
					<a href="/sheets" aria-label={t("Sheets")} className="flex h-9 w-fit items-center">
						<OrbWordmark app="sheetorb" className="h-7 sm:h-8" alt={t("Sheets")} />
					</a>
				</div>
				<div className="col-start-2 row-start-1 flex min-w-0 flex-1 max-w-4xl sm:px-4">
					<HeaderSearch
						value={search}
						onChange={setSearch}
						label={t("Search sheets")}
						placeholder={t("Search sheets")}
						mobileEnd
						trailing={search && (
							<IconButton className="max-sm:p-1" aria-label={t("Clear search")} onMouseDown={(event) => event.preventDefault()} onClick={() => setSearch("")}>
								<X className="size-4" aria-hidden />
							</IconButton>
						)}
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
			{error && <Alert tone="danger" role="alert" className="mx-4">{error}</Alert>}
			{notice && (
				<Alert tone="warning" role="status" className="mx-4">
					<ul className="list-disc pl-4">{notice.notes.map((note) => <li key={note}>{note}</li>)}</ul>
					<Button size="sm" className="mt-2 text-sm" onClick={() => open(notice.id)}>{t("Open sheet")}</Button>
				</Alert>
			)}
			{mail.length > 0 && <div className="mx-4"><MailImport ids={mail} onDone={open} onClose={() => { setMail([]); history.replaceState(null, "", "/sheets"); }} books={(books ?? []).filter((book) => !book.trashed && (book.role === "owner" || book.role === "editor"))} /></div>}
			<section aria-label={t("Start a new sheet")} className="bg-canvas py-5">
				<div className="mx-auto max-w-4xl px-4">
					<div className="mb-4 flex items-center justify-between">
						<h2 className="text-base">{t("Start a new sheet")}</h2>
						<div className="flex items-center gap-2">
							<Button size="sm" variant="ghost" className="text-sm" disabled={busy} onClick={() => file.current?.click()}><Upload className="size-4" />{t("Import a file")}</Button>
						</div>
					</div>
					<Input ref={file} type="file" accept={IMPORT_ACCEPT} className="hidden" aria-label={t("Choose a file")} onChange={(event) => { const chosen = event.target.files?.[0]; event.target.value = ""; if (chosen) void importFile(chosen); }} />
					<ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 md:grid-cols-5">
						{TEMPLATES.map((item) => (
							<li key={item} className="min-w-0">
								<Button variant="ghost" disabled={busy} onClick={() => void create({ template: item, title: t("Untitled sheet") })} className="group block h-auto w-full whitespace-normal rounded-md p-0 text-left font-normal hover:bg-transparent focus-visible:ring-success-accent">
									<div className="flex h-26 items-center justify-center overflow-hidden rounded-md border border-line bg-surface group-hover:border-success-accent">
										{item === "blank" ? <Plus className="size-10 text-success-accent" /> : <TemplateThumb />}
									</div>
									<div className="mt-2 truncate text-sm">{label(item)}</div>
								</Button>
							</li>
						))}
					</ul>
				</div>
			</section>
			<main className="mx-auto w-full max-w-4xl flex-1 px-4 py-4">
				<RecentWorkbooks books={books} search={search} onChange={load} onError={setError} />
			</main>
			</div>
				{assistant.panel}
			</div>
			{dragging && !busy && (
				<div className={`pointer-events-none fixed inset-0 grid place-items-center bg-canvas/80 ${zLayer.menuRaised}`}>
					<Panel role="status" className="flex items-center gap-3 border border-dashed border-primary font-medium">
						<Upload className="size-5 text-accent" aria-hidden />
						{t("Drop a file to open it in Sheets")}
					</Panel>
				</div>
			)}
		</div>
	);
}

function TemplateThumb() {
	return (
		<div className="grid h-16 w-24 grid-cols-4 gap-px border border-line bg-line" aria-hidden>
			{Array.from({ length: 16 }, (_, index) => <div key={index} className={index < 4 ? "bg-success-accent/70" : "bg-surface"} />)}
		</div>
	);
}
