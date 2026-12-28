"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useBranding } from "@/components/branding-provider";
import { useLanguage } from "@/components/language-provider";
import { getOrbModuleForPath } from "./orb-module";
import { getRouteTitleKey } from "./route-title-utils";

function setDocumentFavicon(href: string) {
	const links = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="shortcut icon"]'));
	if (links.length === 0) {
		const link = document.createElement("link");
		link.rel = "icon";
		link.href = href;
		document.head.appendChild(link);
		return;
	}
	for (const link of links) {
		if (link.getAttribute("href") !== href) {
			link.href = href;
		}
	}
}

export function RouteTitle() {
	const pathname = usePathname();
	const { t } = useLanguage();
	const { appName, hasCustomIcon, iconUrl } = useBranding();
	const isDefaultOrb = !hasCustomIcon && appName.trim().toLowerCase() === "mailorb";
	const orbModule = getOrbModuleForPath(pathname);
	const effectiveAppName = isDefaultOrb && orbModule.slug !== "mailorb" ? orbModule.label : appName;
	const key = getRouteTitleKey(pathname);
	const title = key
		? `${t(key)} - ${effectiveAppName}`
		: isDefaultOrb && (orbModule.slug === "callorb" || orbModule.slug === "orb-suite")
			? orbModule.label
			: null;

	useEffect(() => {
		if (title) document.title = title;
	}, [title]);

	useEffect(() => {
		setDocumentFavicon(hasCustomIcon ? iconUrl : orbModule.iconPath);
	}, [hasCustomIcon, iconUrl, orbModule.iconPath]);

	return null;
}
