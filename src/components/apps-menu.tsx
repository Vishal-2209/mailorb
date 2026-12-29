"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, HelpCircle, More01 } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { useDismissible } from "@/components/use-dismissible";
import { headerButtonClass } from "@/components/page-header-utils";
import { AppIcon, ToolbarButton } from "@/design-system";
import type { MenuApp } from "@/lib/apps/availability-utils";
import type { TranslationKey } from "@/lib/i18n/types";
import { builtApps } from "@/plugins/generated-apps";
import { useVisibleApps } from "@/plugins/use-visible-apps";
import type { AppsMenuProps } from "./mailbox-selector-types";

/** The apps of this build, shown until the installation says which of them this account can open. */
const FIRST_APPS: MenuApp[] = builtApps.map(({ id, href, labelKey, name, icon, menu, order }) => ({ id, href, labelKey: labelKey ?? name, icon, menu, order }));

export function AppsMenu({ user }: AppsMenuProps) {
	const { t } = useLanguage();
	const [open, setOpen] = useState(false);
	const ref = useRef<HTMLDivElement>(null);
	useDismissible(open, () => setOpen(false), ref);

	useEffect(() => {
		if (!open) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") setOpen(false);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [open]);

	const visible = useVisibleApps(user?.id);
	const items: MenuApp[] = visible ?? FIRST_APPS.filter((app) => { const account = builtApps.find((built) => built.id === app.id)?.account; return !account || user?.[account] !== false; });
	const menuApps = items.filter((app) => app.menu);

	const gridCard = (compact: boolean) => (
		<>
			<div className={compact ? "rounded-xl bg-surface-subtle p-2" : "rounded-2xl bg-surface-subtle p-3"}>
				<div className={compact ? "mb-1.5 flex items-center justify-between px-1" : "mb-2.5 flex items-center justify-between px-1"}>
					<span className="text-[11px] font-medium text-fg-muted">Orb Suite</span>
					<Link
						href="/launch"
						onClick={() => setOpen(false)}
						className="text-[11px] font-medium text-accent hover:underline"
					>
						All
					</Link>
				</div>
				<div className={compact ? "grid grid-cols-3 gap-0.5" : "grid grid-cols-3 gap-x-1.5 gap-y-2.5"}>
					{menuApps.map(({ href, labelKey, icon }) => {
						const label = t(labelKey as TranslationKey);
						return (
							<Link
								key={href}
								href={href}
								onClick={() => setOpen(false)}
								className={
									compact
										? "flex min-w-0 flex-col items-center gap-1 rounded-lg px-1 py-1.5 text-center transition hover:bg-surface-hover active:scale-95"
										: "flex min-w-0 flex-col items-center gap-1.5 rounded-xl px-1 py-2 text-center transition hover:bg-surface-hover active:scale-95"
								}
							>
								<AppIcon src={icon} className={compact ? "size-7 md:size-7" : "size-10"} />
								<span className="w-full truncate text-[11px] font-medium text-fg-body">{label}</span>
							</Link>
						);
					})}
				</div>
			</div>
			<a
				href="https://mail.va7.dev/support"
				target="_blank"
				rel="noopener noreferrer"
				onClick={() => setOpen(false)}
				className={compact ? "mt-1.5 flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-fg-body hover:bg-surface-muted" : "mt-2 flex items-center gap-3 rounded-xl px-3 py-2 text-xs font-medium text-fg-body hover:bg-surface-muted"}
			>
				<HelpCircle size={15} className="text-fg-secondary" />
				{t("account.support")}
				<ArrowRight size={13} aria-hidden="true" className="ml-auto text-fg-muted rtl:rotate-180" />
			</a>
		</>
	);

	return (
		<div ref={ref} className="relative">
			<ToolbarButton label={t("account.openApps")} icon={<More01 strokeWidth={5} size={20} />} className={headerButtonClass} onClick={() => setOpen((value) => !value)} aria-expanded={open} />
			{open && (
				<>
					{/* Desktop Compact Popover */}
					<div className="absolute right-0 top-12 z-90 hidden w-[252px] rounded-2xl border border-line bg-surface p-2 shadow-xl sm:block">
						{gridCard(true)}
					</div>

					{/* Mobile Bottom Sheet */}
					<div
						className="fixed inset-0 z-80 bg-black/45 backdrop-blur-[1px] sm:hidden"
						onClick={() => setOpen(false)}
						aria-hidden="true"
					/>
					<div
						role="dialog"
						aria-label={t("account.openApps")}
						className="fixed inset-x-0 bottom-0 z-90 max-h-[82dvh] overflow-y-auto rounded-t-3xl border-t border-line bg-surface px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl sm:hidden"
					>
						<div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line-strong" />
						{gridCard(false)}
					</div>
				</>
			)}
		</div>
	);
}
