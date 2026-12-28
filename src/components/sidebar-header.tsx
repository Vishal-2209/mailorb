"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu } from "@/components/icons";
import { useBranding } from "./branding-provider";
import { getOrbModuleByLabel, getOrbModuleForPath } from "./orb-module";
import { OrbWordmark } from "./orb-wordmark";
import { useSidebar } from "./sidebar-state";
import type { SidebarHeaderProps } from "./sidebar-state-types";
import { Tooltip } from "./ui/tooltip";
import { useLanguage } from "./language-provider";

export function SidebarHeader({ href, label }: SidebarHeaderProps) {
	const pathname = usePathname();
	const { t } = useLanguage();
	const branding = useBranding();
	const { minimal, toggle } = useSidebar();
	const isDefaultBranding = !branding.hasCustomIcon && branding.appName.trim().toLowerCase() === "mailorb";
	const routeModule = getOrbModuleForPath(pathname);
	const labelModule = getOrbModuleByLabel(label);
	const orbModule = labelModule ?? (label ? null : routeModule);
	const showOrbWordmark = isDefaultBranding && orbModule !== null;
	const toggleIcon = showOrbWordmark ? (
		<OrbWordmark app={orbModule.slug} iconOnly className="h-8 w-8" />
	) : (
		<img src={branding.iconUrl} height={32} width={32} alt="" />
	);
	const toggleButton = <button type="button" onClick={toggle} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-fg-secondary hover:bg-surface-strong" aria-label={minimal ? t("navigation.expandMenu") : t("navigation.collapseMenu")}>
		{minimal ? toggleIcon : <Menu size={20} />}
	</button>;
	const targetHref = orbModule && href === "/inbox" ? orbModule.href : href;
	return (
		<div className={`flex h-10 items-center ${minimal ? "" : "gap-2 px-1"}`}>
			{minimal ? <Tooltip label={t("navigation.expandMenu")} placement="right">{toggleButton}</Tooltip> : toggleButton}
			{!minimal && (
				<Link href={targetHref} className="flex min-w-0 items-center gap-3">
					{showOrbWordmark ? (
						<OrbWordmark app={orbModule.slug} className="h-7 text-fg" />
					) : (
						<>
							<img src={branding.iconUrl} height={32} width={32} alt="" />
							<span className="truncate text-lg font-semibold text-fg">{label ?? branding.appName}</span>
						</>
					)}
				</Link>
			)}
		</div>
	);
}
