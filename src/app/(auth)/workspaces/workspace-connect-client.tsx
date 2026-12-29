"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, Database, Link2, Server } from "@/components/icons";
import { AuthShell } from "@/components/auth/auth-shell";
import { Alert, Badge, Button, Field, InfoRow, Input, Radio, Spinner } from "@/design-system";
import { cn } from "@/lib/utils";

type HostingChoice = "supabase" | "self-hosted";
type DbMode = "create" | "existing";

type OAuthState = {
	oauth: { neon: boolean; supabase: boolean };
	oauthDb: { provider: "neon" | "supabase"; projectName: string; hasStorage: boolean; ready?: boolean } | null;
	deployRepoUrl: string | null;
};

export function WorkspaceConnectClient() {
	const router = useRouter();
	const searchParams = useSearchParams();

	const [step, setStep] = useState<1 | 2>(1);
	const [hosting, setHosting] = useState<HostingChoice>("supabase");
	const [mode, setMode] = useState<DbMode>("create");

	const oauthError = searchParams.get("oauth_error");
	const initialOAuthNotice =
		oauthError === "supabase_unconfigured"
			? "Supabase OAuth keys are not configured on this host yet."
			: null;
	const initialOAuthError =
		oauthError && oauthError !== "supabase_unconfigured"
			? `Supabase connection failed: ${oauthError}`
			: null;

	const [oauthState, setOAuthState] = useState<OAuthState>({
		oauth: { neon: false, supabase: false },
		oauthDb: null,
		deployRepoUrl: null,
	});
	const [useManualExisting, setUseManualExisting] = useState(false);

	// Existing Supabase DB + Storage fields
	const [databaseUrl, setDatabaseUrl] = useState("");
	const [supabaseUrl, setSupabaseUrl] = useState("");
	const [serviceRoleKey, setServiceRoleKey] = useState("");

	// Step 2: Account & Domain
	const [domain, setDomain] = useState("");
	const [username, setUsername] = useState("admin");
	const [displayName, setDisplayName] = useState("");
	const [existingEmail, setExistingEmail] = useState("");
	const [password, setPassword] = useState("");

	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(initialOAuthError);
	const [info, setInfo] = useState<string | null>(initialOAuthNotice);

	useEffect(() => {
		void fetch("/api/workspaces", { cache: "no-store" })
			.then((res) => res.json() as Promise<OAuthState>)
			.then((data) => {
				if (data?.oauth) {
					setOAuthState({ oauth: data.oauth, oauthDb: data.oauthDb ?? null, deployRepoUrl: data.deployRepoUrl ?? null });
					if (data.oauthDb?.provider === "supabase") {
						setMode("create");
						setUseManualExisting(false);
						setStep(2);
					}
				}
			})
			.catch(() => undefined);
	}, []);

	const oauthProvider = oauthState.oauthDb?.provider;
	const oauthReady = oauthState.oauthDb?.ready;
	const [provisionDetail, setProvisionDetail] = useState<string | null>(null);

	useEffect(() => {
		if (oauthProvider !== "supabase" || oauthReady !== false) return;
		let cancelled = false;
		const poll = () => {
			void fetch("/api/oauth/supabase/status", { cache: "no-store" })
				.then((res) => (res.ok ? (res.json() as Promise<{ ready: boolean; hasStorage: boolean; detail?: string | null; projectName: string }>) : null))
				.then((status) => {
					if (cancelled || !status) return;
					if (status.detail) setProvisionDetail(status.detail);
					if (status.ready) {
						setProvisionDetail(null);
						setOAuthState((prev) =>
							prev.oauthDb
								? { ...prev, oauthDb: { ...prev.oauthDb, ready: true, hasStorage: status.hasStorage } }
								: prev,
						);
					}
				})
				.catch(() => undefined);
		};
		poll();
		const timer = window.setInterval(poll, 2500);
		return () => {
			cancelled = true;
			window.clearInterval(timer);
		};
	}, [oauthProvider, oauthReady]);

	function startSupabaseOAuth() {
		setError(null);
		setInfo(null);
		if (!oauthState.oauth.supabase) {
			setInfo("Supabase OAuth client keys are not configured on this server yet.");
			return;
		}
		window.location.href = "/api/oauth/supabase";
	}

	function continueExistingSupabase() {
		setError(null);
		const db = databaseUrl.trim();
		const sbUrl = supabaseUrl.trim();
		const key = serviceRoleKey.trim();
		if (!db) {
			setError("Paste your Supabase PostgreSQL connection string.");
			return;
		}
		if (/^https?:\/\//i.test(db)) {
			setError("Database URL must start with postgres:// or postgresql:// (Supabase → Connect → Transaction Pooler).");
			return;
		}
		if (!/^postgres(ql)?:\/\//i.test(db)) {
			setError("Database URL must start with postgres:// or postgresql://.");
			return;
		}
		if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(sbUrl)) {
			setError("Enter your Supabase Project URL (e.g. https://xxxxx.supabase.co).");
			return;
		}
		if (!key) {
			setError("Enter your Supabase service_role key for Supabase Storage.");
			return;
		}
		setUseManualExisting(true);
		setStep(2);
	}

	async function onSubmit(event: React.FormEvent) {
		event.preventDefault();
		setLoading(true);
		setError(null);
		try {
			const usingOAuth = mode === "create" && !!oauthState.oauthDb && !useManualExisting;
			const usingOAuthStorage = usingOAuth && !!oauthState.oauthDb?.hasStorage;

			const manualStorage = {
				provider: "supabase-storage" as const,
				supabaseUrl: supabaseUrl.trim().replace(/\/+$/, ""),
				serviceRoleKey: serviceRoleKey.trim(),
				bucket: "mailstorm-files",
			};

			const payload =
				mode === "existing"
					? {
							mode: "existing" as const,
							useOAuthDb: false,
							useOAuthStorage: false,
							email: existingEmail,
							password,
							databaseUrl: databaseUrl.trim(),
							databaseDriver: "node-postgres" as const,
							storage: manualStorage,
						}
					: {
							mode: "create" as const,
							useOAuthDb: usingOAuth,
							useOAuthStorage: usingOAuthStorage,
							domain,
							username,
							name: displayName.trim() || undefined,
							password,
							databaseUrl: usingOAuth ? undefined : databaseUrl.trim(),
							databaseDriver: "node-postgres" as const,
							storage: usingOAuthStorage ? undefined : manualStorage,
						};

			const response = await fetch("/api/workspaces", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(payload),
			});
			const data = (await response.json().catch(() => ({}))) as { error?: string; redirect?: string };
			if (!response.ok) {
				setError(data.error ?? "Could not connect workspace.");
				return;
			}
			router.replace(data.redirect ?? (mode === "existing" ? "/inbox" : "/domains"));
			router.refresh();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not connect workspace.");
		} finally {
			setLoading(false);
		}
	}

	return (
		<AuthShell
			icon={Database}
			title="Set up your workspace"
			description="Your emails and files stay in your own Supabase project. Mailorb never stores your team data."
			steps={[
				{ label: "Supabase", active: step === 1 },
				{ label: "Workspace", active: step === 2 },
			]}
			footer={
				<p className="text-sm text-fg-muted">
					Already part of a workspace?{" "}
					<Link href="/login" className="font-medium text-accent hover:underline">
						Sign in with your team email
					</Link>
				</p>
			}
		>
			<div className="w-full min-w-0 space-y-5">
				{error && (
					<Alert tone="danger" role="alert" className="break-words">
						{error}
					</Alert>
				)}
				{info && (
					<Alert tone="warning" role="status" className="break-words">
						{info}
					</Alert>
				)}

				{step === 1 && (
					<div className="space-y-4">
						<div className="space-y-2.5">
							<label
								className={cn(
									"flex cursor-pointer items-start gap-3 rounded-2xl border p-4 transition-colors",
									hosting === "supabase" ? "border-primary bg-accent-surface" : "border-line bg-surface hover:bg-surface-subtle",
								)}
							>
								<Radio name="hosting" checked={hosting === "supabase"} onChange={() => setHosting("supabase")} className="mt-1 shrink-0" />
								<div className="min-w-0 flex-1">
									<div className="flex flex-wrap items-center gap-2">
										<span className="text-sm font-semibold text-fg">Connect with Supabase</span>
										<Badge>No server needed</Badge>
									</div>
									<p className="mt-1 text-xs leading-5 text-fg-muted">
										Automatically create a Supabase database &amp; storage in Mumbai, or link your existing Supabase project.
									</p>
								</div>
							</label>

							<label
								className={cn(
									"flex cursor-pointer items-start gap-3 rounded-2xl border p-4 transition-colors",
									hosting === "self-hosted" ? "border-primary bg-accent-surface" : "border-line bg-surface hover:bg-surface-subtle",
								)}
							>
								<Radio name="hosting" checked={hosting === "self-hosted"} onChange={() => setHosting("self-hosted")} className="mt-1 shrink-0" />
								<div className="min-w-0 flex-1">
									<span className="text-sm font-semibold text-fg">Deploy my own Mailorb server</span>
									<p className="mt-1 text-xs leading-5 text-fg-muted">
										Host your own private Mailorb instance on Vercel with your own custom domain.
									</p>
								</div>
							</label>
						</div>

						{hosting === "supabase" ? (
							<div className="space-y-4 rounded-2xl border border-line bg-surface-subtle p-4">
								<div className="flex flex-wrap gap-2">
									<Button
										type="button"
										size="sm"
										variant={mode === "create" ? "default" : "outline"}
										className="rounded-full"
										onClick={() => {
											setMode("create");
											setError(null);
										}}
									>
										New Supabase workspace
									</Button>
									<Button
										type="button"
										size="sm"
										variant={mode === "existing" ? "default" : "outline"}
										className="rounded-full"
										onClick={() => {
											setMode("existing");
											setError(null);
										}}
									>
										<Link2 className="h-3.5 w-3.5" /> Link existing Supabase DB
									</Button>
								</div>

								{mode === "create" ? (
									oauthState.oauthDb && !useManualExisting ? (
										<div className="space-y-3 border-t border-line pt-3">
											<Alert tone="success" role="status" className="flex flex-wrap items-center justify-between gap-2">
												<span className="flex min-w-0 items-center gap-2">
													<CheckCircle2 className="h-4 w-4 shrink-0" />
													<span className="truncate">
														Supabase connected: <strong>{oauthState.oauthDb.projectName}</strong>
													</span>
												</span>
											</Alert>
											<Button type="button" onClick={() => setStep(2)} className="w-full rounded-full">
												Continue to Workspace <ArrowRight className="h-4 w-4" />
											</Button>
										</div>
									) : (
										<div className="space-y-3 border-t border-line pt-3">
											<p className="text-xs leading-5 text-fg-muted">
												Mailorb will create a fresh Supabase Postgres database (Mumbai, India) and a private{" "}
												<code>mailstorm-files</code> storage bucket in your account.
											</p>
											<Button type="button" className="w-full justify-center rounded-full" onClick={startSupabaseOAuth}>
												<Database className="h-4 w-4 shrink-0" /> Continue with Supabase
											</Button>
										</div>
									)
								) : (
									<div className="space-y-3 border-t border-line pt-3">
										<Field
											label="Supabase PostgreSQL URL"
											htmlFor="ws-db"
											hint="Supabase → Connect → Transaction Pooler (starts with postgres://)."
										>
											<Input
												id="ws-db"
												type="password"
												value={databaseUrl}
												onChange={(e) => setDatabaseUrl(e.target.value)}
												placeholder="postgres://postgres.<ref>:<password>@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?sslmode=require"
											/>
										</Field>

										<Field label="Supabase Project URL" htmlFor="ws-sb-url" hint="Found in Project Settings → Data API.">
											<Input
												id="ws-sb-url"
												value={supabaseUrl}
												onChange={(e) => setSupabaseUrl(e.target.value)}
												placeholder="https://xxxxx.supabase.co"
											/>
										</Field>

										<Field label="Supabase Service Role Key" htmlFor="ws-sb-key" hint="Used for private Supabase Storage (mailstorm-files).">
											<Input
												id="ws-sb-key"
												type="password"
												value={serviceRoleKey}
												onChange={(e) => setServiceRoleKey(e.target.value)}
												placeholder="eyJ... or sb_secret_..."
											/>
										</Field>

										<Button type="button" onClick={continueExistingSupabase} className="w-full rounded-full">
											Continue to Workspace <ArrowRight className="h-4 w-4" />
										</Button>
									</div>
								)}
							</div>
						) : (
							<div className="space-y-4 rounded-2xl border border-line bg-surface-subtle p-4">
								<InfoRow className="bg-surface">
									<Server className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
									<div className="min-w-0 space-y-1 text-sm">
										<p className="font-semibold text-fg">Deploy your own private Mailorb instance to Vercel</p>
										<p className="text-xs leading-5 text-fg-muted">
											Clones your Mailorb build (with unrestricted accounts &amp; multi-Resend support) to your own Vercel account.
										</p>
									</div>
								</InfoRow>
								{oauthState.deployRepoUrl ? (
									<Button className="w-full rounded-full" asChild>
										<a
											href={`https://vercel.com/new/clone?repository-url=${encodeURIComponent(oauthState.deployRepoUrl)}&env=CRON_SECRET`}
											target="_blank"
											rel="noreferrer"
										>
											Deploy to Vercel <ArrowRight className="h-4 w-4" />
										</a>
									</Button>
								) : (
									<Alert tone="warning" role="status" className="break-words">
										Set <code>MAILSTORM_DEPLOY_REPO_URL</code> (your GitHub Mailorb repo URL) in server env variables to activate the 1-click Vercel deploy button.
									</Alert>
								)}
							</div>
						)}
					</div>
				)}

				{step === 2 && (
					<form onSubmit={onSubmit} className="space-y-4">
						{mode === "create" && oauthState.oauthDb && (
							<Alert tone={oauthState.oauthDb.ready === false ? "warning" : "success"} role="status" className="flex items-center gap-2">
								{oauthState.oauthDb.ready === false ? (
									<>
										<Spinner size="sm" />
										<span>
											Provisioning Supabase DB &amp; Storage in Mumbai for <strong>{oauthState.oauthDb.projectName}</strong>
											{provisionDetail ? ` (${provisionDetail})` : " (~30–45s)"}. You can fill the form below meanwhile.
										</span>
									</>
								) : (
									<>
										<CheckCircle2 className="h-4 w-4 shrink-0" />
										<span>
											Supabase DB &amp; Storage (<strong>mailstorm-files</strong>) ready for <strong>{oauthState.oauthDb.projectName}</strong>
										</span>
									</>
								)}
							</Alert>
						)}

						{mode === "existing" ? (
							<>
								<Field label="Existing account email" htmlFor="ws-existing-email" hint="Verifies ownership of your Supabase database.">
									<Input
										id="ws-existing-email"
										type="email"
										value={existingEmail}
										onChange={(e) => setExistingEmail(e.target.value)}
										placeholder="you@company.com"
										required
									/>
								</Field>
								<Field label="Existing password" htmlFor="ws-pass">
									<Input id="ws-pass" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
								</Field>
							</>
						) : (
							<>
								<Field label="Email domain" htmlFor="ws-domain">
									<Input id="ws-domain" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="acme.com" required />
								</Field>
								<Field label="Admin username" htmlFor="ws-user" hint={domain ? `${username || "admin"}@${domain}` : undefined}>
									<Input id="ws-user" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="admin" required />
								</Field>
								<Field label="Your name" htmlFor="ws-display">
									<Input id="ws-display" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Vishal" />
								</Field>
								<Field label="Admin password" htmlFor="ws-pass">
									<Input id="ws-pass" type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} required />
								</Field>
							</>
						)}

						<div className="flex flex-wrap gap-2 pt-1">
							<Button type="button" variant="outline" className="rounded-full" onClick={() => setStep(1)} disabled={loading}>
								<ArrowLeft className="h-4 w-4" /> Back
							</Button>
							<Button type="submit" className="min-w-0 flex-1 rounded-full" disabled={loading}>
								{loading ? (
									<>
										<Spinner size="sm" /> {mode === "existing" ? "Linking Supabase workspace..." : "Creating workspace..."}
									</>
								) : (
									<>
										{mode === "existing" ? "Link Supabase & open inbox" : "Launch workspace"} <ArrowRight className="h-4 w-4" />
									</>
								)}
							</Button>
						</div>
					</form>
				)}
			</div>
		</AuthShell>
	);
}
