"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { Alert, Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger, Field, IconButton, Input, Spinner, Textarea, ToolbarButton, ToolbarDivider, apiFetch, cn, zLayer } from "@mailorb/plugin-sdk/ui";
import { useAssistantPanel } from "@mailorb/plugin-sdk/host/components/agent/use-assistant-panel";
import { AppToaster } from "@mailorb/plugin-sdk/host/components/app-toaster";
import { ComposeProvider } from "@mailorb/plugin-sdk/host/components/compose/compose-context";
import { FloatingComposer } from "@mailorb/plugin-sdk/host/components/compose/floating-composer";
import { AlignCenter, AlignLeft, AlignRight, ArrowLeft, ArrowRight, Bold, ChevronDown, ChevronUp, Clock, Cloud, Copy, Download, Eye, EyeOff, FileText, FileType, GridFour, Image as ImageIcon, Italic, LockKeyhole, MessageCircle, Minus, Note, Palette, Play, Plus, Printer, Redo2, Share2, Sparkles, Square, Star, Table as TableIcon, Trash2, Underline, Undo2, X } from "@mailorb/plugin-sdk/host/components/icons";
import { LicenseIndicator } from "@mailorb/plugin-sdk/host/components/license-indicator";
import { MailboxProvider } from "@mailorb/plugin-sdk/host/components/mailbox-provider";
import { MailboxSelector } from "@mailorb/plugin-sdk/host/components/mailbox-selector";
import { OrbWordmark } from "@mailorb/plugin-sdk/host/components/orb-wordmark";
import { PaintBucketIcon } from "@phosphor-icons/react/dist/ssr";
import { SWATCHES, ShapeGraphic, SlideContentView, THEMES, fontStack, type ShapeKind, type SlideElement, type SlideItem, type SlideLayout, type SlideTheme, type SlideTransition } from "./canvas-types";
import { ShareDeckDialog, SlideCommentsDrawer, SlideVersionHistoryDrawer } from "./collab-panels";
import { exportDeckToPptx } from "./pptx-export";

type DeckRecord = {
	id: string;
	title: string;
	theme: SlideTheme;
	slides: SlideItem[];
	shareToken?: string | null;
	starred: boolean;
	updatedAt?: number;
};

type HandleDir = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "rotate";
type DragSession = {
	mode: "move" | HandleDir;
	elId: string;
	startClientX: number;
	startClientY: number;
	origX: number;
	origY: number;
	origW: number;
	origH: number;
	origRot: number;
	rect: DOMRect;
};

const BTN = "size-7 rounded-sm p-0 text-fg-body hover:bg-surface-hover";
const SHAPES: { kind: ShapeKind; label: string }[] = [
	{ kind: "rect", label: "Rectangle" },
	{ kind: "rounded", label: "Rounded rectangle" },
	{ kind: "circle", label: "Oval / Circle" },
	{ kind: "triangle", label: "Triangle" },
	{ kind: "arrow", label: "Right arrow" },
	{ kind: "star", label: "5-point star" },
	{ kind: "line", label: "Line" },
];

const SlideMenusContext = createContext<{ openMenu: string | null; activeMenu: React.MutableRefObject<string | null>; activateMenu: (m: string | null) => void } | null>(null);

function SlideMenus({ children }: { children: ReactNode }) {
	const [openMenu, setOpenMenu] = useState<string | null>(null);
	const activeMenu = useRef<string | null>(null);
	const activateMenu = (menu: string | null) => {
		activeMenu.current = menu;
		setOpenMenu(menu);
	};
	return (
		<SlideMenusContext.Provider value={{ openMenu, activeMenu, activateMenu }}>
			<nav aria-label="Presentation menus" className="flex items-center overflow-x-auto">
				{children}
			</nav>
		</SlideMenusContext.Provider>
	);
}

function MenuTrigger({ label, children }: { label: string; children: ReactNode }) {
	const id = useId();
	const { openMenu, activeMenu, activateMenu } = useContext(SlideMenusContext)!;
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

function uid(prefix: string) {
	return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function cloneSlides(slides: SlideItem[]): SlideItem[] {
	return JSON.parse(JSON.stringify(slides)) as SlideItem[];
}

export function DeckEditor({ params }: { params: Record<string, string> }) {
	return (
		<MailboxProvider>
			<ComposeProvider>
				<DeckEditorScreen id={params.id} />
				<FloatingComposer />
			</ComposeProvider>
		</MailboxProvider>
	);
}

function DeckEditorScreen({ id }: { id: string }) {
	const assistant = useAssistantPanel(`max-md:fixed max-md:inset-y-0 max-md:right-0 ${zLayer.menu} bg-surface-subtle pt-3`);
	const [deck, setDeck] = useState<DeckRecord | null>(null);
	const [activeIdx, setActiveIdx] = useState(0);
	const [selectedElId, setSelectedElId] = useState<string | null>(null);
	const [editingElId, setEditingElId] = useState<string | null>(null);
	const [copiedEl, setCopiedEl] = useState<SlideElement | null>(null);

	const [history, setHistory] = useState<{ theme: SlideTheme; slides: SlideItem[] }[]>([]);
	const [redoStack, setRedoStack] = useState<{ theme: SlideTheme; slides: SlideItem[] }[]>([]);
	const [saving, setSaving] = useState(false);
	const [dirty, setDirty] = useState(false);
	const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [editingTitle, setEditingTitle] = useState(false);

	// Panels & modes
	const [gridView, setGridView] = useState(false);
	const [showNotes, setShowNotes] = useState(true);
	const [showThemes, setShowThemes] = useState(false);
	const [rightDrawer, setRightDrawer] = useState<"versions" | "comments" | null>(null);
	const [openCommentCount, setOpenCommentCount] = useState(0);
	const [shareOpen, setShareOpen] = useState(false);
	const [exportingPptx, setExportingPptx] = useState(false);
	const [imageModal, setImageModal] = useState<{ open: boolean; url: string }>({ open: false, url: "" });
	const [tableHover, setTableHover] = useState<{ r: number; c: number }>({ r: 3, c: 3 });

	// Presenter state
	const [presenting, setPresenting] = useState(false);
	const [laserActive, setLaserActive] = useState(false);
	const [laserPos, setLaserPos] = useState<{ x: number; y: number } | null>(null);
	const [presentNotesOpen, setPresentNotesOpen] = useState(false);

	// Drag & snap state
	const [snapGuides, setSnapGuides] = useState<{ x?: number; y?: number }>({});
	const canvasRef = useRef<HTMLDivElement>(null);
	const dragRef = useRef<DragSession | null>(null);
	const imageInputRef = useRef<HTMLInputElement>(null);

	const dirtyRef = useRef(false);
	const saveTimerRef = useRef<number | null>(null);
	const latestDeckRef = useRef<DeckRecord | null>(null);
	latestDeckRef.current = deck;

	const draftKey = useMemo(() => `mailorb:deck_draft:${id}`, [id]);

	const persistDeck = useCallback(
		async (next: DeckRecord) => {
			setSaving(true);
			try {
				const res = await apiFetch(`/api/slides/${encodeURIComponent(id)}`, {
					method: "PATCH",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ title: next.title, theme: next.theme, slides: next.slides, starred: next.starred }),
				});
				const body = (await res.json()) as { deck?: DeckRecord; error?: string };
				if (!res.ok) throw new Error(body.error ?? "Failed to save presentation");
				dirtyRef.current = false;
				setDirty(false);
				setLastSavedAt(body.deck?.updatedAt ?? Date.now());
				setError(null);
				try {
					localStorage.removeItem(draftKey);
				} catch {
					/* ignore */
				}
			} catch (err) {
				setError(err instanceof Error ? err.message : "Failed to save changes");
			} finally {
				setSaving(false);
			}
		},
		[id, draftKey],
	);

	const commitDeck = useCallback(
		(updater: (prev: DeckRecord) => DeckRecord, recordHistory = true) => {
			setDeck((prev) => {
				if (!prev) return prev;
				if (recordHistory) {
					setHistory((h) => [...h.slice(-29), { theme: prev.theme, slides: cloneSlides(prev.slides) }]);
					setRedoStack([]);
				}
				const next = updater(prev);
				latestDeckRef.current = next;
				try {
					localStorage.setItem(draftKey, JSON.stringify({ title: next.title, theme: next.theme, slides: next.slides, ts: Date.now() }));
				} catch {
					/* ignore */
				}
				dirtyRef.current = true;
				setDirty(true);
				if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
				saveTimerRef.current = window.setTimeout(() => {
					if (latestDeckRef.current) void persistDeck(latestDeckRef.current);
				}, 750);
				return next;
			});
		},
		[draftKey, persistDeck],
	);

	const loadDeck = useCallback(async () => {
		try {
			const res = await apiFetch(`/api/slides/${encodeURIComponent(id)}`, { cache: "no-store" });
			const body = (await res.json()) as { deck?: DeckRecord; error?: string };
			if (!res.ok || !body.deck) throw new Error(body.error ?? "Presentation not found");
			let d = body.deck;
			try {
				const raw = localStorage.getItem(draftKey);
				if (raw) {
					const draft = JSON.parse(raw) as { title?: string; theme?: SlideTheme; slides?: SlideItem[]; ts?: number };
					if (draft.ts && draft.ts > (d.updatedAt ?? 0) && Array.isArray(draft.slides) && draft.slides.length > 0) {
						d = { ...d, title: draft.title ?? d.title, theme: draft.theme ?? d.theme, slides: draft.slides };
						dirtyRef.current = true;
						setDirty(true);
					}
				}
			} catch {
				/* ignore */
			}
			setDeck(d);
			setLastSavedAt(d.updatedAt ?? null);
			document.title = `${d.title} · Slideorb`;
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not load presentation");
		}
	}, [id, draftKey]);

	useEffect(() => {
		void loadDeck();
	}, [loadDeck]);

	const activeSlide = deck?.slides[activeIdx] ?? deck?.slides[0] ?? null;
	const selectedEl = useMemo(
		() => activeSlide?.elements?.find((el) => el.id === selectedElId) ?? null,
		[activeSlide, selectedElId],
	);

	const updateSlide = useCallback(
		(slideIndex: number, patch: Partial<SlideItem>, recordHistory = true) => {
			commitDeck(
				(prev) => ({
					...prev,
					slides: prev.slides.map((s, idx) => (idx === slideIndex ? { ...s, ...patch } : s)),
				}),
				recordHistory,
			);
		},
		[commitDeck],
	);

	const updateSelectedEl = useCallback(
		(patch: Partial<SlideElement>, recordHistory = true) => {
			if (!selectedElId) return;
			commitDeck(
				(prev) => ({
					...prev,
					slides: prev.slides.map((s, idx) =>
						idx !== activeIdx
							? s
							: {
									...s,
									elements: (s.elements ?? []).map((el) => (el.id === selectedElId ? { ...el, ...patch } : el)),
								},
					),
				}),
				recordHistory,
			);
		},
		[commitDeck, activeIdx, selectedElId],
	);

	const undo = useCallback(() => {
		if (!deck || history.length === 0) return;
		const snap = history[history.length - 1];
		setHistory((h) => h.slice(0, -1));
		setRedoStack((r) => [...r, { theme: deck.theme, slides: cloneSlides(deck.slides) }]);
		commitDeck((d) => ({ ...d, theme: snap.theme, slides: snap.slides }), false);
	}, [deck, history, commitDeck]);

	const redo = useCallback(() => {
		if (!deck || redoStack.length === 0) return;
		const snap = redoStack[redoStack.length - 1];
		setRedoStack((r) => r.slice(0, -1));
		setHistory((h) => [...h, { theme: deck.theme, slides: cloneSlides(deck.slides) }]);
		commitDeck((d) => ({ ...d, theme: snap.theme, slides: snap.slides }), false);
	}, [deck, redoStack, commitDeck]);

	// Keepalive flush on unload + Keyboard shortcuts (Undo/Redo, Element Nudge/Copy/Paste/Delete, Present F5)
	useEffect(() => {
		const flush = () => {
			if (!dirtyRef.current || !latestDeckRef.current) return;
			const d = latestDeckRef.current;
			void fetch(`/api/slides/${encodeURIComponent(id)}`, {
				method: "PATCH",
				keepalive: true,
				credentials: "include",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ title: d.title, theme: d.theme, slides: d.slides, starred: d.starred }),
			});
		};
		const onKey = (e: KeyboardEvent) => {
			if (presenting) {
				if (e.key === "ArrowRight" || e.key === " ") {
					e.preventDefault();
					setActiveIdx((i) => Math.min((latestDeckRef.current?.slides.length ?? 1) - 1, i + 1));
				} else if (e.key === "ArrowLeft") {
					e.preventDefault();
					setActiveIdx((i) => Math.max(0, i - 1));
				} else if (e.key.toLowerCase() === "l") {
					setLaserActive((v) => !v);
				} else if (e.key === "Escape") {
					setPresenting(false);
					setLaserActive(false);
				}
				return;
			}
			const target = e.target as HTMLElement | null;
			const isInput = Boolean(target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable));
			if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
				e.preventDefault();
				if (latestDeckRef.current) void persistDeck(latestDeckRef.current);
				return;
			}
			if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
				if (!isInput) {
					e.preventDefault();
					if (e.shiftKey) redo();
					else undo();
				}
				return;
			}
			if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "y" && !isInput) {
				e.preventDefault();
				redo();
				return;
			}
			if (isInput) return;

			if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "c" && selectedEl) {
				setCopiedEl({ ...selectedEl });
			} else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "v" && copiedEl) {
				e.preventDefault();
				const clone: SlideElement = { ...copiedEl, id: uid("el"), x: Math.min(85, copiedEl.x + 3), y: Math.min(85, copiedEl.y + 3) };
				commitDeck((prev) => ({
					...prev,
					slides: prev.slides.map((s, idx) => (idx === activeIdx ? { ...s, elements: [...(s.elements ?? []), clone] } : s)),
				}));
				setSelectedElId(clone.id);
			} else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "d" && selectedEl) {
				e.preventDefault();
				const clone: SlideElement = { ...selectedEl, id: uid("el"), x: Math.min(85, selectedEl.x + 3), y: Math.min(85, selectedEl.y + 3) };
				commitDeck((prev) => ({
					...prev,
					slides: prev.slides.map((s, idx) => (idx === activeIdx ? { ...s, elements: [...(s.elements ?? []), clone] } : s)),
				}));
				setSelectedElId(clone.id);
			} else if ((e.key === "Delete" || e.key === "Backspace") && selectedEl && !selectedEl.locked) {
				e.preventDefault();
				commitDeck((prev) => ({
					...prev,
					slides: prev.slides.map((s, idx) =>
						idx === activeIdx ? { ...s, elements: (s.elements ?? []).filter((el) => el.id !== selectedEl.id) } : s,
					),
				}));
				setSelectedElId(null);
			} else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key) && selectedEl && !selectedEl.locked) {
				e.preventDefault();
				const step = e.shiftKey ? 4 : 1;
				const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
				const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
				updateSelectedEl({ x: Math.max(0, Math.min(96, selectedEl.x + dx)), y: Math.max(0, Math.min(96, selectedEl.y + dy)) });
			}
		};
		window.addEventListener("beforeunload", flush);
		window.addEventListener("pagehide", flush);
		window.addEventListener("keydown", onKey);
		return () => {
			window.removeEventListener("beforeunload", flush);
			window.removeEventListener("pagehide", flush);
			window.removeEventListener("keydown", onKey);
		};
	}, [id, presenting, selectedEl, copiedEl, activeIdx, undo, redo, commitDeck, updateSelectedEl, persistDeck]);

	// Pointer move/up for canvas direct manipulation (move + 8 resize + rotate + snap guides)
	useEffect(() => {
		const onMove = (e: globalThis.PointerEvent) => {
			const drag = dragRef.current;
			if (!drag || !drag.rect.width || !drag.rect.height) return;
			const dxPct = ((e.clientX - drag.startClientX) / drag.rect.width) * 100;
			const dyPct = ((e.clientY - drag.startClientY) / drag.rect.height) * 100;

			if (drag.mode === "move") {
				let nx = Math.max(0, Math.min(100 - drag.origW, drag.origX + dxPct));
				let ny = Math.max(0, Math.min(100 - drag.origH, drag.origY + dyPct));
				const cx = nx + drag.origW / 2;
				const cy = ny + drag.origH / 2;
				const guides: { x?: number; y?: number } = {};
				if (Math.abs(cx - 50) < 1.2) {
					nx = 50 - drag.origW / 2;
					guides.x = 50;
				} else if (Math.abs(nx - 4) < 1) {
					nx = 4;
					guides.x = 4;
				} else if (Math.abs(nx + drag.origW - 96) < 1) {
					nx = 96 - drag.origW;
					guides.x = 96;
				}
				if (Math.abs(cy - 50) < 1.2) {
					ny = 50 - drag.origH / 2;
					guides.y = 50;
				} else if (Math.abs(ny - 6) < 1) {
					ny = 6;
					guides.y = 6;
				} else if (Math.abs(ny + drag.origH - 94) < 1) {
					ny = 94 - drag.origH;
					guides.y = 94;
				}
				setSnapGuides(guides);
				commitDeck(
					(prev) => ({
						...prev,
						slides: prev.slides.map((s, idx) =>
							idx === activeIdx
								? { ...s, elements: (s.elements ?? []).map((el) => (el.id === drag.elId ? { ...el, x: Number(nx.toFixed(1)), y: Number(ny.toFixed(1)) } : el)) }
								: s,
						),
					}),
					false,
				);
			} else if (drag.mode === "rotate") {
				const elCx = drag.rect.left + ((drag.origX + drag.origW / 2) / 100) * drag.rect.width;
				const elCy = drag.rect.top + ((drag.origY + drag.origH / 2) / 100) * drag.rect.height;
				let deg = Math.round((Math.atan2(e.clientY - elCy, e.clientX - elCx) * 180) / Math.PI + 90);
				if (e.shiftKey) deg = Math.round(deg / 15) * 15;
				else if (Math.abs(deg % 90) < 4) deg = Math.round(deg / 90) * 90;
				commitDeck(
					(prev) => ({
						...prev,
						slides: prev.slides.map((s, idx) =>
							idx === activeIdx
								? { ...s, elements: (s.elements ?? []).map((el) => (el.id === drag.elId ? { ...el, rotation: deg } : el)) }
								: s,
						),
					}),
					false,
				);
			} else {
				let x = drag.origX;
				let y = drag.origY;
				let w = drag.origW;
				let h = drag.origH;
				const m = drag.mode;
				if (m.includes("e")) w = Math.max(5, Math.min(100 - x, drag.origW + dxPct));
				if (m.includes("s")) h = Math.max(4, Math.min(100 - y, drag.origH + dyPct));
				if (m.includes("w")) {
					const maxLeft = drag.origX + drag.origW - 5;
					x = Math.max(0, Math.min(maxLeft, drag.origX + dxPct));
					w = drag.origW + (drag.origX - x);
				}
				if (m.includes("n")) {
					const maxTop = drag.origY + drag.origH - 4;
					y = Math.max(0, Math.min(maxTop, drag.origY + dyPct));
					h = drag.origH + (drag.origY - y);
				}
				commitDeck(
					(prev) => ({
						...prev,
						slides: prev.slides.map((s, idx) =>
							idx === activeIdx
								? {
										...s,
										elements: (s.elements ?? []).map((el) =>
											el.id === drag.elId
												? { ...el, x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), w: Number(w.toFixed(1)), h: Number(h.toFixed(1)) }
												: el,
										),
									}
								: s,
						),
					}),
					false,
				);
			}
		};
		const onUp = () => {
			if (dragRef.current) {
				dragRef.current = null;
				setSnapGuides({});
			}
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
		return () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
		};
	}, [activeIdx, commitDeck]);

	function startDrag(e: PointerEvent<HTMLElement>, el: SlideElement, mode: DragSession["mode"]) {
		if (el.locked || editingElId === el.id) return;
		const rect = canvasRef.current?.getBoundingClientRect();
		if (!rect) return;
		e.stopPropagation();
		e.preventDefault();
		setSelectedElId(el.id);
		if (deck) {
			setHistory((h) => [...h.slice(-29), { theme: deck.theme, slides: cloneSlides(deck.slides) }]);
			setRedoStack([]);
		}
		dragRef.current = {
			mode,
			elId: el.id,
			startClientX: e.clientX,
			startClientY: e.clientY,
			origX: el.x,
			origY: el.y,
			origW: el.w,
			origH: el.h,
			origRot: el.rotation ?? 0,
			rect,
		};
	}

	function addSlide(layout: SlideLayout = "bullets") {
		const newSlide: SlideItem = {
			id: uid("s"),
			layout,
			title: layout === "title" ? "Click to add title" : "Slide title",
			subtitle: layout === "title" ? "Click to add subtitle" : undefined,
			body: layout === "bullets" ? "Key point one\nKey point two\nKey point three" : layout === "split" ? "Left column item" : layout === "quote" ? "Highlight your key message here." : "",
			rightBody: layout === "split" ? "Right column item" : undefined,
			notes: "",
			transition: "fade",
			elements: [],
		};
		const insertAt = activeIdx + 1;
		commitDeck((prev) => ({
			...prev,
			slides: [...prev.slides.slice(0, insertAt), newSlide, ...prev.slides.slice(insertAt)],
		}));
		setActiveIdx(insertAt);
		setSelectedElId(null);
	}

	function duplicateSlide(idx: number) {
		if (!deck) return;
		const source = deck.slides[idx];
		if (!source) return;
		const copy: SlideItem = {
			...cloneSlides([source])[0],
			id: uid("s"),
			elements: (source.elements ?? []).map((el) => ({ ...el, id: uid("el") })),
		};
		commitDeck((prev) => ({
			...prev,
			slides: [...prev.slides.slice(0, idx + 1), copy, ...prev.slides.slice(idx + 1)],
		}));
		setActiveIdx(idx + 1);
	}

	function deleteSlide(idx: number) {
		if (!deck || deck.slides.length <= 1) return;
		commitDeck((prev) => ({
			...prev,
			slides: prev.slides.filter((_, i) => i !== idx),
		}));
		setActiveIdx((cur) => Math.max(0, Math.min(cur, deck.slides.length - 2)));
		setSelectedElId(null);
	}

	function moveSlide(idx: number, dir: -1 | 1) {
		if (!deck) return;
		const nextIdx = idx + dir;
		if (nextIdx < 0 || nextIdx >= deck.slides.length) return;
		commitDeck((prev) => {
			const next = [...prev.slides];
			const [moved] = next.splice(idx, 1);
			next.splice(nextIdx, 0, moved);
			return { ...prev, slides: next };
		});
		setActiveIdx(nextIdx);
	}

	function insertElement(el: SlideElement) {
		commitDeck((prev) => ({
			...prev,
			slides: prev.slides.map((s, idx) => (idx === activeIdx ? { ...s, elements: [...(s.elements ?? []), el] } : s)),
		}));
		setSelectedElId(el.id);
	}

	function reorderSelected(dir: "front" | "back") {
		if (!selectedElId) return;
		commitDeck((prev) => ({
			...prev,
			slides: prev.slides.map((s, idx) => {
				if (idx !== activeIdx) return s;
				const list = [...(s.elements ?? [])];
				const i = list.findIndex((e) => e.id === selectedElId);
				if (i === -1) return s;
				const [item] = list.splice(i, 1);
				if (dir === "front") list.push(item);
				else list.unshift(item);
				return { ...s, elements: list };
			}),
		}));
	}

	function exportHtml() {
		if (!deck) return;
		const pal = THEMES[deck.theme] ?? THEMES.blue;
		const html = `<!doctype html><html><head><meta charset="utf-8"><title>${deck.title}</title><style>body{margin:0;font-family:Arial,sans-serif;background:#111;color:#202124}.slide{width:960px;height:540px;margin:24px auto;background:${pal.bg};color:${pal.fg};padding:48px;box-sizing:border-box;border-top:6px solid ${pal.accent};page-break-after:always;position:relative}</style></head><body>${deck.slides
			.map(
				(s) =>
					`<section class="slide"><h1>${s.title}</h1>${s.subtitle ? `<p style="color:${pal.muted}">${s.subtitle}</p>` : ""}${
						s.body ? `<ul>${s.body.split("\n").filter(Boolean).map((l) => `<li>${l}</li>`).join("")}</ul>` : ""
					}</section>`,
			)
			.join("")}</body></html>`;
		const blob = new Blob([html], { type: "text/html" });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = `${deck.title || "presentation"}.html`;
		a.click();
		URL.revokeObjectURL(url);
	}

	async function handleExportPptx() {
		if (!deck) return;
		setExportingPptx(true);
		try {
			await exportDeckToPptx(deck.title, deck.theme, deck.slides);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not export PowerPoint file");
		} finally {
			setExportingPptx(false);
		}
	}

	if (!deck && !error) {
		return (
			<div className="flex h-dvh items-center justify-center bg-[#F9FBFD] dark:bg-canvas">
				<Spinner size="lg" />
			</div>
		);
	}

	if (!deck || !activeSlide) {
		return (
			<div className="mx-auto max-w-xl px-4 py-16">
				<Alert tone="danger">{error ?? "Deck not found"}</Alert>
			</div>
		);
	}

	const pal = THEMES[deck.theme] ?? THEMES.blue;
	const slideBg = activeSlide.background || pal.bg;
	const isDarkBg = slideBg.toLowerCase() === "#202124";
	const slideFg = isDarkBg ? "#F8FAFC" : pal.fg;

	return (
		<div className="flex h-dvh flex-col overflow-hidden bg-[#F9FBFD] dark:bg-canvas">
			<AppToaster />
			<input
				ref={imageInputRef}
				type="file"
				accept="image/*"
				className="hidden"
				onChange={(e) => {
					const f = e.target.files?.[0];
					if (f) {
						const r = new FileReader();
						r.onload = () => {
							if (typeof r.result === "string") {
								insertElement({ id: uid("img"), type: "image", x: 18, y: 20, w: 38, h: 42, src: r.result });
							}
						};
						r.readAsDataURL(f);
					}
					e.target.value = "";
				}}
			/>

			{/* Header */}
			<header className="shrink-0 border-b border-line-subtle bg-surface px-3 pt-2 pb-1.5 print:hidden">
				<div className="flex items-center justify-between gap-2">
					<div className="flex min-w-0 items-center gap-2.5">
						<Link href="/slides" className="shrink-0 rounded-md p-1 hover:bg-surface-hover" title="Slideorb home">
							<OrbWordmark app="slideorb" iconOnly className="size-8 sm:size-9" alt="Slideorb" />
						</Link>
						<div className="min-w-0">
							<div className="flex items-center gap-1.5">
								{editingTitle ? (
									<Input
										autoFocus
										value={deck.title}
										onChange={(e) => commitDeck((p) => ({ ...p, title: e.target.value }), false)}
										onBlur={() => {
											setEditingTitle(false);
											document.title = `${deck.title || "Untitled presentation"} · Slideorb`;
										}}
										onKeyDown={(e) => {
											if (e.key === "Enter" || e.key === "Escape") setEditingTitle(false);
										}}
										className="h-7 w-56 text-[16px] font-medium"
									/>
								) : (
									<button
										type="button"
										onClick={() => setEditingTitle(true)}
										className="max-w-[260px] truncate rounded px-1.5 py-0.5 text-[16px] font-medium text-fg hover:bg-surface-hover"
									>
										{deck.title}
									</button>
								)}
								<IconButton
									onClick={() => commitDeck((p) => ({ ...p, starred: !p.starred }), false)}
									aria-label={deck.starred ? "Remove star" : "Star deck"}
								>
									<Star className={cn("size-4", deck.starred ? "fill-amber-400 text-amber-500" : "text-fg-muted")} />
								</IconButton>
								<span className="hidden sm:inline-flex items-center gap-1 px-1.5 text-xs text-fg-muted" aria-live="polite">
									<Cloud className={cn("size-3.5", saving ? "animate-pulse text-[#B06000]" : "text-fg-muted")} />
									{saving ? "Saving…" : dirty ? "Unsaved…" : lastSavedAt ? "Saved" : ""}
								</span>
							</div>

							<SlideMenus>
								<MenuTrigger label="File">
									<DropdownMenuItem onSelect={() => window.open("/slides", "_blank")}>New presentation</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => setRightDrawer("versions")}>Version history</DropdownMenuItem>
									<DropdownMenuSeparator />
									<DropdownMenuSub>
										<DropdownMenuSubTrigger>Download</DropdownMenuSubTrigger>
										<DropdownMenuSubContent>
											<DropdownMenuItem onSelect={() => void handleExportPptx()}>PowerPoint (.pptx)</DropdownMenuItem>
											<DropdownMenuItem onSelect={exportHtml}>Web Page (.html)</DropdownMenuItem>
										</DropdownMenuSubContent>
									</DropdownMenuSub>
									<DropdownMenuItem onSelect={() => window.print()}>Print</DropdownMenuItem>
								</MenuTrigger>

								<MenuTrigger label="Edit">
									<DropdownMenuItem disabled={history.length === 0} onSelect={undo}>Undo</DropdownMenuItem>
									<DropdownMenuItem disabled={redoStack.length === 0} onSelect={redo}>Redo</DropdownMenuItem>
									<DropdownMenuSeparator />
									<DropdownMenuItem onSelect={() => duplicateSlide(activeIdx)}>Duplicate slide</DropdownMenuItem>
									<DropdownMenuItem disabled={deck.slides.length <= 1} onSelect={() => deleteSlide(activeIdx)}>Delete slide</DropdownMenuItem>
								</MenuTrigger>

								<MenuTrigger label="View">
									<DropdownMenuItem onSelect={() => setPresenting(true)}>Slideshow (Present)</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => setGridView((v) => !v)}>{gridView ? "Filmstrip view" : "Grid view"}</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => setShowNotes((v) => !v)}>{showNotes ? "Hide speaker notes" : "Show speaker notes"}</DropdownMenuItem>
								</MenuTrigger>

								<MenuTrigger label="Insert">
									<DropdownMenuItem onSelect={() => insertElement({ id: uid("txt"), type: "text", x: 18, y: 30, w: 46, h: 20, text: "Double-click to edit text", fontSize: 20, color: slideFg })}>
										Text box
									</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => setImageModal({ open: true, url: "" })}>Image by URL…</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => imageInputRef.current?.click()}>Upload image from device…</DropdownMenuItem>
									<DropdownMenuSub>
										<DropdownMenuSubTrigger>Shape</DropdownMenuSubTrigger>
										<DropdownMenuSubContent>
											{SHAPES.map((s) => (
												<DropdownMenuItem
													key={s.kind}
													onSelect={() =>
														insertElement({
															id: uid("shp"),
															type: "shape",
															shapeKind: s.kind,
															x: 30,
															y: 30,
															w: s.kind === "line" ? 36 : 24,
															h: s.kind === "line" ? 6 : 24,
															bg: "#E8F0FE",
															borderColor: pal.accent,
															borderWidth: 2,
														})
													}
												>
													{s.label}
												</DropdownMenuItem>
											))}
										</DropdownMenuSubContent>
									</DropdownMenuSub>
									<DropdownMenuItem
										onSelect={() =>
											insertElement({
												id: uid("tbl"),
												type: "table",
												x: 15,
												y: 28,
												w: 60,
												h: 34,
												borderColor: "#CBD5E1",
												tableData: [
													["Header 1", "Header 2", "Header 3"],
													["Row 1", "Value", "Value"],
													["Row 2", "Value", "Value"],
												],
											})
										}
									>
										Table (3 × 3)
									</DropdownMenuItem>
								</MenuTrigger>

								<MenuTrigger label="Slide">
									<DropdownMenuItem onSelect={() => addSlide("bullets")}>New slide</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => duplicateSlide(activeIdx)}>Duplicate slide</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => moveSlide(activeIdx, -1)}>Move slide up</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => moveSlide(activeIdx, 1)}>Move slide down</DropdownMenuItem>
									<DropdownMenuSeparator />
									<DropdownMenuSub>
										<DropdownMenuSubTrigger>Apply layout</DropdownMenuSubTrigger>
										<DropdownMenuSubContent>
											{(["title", "bullets", "split", "quote", "blank"] as SlideLayout[]).map((layout) => (
												<DropdownMenuItem key={layout} onSelect={() => updateSlide(activeIdx, { layout })} className="capitalize">
													{layout}
												</DropdownMenuItem>
											))}
										</DropdownMenuSubContent>
									</DropdownMenuSub>
									<DropdownMenuItem onSelect={() => setShowThemes(true)}>Change theme</DropdownMenuItem>
								</MenuTrigger>

								<MenuTrigger label="Arrange">
									<DropdownMenuItem disabled={!selectedEl} onSelect={() => reorderSelected("front")}>Bring to front</DropdownMenuItem>
									<DropdownMenuItem disabled={!selectedEl} onSelect={() => reorderSelected("back")}>Send to back</DropdownMenuItem>
									<DropdownMenuItem disabled={!selectedEl} onSelect={() => updateSelectedEl({ locked: !selectedEl?.locked })}>
										{selectedEl?.locked ? "Unlock element" : "Lock element"}
									</DropdownMenuItem>
								</MenuTrigger>
							</SlideMenus>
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
								"inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium hover:bg-surface-hover",
								rightDrawer === "comments" ? "bg-surface-active text-accent" : "text-fg-body",
							)}
						>
							<MessageCircle className="size-4" />
							{openCommentCount > 0 ? <span className="rounded-full bg-[#F4B400] px-1.5 text-[10px] font-semibold text-[#202124]">{openCommentCount}</span> : null}
						</button>
						<Button size="sm" variant="secondary" disabled={exportingPptx} onClick={() => void handleExportPptx()} className="hidden sm:inline-flex rounded-full">
							<Download className="size-3.5" />
							{exportingPptx ? "Exporting…" : ".pptx"}
						</Button>
						<Button size="sm" variant="secondary" onClick={() => setPresenting(true)} className="rounded-full border border-line">
							<Play className="size-3.5 text-[#B06000]" />
							Present
						</Button>
						<Button
							size="sm"
							onClick={() => setShareOpen(true)}
							className="rounded-full bg-[#FEF7E0] px-3.5 text-[#3C4043] border border-[#F4B400]/40 hover:bg-[#fdeeb8] dark:bg-primary dark:text-on-primary"
						>
							<LockKeyhole className="size-3.5" />
							<span className="hidden sm:inline">{deck.shareToken ? "Shared" : "Share"}</span>
						</Button>
						<div className="hidden md:flex items-center gap-1.5">
							{assistant.button}
							<MailboxSelector />
							<LicenseIndicator />
						</div>
					</div>
				</div>

				{/* Studio Toolbar */}
				<div className="mt-1.5 flex items-center gap-0.5 overflow-x-auto rounded-full bg-[#EDF2FA] px-2.5 py-1 dark:bg-surface-subtle">
					<ToolbarButton className={BTN} label="New slide" icon={<Plus className="size-4" />} onClick={() => addSlide("bullets")} />
					<ToolbarButton className={BTN} label="Undo" icon={<Undo2 className="size-3.5" />} disabled={history.length === 0} onClick={undo} />
					<ToolbarButton className={BTN} label="Redo" icon={<Redo2 className="size-3.5" />} disabled={redoStack.length === 0} onClick={redo} />
					<ToolbarButton className={cn(BTN, gridView && "bg-surface-active text-accent")} label="Grid view" icon={<GridFour className="size-3.5" />} onClick={() => setGridView((v) => !v)} />

					<ToolbarDivider />

					{/* Insert Object Group */}
					<ToolbarButton
						className={BTN}
						label="Insert text box"
						icon={<FileType className="size-3.5" />}
						onClick={() => insertElement({ id: uid("txt"), type: "text", x: 18, y: 30, w: 46, h: 20, text: "Double-click to edit", fontSize: 20, color: slideFg })}
					/>

					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<button type="button" className={cn(BTN, "inline-flex items-center justify-center")} title="Insert image" aria-label="Insert image">
								<ImageIcon className="size-3.5" />
							</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent>
							<DropdownMenuItem onSelect={() => imageInputRef.current?.click()}>Upload from device…</DropdownMenuItem>
							<DropdownMenuItem onSelect={() => setImageModal({ open: true, url: "" })}>By URL…</DropdownMenuItem>
						</DropdownMenuContent>
					</DropdownMenu>

					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<button type="button" className={cn(BTN, "inline-flex items-center justify-center")} title="Insert shape" aria-label="Insert shape">
								<Square className="size-3.5" />
							</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent>
							{SHAPES.map((s) => (
								<DropdownMenuItem
									key={s.kind}
									onSelect={() =>
										insertElement({
											id: uid("shp"),
											type: "shape",
											shapeKind: s.kind,
											x: 32,
											y: 32,
											w: s.kind === "line" ? 36 : 22,
											h: s.kind === "line" ? 6 : 22,
											bg: "#E8F0FE",
											borderColor: pal.accent,
											borderWidth: 2,
										})
									}
								>
									{s.label}
								</DropdownMenuItem>
							))}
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
								Table ({tableHover.r} × {tableHover.c})
							</p>
							<div className="grid grid-cols-5 gap-1">
								{Array.from({ length: 5 }).map((_, ri) =>
									Array.from({ length: 5 }).map((__, ci) => {
										const r = ri + 1;
										const c = ci + 1;
										return (
											<button
												key={`${r}-${c}`}
												type="button"
												onMouseEnter={() => setTableHover({ r, c })}
												onClick={() =>
													insertElement({
														id: uid("tbl"),
														type: "table",
														x: 15,
														y: 26,
														w: 62,
														h: Math.min(55, r * 9 + 10),
														borderColor: "#CBD5E1",
														tableData: Array.from({ length: r }, (__, rowIdx) =>
															Array.from({ length: c }, (___, colIdx) => (rowIdx === 0 ? `Col ${colIdx + 1}` : "")),
														),
													})
												}
												className={cn("size-4 rounded-[2px] border", r <= tableHover.r && c <= tableHover.c ? "border-[#F4B400] bg-[#FEF7E0]" : "border-line bg-surface")}
												aria-label={`Insert ${r} by ${c} table`}
											/>
										);
									}),
								)}
							</div>
						</DropdownMenuContent>
					</DropdownMenu>

					<ToolbarDivider />

					{/* Slide Background / Layout / Transition / Theme */}
					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<button type="button" className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs text-fg-body hover:bg-surface-hover">
								<PaintBucketIcon className="size-3.5" />
								<span className="hidden sm:inline">Background</span>
							</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent className="p-2">
							<div className="grid grid-cols-7 gap-1.5">
								{SWATCHES.map((hex) => (
									<button
										key={hex}
										type="button"
										onClick={() => updateSlide(activeIdx, { background: hex })}
										className="size-5 rounded-full border border-line"
										style={{ backgroundColor: hex }}
										aria-label={`Slide background ${hex}`}
									/>
								))}
							</div>
							<button type="button" onClick={() => updateSlide(activeIdx, { background: undefined })} className="mt-2 w-full rounded px-2 py-1 text-left text-xs text-fg-muted hover:bg-surface-hover">
								Reset to theme default
							</button>
						</DropdownMenuContent>
					</DropdownMenu>

					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<button type="button" className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs text-fg-body hover:bg-surface-hover">
								<span className="capitalize">{activeSlide.layout}</span>
								<ChevronDown className="size-3" />
							</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent>
							{(["title", "bullets", "split", "quote", "blank"] as SlideLayout[]).map((layout) => (
								<DropdownMenuItem key={layout} onSelect={() => updateSlide(activeIdx, { layout })} className="capitalize">
									{layout} layout
								</DropdownMenuItem>
							))}
						</DropdownMenuContent>
					</DropdownMenu>

					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<button type="button" className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs text-fg-body hover:bg-surface-hover">
								<Sparkles className="size-3 text-[#B06000]" />
								<span className="capitalize">{activeSlide.transition ?? "none"}</span>
							</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent>
							{(["none", "fade", "slide", "zoom"] as SlideTransition[]).map((tr) => (
								<DropdownMenuItem key={tr} onSelect={() => updateSlide(activeIdx, { transition: tr })} className="capitalize">
									{tr} transition
								</DropdownMenuItem>
							))}
						</DropdownMenuContent>
					</DropdownMenu>

					<button type="button" onClick={() => setShowThemes((v) => !v)} className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs text-fg-body hover:bg-surface-hover">
						<Palette className="size-3.5" />
						<span className="hidden sm:inline">Theme</span>
					</button>

					{/* Contextual Element Formatting Bar */}
					{selectedEl ? (
						<>
							<ToolbarDivider />
							<DropdownMenu>
								<DropdownMenuTrigger asChild>
									<button type="button" className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs text-fg-body hover:bg-surface-hover">
										{selectedEl.fontFamily ?? "sans"}
										<ChevronDown className="size-3" />
									</button>
								</DropdownMenuTrigger>
								<DropdownMenuContent>
									{(["sans", "serif", "mono"] as const).map((ff) => (
										<DropdownMenuItem key={ff} onSelect={() => updateSelectedEl({ fontFamily: ff })} className="capitalize">
											{ff}
										</DropdownMenuItem>
									))}
								</DropdownMenuContent>
							</DropdownMenu>
							<button type="button" onClick={() => updateSelectedEl({ fontSize: Math.max(10, (selectedEl.fontSize ?? 18) - 2) })} className={BTN} title="Decrease font size">
								<Minus className="size-3" />
							</button>
							<span className="px-1 text-xs text-fg-body">{selectedEl.fontSize ?? 18}</span>
							<button type="button" onClick={() => updateSelectedEl({ fontSize: Math.min(64, (selectedEl.fontSize ?? 18) + 2) })} className={BTN} title="Increase font size">
								<Plus className="size-3" />
							</button>
							<ToolbarButton className={cn(BTN, selectedEl.bold && "bg-surface-active text-accent")} label="Bold" icon={<Bold className="size-3.5" />} onClick={() => updateSelectedEl({ bold: !selectedEl.bold })} />
							<ToolbarButton className={cn(BTN, selectedEl.italic && "bg-surface-active text-accent")} label="Italic" icon={<Italic className="size-3.5" />} onClick={() => updateSelectedEl({ italic: !selectedEl.italic })} />
							<ToolbarButton className={cn(BTN, selectedEl.underline && "bg-surface-active text-accent")} label="Underline" icon={<Underline className="size-3.5" />} onClick={() => updateSelectedEl({ underline: !selectedEl.underline })} />
							<ToolbarButton className={cn(BTN, selectedEl.align === "left" && "bg-surface-active text-accent")} label="Align left" icon={<AlignLeft className="size-3.5" />} onClick={() => updateSelectedEl({ align: "left" })} />
							<ToolbarButton className={cn(BTN, selectedEl.align === "center" && "bg-surface-active text-accent")} label="Align center" icon={<AlignCenter className="size-3.5" />} onClick={() => updateSelectedEl({ align: "center" })} />
							<ToolbarButton className={cn(BTN, selectedEl.align === "right" && "bg-surface-active text-accent")} label="Align right" icon={<AlignRight className="size-3.5" />} onClick={() => updateSelectedEl({ align: "right" })} />

							<DropdownMenu>
								<DropdownMenuTrigger asChild>
									<button type="button" className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs text-fg-body hover:bg-surface-hover" title="Fill & text color">
										<span className="size-3 rounded-full border border-line" style={{ backgroundColor: selectedEl.bg || "#E8F0FE" }} />
										Fill
									</button>
								</DropdownMenuTrigger>
								<DropdownMenuContent className="p-2.5 space-y-2">
									<div>
										<p className="mb-1 text-[10px] font-medium uppercase text-fg-muted">Fill color</p>
										<div className="grid grid-cols-7 gap-1">
											{SWATCHES.map((hex) => (
												<button key={hex} type="button" onClick={() => updateSelectedEl({ bg: hex })} className="size-4 rounded-full border border-line" style={{ backgroundColor: hex }} />
											))}
										</div>
									</div>
									<div>
										<p className="mb-1 text-[10px] font-medium uppercase text-fg-muted">Text color</p>
										<div className="grid grid-cols-7 gap-1">
											{SWATCHES.map((hex) => (
												<button key={hex} type="button" onClick={() => updateSelectedEl({ color: hex })} className="size-4 rounded-full border border-line" style={{ backgroundColor: hex }} />
											))}
										</div>
									</div>
									<div>
										<p className="mb-1 text-[10px] font-medium uppercase text-fg-muted">Border color</p>
										<div className="grid grid-cols-7 gap-1">
											{SWATCHES.map((hex) => (
												<button key={hex} type="button" onClick={() => updateSelectedEl({ borderColor: hex, borderWidth: selectedEl.borderWidth || 2 })} className="size-4 rounded-full border border-line" style={{ backgroundColor: hex }} />
											))}
										</div>
									</div>
								</DropdownMenuContent>
							</DropdownMenu>

							{selectedEl.type === "table" && selectedEl.tableData ? (
								<div className="inline-flex items-center gap-1 rounded bg-surface px-1.5 py-0.5 text-[11px]">
									<button
										type="button"
										onClick={() =>
											updateSelectedEl({
												tableData: [...selectedEl.tableData!, selectedEl.tableData![0].map(() => "")],
											})
										}
										className="hover:text-accent"
									>
										+Row
									</button>
									<button
										type="button"
										onClick={() =>
											updateSelectedEl({
												tableData: selectedEl.tableData!.map((r, i) => [...r, i === 0 ? `Col ${r.length + 1}` : ""]),
											})
										}
										className="hover:text-accent"
									>
										+Col
									</button>
								</div>
							) : null}

							<ToolbarButton
								className={cn(BTN, selectedEl.locked && "bg-surface-active text-accent")}
								label={selectedEl.locked ? "Unlock element" : "Lock element"}
								icon={<LockKeyhole className="size-3.5" />}
								onClick={() => updateSelectedEl({ locked: !selectedEl.locked })}
							/>
							<ToolbarButton className={BTN} label="Bring forward" icon={<ChevronUp className="size-3.5" />} onClick={() => reorderSelected("front")} />
							<ToolbarButton className={BTN} label="Send backward" icon={<ChevronDown className="size-3.5" />} onClick={() => reorderSelected("back")} />
							<ToolbarButton
								className={BTN}
								destructive
								label="Delete element"
								icon={<Trash2 className="size-3.5" />}
								onClick={() => {
									commitDeck((prev) => ({
										...prev,
										slides: prev.slides.map((s, idx) =>
											idx === activeIdx ? { ...s, elements: (s.elements ?? []).filter((el) => el.id !== selectedEl.id) } : s,
										),
									}));
									setSelectedElId(null);
								}}
							/>
						</>
					) : null}
				</div>
			</header>

			{error ? (
				<div className="shrink-0 px-4 pt-2 print:hidden"><Alert tone="danger">{error}</Alert></div>
			) : null}

			{/* Main Studio */}
			<div className="flex min-h-0 flex-1 overflow-hidden">
				{/* Filmstrip */}
				{!gridView ? (
					<aside className="hidden md:flex w-52 shrink-0 flex-col border-r border-line-subtle bg-[#F9FBFD] dark:bg-canvas print:hidden">
						<div className="flex items-center justify-between border-b border-line-subtle px-3 py-2 text-xs font-medium text-fg-muted">
							<span>{deck.slides.length} slides</span>
							<button type="button" onClick={() => addSlide("bullets")} className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-accent hover:bg-surface-hover">
								<Plus className="size-3.5" /> Add
							</button>
						</div>
						<div className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
							{deck.slides.map((s, idx) => (
								<div key={s.id} className="group flex items-start gap-1.5">
									<span className="w-4 pt-1 text-right text-[11px] font-medium text-fg-muted">{idx + 1}</span>
									<div
										onClick={() => {
											setActiveIdx(idx);
											setSelectedElId(null);
											setEditingElId(null);
										}}
										className={cn(
											"relative flex-1 cursor-pointer overflow-hidden rounded-md border-2 transition-all",
											idx === activeIdx ? "border-[#F4B400] shadow-xs" : "border-line hover:border-fg-muted",
										)}
									>
										<div className="aspect-video w-full">
											<SlideContentView slide={s} theme={deck.theme} />
										</div>
										<div className="absolute right-1 top-1 hidden items-center gap-0.5 rounded bg-black/60 p-0.5 text-white group-hover:flex">
											<button type="button" title="Move up" onClick={(e) => { e.stopPropagation(); moveSlide(idx, -1); }} className="p-0.5 hover:text-amber-300"><ChevronUp className="size-3" /></button>
											<button type="button" title="Move down" onClick={(e) => { e.stopPropagation(); moveSlide(idx, 1); }} className="p-0.5 hover:text-amber-300"><ChevronDown className="size-3" /></button>
											<button type="button" title="Duplicate" onClick={(e) => { e.stopPropagation(); duplicateSlide(idx); }} className="p-0.5 hover:text-amber-300"><Copy className="size-3" /></button>
											{deck.slides.length > 1 ? (
												<button type="button" title="Delete" onClick={(e) => { e.stopPropagation(); deleteSlide(idx); }} className="p-0.5 hover:text-red-300"><Trash2 className="size-3" /></button>
											) : null}
										</div>
									</div>
								</div>
							))}
						</div>
					</aside>
				) : null}

				{/* Workspace Center */}
				<div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#F0F4F9] dark:bg-canvas/70">
					{gridView ? (
						<div className="flex-1 overflow-y-auto p-6">
							<div className="mx-auto grid max-w-6xl grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
								{deck.slides.map((s, idx) => (
									<div
										key={s.id}
										onClick={() => {
											setActiveIdx(idx);
											setGridView(false);
										}}
										className={cn(
											"cursor-pointer overflow-hidden rounded-lg border-2 bg-surface p-2 transition-all hover:shadow-md",
											idx === activeIdx ? "border-[#F4B400]" : "border-line",
										)}
									>
										<div className="aspect-video w-full overflow-hidden rounded border border-line-subtle">
											<SlideContentView slide={s} theme={deck.theme} />
										</div>
										<div className="mt-2 flex items-center justify-between text-xs text-fg-muted">
											<span>Slide {idx + 1}</span>
											<span className="truncate max-w-[140px]">{s.title}</span>
										</div>
									</div>
								))}
							</div>
						</div>
					) : (
						<>
							{/* Slide Stage */}
							<div
								className="flex flex-1 items-center justify-center overflow-auto p-4 sm:p-8"
								onClick={() => {
									setSelectedElId(null);
									setEditingElId(null);
								}}
							>
								<div className="w-full max-w-[960px]">
									{/* Mobile slide switcher */}
									<div className="mb-3 flex md:hidden items-center justify-between gap-2">
										<div className="flex items-center gap-1.5">
											<IconButton className="border border-line bg-surface" disabled={activeIdx === 0} onClick={() => setActiveIdx((i) => Math.max(0, i - 1))} aria-label="Previous slide">
												<ArrowLeft className="size-3.5" />
											</IconButton>
											<span className="text-xs font-medium text-fg">
												{activeIdx + 1} / {deck.slides.length}
											</span>
											<IconButton className="border border-line bg-surface" disabled={activeIdx >= deck.slides.length - 1} onClick={() => setActiveIdx((i) => Math.min(deck.slides.length - 1, i + 1))} aria-label="Next slide">
												<ArrowRight className="size-3.5" />
											</IconButton>
										</div>
										<Button size="sm" variant="secondary" onClick={() => addSlide("bullets")}>
											<Plus className="size-3.5" /> Slide
										</Button>
									</div>

									{/* Interactive 16:9 Canvas */}
									<div
										ref={canvasRef}
										className="relative aspect-video w-full overflow-hidden rounded-lg border border-line shadow-lg select-none"
										style={{ backgroundColor: slideBg, color: slideFg }}
									>
										<div className="h-[6px] w-full" style={{ backgroundColor: pal.accent }} />

										{/* Editable Base Layout Layer */}
										{activeSlide.layout === "title" ? (
											<div className="flex h-[calc(100%-6px)] flex-col items-center justify-center px-[8%] text-center">
												<input
													value={activeSlide.title}
													onChange={(e) => updateSlide(activeIdx, { title: e.target.value })}
													placeholder="Click to add title"
													className="w-full bg-transparent text-center font-semibold tracking-tight outline-none focus:ring-1 focus:ring-[#1A73E8]/40 rounded"
													style={{ fontSize: "clamp(18px, 4.4vw, 44px)" }}
												/>
												<input
													value={activeSlide.subtitle ?? ""}
													onChange={(e) => updateSlide(activeIdx, { subtitle: e.target.value })}
													placeholder="Click to add subtitle"
													className="mt-3 w-full bg-transparent text-center outline-none focus:ring-1 focus:ring-[#1A73E8]/40 rounded"
													style={{ color: isDarkBg ? "#BDC1C6" : pal.muted, fontSize: "clamp(12px, 2vw, 20px)" }}
												/>
											</div>
										) : activeSlide.layout === "quote" ? (
											<div className="flex h-[calc(100%-6px)] flex-col justify-center px-[10%]">
												<div className="border-l-4 pl-6" style={{ borderColor: pal.accent }}>
													<textarea
														rows={3}
														value={activeSlide.body}
														onChange={(e) => updateSlide(activeIdx, { body: e.target.value })}
														placeholder="Enter quote…"
														className="w-full resize-none bg-transparent font-medium italic outline-none"
														style={{ fontSize: "clamp(15px, 3vw, 30px)" }}
													/>
													<input
														value={activeSlide.subtitle ?? ""}
														onChange={(e) => updateSlide(activeIdx, { subtitle: e.target.value })}
														placeholder="Author"
														className="mt-2 w-full bg-transparent outline-none"
														style={{ color: isDarkBg ? "#BDC1C6" : pal.muted, fontSize: "clamp(11px, 1.6vw, 16px)" }}
													/>
												</div>
											</div>
										) : activeSlide.layout === "split" ? (
											<div className="flex h-[calc(100%-6px)] flex-col p-[6%]">
												<input
													value={activeSlide.title}
													onChange={(e) => updateSlide(activeIdx, { title: e.target.value })}
													placeholder="Slide title"
													className="mb-4 w-full bg-transparent font-semibold outline-none focus:ring-1 focus:ring-[#1A73E8]/40 rounded"
													style={{ fontSize: "clamp(14px, 3vw, 28px)" }}
												/>
												<div className="grid flex-1 grid-cols-2 gap-6">
													<textarea
														value={activeSlide.body}
														onChange={(e) => updateSlide(activeIdx, { body: e.target.value })}
														placeholder="Left column points (one per line)…"
														className="h-full resize-none rounded-lg p-4 text-sm outline-none"
														style={{ backgroundColor: pal.surface }}
													/>
													<textarea
														value={activeSlide.rightBody ?? ""}
														onChange={(e) => updateSlide(activeIdx, { rightBody: e.target.value })}
														placeholder="Right column points (one per line)…"
														className="h-full resize-none rounded-lg p-4 text-sm outline-none"
														style={{ backgroundColor: pal.surface }}
													/>
												</div>
											</div>
										) : activeSlide.layout === "bullets" ? (
											<div className="flex h-[calc(100%-6px)] flex-col p-[6%]">
												<input
													value={activeSlide.title}
													onChange={(e) => updateSlide(activeIdx, { title: e.target.value })}
													placeholder="Click to add title"
													className="mb-4 w-full bg-transparent font-semibold outline-none focus:ring-1 focus:ring-[#1A73E8]/40 rounded"
													style={{ fontSize: "clamp(16px, 3.2vw, 30px)" }}
												/>
												<textarea
													value={activeSlide.body}
													onChange={(e) => updateSlide(activeIdx, { body: e.target.value })}
													placeholder="Click to add bullet points (one per line)…"
													className="flex-1 resize-none bg-transparent leading-relaxed outline-none"
													style={{ fontSize: "clamp(12px, 1.8vw, 18px)" }}
												/>
											</div>
										) : null}

										{/* Magnetic Center/Edge Snap Guides */}
										{snapGuides.x !== undefined ? (
											<div className="pointer-events-none absolute inset-y-0 z-30 w-px bg-red-500/80" style={{ left: `${snapGuides.x}%` }} />
										) : null}
										{snapGuides.y !== undefined ? (
											<div className="pointer-events-none absolute inset-x-0 z-30 h-px bg-red-500/80" style={{ top: `${snapGuides.y}%` }} />
										) : null}

										{/* Interactive Canvas Elements */}
										{(activeSlide.elements ?? []).map((el) => {
											const isSel = el.id === selectedElId;
											const isEditing = el.id === editingElId;
											return (
												<div
													key={el.id}
													onPointerDown={(e) => startDrag(e, el, "move")}
													onClick={(e) => {
														e.stopPropagation();
														setSelectedElId(el.id);
													}}
													onDoubleClick={(e) => {
														e.stopPropagation();
														if (el.type === "text" || el.type === "shape") setEditingElId(el.id);
													}}
													style={{
														position: "absolute",
														left: `${el.x}%`,
														top: `${el.y}%`,
														width: `${el.w}%`,
														height: `${el.h}%`,
														transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined,
														opacity: el.opacity ?? 1,
													}}
													className={cn(
														"group cursor-move",
														isSel ? "ring-2 ring-[#1A73E8] ring-offset-1" : "hover:ring-1 hover:ring-[#1A73E8]/50",
													)}
												>
													{el.type === "image" && el.src ? (
														<img src={el.src} alt="Slide object" draggable={false} className="h-full w-full rounded object-contain" />
													) : el.type === "shape" ? (
														<div className="relative h-full w-full">
															<ShapeGraphic el={el} />
															{isEditing ? (
																<textarea
																	autoFocus
																	value={el.text ?? ""}
																	onChange={(e) => updateSelectedEl({ text: e.target.value }, false)}
																	onBlur={() => setEditingElId(null)}
																	onPointerDown={(e) => e.stopPropagation()}
																	className="absolute inset-0 resize-none bg-transparent p-2 text-center outline-none"
																	style={{ color: el.color || slideFg, fontFamily: fontStack(el.fontFamily), fontSize: el.fontSize ?? 16 }}
																/>
															) : el.text ? (
																<div
																	className="pointer-events-none absolute inset-0 flex items-center justify-center p-2"
																	style={{
																		color: el.color || slideFg,
																		fontFamily: fontStack(el.fontFamily),
																		fontSize: el.fontSize ?? 16,
																		fontWeight: el.bold ? 700 : 400,
																		fontStyle: el.italic ? "italic" : "normal",
																		textDecoration: el.underline ? "underline" : "none",
																		textAlign: el.align ?? "center",
																	}}
																>
																	{el.text}
																</div>
															) : null}
														</div>
													) : el.type === "table" && el.tableData ? (
														<table className="h-full w-full border-collapse text-xs" style={{ fontFamily: fontStack(el.fontFamily), color: el.color || slideFg }}>
															<tbody>
																{el.tableData.map((row, ri) => (
																	<tr key={ri}>
																		{row.map((cell, ci) => (
																			<td
																				key={ci}
																				className="border p-0.5 align-top"
																				style={{
																					borderColor: el.borderColor || "#CBD5E1",
																					backgroundColor: ri === 0 ? pal.surface : el.bg && el.bg !== "transparent" ? el.bg : "#FFFFFF",
																				}}
																			>
																				<input
																					value={cell}
																					onPointerDown={(e) => e.stopPropagation()}
																					onChange={(e) => {
																						const nextGrid = el.tableData!.map((r, rIdx) =>
																							rIdx === ri ? r.map((v, cIdx) => (cIdx === ci ? e.target.value : v)) : r,
																						);
																						updateSelectedEl({ tableData: nextGrid });
																					}}
																					className={cn("w-full bg-transparent px-1 py-0.5 text-xs outline-none", ri === 0 && "font-semibold")}
																				/>
																			</td>
																		))}
																	</tr>
																))}
															</tbody>
														</table>
													) : isEditing ? (
														<textarea
															autoFocus
															value={el.text ?? ""}
															onChange={(e) => updateSelectedEl({ text: e.target.value }, false)}
															onBlur={() => setEditingElId(null)}
															onPointerDown={(e) => e.stopPropagation()}
															className="h-full w-full resize-none bg-transparent p-2 outline-none"
															style={{
																color: el.color || slideFg,
																fontFamily: fontStack(el.fontFamily),
																fontSize: el.fontSize ?? 18,
																fontWeight: el.bold ? 700 : 400,
																fontStyle: el.italic ? "italic" : "normal",
																textAlign: el.align ?? "left",
															}}
														/>
													) : (
														<div
															className="h-full w-full whitespace-pre-wrap p-2"
															style={{
																backgroundColor: el.bg && el.bg !== "transparent" ? el.bg : "transparent",
																color: el.color || slideFg,
																fontFamily: fontStack(el.fontFamily),
																fontSize: el.fontSize ?? 18,
																fontWeight: el.bold ? 700 : 400,
																fontStyle: el.italic ? "italic" : "normal",
																textDecoration: el.underline ? "underline" : "none",
																textAlign: el.align ?? "left",
															}}
														>
															{el.text}
														</div>
													)}

													{/* 8 Resize Handles + Rotation Handle */}
													{isSel && !el.locked ? (
														<>
															<div
																onPointerDown={(e) => startDrag(e, el, "rotate")}
																title="Drag to rotate (Shift = 15° snap)"
																className="absolute -top-6 left-1/2 size-3 -translate-x-1/2 cursor-grab rounded-full border-2 border-[#1A73E8] bg-white shadow"
															/>
															<span className="pointer-events-none absolute -top-3 left-1/2 h-3 w-px -translate-x-1/2 bg-[#1A73E8]" />
															{(
																[
																	["nw", "-top-1.5 -left-1.5 cursor-nwse-resize"],
																	["n", "-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize"],
																	["ne", "-top-1.5 -right-1.5 cursor-nesw-resize"],
																	["e", "top-1/2 -right-1.5 -translate-y-1/2 cursor-ew-resize"],
																	["se", "-bottom-1.5 -right-1.5 cursor-nwse-resize"],
																	["s", "-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize"],
																	["sw", "-bottom-1.5 -left-1.5 cursor-nesw-resize"],
																	["w", "top-1/2 -left-1.5 -translate-y-1/2 cursor-ew-resize"],
																] as [HandleDir, string][]
															).map(([dir, posClass]) => (
																<div
																	key={dir}
																	onPointerDown={(e) => startDrag(e, el, dir)}
																	className={cn("absolute size-2.5 rounded-[2px] border border-[#1A73E8] bg-white shadow-xs", posClass)}
																/>
															))}
														</>
													) : null}
												</div>
											);
										})}
									</div>
								</div>
							</div>

							{/* Speaker Notes Drawer */}
							{showNotes ? (
								<div className="shrink-0 border-t border-line-subtle bg-surface px-4 py-2 print:hidden">
									<div className="mx-auto max-w-[960px]">
										<div className="mb-1 flex items-center justify-between text-[11px] font-medium text-fg-muted">
											<span className="inline-flex items-center gap-1"><Note className="size-3" /> Speaker notes</span>
											<span>{activeSlide.notes?.length ?? 0} chars</span>
										</div>
										<Textarea
											rows={2}
											value={activeSlide.notes ?? ""}
											onChange={(e) => updateSlide(activeIdx, { notes: e.target.value })}
											placeholder="Click to add speaker notes…"
											className="text-xs resize-none"
										/>
									</div>
								</div>
							) : null}
						</>
					)}
				</div>

				{/* Right Sidebars */}
				{showThemes ? (
					<aside className="w-72 shrink-0 border-l border-line bg-surface p-4 overflow-y-auto print:hidden">
						<div className="mb-3 flex items-center justify-between">
							<span className="text-sm font-medium text-fg">Themes</span>
							<IconButton onClick={() => setShowThemes(false)} aria-label="Close themes"><X className="size-4" /></IconButton>
						</div>
						<div className="space-y-2.5">
							{(Object.entries(THEMES) as [SlideTheme, (typeof THEMES)[SlideTheme]][]).map(([key, t]) => (
								<button
									key={key}
									type="button"
									onClick={() => commitDeck((p) => ({ ...p, theme: key }))}
									className={cn(
										"flex w-full items-center gap-3 rounded-lg border p-2.5 text-left transition-all",
										deck.theme === key ? "border-[#F4B400] bg-[#FEF7E0]/40" : "border-line hover:bg-surface-hover",
									)}
								>
									<span className="size-9 shrink-0 rounded border border-line" style={{ backgroundColor: t.bg, borderTop: `4px solid ${t.accent}` }} />
									<div className="min-w-0">
										<p className="text-xs font-medium text-fg">{t.name}</p>
										<p className="text-[11px] text-fg-muted capitalize">{key}</p>
									</div>
								</button>
							))}
						</div>
					</aside>
				) : null}

				<SlideVersionHistoryDrawer
					deckId={id}
					open={rightDrawer === "versions"}
					onClose={() => setRightDrawer(null)}
					onBeforeCreate={async () => {
						if (dirtyRef.current && latestDeckRef.current) await persistDeck(latestDeckRef.current);
					}}
					onRestored={(theme, slides, updatedAt) => {
						commitDeck((p) => ({ ...p, theme, slides }), false);
						setLastSavedAt(updatedAt);
						dirtyRef.current = false;
						setDirty(false);
					}}
				/>

				<SlideCommentsDrawer
					deckId={id}
					slideId={activeSlide.id}
					slideNumber={activeIdx + 1}
					open={rightDrawer === "comments"}
					onClose={() => setRightDrawer(null)}
					onOpenCountChange={setOpenCommentCount}
				/>

				{assistant.panel}
			</div>

			{/* Share & Image URL Modals */}
			<ShareDeckDialog
				deckId={id}
				title={deck.title}
				shareToken={deck.shareToken ?? null}
				open={shareOpen}
				onClose={() => setShareOpen(false)}
				onShareTokenChange={(token) => setDeck((p) => (p ? { ...p, shareToken: token } : p))}
			/>

			<Dialog open={imageModal.open} onOpenChange={(o) => !o && setImageModal({ open: false, url: "" })}>
				<DialogContent className="max-w-sm">
					<DialogHeader><DialogTitle>Insert image by URL</DialogTitle></DialogHeader>
					<form
						onSubmit={(e) => {
							e.preventDefault();
							const src = imageModal.url.trim();
							if (src) insertElement({ id: uid("img"), type: "image", x: 20, y: 20, w: 40, h: 42, src });
							setImageModal({ open: false, url: "" });
						}}
						className="mt-3 space-y-3"
					>
						<Field label="Image URL" htmlFor="slide-image-url">
							<Input id="slide-image-url" autoFocus value={imageModal.url} onChange={(e) => setImageModal((m) => ({ ...m, url: e.target.value }))} placeholder="https://..." />
						</Field>
						<div className="flex justify-end gap-2">
							<Button type="button" variant="ghost" onClick={() => setImageModal({ open: false, url: "" })}>Cancel</Button>
							<Button type="submit">Insert</Button>
						</div>
					</form>
				</DialogContent>
			</Dialog>

			{/* Fullscreen Presenter with Laser Pointer */}
			{presenting ? (
				<div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black p-4">
					<div
						key={`${activeSlide.id}-${activeSlide.transition ?? "none"}`}
						onMouseMove={(e) => {
							if (!laserActive) return;
							const rect = e.currentTarget.getBoundingClientRect();
							setLaserPos({
								x: ((e.clientX - rect.left) / rect.width) * 100,
								y: ((e.clientY - rect.top) / rect.height) * 100,
							});
						}}
						onMouseLeave={() => setLaserPos(null)}
						className={cn(
							"relative aspect-video w-full max-w-6xl overflow-hidden rounded shadow-2xl",
							laserActive && "cursor-none",
							activeSlide.transition === "fade" && "animate-in fade-in duration-300",
							activeSlide.transition === "slide" && "animate-in slide-in-from-right-8 duration-300",
							activeSlide.transition === "zoom" && "animate-in zoom-in-95 duration-300",
						)}
					>
						<SlideContentView slide={activeSlide} theme={deck.theme} />
						{laserActive && laserPos ? (
							<span
								className="pointer-events-none absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-red-500 shadow-[0_0_12px_4px_rgba(239,68,68,0.85)]"
								style={{ left: `${laserPos.x}%`, top: `${laserPos.y}%` }}
							/>
						) : null}
					</div>

					<div className="mt-4 flex items-center gap-3 rounded-full bg-white/10 px-4 py-1.5 text-white backdrop-blur">
						<button type="button" onClick={() => setActiveIdx((i) => Math.max(0, i - 1))} className="rounded p-1 hover:bg-white/15" aria-label="Previous slide">
							<ArrowLeft className="size-4" />
						</button>
						<span className="text-xs font-medium">{activeIdx + 1} / {deck.slides.length}</span>
						<button type="button" onClick={() => setActiveIdx((i) => Math.min(deck.slides.length - 1, i + 1))} className="rounded p-1 hover:bg-white/15" aria-label="Next slide">
							<ArrowRight className="size-4" />
						</button>
						<span className="h-4 w-px bg-white/25" />
						<button
							type="button"
							onClick={() => setLaserActive((v) => !v)}
							className={cn("rounded px-2 py-0.5 text-xs", laserActive ? "bg-red-500 text-white" : "hover:bg-white/15")}
						>
							Laser (L)
						</button>
						<button
							type="button"
							onClick={() => setPresentNotesOpen((v) => !v)}
							className={cn("rounded px-2 py-0.5 text-xs", presentNotesOpen ? "bg-white/25" : "hover:bg-white/15")}
						>
							Notes
						</button>
						<button type="button" onClick={() => { setPresenting(false); setLaserActive(false); }} className="rounded p-1 hover:bg-white/15" aria-label="Exit presentation">
							<X className="size-4" />
						</button>
					</div>

					{presentNotesOpen ? (
						<div className="mt-3 w-full max-w-2xl rounded-lg bg-zinc-900/90 p-3 text-xs text-zinc-200 border border-white/10">
							<p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-zinc-400">Speaker notes</p>
							{activeSlide.notes || "No speaker notes for this slide."}
						</div>
					) : null}
				</div>
			) : null}
		</div>
	);
}
