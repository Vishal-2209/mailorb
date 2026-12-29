"use client";

import Link from "next/link";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Subscript from "@tiptap/extension-subscript";
import Superscript from "@tiptap/extension-superscript";
import { TextStyleKit } from "@tiptap/extension-text-style";
import Highlight from "@tiptap/extension-highlight";
import TextAlign from "@tiptap/extension-text-align";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { Table, TableRow, TableCell, TableHeader } from "@tiptap/extension-table";
import Image from "@tiptap/extension-image";
import CharacterCount from "@tiptap/extension-character-count";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { Alert, Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger, Field, IconButton, Input, Spinner, ToolbarButton, ToolbarDivider, apiFetch, cn, zLayer } from "@mailorb/plugin-sdk/ui";
import { useAssistantPanel } from "@mailorb/plugin-sdk/host/components/agent/use-assistant-panel";
import { AppToaster } from "@mailorb/plugin-sdk/host/components/app-toaster";
import { ComposeProvider } from "@mailorb/plugin-sdk/host/components/compose/compose-context";
import { FloatingComposer } from "@mailorb/plugin-sdk/host/components/compose/floating-composer";
import { AlignCenter, AlignLeft, AlignRight, Bold, Check, CheckCircle2, ChevronDown, Clock, Cloud, Copy, Download, ExternalLink, FileCode, FileText, FileType, HelpCircle, Image as ImageIcon, Italic, Keyboard, Link2, List, ListChecks, ListOrdered, LockKeyhole, MessageCircle, Minus, Palette, Plus, Printer, Quote, Redo2, RemoveFormatting, Search, Share2, Star, Strikethrough, Table as TableIcon, TextAlignJustify, Trash2, Underline, Undo2, Upload, X } from "@mailorb/plugin-sdk/host/components/icons";
import { LicenseIndicator } from "@mailorb/plugin-sdk/host/components/license-indicator";
import { MailboxProvider } from "@mailorb/plugin-sdk/host/components/mailbox-provider";
import { MailboxSelector } from "@mailorb/plugin-sdk/host/components/mailbox-selector";
import { OrbWordmark } from "@mailorb/plugin-sdk/host/components/orb-wordmark";
import { CommentsDrawer, PageSetupDialog, ShareDocDialog, VersionHistoryDrawer, type DocSettings } from "./collab-panels";

type DocRecord = {
	id: string;
	title: string;
	folder: string;
	content: string;
	settings?: DocSettings;
	shareToken?: string | null;
	starred: boolean;
	trashed: boolean;
	updatedAt: number;
};

type HeadingItem = { pos: number; level: number; text: string };
type FindMatch = { from: number; to: number };

const BTN = "size-7 rounded-sm p-0 text-fg-body hover:bg-surface-hover";
const TEXT_COLORS = ["#202124", "#434343", "#5F6368", "#9AA0A6", "#B31412", "#D93025", "#E37400", "#F4B400", "#0F9D58", "#00897B", "#1A73E8", "#3B5BDB", "#7C3AED", "#C2185B"];
const HIGHLIGHT_COLORS = ["transparent", "#FFF475", "#CCFF90", "#A7FFEB", "#CBF0F8", "#AECBFA", "#D7AEFB", "#FDCFE8"];
const FONTS = ["Arial", "Georgia", "Times New Roman", "Verdana", "Inter", "Courier New"];
const FONT_SIZES = ["9pt", "10pt", "11pt", "12pt", "14pt", "18pt", "24pt", "30pt", "36pt"];
const FOLDERS = ["General", "Personal", "Meetings", "Projects", "Specs", "Imported"];

const DocMenusContext = createContext<{ openMenu: string | null; activeMenu: React.MutableRefObject<string | null>; activateMenu: (m: string | null) => void } | null>(null);

function DocMenus({ children }: { children: ReactNode }) {
	const [openMenu, setOpenMenu] = useState<string | null>(null);
	const activeMenu = useRef<string | null>(null);
	const activateMenu = (menu: string | null) => {
		activeMenu.current = menu;
		setOpenMenu(menu);
	};
	return (
		<DocMenusContext.Provider value={{ openMenu, activeMenu, activateMenu }}>
			<nav aria-label="Document menus" className="flex items-center overflow-x-auto">
				{children}
			</nav>
		</DocMenusContext.Provider>
	);
}

function MenuTrigger({ label, children }: { label: string; children: ReactNode }) {
	const id = useId();
	const { openMenu, activeMenu, activateMenu } = useContext(DocMenusContext)!;
	return (
		<DropdownMenu
			open={openMenu === id}
			onOpenChange={(open) => {
				if (open) activateMenu(id);
				else if (activeMenu.current === id) activateMenu(null);
			}}
		>
			<DropdownMenuTrigger asChild>
				<button
					type="button"
					onPointerEnter={(e: PointerEvent<HTMLButtonElement>) => {
						if (e.pointerType === "mouse" && activeMenu.current && activeMenu.current !== id) activateMenu(id);
					}}
					className="rounded-sm px-2 py-0.5 text-[13px] text-fg-body hover:bg-surface-hover data-[state=open]:bg-surface-hover"
				>
					{label}
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent
				align="start"
				density="compact"
				onCloseAutoFocus={(e) => {
					if (activeMenu.current && activeMenu.current !== id) e.preventDefault();
				}}
			>
				{children}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

function escapeHtml(text: string): string {
	return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function legacyRawToHtml(raw: string): string {
	const trimmed = raw.replace(/^<!--orbdoc:v1-->\s*/i, "");
	if (!trimmed.trim()) return "<p></p>";
	if (/^\s*</.test(trimmed)) return trimmed;
	const lines = trimmed.replace(/\r\n/g, "\n").split("\n");
	const out: string[] = [];
	let listMode: "ul" | "ol" | "task" | null = null;
	const closeList = () => {
		if (!listMode) return;
		out.push(listMode === "ol" ? "</ol>" : "</ul>");
		listMode = null;
	};
	for (const line of lines) {
		const h3 = line.match(/^###\s+(.+)$/);
		const h2 = line.match(/^##\s+(.+)$/);
		const h1 = line.match(/^#\s+(.+)$/);
		const task = line.match(/^[-*]\s+\[([ xX])\]\s+(.+)$/);
		const ul = line.match(/^[-*]\s+(.+)$/);
		const ol = line.match(/^\d+\.\s+(.+)$/);
		const bq = line.match(/^>\s?(.*)$/);
		if (h1) {
			closeList();
			out.push(`<h1>${escapeHtml(h1[1])}</h1>`);
		} else if (h2) {
			closeList();
			out.push(`<h2>${escapeHtml(h2[1])}</h2>`);
		} else if (h3) {
			closeList();
			out.push(`<h3>${escapeHtml(h3[1])}</h3>`);
		} else if (task) {
			if (listMode !== "task") {
				closeList();
				out.push('<ul data-type="taskList">');
				listMode = "task";
			}
			const checked = task[1].toLowerCase() === "x" ? ' data-checked="true"' : ' data-checked="false"';
			out.push(`<li data-type="taskItem"${checked}><label><input type="checkbox"${task[1].toLowerCase() === "x" ? " checked" : ""}/><span></span></label><div><p>${escapeHtml(task[2])}</p></div></li>`);
		} else if (ul) {
			if (listMode !== "ul") {
				closeList();
				out.push("<ul>");
				listMode = "ul";
			}
			out.push(`<li><p>${escapeHtml(ul[1])}</p></li>`);
		} else if (ol) {
			if (listMode !== "ol") {
				closeList();
				out.push("<ol>");
				listMode = "ol";
			}
			out.push(`<li><p>${escapeHtml(ol[1])}</p></li>`);
		} else if (bq) {
			closeList();
			out.push(`<blockquote><p>${escapeHtml(bq[1])}</p></blockquote>`);
		} else if (!line.trim()) {
			closeList();
			out.push("<p></p>");
		} else {
			closeList();
			out.push(`<p>${escapeHtml(line)}</p>`);
		}
	}
	closeList();
	return out.join("");
}

function htmlToMarkdown(html: string): string {
	if (typeof window === "undefined") return html;
	const doc = new DOMParser().parseFromString(html.replace(/^<!--orbdoc:v1-->/i, ""), "text/html");
	const walk = (node: Node): string => {
		if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
		if (node.nodeType !== Node.ELEMENT_NODE) return "";
		const el = node as HTMLElement;
		const inner = Array.from(el.childNodes).map(walk).join("");
		switch (el.tagName.toLowerCase()) {
			case "h1":
				return `# ${inner.trim()}\n\n`;
			case "h2":
				return `## ${inner.trim()}\n\n`;
			case "h3":
				return `### ${inner.trim()}\n\n`;
			case "h4":
				return `#### ${inner.trim()}\n\n`;
			case "strong":
			case "b":
				return `**${inner}**`;
			case "em":
			case "i":
				return `*${inner}*`;
			case "s":
			case "del":
				return `~~${inner}~~`;
			case "code":
				return `\`${inner}\``;
			case "pre":
				return `\`\`\`\n${el.textContent ?? ""}\n\`\`\`\n\n`;
			case "a":
				return `[${inner}](${el.getAttribute("href") ?? ""})`;
			case "blockquote":
				return inner
					.trim()
					.split("\n")
					.map((l) => `> ${l}`)
					.join("\n") + "\n\n";
			case "ul":
			case "ol":
				return `${inner}\n`;
			case "li": {
				const isTask = el.getAttribute("data-type") === "taskItem";
				if (isTask) {
					const checked = el.getAttribute("data-checked") === "true" ? "x" : " ";
					return `- [${checked}] ${inner.trim()}\n`;
				}
				const ordered = el.parentElement?.tagName.toLowerCase() === "ol";
				return `${ordered ? "1." : "-"} ${inner.trim()}\n`;
			}
			case "hr":
				return "---\n\n";
			case "br":
				return "\n";
			case "p":
			case "div":
				return inner.trim() ? `${inner.trim()}\n\n` : "\n";
			default:
				return inner;
		}
	};
	return Array.from(doc.body.childNodes).map(walk).join("").replace(/\n{3,}/g, "\n\n").trim();
}

export function DocEditor({ params }: { params: Record<string, string> }) {
	return (
		<MailboxProvider>
			<ComposeProvider>
				<DocEditorScreen id={params.id} />
				<FloatingComposer />
			</ComposeProvider>
		</MailboxProvider>
	);
}

function DocEditorScreen({ id }: { id: string }) {
	const assistant = useAssistantPanel(`max-md:fixed max-md:inset-y-0 max-md:right-0 ${zLayer.menu} bg-surface-subtle pt-3`);
	const [doc, setDoc] = useState<DocRecord | null>(null);
	const [title, setTitle] = useState("");
	const [folder, setFolder] = useState("General");
	const [starred, setStarred] = useState(false);
	const [shareToken, setShareToken] = useState<string | null>(null);
	const [settings, setSettings] = useState<DocSettings>({ pageSize: "letter", orientation: "portrait", margins: "normal", pageColor: "#FFFFFF" });
	const [saving, setSaving] = useState(false);
	const [dirty, setDirty] = useState(false);
	const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [editingTitle, setEditingTitle] = useState(false);

	// Panels & dialogs
	const [showOutline, setShowOutline] = useState(true);
	const [showRuler, setShowRuler] = useState(true);
	const [zoom, setZoom] = useState<"fit" | number>(100);
	const [rightDrawer, setRightDrawer] = useState<"versions" | "comments" | null>(null);
	const [openCommentCount, setOpenCommentCount] = useState(0);
	const [shareOpen, setShareOpen] = useState(false);
	const [pageSetupOpen, setPageSetupOpen] = useState(false);
	const [findOpen, setFindOpen] = useState(false);
	const [findText, setFindText] = useState("");
	const [replaceText, setReplaceText] = useState("");
	const [findMatches, setFindMatches] = useState<FindMatch[]>([]);
	const [findIdx, setFindIdx] = useState(0);
	const [linkModal, setLinkModal] = useState<{ open: boolean; url: string }>({ open: false, url: "https://" });
	const [imageModal, setImageModal] = useState<{ open: boolean; url: string }>({ open: false, url: "" });
	const [wordModal, setWordModal] = useState(false);
	const [shortcutsModal, setShortcutsModal] = useState(false);
	const [tableHover, setTableHover] = useState<{ r: number; c: number }>({ r: 3, c: 3 });

	const [, setSelectionTick] = useState(0);
	const [headings, setHeadings] = useState<HeadingItem[]>([]);
	const [selectedQuote, setSelectedQuote] = useState("");

	const dirtyRef = useRef(false);
	const docReadyRef = useRef(false);
	const saveTimerRef = useRef<number | null>(null);
	const titleRef = useRef(title);
	const folderRef = useRef(folder);
	const settingsRef = useRef(settings);
	titleRef.current = title;
	folderRef.current = folder;
	settingsRef.current = settings;

	const docxFileInput = useRef<HTMLInputElement>(null);
	const imageFileInput = useRef<HTMLInputElement>(null);

	const draftKey = useMemo(() => `mailorb:doc_draft:${id}`, [id]);

	const editor = useEditor({
		immediatelyRender: false,
		extensions: [
			StarterKit.configure({
				heading: { levels: [1, 2, 3, 4] },
				link: { openOnClick: false, autolink: true, linkOnPaste: true },
			}),
			Subscript,
			Superscript,
			TextStyleKit,
			Highlight.configure({ multicolor: true }),
			TextAlign.configure({ types: ["heading", "paragraph"] }),
			TaskList,
			TaskItem.configure({ nested: true }),
			Table.configure({ resizable: true }),
			TableRow,
			TableHeader,
			TableCell,
			Image.configure({ inline: false, allowBase64: true }),
			CharacterCount,
		],
		content: "<p></p>",
		editorProps: {
			attributes: {
				class: "orb-doc-editor focus:outline-none min-h-[760px]",
			},
		},
		onUpdate: ({ editor: ed }) => {
			if (!docReadyRef.current) return;
			const html = `<!--orbdoc:v1-->${ed.getHTML()}`;
			try {
				localStorage.setItem(draftKey, JSON.stringify({ title: titleRef.current, folder: folderRef.current, content: html, ts: Date.now() }));
			} catch {
				/* ignore quota */
			}
			dirtyRef.current = true;
			setDirty(true);
			syncOutline(ed);
			if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
			saveTimerRef.current = window.setTimeout(() => {
				void persistPatch({ title: titleRef.current, folder: folderRef.current, content: html });
			}, 750);
		},
		onSelectionUpdate: ({ editor: ed }) => {
			setSelectionTick((n) => n + 1);
			const { from, to } = ed.state.selection;
			setSelectedQuote(from !== to ? ed.state.doc.textBetween(from, to, " ") : "");
		},
	});

	const syncOutline = useCallback((ed: NonNullable<typeof editor> | null) => {
		if (!ed) return;
		const next: HeadingItem[] = [];
		ed.state.doc.descendants((node, pos) => {
			if (node.type.name === "heading") {
				const txt = node.textContent.trim();
				if (txt) next.push({ pos, level: Number(node.attrs.level ?? 1), text: txt });
			}
		});
		setHeadings(next);
	}, []);

	const persistPatch = useCallback(
		async (patch: Partial<{ title: string; folder: string; content: string; settings: DocSettings; starred: boolean; trashed: boolean }>) => {
			setSaving(true);
			try {
				const res = await apiFetch(`/api/docs/${encodeURIComponent(id)}`, {
					method: "PATCH",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(patch),
				});
				const body = (await res.json()) as { document?: DocRecord; error?: string };
				if (!res.ok) throw new Error(body.error ?? "Could not save document");
				dirtyRef.current = false;
				setDirty(false);
				setLastSavedAt(body.document?.updatedAt ?? Date.now());
				setError(null);
				try {
					localStorage.removeItem(draftKey);
				} catch {
					/* ignore */
				}
			} catch (err) {
				setError(err instanceof Error ? err.message : "Could not save changes");
			} finally {
				setSaving(false);
			}
		},
		[id, draftKey],
	);

	const loadDoc = useCallback(async () => {
		try {
			const res = await apiFetch(`/api/docs/${encodeURIComponent(id)}`, { cache: "no-store" });
			const body = (await res.json()) as { document?: DocRecord; error?: string };
			if (!res.ok || !body.document) throw new Error(body.error ?? "Document not found");
			const d = body.document;
			let initialHtml = legacyRawToHtml(d.content);
			let initialTitle = d.title;
			let initialFolder = d.folder || "General";
			let hasRecoveredDraft = false;
			try {
				const rawDraft = localStorage.getItem(draftKey);
				if (rawDraft) {
					const draft = JSON.parse(rawDraft) as { title?: string; folder?: string; content?: string; ts?: number };
					if (draft.ts && draft.ts > d.updatedAt && draft.content) {
						initialHtml = legacyRawToHtml(draft.content);
						if (draft.title) initialTitle = draft.title;
						if (draft.folder) initialFolder = draft.folder;
						hasRecoveredDraft = true;
					}
				}
			} catch {
				/* ignore */
			}
			setDoc(d);
			setTitle(initialTitle);
			setFolder(initialFolder);
			setStarred(Boolean(d.starred));
			setShareToken(d.shareToken ?? null);
			setSettings(d.settings ?? { pageSize: "letter", orientation: "portrait", margins: "normal", pageColor: "#FFFFFF" });
			setLastSavedAt(d.updatedAt);
			document.title = `${initialTitle} · Docorb`;
			if (editor) {
				docReadyRef.current = false;
				editor.commands.setContent(initialHtml, { emitUpdate: false });
				docReadyRef.current = true;
				syncOutline(editor);
				if (hasRecoveredDraft) {
					dirtyRef.current = true;
					setDirty(true);
				}
			}
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not load document");
		}
	}, [id, draftKey, editor, syncOutline]);

	useEffect(() => {
		if (!editor) return;
		void loadDoc();
	}, [editor, loadDoc]);

	// Keepalive flush on unload + Ctrl/Cmd+S, Ctrl/Cmd+F shortcuts
	useEffect(() => {
		const flushKeepalive = () => {
			if (!dirtyRef.current || !editor) return;
			const html = `<!--orbdoc:v1-->${editor.getHTML()}`;
			void fetch(`/api/docs/${encodeURIComponent(id)}`, {
				method: "PATCH",
				keepalive: true,
				credentials: "include",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ title: titleRef.current, folder: folderRef.current, content: html }),
			});
		};
		const onKeyDown = (e: KeyboardEvent) => {
			if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
				e.preventDefault();
				if (editor) void persistPatch({ title: titleRef.current, folder: folderRef.current, content: `<!--orbdoc:v1-->${editor.getHTML()}` });
			} else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
				e.preventDefault();
				setFindOpen(true);
			}
		};
		window.addEventListener("beforeunload", flushKeepalive);
		window.addEventListener("pagehide", flushKeepalive);
		window.addEventListener("keydown", onKeyDown);
		return () => {
			window.removeEventListener("beforeunload", flushKeepalive);
			window.removeEventListener("pagehide", flushKeepalive);
			window.removeEventListener("keydown", onKeyDown);
			if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
		};
	}, [editor, id, persistPatch]);

	// Find & Replace indexing inside Tiptap doc
	useEffect(() => {
		if (!findOpen || !editor || !findText.trim()) {
			setFindMatches([]);
			setFindIdx(0);
			return;
		}
		const needle = findText.toLowerCase();
		const matches: FindMatch[] = [];
		editor.state.doc.descendants((node, pos) => {
			if (!node.isText || !node.text) return;
			const hay = node.text.toLowerCase();
			let at = 0;
			while ((at = hay.indexOf(needle, at)) !== -1) {
				matches.push({ from: pos + at, to: pos + at + needle.length });
				at += needle.length;
			}
		});
		setFindMatches(matches);
		setFindIdx((cur) => (matches.length ? Math.min(cur, matches.length - 1) : 0));
	}, [findOpen, findText, editor, doc, dirty]);

	function jumpToMatch(index: number) {
		if (!editor || findMatches.length === 0) return;
		const wrapped = ((index % findMatches.length) + findMatches.length) % findMatches.length;
		setFindIdx(wrapped);
		const m = findMatches[wrapped];
		editor.chain().focus().setTextSelection({ from: m.from, to: m.to }).scrollIntoView().run();
	}

	function replaceCurrentMatch() {
		if (!editor || findMatches.length === 0) return;
		const m = findMatches[findIdx];
		editor.chain().focus().insertContentAt({ from: m.from, to: m.to }, replaceText).run();
	}

	function replaceAllMatches() {
		if (!editor || findMatches.length === 0) return;
		const chain = editor.chain().focus();
		// Replace from back to front so positions remain valid
		for (let i = findMatches.length - 1; i >= 0; i--) {
			const m = findMatches[i];
			chain.insertContentAt({ from: m.from, to: m.to }, replaceText);
		}
		chain.run();
	}

	async function handleTitleCommit(nextTitle: string) {
		const trimmed = nextTitle.trim() || "Untitled document";
		setTitle(trimmed);
		setEditingTitle(false);
		document.title = `${trimmed} · Docorb`;
		await persistPatch({ title: trimmed });
	}

	async function toggleStar() {
		const next = !starred;
		setStarred(next);
		await persistPatch({ starred: next });
	}

	function insertImageFromFile(file: File) {
		if (!editor) return;
		const reader = new FileReader();
		reader.onload = () => {
			if (typeof reader.result === "string") {
				editor.chain().focus().setImage({ src: reader.result, alt: file.name }).run();
			}
		};
		reader.readAsDataURL(file);
	}

	async function importDocxIntoEditor(file: File) {
		if (!editor) return;
		try {
			const mammoth = await import("mammoth");
			const result = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
			editor.commands.insertContent(result.value || "<p></p>");
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not import Word document");
		}
	}

	function downloadFile(filename: string, content: string, mime: string) {
		const blob = new Blob([content], { type: mime });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = filename;
		a.click();
		URL.revokeObjectURL(url);
	}

	function exportAs(fmt: "html" | "md" | "txt" | "doc") {
		if (!editor) return;
		const safeName = title.trim() || "document";
		const html = editor.getHTML();
		if (fmt === "html") {
			downloadFile(
				`${safeName}.html`,
				`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(safeName)}</title><style>body{font-family:Arial,sans-serif;max-width:780px;margin:40px auto;line-height:1.5;color:#202124}table{border-collapse:collapse;width:100%}th,td{border:1px solid #dadce0;padding:6px 10px}</style></head><body>${html}</body></html>`,
				"text/html",
			);
		} else if (fmt === "doc") {
			downloadFile(
				`${safeName}.doc`,
				`<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'><head><meta charset='utf-8'><title>${escapeHtml(safeName)}</title></head><body>${html}</body></html>`,
				"application/msword",
			);
		} else if (fmt === "md") {
			downloadFile(`${safeName}.md`, htmlToMarkdown(html), "text/markdown");
		} else {
			downloadFile(`${safeName}.txt`, editor.getText(), "text/plain");
		}
	}

	const words = editor?.storage.characterCount.words() ?? 0;
	const characters = editor?.storage.characterCount.characters() ?? 0;
	const readingMins = Math.max(1, Math.ceil(words / 225));
	const isInTable = editor?.isActive("table") ?? false;
	const activeLinkHref = (editor?.getAttributes("link").href as string | undefined) ?? "";
	const activeBlockLabel = editor?.isActive("heading", { level: 1 })
		? "Heading 1"
		: editor?.isActive("heading", { level: 2 })
			? "Heading 2"
			: editor?.isActive("heading", { level: 3 })
				? "Heading 3"
				: editor?.isActive("blockquote")
					? "Quote"
					: editor?.isActive("codeBlock")
						? "Code"
						: "Normal text";
	const activeTextStyle = (editor?.getAttributes("textStyle") ?? {}) as { fontFamily?: string; fontSize?: string; lineHeight?: string; color?: string };
	const currentFont = activeTextStyle.fontFamily || "Arial";
	const currentSize = activeTextStyle.fontSize || "11pt";

	const pageBg = settings.pageColor ?? "#FFFFFF";
	const isDarkPage = pageBg.toLowerCase() === "#202124";
	const isPageless = settings.pageSize === "pageless";
	const basePageWidth = isPageless ? 980 : settings.orientation === "landscape" ? 1056 : 816;
	const pagePadding = settings.margins === "narrow" ? "36px 40px" : settings.margins === "wide" ? "56px 96px" : "56px 72px";
	const scaleFactor = zoom === "fit" ? 1 : zoom / 100;

	if (!doc && !error) {
		return (
			<div className="flex h-dvh items-center justify-center bg-[#F9FBFD] dark:bg-canvas">
				<Spinner size="lg" />
			</div>
		);
	}

	return (
		<div className="flex h-dvh flex-col overflow-hidden bg-[#F9FBFD] dark:bg-canvas">
			<AppToaster />
			<input
				ref={docxFileInput}
				type="file"
				accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
				className="hidden"
				onChange={(e) => {
					const f = e.target.files?.[0];
					if (f) void importDocxIntoEditor(f);
					e.target.value = "";
				}}
			/>
			<input
				ref={imageFileInput}
				type="file"
				accept="image/*"
				className="hidden"
				onChange={(e) => {
					const f = e.target.files?.[0];
					if (f) insertImageFromFile(f);
					e.target.value = "";
				}}
			/>

			{/* Top header matching Google Docs + Sheetorb */}
			<header className="shrink-0 bg-surface px-3 pt-2 pb-1.5 print:hidden border-b border-line-subtle">
				<div className="flex items-center justify-between gap-2">
					<div className="flex min-w-0 items-center gap-2.5">
						<Link href="/docs" className="shrink-0 rounded-md p-1 hover:bg-surface-hover" title="Docorb home">
							<OrbWordmark app="docorb" iconOnly className="size-8 sm:size-9" alt="Docorb" />
						</Link>
						<div className="min-w-0">
							<div className="flex flex-wrap items-center gap-1.5">
								{editingTitle ? (
									<Input
										autoFocus
										value={title}
										onChange={(e) => setTitle(e.target.value)}
										onBlur={() => void handleTitleCommit(title)}
										onKeyDown={(e) => {
											if (e.key === "Enter") void handleTitleCommit(title);
											if (e.key === "Escape") setEditingTitle(false);
										}}
										className="h-7 w-56 text-[16px] font-medium"
									/>
								) : (
									<button
										type="button"
										onClick={() => setEditingTitle(true)}
										className="max-w-[260px] truncate rounded px-1.5 py-0.5 text-[16px] font-medium text-fg hover:bg-surface-hover sm:max-w-sm"
										title="Rename document"
									>
										{title || "Untitled document"}
									</button>
								)}
								<IconButton onClick={() => void toggleStar()} aria-label={starred ? "Remove star" : "Star document"}>
									<Star className={cn("size-4", starred ? "fill-amber-400 text-amber-500" : "text-fg-muted")} />
								</IconButton>
								<DropdownMenu>
									<DropdownMenuTrigger asChild>
										<button type="button" className="hidden sm:inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-fg-muted hover:bg-surface-hover">
											{folder}
											<ChevronDown className="size-3" />
										</button>
									</DropdownMenuTrigger>
									<DropdownMenuContent align="start">
										<DropdownMenuLabel>Move to folder</DropdownMenuLabel>
										{FOLDERS.map((f) => (
											<DropdownMenuCheckboxItem
												key={f}
												checked={folder === f}
												onCheckedChange={() => {
													setFolder(f);
													void persistPatch({ folder: f });
												}}
											>
												{f}
											</DropdownMenuCheckboxItem>
										))}
									</DropdownMenuContent>
								</DropdownMenu>
								<span className="hidden sm:inline-flex items-center gap-1 px-1.5 text-xs text-fg-muted" aria-live="polite">
									<Cloud className={cn("size-3.5", saving ? "animate-pulse text-accent" : "text-fg-muted")} />
									{saving ? "Saving…" : dirty ? "Unsaved…" : lastSavedAt ? "Saved" : ""}
								</span>
							</div>

							<DocMenus>
								<MenuTrigger label="File">
									<DropdownMenuItem onSelect={() => window.open("/docs", "_blank")}>New document</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => docxFileInput.current?.click()}>Import Word (.docx) into doc…</DropdownMenuItem>
									<DropdownMenuSeparator />
									<DropdownMenuSub>
										<DropdownMenuSubTrigger>Download</DropdownMenuSubTrigger>
										<DropdownMenuSubContent>
											<DropdownMenuItem onSelect={() => exportAs("doc")}>Word Document (.doc)</DropdownMenuItem>
											<DropdownMenuItem onSelect={() => exportAs("html")}>Web Page (.html)</DropdownMenuItem>
											<DropdownMenuItem onSelect={() => exportAs("md")}>Markdown (.md)</DropdownMenuItem>
											<DropdownMenuItem onSelect={() => exportAs("txt")}>Plain Text (.txt)</DropdownMenuItem>
										</DropdownMenuSubContent>
									</DropdownMenuSub>
									<DropdownMenuItem onSelect={() => setRightDrawer("versions")}>Version history</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => setEditingTitle(true)}>Rename</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => setPageSetupOpen(true)}>Page setup…</DropdownMenuItem>
									<DropdownMenuSeparator />
									<DropdownMenuItem onSelect={() => window.print()}>Print</DropdownMenuItem>
									<DropdownMenuItem
										className="text-danger"
										onSelect={async () => {
											await persistPatch({ trashed: true });
											window.location.href = "/docs";
										}}
									>
										Move to trash
									</DropdownMenuItem>
								</MenuTrigger>

								<MenuTrigger label="Edit">
									<DropdownMenuItem onSelect={() => editor?.chain().focus().undo().run()}>Undo</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => editor?.chain().focus().redo().run()}>Redo</DropdownMenuItem>
									<DropdownMenuSeparator />
									<DropdownMenuItem onSelect={() => editor?.chain().focus().selectAll().run()}>Select all</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => setFindOpen(true)}>Find and replace</DropdownMenuItem>
								</MenuTrigger>

								<MenuTrigger label="View">
									<DropdownMenuCheckboxItem checked={showOutline} onCheckedChange={(v) => setShowOutline(Boolean(v))}>
										Show document outline
									</DropdownMenuCheckboxItem>
									<DropdownMenuCheckboxItem checked={showRuler} onCheckedChange={(v) => setShowRuler(Boolean(v))}>
										Show ruler
									</DropdownMenuCheckboxItem>
									<DropdownMenuSeparator />
									<DropdownMenuCheckboxItem
										checked={isPageless}
										onCheckedChange={(v) => {
											const next = { ...settings, pageSize: v ? "pageless" : "letter" } as DocSettings;
											setSettings(next);
											void persistPatch({ settings: next });
										}}
									>
										Pageless format
									</DropdownMenuCheckboxItem>
								</MenuTrigger>

								<MenuTrigger label="Insert">
									<DropdownMenuItem onSelect={() => setImageModal({ open: true, url: "" })}>Image by URL…</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => imageFileInput.current?.click()}>Upload image from device…</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>
										Table (3 × 3)
									</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => editor?.chain().focus().setHorizontalRule().run()}>Horizontal line</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => setLinkModal({ open: true, url: activeLinkHref || "https://" })}>Link…</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => setRightDrawer("comments")}>Comment</DropdownMenuItem>
								</MenuTrigger>

								<MenuTrigger label="Format">
									<DropdownMenuItem onSelect={() => editor?.chain().focus().toggleBold().run()}>Bold</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => editor?.chain().focus().toggleItalic().run()}>Italic</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => editor?.chain().focus().toggleUnderline().run()}>Underline</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => editor?.chain().focus().toggleStrike().run()}>Strikethrough</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => editor?.chain().focus().toggleSubscript().run()}>Subscript</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => editor?.chain().focus().toggleSuperscript().run()}>Superscript</DropdownMenuItem>
									<DropdownMenuSeparator />
									<DropdownMenuItem onSelect={() => editor?.chain().focus().clearNodes().unsetAllMarks().run()}>Clear formatting</DropdownMenuItem>
								</MenuTrigger>

								<MenuTrigger label="Tools">
									<DropdownMenuItem onSelect={() => setWordModal(true)}>Word count</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => setFindOpen(true)}>Find and replace</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => setRightDrawer("versions")}>Compare / Version history</DropdownMenuItem>
								</MenuTrigger>

								<MenuTrigger label="Help">
									<DropdownMenuItem onSelect={() => setShortcutsModal(true)}>Keyboard shortcuts</DropdownMenuItem>
								</MenuTrigger>
							</DocMenus>
						</div>
					</div>

					<div className="flex shrink-0 items-center gap-1.5">
						<IconButton
							title="Version history"
							aria-label="Version history"
							onClick={() => setRightDrawer((d) => (d === "versions" ? null : "versions"))}
							className={rightDrawer === "versions" ? "bg-surface-active text-accent" : undefined}
						>
							<Clock className="size-4" />
						</IconButton>
						<button
							type="button"
							onClick={() => setRightDrawer((d) => (d === "comments" ? null : "comments"))}
							className={cn(
								"relative inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium hover:bg-surface-hover",
								rightDrawer === "comments" ? "bg-surface-active text-accent" : "text-fg-body",
							)}
							title="Open comment history"
						>
							<MessageCircle className="size-4" />
							{openCommentCount > 0 ? <span className="rounded-full bg-[#F4B400] px-1.5 text-[10px] font-semibold text-[#202124]">{openCommentCount}</span> : null}
						</button>
						<Button
							size="sm"
							onClick={() => setShareOpen(true)}
							className="rounded-full bg-[#C2E7FF] px-3.5 text-[#001D35] hover:bg-[#b0dcf8] dark:bg-primary dark:text-on-primary"
						>
							<LockKeyhole className="size-3.5" />
							<span className="hidden sm:inline">{shareToken ? "Shared" : "Share"}</span>
						</Button>
						<div className="hidden md:flex items-center gap-1.5">
							{assistant.button}
							<MailboxSelector />
							<LicenseIndicator />
						</div>
					</div>
				</div>

				{/* Pill Formatting Toolbar */}
				<div className="mt-1.5 flex items-center gap-0.5 overflow-x-auto rounded-full bg-[#EDF2FA] px-2.5 py-1 dark:bg-surface-subtle">
					<ToolbarButton className={BTN} label="Search document" hint="Search (Ctrl+F)" icon={<Search className="size-3.5" />} onClick={() => setFindOpen((v) => !v)} />
					<ToolbarButton className={BTN} label="Undo" icon={<Undo2 className="size-3.5" />} disabled={!editor?.can().undo()} onClick={() => editor?.chain().focus().undo().run()} />
					<ToolbarButton className={BTN} label="Redo" icon={<Redo2 className="size-3.5" />} disabled={!editor?.can().redo()} onClick={() => editor?.chain().focus().redo().run()} />
					<ToolbarButton className={BTN} label="Print document" icon={<Printer className="size-3.5" />} onClick={() => window.print()} />

					<ToolbarDivider />

					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<button type="button" className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium text-fg-body hover:bg-surface-hover">
								{zoom === "fit" ? "Fit" : `${zoom}%`}
								<ChevronDown className="size-3" />
							</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent>
							{(["fit", 75, 90, 100, 125, 150] as const).map((z) => (
								<DropdownMenuItem key={String(z)} onSelect={() => setZoom(z)}>
									{z === "fit" ? "Fit width" : `${z}%`}
								</DropdownMenuItem>
							))}
						</DropdownMenuContent>
					</DropdownMenu>

					<ToolbarDivider />

					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<button type="button" className="inline-flex h-7 min-w-[92px] items-center justify-between gap-1 rounded px-2 text-xs font-medium text-fg-body hover:bg-surface-hover">
								<span className="truncate">{activeBlockLabel}</span>
								<ChevronDown className="size-3 shrink-0" />
							</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent>
							<DropdownMenuItem onSelect={() => editor?.chain().focus().setParagraph().run()}>Normal text</DropdownMenuItem>
							<DropdownMenuItem onSelect={() => editor?.chain().focus().toggleHeading({ level: 1 }).run()} className="text-lg font-normal">
								Heading 1
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()} className="text-base font-medium">
								Heading 2
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={() => editor?.chain().focus().toggleHeading({ level: 3 }).run()} className="text-sm font-semibold">
								Heading 3
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={() => editor?.chain().focus().toggleBlockquote().run()}>Blockquote</DropdownMenuItem>
							<DropdownMenuItem onSelect={() => editor?.chain().focus().toggleCodeBlock().run()}>Code block</DropdownMenuItem>
						</DropdownMenuContent>
					</DropdownMenu>

					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<button type="button" className="inline-flex h-7 max-w-[110px] items-center justify-between gap-1 rounded px-2 text-xs text-fg-body hover:bg-surface-hover">
								<span className="truncate">{currentFont}</span>
								<ChevronDown className="size-3 shrink-0" />
							</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent>
							{FONTS.map((f) => (
								<DropdownMenuItem key={f} style={{ fontFamily: f }} onSelect={() => editor?.chain().focus().setFontFamily(f).run()}>
									{f}
								</DropdownMenuItem>
							))}
						</DropdownMenuContent>
					</DropdownMenu>

					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<button type="button" className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs text-fg-body hover:bg-surface-hover">
								{currentSize.replace("pt", "")}
								<ChevronDown className="size-3" />
							</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent>
							{FONT_SIZES.map((sz) => (
								<DropdownMenuItem key={sz} onSelect={() => editor?.chain().focus().setFontSize(sz).run()}>
									{sz}
								</DropdownMenuItem>
							))}
						</DropdownMenuContent>
					</DropdownMenu>

					<ToolbarDivider />

					<ToolbarButton className={cn(BTN, editor?.isActive("bold") && "bg-surface-active text-accent")} label="Bold" hint="Bold (Ctrl+B)" icon={<Bold className="size-3.5" />} onClick={() => editor?.chain().focus().toggleBold().run()} />
					<ToolbarButton className={cn(BTN, editor?.isActive("italic") && "bg-surface-active text-accent")} label="Italic" hint="Italic (Ctrl+I)" icon={<Italic className="size-3.5" />} onClick={() => editor?.chain().focus().toggleItalic().run()} />
					<ToolbarButton className={cn(BTN, editor?.isActive("underline") && "bg-surface-active text-accent")} label="Underline" hint="Underline (Ctrl+U)" icon={<Underline className="size-3.5" />} onClick={() => editor?.chain().focus().toggleUnderline().run()} />
					<ToolbarButton className={cn(BTN, editor?.isActive("strike") && "bg-surface-active text-accent")} label="Strikethrough" icon={<Strikethrough className="size-3.5" />} onClick={() => editor?.chain().focus().toggleStrike().run()} />
					<ToolbarButton
						className={cn(BTN, editor?.isActive("subscript") && "bg-surface-active text-accent")}
						label="Subscript"
						icon={<span className="text-[11px] font-semibold leading-none">X<sub className="text-[8px]">2</sub></span>}
						onClick={() => editor?.chain().focus().toggleSubscript().run()}
					/>
					<ToolbarButton
						className={cn(BTN, editor?.isActive("superscript") && "bg-surface-active text-accent")}
						label="Superscript"
						icon={<span className="text-[11px] font-semibold leading-none">X<sup className="text-[8px]">2</sup></span>}
						onClick={() => editor?.chain().focus().toggleSuperscript().run()}
					/>

					{/* Text Color */}
					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<button type="button" className={cn(BTN, "inline-flex flex-col items-center justify-center")} title="Text color" aria-label="Text color">
								<span className="text-xs font-bold leading-none">A</span>
								<span className="mt-0.5 h-1 w-3.5 rounded-full" style={{ backgroundColor: activeTextStyle.color || "#202124" }} />
							</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent className="p-2">
							<div className="grid grid-cols-7 gap-1.5">
								{TEXT_COLORS.map((hex) => (
									<button
										key={hex}
										type="button"
										onClick={() => editor?.chain().focus().setColor(hex).run()}
										className="size-5 rounded-full border border-line hover:scale-110 transition-transform"
										style={{ backgroundColor: hex }}
										aria-label={`Color ${hex}`}
									/>
								))}
							</div>
							<button
								type="button"
								onClick={() => editor?.chain().focus().unsetColor().run()}
								className="mt-2 w-full rounded px-2 py-1 text-left text-xs text-fg-muted hover:bg-surface-hover"
							>
								Reset color
							</button>
						</DropdownMenuContent>
					</DropdownMenu>

					{/* Highlight Color */}
					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<button type="button" className={cn(BTN, "inline-flex items-center justify-center")} title="Highlight color" aria-label="Highlight color">
								<Palette className="size-3.5" />
							</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent className="p-2">
							<div className="grid grid-cols-4 gap-1.5">
								{HIGHLIGHT_COLORS.map((hex) => (
									<button
										key={hex}
										type="button"
										onClick={() => {
											if (hex === "transparent") editor?.chain().focus().unsetHighlight().run();
											else editor?.chain().focus().setHighlight({ color: hex }).run();
										}}
										className="size-5 rounded border border-line hover:scale-110 transition-transform"
										style={{ backgroundColor: hex === "transparent" ? "#FFFFFF" : hex }}
										aria-label={hex === "transparent" ? "No highlight" : `Highlight ${hex}`}
									/>
								))}
							</div>
						</DropdownMenuContent>
					</DropdownMenu>

					<ToolbarDivider />

					<ToolbarButton className={cn(BTN, editor?.isActive("link") && "bg-surface-active text-accent")} label="Insert link" icon={<Link2 className="size-3.5" />} onClick={() => setLinkModal({ open: true, url: activeLinkHref || "https://" })} />
					<ToolbarButton className={BTN} label="Add comment" icon={<MessageCircle className="size-3.5" />} onClick={() => setRightDrawer("comments")} />

					{/* Image */}
					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<button type="button" className={cn(BTN, "inline-flex items-center justify-center")} title="Insert image" aria-label="Insert image">
								<ImageIcon className="size-3.5" />
							</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent>
							<DropdownMenuItem onSelect={() => imageFileInput.current?.click()}>Upload from computer…</DropdownMenuItem>
							<DropdownMenuItem onSelect={() => setImageModal({ open: true, url: "" })}>By URL…</DropdownMenuItem>
						</DropdownMenuContent>
					</DropdownMenu>

					{/* Visual Table Grid Picker */}
					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<button type="button" className={cn(BTN, "inline-flex items-center justify-center")} title="Insert table" aria-label="Insert table">
								<TableIcon className="size-3.5" />
							</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent className="p-2.5">
							<p className="mb-1.5 text-center text-[11px] font-medium text-fg-muted">
								Insert table ({tableHover.r} × {tableHover.c})
							</p>
							<div className="grid grid-cols-6 gap-1">
								{Array.from({ length: 6 }).map((_, rIdx) =>
									Array.from({ length: 6 }).map((__, cIdx) => {
										const r = rIdx + 1;
										const c = cIdx + 1;
										const active = r <= tableHover.r && c <= tableHover.c;
										return (
											<button
												key={`${r}-${c}`}
												type="button"
												onMouseEnter={() => setTableHover({ r, c })}
												onClick={() => editor?.chain().focus().insertTable({ rows: r, cols: c, withHeaderRow: true }).run()}
												className={cn("size-4 rounded-[2px] border", active ? "border-primary bg-primary/25" : "border-line bg-surface")}
												aria-label={`Insert ${r} by ${c} table`}
											/>
										);
									}),
								)}
							</div>
						</DropdownMenuContent>
					</DropdownMenu>

					<ToolbarDivider />

					{/* Align & Line height */}
					<ToolbarButton className={cn(BTN, editor?.isActive({ textAlign: "left" }) && "bg-surface-active text-accent")} label="Align left" icon={<AlignLeft className="size-3.5" />} onClick={() => editor?.chain().focus().setTextAlign("left").run()} />
					<ToolbarButton className={cn(BTN, editor?.isActive({ textAlign: "center" }) && "bg-surface-active text-accent")} label="Align center" icon={<AlignCenter className="size-3.5" />} onClick={() => editor?.chain().focus().setTextAlign("center").run()} />
					<ToolbarButton className={cn(BTN, editor?.isActive({ textAlign: "right" }) && "bg-surface-active text-accent")} label="Align right" icon={<AlignRight className="size-3.5" />} onClick={() => editor?.chain().focus().setTextAlign("right").run()} />
					<ToolbarButton className={cn(BTN, editor?.isActive({ textAlign: "justify" }) && "bg-surface-active text-accent")} label="Justify" icon={<TextAlignJustify className="size-3.5" />} onClick={() => editor?.chain().focus().setTextAlign("justify").run()} />

					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<button type="button" className="inline-flex h-7 items-center gap-0.5 rounded px-1.5 text-[11px] text-fg-body hover:bg-surface-hover" title="Line spacing">
								<span>1.5</span>
								<ChevronDown className="size-3" />
							</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent>
							{["1.0", "1.15", "1.5", "2.0", "2.5"].map((lh) => (
								<DropdownMenuItem key={lh} onSelect={() => editor?.chain().focus().setLineHeight(lh).run()}>
									{lh}
								</DropdownMenuItem>
							))}
						</DropdownMenuContent>
					</DropdownMenu>

					<ToolbarDivider />

					<ToolbarButton className={cn(BTN, editor?.isActive("taskList") && "bg-surface-active text-accent")} label="Checklist" icon={<ListChecks className="size-3.5" />} onClick={() => editor?.chain().focus().toggleTaskList().run()} />
					<ToolbarButton className={cn(BTN, editor?.isActive("bulletList") && "bg-surface-active text-accent")} label="Bulleted list" icon={<List className="size-3.5" />} onClick={() => editor?.chain().focus().toggleBulletList().run()} />
					<ToolbarButton className={cn(BTN, editor?.isActive("orderedList") && "bg-surface-active text-accent")} label="Numbered list" icon={<ListOrdered className="size-3.5" />} onClick={() => editor?.chain().focus().toggleOrderedList().run()} />
					<ToolbarButton className={BTN} label="Clear formatting" icon={<RemoveFormatting className="size-3.5" />} onClick={() => editor?.chain().focus().clearNodes().unsetAllMarks().run()} />
				</div>
			</header>

			{/* Contextual Table or Find Bar */}
			{isInTable ? (
				<div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-line-subtle bg-surface-subtle px-4 py-1 text-xs print:hidden">
					<span className="font-medium text-accent">Table:</span>
					<button type="button" onClick={() => editor?.chain().focus().addRowBefore().run()} className="rounded px-2 py-0.5 hover:bg-surface-hover">+Row above</button>
					<button type="button" onClick={() => editor?.chain().focus().addRowAfter().run()} className="rounded px-2 py-0.5 hover:bg-surface-hover">+Row below</button>
					<button type="button" onClick={() => editor?.chain().focus().deleteRow().run()} className="rounded px-2 py-0.5 hover:bg-surface-hover">-Row</button>
					<span className="text-line">|</span>
					<button type="button" onClick={() => editor?.chain().focus().addColumnBefore().run()} className="rounded px-2 py-0.5 hover:bg-surface-hover">+Col left</button>
					<button type="button" onClick={() => editor?.chain().focus().addColumnAfter().run()} className="rounded px-2 py-0.5 hover:bg-surface-hover">+Col right</button>
					<button type="button" onClick={() => editor?.chain().focus().deleteColumn().run()} className="rounded px-2 py-0.5 hover:bg-surface-hover">-Col</button>
					<span className="text-line">|</span>
					<button type="button" onClick={() => editor?.chain().focus().mergeCells().run()} className="rounded px-2 py-0.5 hover:bg-surface-hover">Merge</button>
					<button type="button" onClick={() => editor?.chain().focus().splitCell().run()} className="rounded px-2 py-0.5 hover:bg-surface-hover">Split</button>
					<button type="button" onClick={() => editor?.chain().focus().deleteTable().run()} className="rounded px-2 py-0.5 text-danger hover:bg-danger/10">Delete table</button>
				</div>
			) : null}

			{findOpen ? (
				<div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line-subtle bg-surface px-4 py-1.5 print:hidden">
					<Input
						value={findText}
						onChange={(e) => setFindText(e.target.value)}
						placeholder="Find in document…"
						className="h-7 w-48 text-xs"
						onKeyDown={(e) => {
							if (e.key === "Enter") jumpToMatch(findIdx + (e.shiftKey ? -1 : 1));
						}}
					/>
					<span className="text-xs text-fg-muted">
						{findMatches.length > 0 ? `${findIdx + 1} of ${findMatches.length}` : findText ? "0 matches" : ""}
					</span>
					<Button size="sm" variant="ghost" disabled={findMatches.length === 0} onClick={() => jumpToMatch(findIdx - 1)} className="h-7 px-2 text-xs">
						Prev
					</Button>
					<Button size="sm" variant="ghost" disabled={findMatches.length === 0} onClick={() => jumpToMatch(findIdx + 1)} className="h-7 px-2 text-xs">
						Next
					</Button>
					<Input value={replaceText} onChange={(e) => setReplaceText(e.target.value)} placeholder="Replace with…" className="h-7 w-40 text-xs" />
					<Button size="sm" variant="secondary" disabled={findMatches.length === 0} onClick={replaceCurrentMatch} className="h-7 px-2.5 text-xs">
						Replace
					</Button>
					<Button size="sm" variant="secondary" disabled={findMatches.length === 0} onClick={replaceAllMatches} className="h-7 px-2.5 text-xs">
						Replace all
					</Button>
					<IconButton aria-label="Close find bar" onClick={() => setFindOpen(false)}>
						<X className="size-3.5" />
					</IconButton>
				</div>
			) : null}

			{error ? (
				<div className="shrink-0 px-4 pt-2 print:hidden">
					<Alert tone="danger">{error}</Alert>
				</div>
			) : null}

			{/* Main Workspace */}
			<div className="flex min-h-0 flex-1 overflow-hidden">
				{/* Left Document Outline */}
				{showOutline ? (
					<aside className="hidden lg:flex w-60 shrink-0 flex-col border-r border-line-subtle bg-[#F9FBFD] p-3 print:hidden dark:bg-canvas">
						<div className="mb-2 flex items-center justify-between px-1">
							<span className="text-xs font-semibold uppercase tracking-wide text-fg-muted">Outline</span>
							<button type="button" onClick={() => setWordModal(true)} className="text-[11px] text-accent hover:underline">
								{words} words
							</button>
						</div>
						<div className="flex-1 overflow-y-auto space-y-0.5">
							{headings.length === 0 ? (
								<p className="px-2 py-3 text-xs text-fg-muted">Headings you add to the document will appear here.</p>
							) : (
								headings.map((h, i) => (
									<button
										key={`${h.pos}-${i}`}
										type="button"
										onClick={() => editor?.chain().focus().setTextSelection(h.pos + 1).scrollIntoView().run()}
										style={{ paddingLeft: `${8 + (h.level - 1) * 12}px` }}
										className="block w-full truncate rounded py-1 pr-2 text-left text-xs text-fg-body hover:bg-surface-hover"
									>
										{h.text}
									</button>
								))
							)}
						</div>
						<div className="mt-2 border-t border-line-subtle pt-2 text-[11px] text-fg-muted">
							{words} words · ~{readingMins} min read
						</div>
					</aside>
				) : null}

				{/* Page Canvas */}
				<div className="relative flex-1 overflow-auto bg-[#F0F4F9] dark:bg-canvas/70">
					{/* Horizontal Ruler */}
					{showRuler && !isPageless ? (
						<div className="sticky top-0 z-10 hidden sm:flex justify-center border-b border-line-subtle bg-surface/90 py-1 backdrop-blur print:hidden">
							<div className="flex justify-between text-[9px] text-fg-muted select-none px-4" style={{ width: basePageWidth * scaleFactor }}>
								{Array.from({ length: 9 }).map((_, idx) => (
									<div key={idx} className="flex flex-col items-center">
										<span className="h-1.5 w-px bg-line" />
										<span>{idx}</span>
									</div>
								))}
							</div>
						</div>
					) : null}

					{/* Floating Link Toolbar when cursor is inside a link */}
					{activeLinkHref ? (
						<div className="sticky top-8 z-20 mx-auto mt-2 flex w-fit items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 text-xs shadow-md print:hidden">
							<Link2 className="size-3.5 text-accent" />
							<a href={activeLinkHref} target="_blank" rel="noopener noreferrer" className="max-w-[220px] truncate text-accent hover:underline">
								{activeLinkHref}
							</a>
							<button type="button" onClick={() => setLinkModal({ open: true, url: activeLinkHref })} className="text-fg-body hover:text-fg">
								Edit
							</button>
							<button type="button" onClick={() => editor?.chain().focus().unsetLink().run()} className="text-danger hover:underline">
								Remove
							</button>
						</div>
					) : null}

					<div className="px-3 py-6 sm:px-6 sm:py-8 print:p-0">
						<div
							className={cn(
								"mx-auto rounded-sm transition-transform print:w-full print:shadow-none",
								!isPageless && "border border-[#E0E2E0] shadow-xs dark:border-line",
							)}
							style={{
								width: zoom === "fit" ? "100%" : `${basePageWidth}px`,
								maxWidth: "100%",
								transform: scaleFactor !== 1 ? `scale(${scaleFactor})` : undefined,
								transformOrigin: "top center",
								backgroundColor: pageBg,
								color: isDarkPage ? "#F8FAFC" : "#202124",
								padding: pagePadding,
							}}
						>
							<EditorContent editor={editor} />
						</div>
					</div>
				</div>

				{/* Right Collaboration Drawers */}
				<VersionHistoryDrawer
					docId={id}
					open={rightDrawer === "versions"}
					onClose={() => setRightDrawer(null)}
					onBeforeCreate={async () => {
						if (editor && dirtyRef.current) {
							await persistPatch({ title: titleRef.current, folder: folderRef.current, content: `<!--orbdoc:v1-->${editor.getHTML()}` });
						}
					}}
					onRestored={(restoredContent, updatedAt) => {
						if (editor) {
							docReadyRef.current = false;
							editor.commands.setContent(legacyRawToHtml(restoredContent), { emitUpdate: false });
							docReadyRef.current = true;
							syncOutline(editor);
						}
						setLastSavedAt(updatedAt);
						dirtyRef.current = false;
						setDirty(false);
					}}
				/>

				<CommentsDrawer
					docId={id}
					open={rightDrawer === "comments"}
					selectedQuote={selectedQuote}
					onClose={() => setRightDrawer(null)}
					onOpenCountChange={setOpenCommentCount}
				/>

				{assistant.panel}
			</div>

			{/* Modals */}
			<ShareDocDialog
				docId={id}
				title={title || "Untitled document"}
				shareToken={shareToken}
				open={shareOpen}
				onClose={() => setShareOpen(false)}
				onShareTokenChange={setShareToken}
			/>

			<PageSetupDialog
				open={pageSetupOpen}
				settings={settings}
				onClose={() => setPageSetupOpen(false)}
				onApply={(next) => {
					setSettings(next);
					void persistPatch({ settings: next });
				}}
			/>

			<Dialog open={linkModal.open} onOpenChange={(o) => !o && setLinkModal({ open: false, url: "https://" })}>
				<DialogContent className="max-w-sm">
					<DialogHeader>
						<DialogTitle>Insert link</DialogTitle>
					</DialogHeader>
					<form
						onSubmit={(e) => {
							e.preventDefault();
							const href = linkModal.url.trim();
							if (href && editor) editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
							setLinkModal({ open: false, url: "https://" });
						}}
						className="mt-3 space-y-3"
					>
						<Field label="URL" htmlFor="doc-link-url">
							<Input id="doc-link-url" autoFocus value={linkModal.url} onChange={(e) => setLinkModal((m) => ({ ...m, url: e.target.value }))} placeholder="https://example.com" />
						</Field>
						<div className="flex justify-end gap-2">
							<Button type="button" variant="ghost" onClick={() => setLinkModal({ open: false, url: "https://" })}>Cancel</Button>
							<Button type="submit">Apply</Button>
						</div>
					</form>
				</DialogContent>
			</Dialog>

			<Dialog open={imageModal.open} onOpenChange={(o) => !o && setImageModal({ open: false, url: "" })}>
				<DialogContent className="max-w-sm">
					<DialogHeader>
						<DialogTitle>Insert image by URL</DialogTitle>
					</DialogHeader>
					<form
						onSubmit={(e) => {
							e.preventDefault();
							const src = imageModal.url.trim();
							if (src && editor) editor.chain().focus().setImage({ src }).run();
							setImageModal({ open: false, url: "" });
						}}
						className="mt-3 space-y-3"
					>
						<Field label="Image URL" htmlFor="doc-image-url">
							<Input id="doc-image-url" autoFocus value={imageModal.url} onChange={(e) => setImageModal((m) => ({ ...m, url: e.target.value }))} placeholder="https://..." />
						</Field>
						<div className="flex justify-end gap-2">
							<Button type="button" variant="ghost" onClick={() => setImageModal({ open: false, url: "" })}>Cancel</Button>
							<Button type="submit">Insert</Button>
						</div>
					</form>
				</DialogContent>
			</Dialog>

			<Dialog open={wordModal} onOpenChange={setWordModal}>
				<DialogContent className="max-w-xs">
					<DialogHeader>
						<DialogTitle>Word count</DialogTitle>
					</DialogHeader>
					<div className="mt-3 space-y-2 text-sm">
						<div className="flex justify-between"><span className="text-fg-muted">Words</span><span className="font-medium">{words}</span></div>
						<div className="flex justify-between"><span className="text-fg-muted">Characters</span><span className="font-medium">{characters}</span></div>
						<div className="flex justify-between"><span className="text-fg-muted">Estimated reading time</span><span className="font-medium">{readingMins} min</span></div>
					</div>
				</DialogContent>
			</Dialog>

			<Dialog open={shortcutsModal} onOpenChange={setShortcutsModal}>
				<DialogContent className="max-w-sm">
					<DialogHeader>
						<DialogTitle>Keyboard shortcuts</DialogTitle>
					</DialogHeader>
					<div className="mt-3 space-y-2 text-xs">
						{[
							["Ctrl/Cmd + B", "Bold"],
							["Ctrl/Cmd + I", "Italic"],
							["Ctrl/Cmd + U", "Underline"],
							["Ctrl/Cmd + S", "Save immediately"],
							["Ctrl/Cmd + F", "Find & Replace"],
							["Ctrl/Cmd + Z / Y", "Undo / Redo"],
							["Tab (in table)", "Next table cell"],
						].map(([k, v]) => (
							<div key={k} className="flex items-center justify-between border-b border-line-subtle pb-1.5">
								<kbd className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px]">{k}</kbd>
								<span className="text-fg-muted">{v}</span>
							</div>
						))}
					</div>
				</DialogContent>
			</Dialog>

			<style jsx global>{`
				.orb-doc-editor { font-family: Arial, sans-serif; font-size: 11pt; line-height: 1.5; }
				.orb-doc-editor h1 { font-size: 20pt; font-weight: 400; margin: 16px 0 8px; line-height: 1.25; }
				.orb-doc-editor h2 { font-size: 16pt; font-weight: 500; margin: 14px 0 6px; line-height: 1.3; }
				.orb-doc-editor h3 { font-size: 13pt; font-weight: 600; margin: 12px 0 4px; }
				.orb-doc-editor p { margin: 0 0 8px; }
				.orb-doc-editor ul:not([data-type="taskList"]) { list-style: disc; padding-left: 24px; margin: 6px 0; }
				.orb-doc-editor ol { list-style: decimal; padding-left: 24px; margin: 6px 0; }
				.orb-doc-editor ul[data-type="taskList"] { list-style: none; padding-left: 4px; margin: 6px 0; }
				.orb-doc-editor ul[data-type="taskList"] li { display: flex; align-items: flex-start; gap: 8px; margin: 3px 0; }
				.orb-doc-editor ul[data-type="taskList"] li > label { margin-top: 2px; cursor: pointer; }
				.orb-doc-editor blockquote { border-left: 3px solid #1a73e8; padding-left: 12px; opacity: 0.85; margin: 10px 0; }
				.orb-doc-editor pre { background: rgba(15, 23, 42, 0.06); padding: 12px 14px; border-radius: 6px; font-family: "Courier New", monospace; font-size: 10pt; overflow-x: auto; margin: 10px 0; }
				.orb-doc-editor a { color: #1a73e8; text-decoration: underline; }
				.orb-doc-editor table { border-collapse: collapse; width: 100%; margin: 12px 0; table-layout: fixed; }
				.orb-doc-editor th, .orb-doc-editor td { border: 1px solid #cbd5e1; padding: 6px 10px; vertical-align: top; position: relative; min-width: 60px; }
				.orb-doc-editor th { background: rgba(15, 23, 42, 0.04); font-weight: 600; text-align: left; }
				.orb-doc-editor .selectedCell:after { content: ""; position: absolute; inset: 0; background: rgba(26, 115, 232, 0.14); pointer-events: none; }
				.orb-doc-editor img { max-width: 100%; height: auto; border-radius: 4px; margin: 8px 0; }
				.orb-doc-editor hr { border: 0; border-top: 1px solid #dadce0; margin: 16px 0; }
			`}</style>
		</div>
	);
}
