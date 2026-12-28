"use client";

import { useState } from "react";
import { useBranding } from "@mailorb/plugin-sdk/host/components/branding-provider";
import { OrbWordmark } from "@mailorb/plugin-sdk/host/components/orb-wordmark";

const FALLBACK_ICON = "/icon-96.png";

/** The installation's icon and name, for the top left of the call screens. Shows Callorb branding by default. */
export function Brand() {
	const branding = useBranding();
	const [failedUrl, setFailedUrl] = useState<string | null>(null);
	const isDefaultOrb = !branding.hasCustomIcon && branding.appName.trim().toLowerCase() === "mailorb";
	if (isDefaultOrb) {
		return (
			<div className="flex min-w-0 items-center">
				<OrbWordmark app="callorb" className="h-7 text-fg" alt="Callorb" />
			</div>
		);
	}
	const src = failedUrl === branding.iconUrl ? FALLBACK_ICON : branding.iconUrl;
	return (
		<div className="flex min-w-0 items-center gap-2">
			<img src={src} alt="" className="size-7 shrink-0 object-contain" onError={() => setFailedUrl(branding.iconUrl)} />
			<span className="truncate text-base font-semibold text-fg">{branding.appName}</span>
		</div>
	);
}
