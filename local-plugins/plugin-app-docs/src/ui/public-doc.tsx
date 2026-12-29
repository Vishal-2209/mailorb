"use client";

import DOMPurify from "dompurify";
import { useEffect, useState } from "react";
import { Alert, Button, Spinner, cn } from "@mailorb/plugin-sdk/ui";
import { Printer } from "@mailorb/plugin-sdk/host/components/icons";
import { OrbWordmark } from "@mailorb/plugin-sdk/host/components/orb-wordmark";
import type { DocSettings } from "./collab-panels";

type PublicDoc = {
	title: string;
	content: string;
	settings: DocSettings;
	updatedAt: number;
};

function renderLegacyMarkdownToHtml(raw: string): string {
	const cleaned = raw.replace(/^<!--orbdoc:v1-->\s*/i, "");
	if (/^\s*</.test(cleaned)) return cleaned;
	return cleaned
		.split(/\n{2,}/)
		.map((p) => `<p>${p.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br/>")}</p>`)
		.join("");
}

export function PublicDocView({ params }: { params: Record<string, string> }) {
	const [doc, setDoc] = useState<PublicDoc | null>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;
		(async () => {
			try {
				const res = await fetch(`/api/docs/public/${encodeURIComponent(params.token)}`, { cache: "no-store" });
				const body = (await res.json()) as { document?: PublicDoc; error?: string };
				if (!res.ok || !body.document) throw new Error(body.error ?? "Document not found or sharing is disabled");
				if (!cancelled) {
					setDoc(body.document);
					document.title = `${body.document.title} · Docorb`;
				}
			} catch (err) {
				if (!cancelled) setError(err instanceof Error ? err.message : "Could not load document");
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [params.token]);

	if (!doc && !error) {
		return (
			<div className="flex min-h-dvh items-center justify-center bg-[#F9FBFD] dark:bg-canvas">
				<Spinner size="lg" />
			</div>
		);
	}

	if (!doc) {
		return (
			<div className="mx-auto max-w-xl px-4 py-16">
				<Alert tone="danger">{error ?? "Document unavailable"}</Alert>
			</div>
		);
	}

	const settings = doc.settings ?? {};
	const pageColor = settings.pageColor ?? "#FFFFFF";
	const isDarkPage = pageColor.toLowerCase() === "#202124";
	const isPageless = settings.pageSize === "pageless";
	const maxWidth = isPageless ? "max-w-5xl" : settings.orientation === "landscape" ? "max-w-[1056px]" : "max-w-[816px]";
	const paddingClass = settings.margins === "narrow" ? "px-8 py-8 sm:px-10" : settings.margins === "wide" ? "px-12 py-12 sm:px-24" : "px-8 py-10 sm:px-16 sm:py-14";
	const safeHtml = DOMPurify.sanitize(renderLegacyMarkdownToHtml(doc.content), { USE_PROFILES: { html: true } });

	return (
		<div className="min-h-dvh bg-[#F9FBFD] pb-16 dark:bg-canvas">
			<header className="sticky top-0 z-20 border-b border-line-subtle bg-surface/95 px-4 py-2.5 backdrop-blur print:hidden">
				<div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
					<div className="flex min-w-0 items-center gap-3">
						<OrbWordmark app="docorb" iconOnly className="size-8" />
						<div className="min-w-0">
							<h1 className="truncate text-base font-medium text-fg">{doc.title}</h1>
							<p className="text-[11px] text-fg-muted">Published read-only view · Updated {new Date(doc.updatedAt).toLocaleDateString()}</p>
						</div>
					</div>
					<Button size="sm" variant="secondary" onClick={() => window.print()}>
						<Printer className="size-3.5" />
						Print
					</Button>
				</div>
			</header>
			<div className="px-4 py-8">
				<article
					className={cn("mx-auto rounded border border-line shadow-sm print:border-0 print:shadow-none", maxWidth, paddingClass)}
					style={{ backgroundColor: pageColor, color: isDarkPage ? "#F8FAFC" : "#202124" }}
				>
					<div className="orb-doc-prose" dangerouslySetInnerHTML={{ __html: safeHtml }} />
				</article>
			</div>
			<style jsx global>{`
				.orb-doc-prose { font-family: Arial, sans-serif; font-size: 11pt; line-height: 1.5; }
				.orb-doc-prose h1 { font-size: 20pt; font-weight: 400; margin: 16px 0 8px; line-height: 1.25; }
				.orb-doc-prose h2 { font-size: 16pt; font-weight: 500; margin: 14px 0 6px; line-height: 1.3; }
				.orb-doc-prose h3 { font-size: 13pt; font-weight: 600; margin: 12px 0 4px; }
				.orb-doc-prose p { margin: 0 0 8px; }
				.orb-doc-prose ul { list-style: disc; padding-left: 24px; margin: 6px 0; }
				.orb-doc-prose ol { list-style: decimal; padding-left: 24px; margin: 6px 0; }
				.orb-doc-prose blockquote { border-left: 3px solid #1a73e8; padding-left: 12px; color: #5f6368; margin: 10px 0; }
				.orb-doc-prose table { border-collapse: collapse; width: 100%; margin: 12px 0; }
				.orb-doc-prose th, .orb-doc-prose td { border: 1px solid #dadce0; padding: 6px 10px; vertical-align: top; }
				.orb-doc-prose th { background: #f8f9fa; font-weight: 600; }
				.orb-doc-prose hr { border: 0; border-top: 1px solid #dadce0; margin: 16px 0; }
			`}</style>
		</div>
	);
}
