import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Providers } from "@/components/providers";
import { LanguageProvider } from "@/components/language-provider";
import { DEFAULT_LOCALE, getDirection } from "@/lib/i18n/utils";
import { getRequestLocale, loadServerMessages } from "@/lib/i18n/server";
import { sidebarBootstrapScript } from "@/components/sidebar-state-utils";
import { themeBootstrapScript } from "@/components/theme-utils";
import { getHomeBranding } from "./home-server-utils";
import "./globals.css";

const geistSans = Geist({
	variable: "--font-geist-sans",
	subsets: ["latin"],
});

const geistMono = Geist_Mono({
	variable: "--font-geist-mono",
	subsets: ["latin"],
});

// Colours are the --background tokens in globals.css (light #f6f8fc, dark #202124).
// viewportFit "cover" lets the shell reach the notch and home indicator; the env(safe-area-inset-*) padding keeps content clear of them.
export const viewport: Viewport = {
	themeColor: [
		{ media: "(prefers-color-scheme: light)", color: "#f6f8fc" },
		{ media: "(prefers-color-scheme: dark)", color: "#202124" },
	],
	viewportFit: "cover",
};

export async function generateMetadata(): Promise<Metadata> {
	const { appName } = await getHomeBranding();
	const displayName = appName === "Mailorb" ? "Mailorb: Orb Suite" : appName;
	const description =
		"Open-source, self-hosted alternative to Google Workspace: custom domain Mailorb webmail, Docorb (.docx), Sheetorb (.xlsx), Slideorb (.pptx), Formorb, Calorb CalDAV, Driveorb storage, Bookorb, Contactorb, Callorb & Android app.";
	return {
		metadataBase: new URL("https://mail.va7.dev"),
		applicationName: displayName,
		title: {
			default: `${appName}: Open-Source Self-Hosted Google Workspace Alternative`,
			template: `%s · ${appName}`,
		},
		description,
		keywords: [
			"open source google workspace alternative",
			"self hosted google workspace alternative",
			"free custom domain email",
			"open source gmail alternative",
			"Mailorb",
			"Orb Suite",
			"Docorb",
			"Sheetorb",
			"Slideorb",
			"Formorb",
			"Calorb",
			"Bookorb",
			"Driveorb",
			"Contactorb",
			"Callorb",
		],
		icons: {
			icon: [
				{ url: "/api/branding/icon", type: "image/png" },
				{ url: "/favicon.ico", sizes: "any" },
				{ url: "/icon-48.png", sizes: "48x48", type: "image/png" },
				{ url: "/icon-96.png", sizes: "96x96", type: "image/png" },
				{ url: "/icon-192.png", sizes: "192x192", type: "image/png" },
			],
			shortcut: "/favicon.ico",
			apple: "/apple-touch-icon.png",
		},
		manifest: "/manifest.webmanifest",
		openGraph: {
			title: `${appName}: Open-Source Self-Hosted Google Workspace Alternative`,
			description,
			type: "website",
			siteName: "Orb Suite · Mailorb",
			images: [{ url: "/og-image.png", width: 1200, height: 630, alt: `${appName}: Open-Source Google Workspace Alternative` }],
		},
		twitter: {
			card: "summary_large_image",
			title: `${appName}: Open-Source Self-Hosted Workspace`,
			description,
			images: ["/og-image.png"],
		},
		appleWebApp: {
			capable: true,
			title: appName,
			statusBarStyle: "default",
		},
		robots: {
			index: false,
			follow: false,
			noarchive: true,
			nosnippet: true,
			noimageindex: true,
			googleBot: {
				index: false,
				follow: false,
				noarchive: true,
				nosnippet: true,
				noimageindex: true,
			},
		},
	};
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
	const locale = await getRequestLocale();
	const messages = locale === DEFAULT_LOCALE ? undefined : await loadServerMessages(locale);
	const branding = await getHomeBranding();
	return (
		<html lang={locale} dir={getDirection(locale)} data-remote-image-proxy="enabled" suppressHydrationWarning>
			<head>
				<script dangerouslySetInnerHTML={{ __html: sidebarBootstrapScript }} />
				<script dangerouslySetInnerHTML={{ __html: themeBootstrapScript }} />
				<link rel="icon" href="/api/branding/icon"></link>
			</head>
			<body className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
				<LanguageProvider initialLocale={locale} initialMessages={messages}><Providers initialBranding={branding}>{children}</Providers></LanguageProvider>
			</body>
		</html>
	);
}
