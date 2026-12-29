"use client";

import Link from "next/link";
import { Suspense, useEffect, useState, type ReactNode } from "react";
import { useBranding } from "@mailorb/plugin-sdk/host/components/branding-provider";
import { useLanguage } from "@mailorb/plugin-sdk/host/components/language-provider";
import { OrbWordmark } from "@mailorb/plugin-sdk/host/components/orb-wordmark";
import { MailboxProvider } from "@mailorb/plugin-sdk/host/components/mailbox-provider";
import { MailboxSelector } from "@mailorb/plugin-sdk/host/components/mailbox-selector";
import { SettingsModal } from "@mailorb/plugin-sdk/host/components/settings/settings-modal";
import { SkipToContent } from "@mailorb/plugin-sdk/host/components/skip-to-content";
import { Button } from "@mailorb/plugin-sdk/host/design-system";
import { AppPageGate } from "@mailorb/plugin-sdk/host/plugins/app-page-gate";

/** The installation's icon and name. The icon falls back to the default one if it cannot load. */
function Brand() {
	const branding = useBranding();
	const [failedUrl, setFailedUrl] = useState<string | null>(null);
	const isDefaultOrb = !branding.hasCustomIcon && branding.appName.trim().toLowerCase() === "mailorb";
	const src = failedUrl === branding.iconUrl ? "/icon-96.png" : branding.iconUrl;
	const { t } = useLanguage();
	return (
		<div className="flex min-w-0 items-center gap-2">
			{isDefaultOrb ? (
				<OrbWordmark app="callorb" alt={t("videoCalls.page.title")} className="h-8 text-fg" />
			) : (
				<>
					<img src={src} alt="" className="size-8 shrink-0 object-contain" onError={() => setFailedUrl(branding.iconUrl)} />
					<span className="truncate text-base font-semibold text-fg max-sm:hidden">{branding.appName}</span>
					<span aria-hidden="true" className="mx-2 h-3.5 w-px shrink-0 bg-line max-sm:hidden" />
					<h1 className="shrink-0 text-base text-fg">{t("videoCalls.page.title")}</h1>
				</>
			)}
		</div>
	);
}

/**
 * The frame of the Calls page: open to both signed-in users and guests.
 * Signed-in visitors see their mailbox selector and settings; guests see a compact Sign-in option.
 */
export default function VideoCallsLayout({ children }: { children: ReactNode }) {
	const [signedIn, setSignedIn] = useState<boolean | null>(null);

	useEffect(() => {
		let cancelled = false;
		void fetch("/api/auth/me", { cache: "no-store" })
			.then((res) => {
				if (!cancelled) setSignedIn(res.ok);
			})
			.catch(() => {
				if (!cancelled) setSignedIn(false);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const shell = (
		<div className="safe-area flex h-dvh flex-col overflow-hidden bg-canvas">
			<SkipToContent />
			<header className="flex h-16 w-full shrink-0 items-center justify-between gap-1 px-4 text-sm">
				<Brand />
				<div className="flex shrink-0 items-center gap-2">
					{/* The Calls page puts its start button here once entered. */}
					<div id="calls-header-slot" className="mr-1 empty:hidden" />
					{signedIn ? (
						<>
							<Suspense fallback={null}><SettingsModal /></Suspense>
							<MailboxSelector />
						</>
					) : signedIn === false ? (
						<Button asChild variant="outline" size="sm">
							<Link href="/login">Sign in</Link>
						</Button>
					) : null}
				</div>
			</header>
			<main id="main-content" tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 focus:outline-none">
				<AppPageGate app="app-calls">{children}</AppPageGate>
			</main>
		</div>
	);

	return signedIn ? <MailboxProvider>{shell}</MailboxProvider> : shell;
}
