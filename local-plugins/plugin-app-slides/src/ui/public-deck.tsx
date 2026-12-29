"use client";

import { useEffect, useState } from "react";
import { Alert, Button, IconButton, Spinner, cn } from "@mailorb/plugin-sdk/ui";
import { ArrowLeft, ArrowRight, Eye, Play, Printer, X } from "@mailorb/plugin-sdk/host/components/icons";
import { OrbWordmark } from "@mailorb/plugin-sdk/host/components/orb-wordmark";
import { SlideContentView, type SlideItem, type SlideTheme } from "./canvas-types";

type PublicDeck = {
	title: string;
	theme: SlideTheme;
	slides: SlideItem[];
	updatedAt: number;
};

export function PublicDeckView({ params }: { params: Record<string, string> }) {
	const [deck, setDeck] = useState<PublicDeck | null>(null);
	const [idx, setIdx] = useState(0);
	const [fullscreen, setFullscreen] = useState(false);
	const [showNotes, setShowNotes] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;
		(async () => {
			try {
				const res = await fetch(`/api/slides/public/${encodeURIComponent(params.token)}`, { cache: "no-store" });
				const body = (await res.json()) as { deck?: PublicDeck; error?: string };
				if (!res.ok || !body.deck) throw new Error(body.error ?? "Presentation not found or sharing is disabled");
				if (!cancelled) {
					setDeck(body.deck);
					document.title = `${body.deck.title} · Slideorb`;
				}
			} catch (err) {
				if (!cancelled) setError(err instanceof Error ? err.message : "Could not load presentation");
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [params.token]);

	useEffect(() => {
		if (!deck) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "ArrowRight" || e.key === " ") setIdx((i) => Math.min(deck.slides.length - 1, i + 1));
			else if (e.key === "ArrowLeft") setIdx((i) => Math.max(0, i - 1));
			else if (e.key === "Escape") setFullscreen(false);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [deck]);

	if (!deck && !error) {
		return (
			<div className="flex min-h-dvh items-center justify-center bg-[#F9FBFD] dark:bg-canvas">
				<Spinner size="lg" />
			</div>
		);
	}

	if (!deck) {
		return (
			<div className="mx-auto max-w-xl px-4 py-16">
				<Alert tone="danger">{error ?? "Presentation unavailable"}</Alert>
			</div>
		);
	}

	const slide = deck.slides[idx] ?? deck.slides[0];

	return (
		<div className="min-h-dvh bg-[#F3F5F8] pb-10 dark:bg-canvas">
			<header className="sticky top-0 z-20 border-b border-line-subtle bg-surface/95 px-4 py-2.5 backdrop-blur print:hidden">
				<div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
					<div className="flex min-w-0 items-center gap-3">
						<OrbWordmark app="slideorb" iconOnly className="size-8" />
						<div className="min-w-0">
							<h1 className="truncate text-base font-medium text-fg">{deck.title}</h1>
							<p className="text-[11px] text-fg-muted">
								Slide {idx + 1} of {deck.slides.length} · Shared view
							</p>
						</div>
					</div>
					<div className="flex items-center gap-2">
						{slide?.notes ? (
							<Button size="sm" variant="ghost" onClick={() => setShowNotes((v) => !v)}>
								<Eye className="size-3.5" />
								Notes
							</Button>
						) : null}
						<Button size="sm" variant="secondary" onClick={() => window.print()}>
							<Printer className="size-3.5" />
							Print
						</Button>
						<Button size="sm" onClick={() => setFullscreen(true)} className="bg-[#F4B400] text-[#202124] hover:bg-[#e5a800]">
							<Play className="size-3.5" />
							Present
						</Button>
					</div>
				</div>
			</header>

			<div className="mx-auto max-w-5xl px-4 pt-6">
				<div className="aspect-video w-full overflow-hidden rounded-lg border border-line bg-white shadow-md">
					{slide ? <SlideContentView slide={slide} theme={deck.theme} /> : null}
				</div>

				<div className="mt-4 flex items-center justify-between gap-4">
					<div className="flex items-center gap-2">
						<IconButton className="border border-line bg-surface" disabled={idx === 0} onClick={() => setIdx((i) => Math.max(0, i - 1))} aria-label="Previous slide">
							<ArrowLeft className="size-4" />
						</IconButton>
						<span className="text-sm font-medium text-fg">
							{idx + 1} / {deck.slides.length}
						</span>
						<IconButton className="border border-line bg-surface" disabled={idx >= deck.slides.length - 1} onClick={() => setIdx((i) => Math.min(deck.slides.length - 1, i + 1))} aria-label="Next slide">
							<ArrowRight className="size-4" />
						</IconButton>
					</div>
					<div className="flex flex-1 items-center gap-2 overflow-x-auto py-1">
						{deck.slides.map((s, sIdx) => (
							<button
								key={s.id}
								type="button"
								onClick={() => setIdx(sIdx)}
								className={cn(
									"relative aspect-video w-24 shrink-0 overflow-hidden rounded border-2 transition-all",
									sIdx === idx ? "border-[#F4B400] shadow-xs" : "border-line opacity-75 hover:opacity-100",
								)}
							>
								<SlideContentView slide={s} theme={deck.theme} />
							</button>
						))}
					</div>
				</div>

				{showNotes && slide?.notes ? (
					<div className="mt-4 rounded-lg border border-line bg-surface p-4 text-sm text-fg-body">
						<p className="mb-1 text-xs font-semibold uppercase tracking-wide text-fg-muted">Speaker notes</p>
						{slide.notes}
					</div>
				) : null}
			</div>

			{fullscreen && slide ? (
				<div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black p-4">
					<div className="aspect-video w-full max-w-6xl overflow-hidden rounded shadow-2xl">
						<SlideContentView slide={slide} theme={deck.theme} />
					</div>
					<div className="mt-4 flex items-center gap-3 rounded-full bg-white/10 px-4 py-1.5 text-white backdrop-blur">
						<button type="button" onClick={() => setIdx((i) => Math.max(0, i - 1))} className="rounded p-1 hover:bg-white/15">
							<ArrowLeft className="size-4" />
						</button>
						<span className="text-xs font-medium">{idx + 1} / {deck.slides.length}</span>
						<button type="button" onClick={() => setIdx((i) => Math.min(deck.slides.length - 1, i + 1))} className="rounded p-1 hover:bg-white/15">
							<ArrowRight className="size-4" />
						</button>
						<button type="button" onClick={() => setFullscreen(false)} className="rounded p-1 hover:bg-white/15">
							<X className="size-4" />
						</button>
					</div>
				</div>
			) : null}
		</div>
	);
}
