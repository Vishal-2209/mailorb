import { cn } from "@/lib/utils";
import type { OrbModuleSlug } from "./orb-module";

export type OrbAppSlug = OrbModuleSlug;

type WordmarkProps = {
	app?: OrbAppSlug;
	iconOnly?: boolean;
	className?: string;
	alt?: string;
};

/**
 * Crisp transparent Orb ecosystem wordmark (icon + geometric two-tone text).
 * Dark prefix ink tracks `currentColor` (`text-fg`) so light and dark themes adapt automatically.
 */
export function OrbWordmark({ app = "mailorb", iconOnly = false, className, alt }: WordmarkProps) {
	if (iconOnly) {
		if (app === "orb-suite") {
			return (
				<svg
					xmlns="http://www.w3.org/2000/svg"
					viewBox="0 0 120 120"
					className={cn("size-8 shrink-0 text-fg", className)}
					role={alt ? "img" : undefined}
					aria-label={alt}
					aria-hidden={alt ? undefined : true}
				>
					<path d="M71.39 17.50 A44 44 0 0 1 96.90 36.04" fill="none" stroke="#1769E0" strokeWidth="18" strokeLinecap="round" />
					<path d="M103.94 57.70 A44 44 0 0 1 94.19 87.69" fill="none" stroke="#E5484D" strokeWidth="18" strokeLinecap="round" />
					<path d="M75.77 101.08 A44 44 0 0 1 44.23 101.08" fill="none" stroke="#7047EB" strokeWidth="18" strokeLinecap="round" />
					<path d="M25.81 87.69 A44 44 0 0 1 16.06 57.70" fill="none" stroke="#0E9384" strokeWidth="18" strokeLinecap="round" />
					<path d="M23.10 36.04 A44 44 0 0 1 48.61 17.50" fill="none" stroke="#D97706" strokeWidth="18" strokeLinecap="round" />
					<circle cx="60" cy="60" r="19" fill="currentColor" />
				</svg>
			);
		}
		return (
			<img
				src={`/brand/${app}-icon.webp`}
				alt={alt ?? ""}
				className={cn("size-8 shrink-0 object-contain", className)}
			/>
		);
	}

	if (app === "orb-suite") {
		return (
			<svg
				xmlns="http://www.w3.org/2000/svg"
				viewBox="0 0 262 120"
				className={cn("h-8 w-auto max-w-none shrink-0 text-fg", className)}
				role={alt ? "img" : undefined}
				aria-label={alt}
				aria-hidden={alt ? undefined : true}
			>
				<path d="M71.39 17.50 A44 44 0 0 1 96.90 36.04" fill="none" stroke="#1769E0" strokeWidth="18" strokeLinecap="round" />
				<path d="M103.94 57.70 A44 44 0 0 1 94.19 87.69" fill="none" stroke="#E5484D" strokeWidth="18" strokeLinecap="round" />
				<path d="M75.77 101.08 A44 44 0 0 1 44.23 101.08" fill="none" stroke="#7047EB" strokeWidth="18" strokeLinecap="round" />
				<path d="M25.81 87.69 A44 44 0 0 1 16.06 57.70" fill="none" stroke="#0E9384" strokeWidth="18" strokeLinecap="round" />
				<path d="M23.10 36.04 A44 44 0 0 1 48.61 17.50" fill="none" stroke="#D97706" strokeWidth="18" strokeLinecap="round" />
				<circle cx="60" cy="60" r="19" fill="currentColor" />
				<path fill="currentColor" transform="translate(140.00 82) scale(0.03320 -0.03320)" d="M628 -22C964 -22 1175 210 1175 554C1175 900 964 1132 628 1132C291 1132 81 900 81 554C81 210 291 -22 628 -22ZM628 214C468 214 387 360 387 555C387 753 468 896 628 896C788 896 870 752 870 555C870 360 788 214 628 214Z" />
				<path fill="currentColor" transform="translate(181.70 82) scale(0.03320 -0.03320)" d="M128 0H428V636C428 775 529 870 667 870C711 870 770 863 797 855V1123C770 1129 731 1133 700 1133C574 1133 471 1061 430 923H418V1118H128Z" />
				<path fill="currentColor" transform="translate(209.39 82) scale(0.03320 -0.03320)" d="M754 -19C1012 -19 1209 185 1209 557C1209 939 1004 1132 756 1132C566 1132 478 1019 437 930H428V1490H128V0H423V179H437C479 89 571 -19 754 -19ZM662 222C509 222 421 356 421 558C421 761 508 892 662 892C819 892 902 754 902 558C902 361 818 222 662 222Z" />
			</svg>
		);
	}

	if (app === "mailorb") {
		return (
			<svg
				xmlns="http://www.w3.org/2000/svg"
				viewBox="0 6 363 108"
				className={cn("h-8 w-auto max-w-none shrink-0 text-fg", className)}
				role={alt ? "img" : undefined}
				aria-label={alt}
				aria-hidden={alt ? undefined : true}
			>
				<rect x="10" y="21" width="100" height="78" rx="18" fill="#1769E0" />
				<path d="M14 31 L52 61 Q60 67 68 61 L106 31 Q102 21 92 21 H28 Q18 21 14 31Z" fill="#5AA2FF" />
				<circle cx="60" cy="62" r="13" fill="#fff" />
				<circle cx="60" cy="62" r="6.5" fill="#1769E0" />
				<path fill="currentColor" transform="translate(140.00 80) scale(0.02832 -0.02832)" d="M128 0H428V676C428 810 509 884 615 884C717 884 789 814 789 705V0H1079V688C1079 805 1149 884 1263 884C1364 884 1440 823 1440 697V0H1741V754C1741 997 1589 1135 1384 1135C1230 1135 1088 1056 1025 884C973 1054 880 1135 737 1135C603 1135 478 1064 418 901L406 1118H128Z" />
				<path fill="currentColor" transform="translate(192.93 80) scale(0.02832 -0.02832)" d="M440 -22C605 -22 713 51 767 155H777V0H1061V753C1061 1024 827 1132 587 1132C337 1132 157 1021 100 827L375 781C399 853 470 910 586 910C698 910 761 856 761 761V756C761 683 682 675 490 656C270 635 68 563 68 313C68 92 227 -22 440 -22ZM525 189C426 189 356 234 356 321C356 411 430 454 541 470C607 479 726 495 763 521V400C763 282 665 189 525 189Z" />
				<path fill="currentColor" transform="translate(226.60 80) scale(0.02832 -0.02832)" d="M128 0H428V1118H128ZM278 1264C368 1264 443 1332 443 1418C443 1503 368 1572 278 1572C187 1572 113 1503 113 1418C113 1332 187 1264 278 1264Z" />
				<path fill="currentColor" transform="translate(242.32 80) scale(0.02832 -0.02832)" d="M428 1490H128V0H428Z" />
				<path fill="#1769E0" transform="translate(258.04 80) scale(0.02832 -0.02832)" d="M628 -22C964 -22 1175 210 1175 554C1175 900 964 1132 628 1132C291 1132 81 900 81 554C81 210 291 -22 628 -22ZM628 214C468 214 387 360 387 555C387 753 468 896 628 896C788 896 870 752 870 555C870 360 788 214 628 214Z" />
				<path fill="#1769E0" transform="translate(293.61 80) scale(0.02832 -0.02832)" d="M128 0H428V636C428 775 529 870 667 870C711 870 770 863 797 855V1123C770 1129 731 1133 700 1133C574 1133 471 1061 430 923H418V1118H128Z" />
				<path fill="#1769E0" transform="translate(317.23 80) scale(0.02832 -0.02832)" d="M754 -19C1012 -19 1209 185 1209 557C1209 939 1004 1132 756 1132C566 1132 478 1019 437 930H428V1490H128V0H423V179H437C479 89 571 -19 754 -19ZM662 222C509 222 421 356 421 558C421 761 508 892 662 892C819 892 902 754 902 558C902 361 818 222 662 222Z" />
			</svg>
		);
	}

	return (
		<>
			<img
				src={`/brand/${app}-wordmark-light.webp`}
				alt={alt ?? app}
				className={cn("h-8 w-auto max-w-none shrink-0 object-contain dark:hidden", className)}
			/>
			<img
				src={`/brand/${app}-wordmark-dark.webp`}
				alt={alt ?? app}
				className={cn("hidden h-8 w-auto max-w-none shrink-0 object-contain dark:block", className)}
			/>
		</>
	);
}
