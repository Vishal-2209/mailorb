import type { NextConfig } from "next";
import { getGuestCallHeaders, getSecurityHeaders, GUEST_CALL_PREFIX } from "./src/lib/security/headers";

// This file ships in the Docker image next to headers.ts only, so it must not import anything else.

// "node" (self-hosted), "vercel", or undefined (Cloudflare, built by vinext). Vercel sets VERCEL on its builders.
const runtime = process.env.MAILSTORM_RUNTIME || (process.env.VERCEL ? "vercel" : undefined);
const isVercel = runtime === "vercel";

/**
 * On Vercel the browser PUTs large uploads straight to storage, which the content security policy must allow:
 * the configured S3 or Backblaze bucket, and the Vercel Blob API. Read at build time, like the variables
 * themselves, which need a redeploy to change.
 */
function uploadSources(env = process.env): string[] {
	const sources = ["https://vercel.com/api/blob/"];
	const region = env.S3_REGION || env.AWS_REGION || env.AWS_DEFAULT_REGION;
	if (env.S3_BUCKET && region) sources.push(`https://${env.S3_BUCKET.trim()}.s3.${region.trim()}.amazonaws.com`);
	const endpoint = env.B2_ENDPOINT?.trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "").toLowerCase();
	if (env.B2_BUCKET && endpoint) sources.push(`https://${env.B2_BUCKET.trim()}.${endpoint}`);
	const mt = env.MAILSTORM_MULTI_TENANT?.trim().toLowerCase();
	if (mt === "1" || mt === "true" || mt === "yes") {
		sources.push("https://*.supabase.co", "https://*.amazonaws.com", "https://*.backblazeb2.com", "https://*.r2.cloudflarestorage.com");
	}
	return sources;
}

const PUBLIC_SEO_PATHS =
	"robots\\.txt|sitemap\\.xml|manifest\\.webmanifest|favicon\\.ico|apple-touch-icon\\.png|og-image\\.png|og-image\\.webp|icon-48\\.png|icon-48\\.webp|icon-96\\.png|icon-96\\.webp|icon-192\\.png|icon-192\\.webp|icon-512\\.png|icon-512\\.webp|icon-maskable-512\\.png|mailorb-logo\\.png|mailorb-logo\\.webp";

const nextConfig: NextConfig = {
	distDir: runtime === "node" ? ".next-node" : undefined,
	turbopack: {
		root: import.meta.dirname,
		resolveAlias: runtime === "node"
			? { "cloudflare:workers": "./server/runtime/cloudflare-workers.ts" }
			: isVercel
				? { "cloudflare:workers": "./server/runtime/cloudflare-workers-vercel.ts" }
				: {},
	},
  allowedDevOrigins: ['mail.dev'],
	// Page payloads hold no mail (pages fetch their own data), so one already fetched is reused and a click does not
	// wait for the server again.
	experimental: { serverActions: { bodySizeLimit: "100mb" }, staleTimes: { dynamic: 300, static: 300 } },
	typescript: {
    // !! WARN !!
    // Dangerously allow production builds to successfully complete
    // even if your project has type errors.
    ignoreBuildErrors: true,
	  },
	// Native and server-only packages used by the self-hosted runtime; never bundle them.
	serverExternalPackages: ["better-sqlite3", "nodemailer", "smtp-server", "ws"],
	env: {
		// Read by browser code: no WebSocket on Vercel, and large uploads go straight to object storage.
		NEXT_PUBLIC_MAILSTORM_REALTIME: isVercel ? "poll" : "",
		NEXT_PUBLIC_MAILSTORM_UPLOADS: isVercel ? "storage" : "",
		...(isVercel ? { MAILSTORM_RUNTIME: "vercel" } : {}),
	},
	async headers() {
		const uploads = isVercel ? uploadSources() : [];
		return [
			{
				source: "/",
				headers: getSecurityHeaders(uploads, { indexable: true }),
			},
			{
				source: `/:asset(${PUBLIC_SEO_PATHS})`,
				headers: getSecurityHeaders(uploads, { indexable: true }),
			},
			{
				// Every path but the public pages/assets above and the guest pages of calls (/calls/<id>).
				source: `/:path((?!${GUEST_CALL_PREFIX.slice(1)}/|(?:${PUBLIC_SEO_PATHS})$).+)`,
				headers: getSecurityHeaders(uploads),
			},
			{ source: `${GUEST_CALL_PREFIX}/:id`, headers: getGuestCallHeaders() },
		];
	},
};

if (isVercel) {
	// DAV collection URLs end in a slash; a redirect would break PROPFIND clients.
	nextConfig.skipTrailingSlashRedirect = true;
	nextConfig.rewrites = async () => ({
		beforeFiles: [
			// An mta-sts.<domain> host serves the policy file and nothing else of the app (guardMtaStsHost elsewhere).
			{
				source: "/:path((?!\\.well-known/mta-sts\\.txt$).*)",
				has: [{ type: "host" as const, value: "mta-sts\\..*" }],
				destination: "/api/internal/not-found",
			},
			// CalDAV/CardDAV use PROPFIND and REPORT, which only a Pages Router API route receives.
			{ source: "/dav", destination: "/api/internal/dav?__dav=/dav" },
			{ source: "/dav/:path*", destination: "/api/internal/dav?__dav=/dav/:path*" },
			{ source: "/.well-known/:service(caldav|carddav)", destination: "/api/internal/dav?__dav=/.well-known/:service" },
		],
		afterFiles: [],
		fallback: [],
	});
}

// `*.dev.tsx` files are routes only outside production builds (the design system gallery). In production the
// extension is not registered, so `page.dev.tsx` is not a page and never enters the bundle.
export default function config(phase: string): NextConfig {
	if (phase !== "phase-development-server") return nextConfig;
	return { ...nextConfig, pageExtensions: ["dev.tsx", "tsx", "ts", "jsx", "js"] };
}
