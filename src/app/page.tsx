import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { heroMessages, sidebarItems } from "./utils";
import { Inbox, Mail, Search, ShieldCheck } from "@/components/icons";
import { getServerTranslator } from "@/lib/i18n/server";
import { getCurrentUser } from "@/lib/auth/cookies";
import { SESSION_COOKIE } from "@/lib/auth/session";
import { getEnv } from "@/lib/cloudflare";
import { getLandingPath } from "@/lib/apps/landing";
import { TENANT_COOKIE, isMultiTenantEnabled } from "@/lib/tenancy/config";
import { DEFAULT_BRANDING } from "@/components/branding-provider-utils";
import { LanguageSelector } from "@/components/language-selector";
import { getHomeBranding } from "./home-server-utils";
import { HomeAuthProvider } from "./home-auth";
import { HomeHeaderActions } from "./home-header-actions";
import { HomeHeroActions } from "./home-hero-actions";
import { OrbWordmark } from "@/components/orb-wordmark";

export const dynamic = "force-dynamic";

async function hasWorkspaceOrSessionCookie(): Promise<boolean> {
  if (!isMultiTenantEnabled(getEnv())) return true;
  const jar = await cookies();
  return Boolean(jar.get(SESSION_COOKIE)?.value || jar.get(TENANT_COOKIE)?.value);
}

export async function generateMetadata(): Promise<Metadata> {
  const branding = (await hasWorkspaceOrSessionCookie()) ? await getHomeBranding() : DEFAULT_BRANDING;
  const title = `${branding.appName}: Open-Source Self-Hosted Google Workspace Alternative`;
  const description =
    "Open-source, self-hosted alternative to Google Workspace: run Mailorb email, Docorb (.docx), Sheetorb (.xlsx), Slideorb (.pptx), Formorb, Calorb calendar, Bookorb booking, Driveorb files, Contactorb, and Callorb on your own domain and database.";
  return {
    title,
    description,
    keywords: [
      "domain mails free",
      "free domain mails",
      "free custom domain email",
      "free business email",
      "free domain email hosting",
      "Mailorb",
      "Orb Suite",
      "Calorb",
      "Bookorb",
      "Driveorb",
      "Contactorb",
      "Callorb",
      "self-hosted email",
      "BYO database email",
      "Supabase email",
      "custom domain webmail",
      "JMAP webmail",
      "Passkey email",
    ],
    alternates: { canonical: "https://mail.va7.dev/" },
    robots: {
      index: true,
      follow: true,
      googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 },
    },
    openGraph: {
      title,
      description,
      url: "https://mail.va7.dev/",
      type: "website",
      siteName: "Orb Suite · Mailorb",
      images: [{ url: "/og-image.png", width: 1200, height: 630, alt: `${branding.appName} & Orb Suite` }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: ["/og-image.png"],
    },
    icons: {
      icon: branding.hasCustomIcon
        ? "/api/branding/icon"
        : [
            { url: "/favicon.ico", sizes: "any" },
            { url: "/icon-48.png", sizes: "48x48", type: "image/png" },
            { url: "/icon-96.png", sizes: "96x96", type: "image/png" },
            { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
          ],
      apple: "/apple-touch-icon.png",
    },
  };
}

export default async function HomePage() {
  const shouldLookupWorkspace = await hasWorkspaceOrSessionCookie();
  const [branding, t, sessionUser] = await Promise.all([
    shouldLookupWorkspace ? getHomeBranding() : Promise.resolve(DEFAULT_BRANDING),
    getServerTranslator(),
    // Skip DB/session lookups on public landing hits with no workspace or session cookie.
    shouldLookupWorkspace ? getCurrentUser(getEnv()).catch(() => null) : Promise.resolve(null),
  ]);
  // Signed-in users skip the landing page; the inbox restores their last-used mailbox.
  if (sessionUser && !sessionUser.disabled) redirect(await getLandingPath(getEnv(), sessionUser));

  // Render the signed-in account from the server response so the header does not
  // wait for hydration and an /api/auth/me round trip before showing it.
  const initialUser = sessionUser
    ? {
        id: sessionUser.id,
        email: sessionUser.email,
        name: sessionUser.name,
        role: sessionUser.role,
        hasAvatar: !!sessionUser.avatarKey,
        calendarEnabled: sessionUser.calendarEnabled,
        driveEnabled: sessionUser.driveEnabled,
      }
    : null;

  return (
    <HomeAuthProvider initialUser={initialUser}>
    <div className="safe-area min-h-dvh bg-[#f6f8fc] text-neutral-900">
      <header className="mx-auto flex h-16 w-full max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
        <Link
          href="/"
          className="flex items-center gap-3"
          aria-label={t("home.homeLabel", { app: branding.appName })}
        >
          {!branding.hasCustomIcon && branding.appName.trim().toLowerCase() === "mailorb" ? (
            <OrbWordmark app="mailorb" className="h-8 text-fg" />
          ) : (
            <>
              <img src={branding.hasCustomIcon ? "/api/branding/icon" : "/icon-96.png"} height={32} width={32} alt="" />
              <span className="hidden text-base font-semibold tracking-tight sm:inline">
                {branding.appName}
              </span>
            </>
          )}
        </Link>

        {/* <nav className="hidden items-center gap-6 text-sm font-medium text-neutral-600 md:flex">
					{landingNavItems.map((item) => (
						<a key={item.href} href={item.href} className="transition-colors hover:text-neutral-950">
							{item.label}
						</a>
					))}
				</nav> */}

        <div className="flex items-center gap-2">
          <div className="hidden sm:block">
            <LanguageSelector variant="text" />
          </div>
          <HomeHeaderActions />
        </div>
      </header>

      <main>
        <section className="mx-auto grid max-w-7xl grid-cols-1 gap-10 px-4 pb-12 pt-8 sm:px-6 md:pt-16 lg:grid-cols-[0.86fr_1.14fr] lg:px-8">
          <div className="flex max-w-2xl flex-col justify-center">
            <div className="mb-6 flex w-fit items-center gap-2 text-sm font-medium text-blue-800">
              <ShieldCheck className="h-4 w-4" />
              {t("home.badge")}
            </div>
            <h1 className="max-w-[12ch] text-5xl font-semibold leading-[0.96] tracking-tight text-neutral-950 sm:text-6xl lg:text-7xl">
              {t("home.headline")}
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-8 text-neutral-600">
              {t("home.subheadline")}
            </p>
            <HomeHeroActions />
          </div>

          <div className="relative min-h-[520px] overflow-hidden rounded-[2rem] border border-neutral-100 shadow-[0_24px_70px_-45px_rgba(30,64,175,0.55)]">
            <div className="grid h-full min-h-[520px] grid-cols-[176px_1fr] bg-white">
              <aside className="hidden flex-col gap-2 bg-[#f6f8fc] px-3 py-5 sm:flex">
                <div className="mb-4 flex items-center gap-3 px-3 text-neutral-700">
                  <Inbox className="h-5 w-5" />
                  <span className="font-semibold">{t("home.mockMail")}</span>
                </div>
                <div className="mb-3 flex h-12 w-fit items-center gap-2 rounded-2xl bg-blue-100 px-5 text-sm font-semibold text-blue-950 shadow-sm">
                  <Mail className="h-4 w-4" />
                  {t("navigation.compose")}
                </div>
                {sidebarItems.map((item) => {
                  const Icon = item.icon;
                  return (
                  <div
                    key={item.labelKey}
                    className={`flex h-8 items-center justify-between rounded-r-full px-3 text-sm font-medium ${
                      item.active
                        ? "bg-blue-100 text-blue-950"
                        : "text-neutral-600"
                    }`}
                  >
                      <span className="flex items-center gap-3">
                        <Icon className="h-4 w-4" />
                        {t(item.labelKey)}
                      </span>
                      {item.count && (
                        <span className="text-xs text-blue-800">
                          {item.count}
                        </span>
                      )}
                    </div>
                  );
                })}
              </aside>

              <div className="col-span-2 flex min-w-0 flex-col sm:col-span-1">
                <div className="flex h-16 items-center gap-3 bg-[#f6f8fc] px-4">
                  <div className="flex h-12 flex-1 items-center gap-3 rounded-full bg-[#eaf1fb] px-4 text-neutral-600">
                    <Search className="h-5 w-5" />
                    <span className="text-[15px]">{t("search.mail")}</span>
                  </div>
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-600 text-white">
                    <Mail className="h-4 w-4" />
                  </div>
                </div>

                <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-tl-3xl bg-white">
                  <div className="flex h-14 items-center justify-between border-b border-neutral-200 px-6">
                    <div className="flex items-center gap-3">
                      <h2 className="text-xl font-medium text-neutral-800">
                        {t("home.mockPriority")}
                      </h2>
                      <span className="rounded-full bg-neutral-100 px-2.5 py-1 text-xs font-medium text-neutral-600">
                        18
                      </span>
                    </div>
                    <span className="hidden text-sm font-medium text-neutral-500 md:inline">
                      {t("home.mockUpdated")}
                    </span>
                  </div>
                  <div className="divide-y divide-neutral-100">
                    {heroMessages.map((message) => (
                      <div
                        key={message.sender}
                        className="grid min-h-14 grid-cols-[28px_minmax(112px,180px)_1fr_auto] items-center gap-3 px-5 text-sm hover:bg-[#f2f6fc]"
                      >
                        <message.icon className="h-4 w-4 text-neutral-300" />
                        <span className="truncate font-semibold text-neutral-900">
                          {message.sender}
                        </span>
                        <span className="truncate text-neutral-600">
                          <span className="font-medium text-neutral-900">
                            {t(message.subjectKey)}
                          </span>
                          <span className="hidden text-neutral-500 md:inline">
                            {" "}
                            - {t(message.previewKey)}
                          </span>
                        </span>
                        <span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700">
                          {t(message.badgeKey)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* <section id="workflow" className="mx-auto grid max-w-7xl grid-cols-1 gap-6 px-4 pb-16 sm:px-6 lg:grid-cols-[1.1fr_0.9fr] lg:px-8">
					<div id="api" className="rounded-[1.75rem] bg-white p-6 shadow-sm shadow-neutral-200/50">
						<div className="mb-6 flex items-center justify-between gap-4">
							<div>
								<p className="text-sm font-semibold text-blue-700">Operational view</p>
								<h2 className="mt-1 text-2xl font-semibold tracking-tight">From DNS to delivery in one place.</h2>
							</div>
							<Clock3 className="hidden h-6 w-6 text-neutral-400 sm:block" />
						</div>
						<div className="grid gap-4 sm:grid-cols-3">
							{inboxStats.map((stat) => (
								<div key={stat.label} className="border-t border-neutral-200 pt-4">
									<p className="no-font-mono text-2xl font-semibold text-neutral-950">{stat.value}</p>
									<p className="mt-1 text-sm text-neutral-500">{stat.label}</p>
								</div>
							))}
						</div>
					</div>

					<div id="domains" className="rounded-[1.75rem] bg-white p-6 shadow-sm shadow-neutral-200/50">
						<p className="text-sm font-semibold text-blue-700">Delivery signals</p>
						<div className="mt-5 space-y-4">
							{deliverySignals.map((signal) => (
								<div key={signal} className="flex items-center gap-3 text-sm font-medium text-neutral-700">
									<CheckCircle2 className="h-5 w-5 text-blue-600" />
									<span>{signal}</span>
								</div>
							))}
						</div>
					</div>
				</section> */}
        <footer className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 border-t border-line-subtle px-4 py-6 text-xs text-fg-muted sm:px-6 lg:px-8">
          <span>{branding.appName} · VA7</span>
          <div className="flex flex-wrap items-center gap-5">
            <a href="https://orb.va7.dev" className="hover:text-fg">Orb Suite</a>
            <a href="https://orb.va7.dev/privacy" className="hover:text-fg">Privacy</a>
            <a href="https://orb.va7.dev/account-deletion" className="hover:text-fg">Account Deletion</a>
            <a href="https://orb.va7.dev/terms" className="hover:text-fg">Terms</a>
            <a href="https://orb.va7.dev/security" className="hover:text-fg">Security</a>
            <a href="https://orb.va7.dev/support" className="hover:text-fg">Support</a>
          </div>
        </footer>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "SoftwareApplication",
              name: `${branding.appName}: Orb Suite`,
              alternateName: ["Mailorb", "Orb Suite", "Orb Mail"],
              applicationCategory: "BusinessApplication",
              operatingSystem: "Web, Android",
              url: "https://mail.va7.dev/",
              isAccessibleForFree: true,
              description:
                "Free custom domain email and full Orb Suite productivity workspace: Mailorb, Calorb, Bookorb, Driveorb, Contactorb, Callorb, and native Android app.",
              featureList: [
                "Free custom domain email and unlimited aliases",
                "Calorb team calendar and CalDAV sync",
                "Bookorb scheduling links and automated confirmations",
                "Driveorb cloud storage and file sharing",
                "Contactorb address book and CardDAV sync",
                "Callorb audio and video meeting rooms",
                "Native Android app with new mail alerts and per-address filtering",
              ],
              author: { "@type": "Person", name: "Vishal Aidasani", email: "vishal@va7.dev", url: "https://va7.dev" },
              publisher: { "@type": "Organization", name: "VA7 · Orb Suite", url: "https://orb.va7.dev", email: "support@va7.dev" },
              offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
            }).replace(/</g, "\\u003c"),
          }}
        />
      </main>
    </div>
    </HomeAuthProvider>
  );
}
