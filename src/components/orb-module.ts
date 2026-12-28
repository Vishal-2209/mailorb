export type OrbModuleSlug =
	| "mailorb"
	| "calorb"
	| "bookorb"
	| "driveorb"
	| "contactorb"
	| "callorb"
	| "orb-suite";

export type OrbModuleInfo = {
	slug: OrbModuleSlug;
	label: string;
	iconPath: string;
	href: string;
};

const MODULES: Record<OrbModuleSlug, OrbModuleInfo> = {
	mailorb: { slug: "mailorb", label: "Mailorb", iconPath: "/brand/mailorb-icon.webp", href: "/inbox" },
	calorb: { slug: "calorb", label: "Calorb", iconPath: "/brand/calorb-icon.webp", href: "/calendar" },
	bookorb: { slug: "bookorb", label: "Bookorb", iconPath: "/brand/bookorb-icon.webp", href: "/booking" },
	driveorb: { slug: "driveorb", label: "Driveorb", iconPath: "/brand/driveorb-icon.webp", href: "/drive" },
	contactorb: { slug: "contactorb", label: "Contactorb", iconPath: "/brand/contactorb-icon.webp", href: "/contacts" },
	callorb: { slug: "callorb", label: "Callorb", iconPath: "/brand/callorb-icon.webp", href: "/calls" },
	"orb-suite": { slug: "orb-suite", label: "Orb Suite", iconPath: "/brand/orb-suite-icon.webp", href: "/launch" },
};

const ROUTE_RULES: Array<[string, OrbModuleSlug]> = [
	["/calendar", "calorb"],
	["/booking", "bookorb"],
	["/book", "bookorb"],
	["/c", "bookorb"],
	["/drive", "driveorb"],
	["/d", "driveorb"],
	["/contacts", "contactorb"],
	["/calls", "callorb"],
	["/launch", "orb-suite"],
];

function matchesPrefix(pathname: string, prefix: string): boolean {
	return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function getOrbModuleForPath(pathname: string | null | undefined): OrbModuleInfo {
	if (!pathname) return MODULES.mailorb;
	for (const [prefix, slug] of ROUTE_RULES) {
		if (matchesPrefix(pathname, prefix)) return MODULES[slug];
	}
	return MODULES.mailorb;
}

export function getOrbModuleByLabel(label: string | null | undefined): OrbModuleInfo | null {
	if (!label) return null;
	const normalized = label.trim().toLowerCase().replace(/\s+/g, "-");
	if (normalized in MODULES) return MODULES[normalized as OrbModuleSlug];
	if (normalized === "orb" || normalized === "orb-suite") return MODULES["orb-suite"];
	return null;
}
